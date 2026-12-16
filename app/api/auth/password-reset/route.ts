import { NextResponse } from "next/server";
import { adminAuth } from "@/lib/firebase-admin";
import { checkPublicRateLimit } from "@/lib/services/rate-limit-service";
import { buildBrandedResetLink } from "@/lib/auth/reset-link";
import { sendPasswordResetEmail } from "@/lib/email/send";

/**
 * "Olvidé mi contraseña" — endpoint PÚBLICO (no hay sesión: el usuario no puede
 * entrar). Reemplaza al sendPasswordResetEmail del SDK de Firebase, cuyo correo
 * era la plantilla genérica en inglés, desde noreply@…firebaseapp.com, y cuya
 * respuesta ya no distingue si la cuenta existe (protección anti-enumeración
 * activa en el proyecto) — el Hub decía "enviamos un enlace" a cualquier correo.
 *
 * Ahora el correo sale por Resend con la plantilla de E360, y el enlace apunta
 * a /hub/restablecer (página propia en español).
 *
 * Anti-enumeración: la respuesta es idéntica exista o no la cuenta. Anti-abuso:
 * por IP (429), y por correo (máx. 3/hora + 1/minuto, sin enviar y sin revelarlo).
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL_LENGTH = 254;
const WINDOW_MS = 60 * 60 * 1000; // 1 hora
const MAX_PER_EMAIL = 3;
const MAX_PER_IP = 10;
// Enfriamiento entre correos al MISMO destinatario: aunque un tercero conozca el
// correo de otra persona, solo puede dispararle 1 correo por minuto (y 3 por hora).
const COOLDOWN_MS = 60 * 1000;
const MAX_ACCOUNT_SCAN_PAGES = 5; // hasta 5000 cuentas en la búsqueda tolerante de Gmail

const GMAIL_DOMAINS = new Set(["gmail.com", "googlemail.com"]);

/** Forma canónica de Gmail: sin puntos ni "+alias" en la parte local, dominio gmail.com. */
function canonicalGmail(email: string): string | null {
  const [local, domain] = email.split("@");
  if (!local || !domain || !GMAIL_DOMAINS.has(domain)) return null;
  return `${local.split("+")[0].replace(/\./g, "")}@gmail.com`;
}

/**
 * Gmail ignora los puntos, el "+alias" y trata googlemail.com como gmail.com,
 * pero Firebase guarda el correo literal. Alguien registrado como
 * juan.perez@gmail.com que escribe juanperez@gmail.com recibiría el éxito
 * genérico sin que se enviara nada. Aquí se busca la cuenta por su forma
 * canónica — y el correo SIEMPRE se manda al correo registrado, que en Gmail es
 * el mismo buzón que el escrito, así que nadie recibe el enlace de otra cuenta.
 */
async function findUserByEmailTolerant(auth: NonNullable<typeof adminAuth>, email: string) {
  try {
    return await auth.getUserByEmail(email);
  } catch (err) {
    if ((err as { code?: string }).code !== "auth/user-not-found") throw err;
  }

  const wanted = canonicalGmail(email);
  if (!wanted) return null;

  let pageToken: string | undefined;
  for (let page = 0; page < MAX_ACCOUNT_SCAN_PAGES; page++) {
    const result = await auth.listUsers(1000, pageToken);
    const match = result.users.find((u) => u.email && canonicalGmail(u.email.toLowerCase()) === wanted);
    if (match) return match;
    pageToken = result.pageToken;
    if (!pageToken) break;
  }
  return null;
}

function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("x-real-ip") || "unknown";
}

export async function POST(request: Request) {
  let body: { email?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Solicitud inválida." }, { status: 400 });
  }

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!email || email.length > MAX_EMAIL_LENGTH || !EMAIL_RE.test(email)) {
    return NextResponse.json({ error: "El formato del correo electrónico no es válido." }, { status: 400 });
  }

  if (!adminAuth) {
    console.error("password-reset: Firebase Admin no está configurado");
    return NextResponse.json({ error: "El servicio no está disponible en este momento." }, { status: 500 });
  }

  // Los contadores se consumen siempre (exista o no la cuenta) para que el límite
  // tampoco filtre qué correos están registrados.
  const [byEmail, byIp, cooldown] = await Promise.all([
    checkPublicRateLimit(`pwreset:email:${email}`, MAX_PER_EMAIL, WINDOW_MS),
    checkPublicRateLimit(`pwreset:ip:${clientIp(request)}`, MAX_PER_IP, WINDOW_MS),
    checkPublicRateLimit(`pwreset:cooldown:${email}`, 1, COOLDOWN_MS),
  ]);
  // El 429 es solo por IP (la IP es de quien pide, no revela nada de la cuenta).
  if (!byIp.allowed) {
    return NextResponse.json(
      { error: "Demasiadas solicitudes. Intenta de nuevo en unos minutos." },
      { status: 429 }
    );
  }

  const generic = NextResponse.json({ ok: true });

  // Pasado el límite o el enfriamiento POR CORREO se responde igual de "ok" pero
  // no se envía nada. Con un 429 aquí, cualquiera que conociera el correo de otra
  // persona podía gastarle sus 3 intentos por hora y, de paso, llenarle la
  // bandeja de correos que acaban marcándose como spam (y dañan la reputación
  // del dominio). Los correos ya enviados siguen siendo válidos.
  if (!byEmail.allowed || !cooldown.allowed) {
    console.info("password-reset: límite por correo alcanzado (respuesta genérica, sin envío).");
    return generic;
  }

  let user;
  try {
    user = await findUserByEmailTolerant(adminAuth, email);
  } catch (err) {
    console.error("password-reset: no se pudo consultar la cuenta:", err);
    return NextResponse.json({ error: "No pudimos procesar la solicitud. Intenta de nuevo en unos minutos." }, { status: 500 });
  }

  if (!user || !user.email) {
    console.info("password-reset: solicitud para un correo sin cuenta (respuesta genérica).");
    return generic;
  }

  // Cuenta deshabilitada: no se le manda un enlace para recuperar acceso.
  if (user.disabled) {
    console.info("password-reset: solicitud para una cuenta deshabilitada (respuesta genérica).");
    return generic;
  }

  const providers = user.providerData.map((p) => p.providerId);
  const usesGoogle = providers.includes("google.com") && !providers.includes("password");

  try {
    const registeredEmail = user.email;
    const resetLink = await buildBrandedResetLink(registeredEmail);
    await sendPasswordResetEmail({
      brokerEmail: registeredEmail,
      brokerName: user.displayName || undefined,
      resetLink,
      usesGoogle,
    });
  } catch (err) {
    console.error("password-reset: falló el envío del correo:", err);
    return NextResponse.json(
      { error: "No pudimos enviar el correo en este momento. Intenta de nuevo en unos minutos o escribe a soporte." },
      { status: 502 }
    );
  }

  return generic;
}
