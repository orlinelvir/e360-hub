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
 * límite por correo (que no se bombardee a un broker) y por IP.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL_LENGTH = 254;
const WINDOW_MS = 60 * 60 * 1000; // 1 hora
const MAX_PER_EMAIL = 3;
const MAX_PER_IP = 10;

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

  // Los dos contadores se consumen siempre (exista o no la cuenta) para que el
  // límite tampoco filtre qué correos están registrados.
  const [byEmail, byIp] = await Promise.all([
    checkPublicRateLimit(`pwreset:email:${email}`, MAX_PER_EMAIL, WINDOW_MS),
    checkPublicRateLimit(`pwreset:ip:${clientIp(request)}`, MAX_PER_IP, WINDOW_MS),
  ]);
  if (!byEmail.allowed || !byIp.allowed) {
    return NextResponse.json(
      { error: "Demasiadas solicitudes. Intenta de nuevo en unos minutos." },
      { status: 429 }
    );
  }

  const generic = NextResponse.json({ ok: true });

  let user;
  try {
    user = await adminAuth.getUserByEmail(email);
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "auth/user-not-found") {
      console.info("password-reset: solicitud para un correo sin cuenta (respuesta genérica).");
      return generic;
    }
    console.error("password-reset: no se pudo consultar la cuenta:", err);
    return NextResponse.json({ error: "No pudimos procesar la solicitud. Intenta de nuevo en unos minutos." }, { status: 500 });
  }

  // Cuenta deshabilitada: no se le manda un enlace para recuperar acceso.
  if (user.disabled) {
    console.info("password-reset: solicitud para una cuenta deshabilitada (respuesta genérica).");
    return generic;
  }

  const providers = user.providerData.map((p) => p.providerId);
  const usesGoogle = providers.includes("google.com") && !providers.includes("password");

  try {
    const resetLink = await buildBrandedResetLink(email);
    await sendPasswordResetEmail({
      brokerEmail: email,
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
