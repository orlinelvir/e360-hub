import { FieldValue } from "firebase-admin/firestore";
import type { Auth } from "firebase-admin/auth";
import { isMasterAdminEmail } from "@/lib/roles";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL_LENGTH = 254;

/** Tope de correos anteriores que se conservan por broker (los más recientes). */
export const MAX_PREVIOUS_EMAILS = 10;

/**
 * Busca un broker por correo para los webhooks de GHL (pago completado,
 * contrato firmado) y "Verificar pago", que lo localizan con el correo del
 * contacto de GHL — ese contacto sigue teniendo el correo con el que se
 * registró, aunque el broker haya cambiado después su correo de acceso.
 *
 * Primero por los correos ANTERIORES y luego por el actual: si alguien se
 * registra después con el correo que otro broker dejó, el contacto de GHL
 * sigue siendo del dueño original, no del recién llegado. (Por eso
 * changeBrokerLoginEmail también rechaza asignar un correo que figura como
 * anterior de otro broker.)
 */
export async function findBrokerDocByEmail(
  db: FirebaseFirestore.Firestore,
  email: string
): Promise<FirebaseFirestore.QueryDocumentSnapshot | null> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;

  const previous = await db.collection("brokers").where("previousEmails", "array-contains", normalized).limit(1).get();
  if (!previous.empty) return previous.docs[0];

  const current = await db.collection("brokers").where("email", "==", normalized).limit(1).get();
  return current.empty ? null : current.docs[0];
}

/** Error con código HTTP y mensaje listo para mostrarse al admin. */
export class EmailChangeError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "EmailChangeError";
    this.status = status;
  }
}

export interface ChangeLoginEmailParams {
  db: FirebaseFirestore.Firestore;
  auth: Auth;
  actor: { uid: string; email: string | null | undefined; name: string };
  brokerId: string;
  newEmail: string;
  reason?: string;
}

export interface ChangeLoginEmailResult {
  oldEmail: string;
  newEmail: string;
  providerIds: string[];
  /** La cuenta también entra con Google: ese acceso sigue ligado a la cuenta de Google original. */
  alsoUsesGoogle: boolean;
  /** Se pidió cerrar las sesiones abiertas (las ya emitidas pueden seguir valiendo hasta 1 hora). */
  sessionsRevoked: boolean;
  /** Auth ya tenía el correo nuevo de un intento anterior que falló a medias: solo se completó el perfil. */
  repaired: boolean;
}

/**
 * Cambia el correo de inicio de sesión de un broker — solo llamado desde rutas
 * de admin con el permiso `manage_account_security`.
 *
 * Orden: validar → Firebase Auth → perfil en Firestore (con reversa de Auth si
 * falla) → cerrar sesiones abiertas → registro de auditoría. Los avisos por
 * correo los manda quien llama, con el resultado en la mano.
 */
export async function changeBrokerLoginEmail(params: ChangeLoginEmailParams): Promise<ChangeLoginEmailResult> {
  const { db, auth, actor, brokerId } = params;
  const newEmail = params.newEmail.trim().toLowerCase();
  const reason = (params.reason || "").trim().slice(0, 300);

  if (!newEmail || newEmail.length > MAX_EMAIL_LENGTH || !EMAIL_RE.test(newEmail)) {
    throw new EmailChangeError("El formato del correo nuevo no es válido.");
  }
  if (brokerId === actor.uid) {
    throw new EmailChangeError("No puedes cambiar tu propio correo desde aquí. Pídeselo a otro administrador.", 403);
  }

  let authUser;
  try {
    authUser = await auth.getUser(brokerId);
  } catch (err) {
    if ((err as { code?: string }).code === "auth/user-not-found") {
      throw new EmailChangeError("No se encontró esta cuenta en Firebase Auth.", 404);
    }
    throw err;
  }

  const brokerRef = db.collection("brokers").doc(brokerId);
  const brokerSnap = await brokerRef.get();
  if (!brokerSnap.exists) {
    throw new EmailChangeError("Este broker no tiene perfil en el Hub, así que no se puede cambiar su correo.", 404);
  }

  const authEmail = (authUser.email || "").toLowerCase();
  const profileEmail = String(brokerSnap.data()?.email || "").toLowerCase();

  // Reparación: un intento anterior dejó Firebase Auth con el correo nuevo pero
  // el perfil con el viejo (falló la escritura Y la reversa). Reintentar el mismo
  // correo completa solo el perfil, en vez de rebotar con "es igual al actual".
  const repaired = authEmail === newEmail && profileEmail !== newEmail;
  if (authEmail === newEmail && !repaired) {
    throw new EmailChangeError("El correo nuevo es igual al actual.");
  }
  const oldEmail = repaired ? profileEmail : authEmail;

  // Cuenta que entra SOLO con Google: su "correo de acceso" es su cuenta de
  // Google, que E360 no controla. Cambiarlo en Firebase no cambiaría eso: la
  // persona seguiría entrando con la cuenta de Google original, y el Hub
  // quedaría con un correo que no coincide con el de su sesión.
  const providerIds = authUser.providerData.map((p) => p.providerId);
  const hasPassword = providerIds.includes("password");
  const hasGoogle = providerIds.includes("google.com");
  if (hasGoogle && !hasPassword) {
    throw new EmailChangeError(
      "Esta cuenta entra solo con Google, así que su correo de acceso es su cuenta de Google y no se puede cambiar desde el Hub. " +
        "Si necesita otro correo, debe registrarse con ese correo y se migran sus datos aparte.",
      422
    );
  }

  // Los correos de administrador maestro otorgan rol admin por sí solos (ver
  // resolveUserRole): ponerle uno a otra cuenta sería darle admin, y quitarle el
  // suyo a un admin maestro le quitaría el acceso.
  if (isMasterAdminEmail(newEmail) || isMasterAdminEmail(oldEmail)) {
    throw new EmailChangeError("No se puede cambiar un correo de administrador maestro ni usar uno como correo nuevo.", 403);
  }

  // El correo nuevo no puede ser el actual NI un correo anterior de OTRO broker:
  // el contacto de GHL de ese otro broker sigue con ese correo, y los webhooks
  // le asignarían sus pagos y contratos a este.
  const [currentOwners, previousOwners] = await Promise.all([
    db.collection("brokers").where("email", "==", newEmail).limit(2).get(),
    db.collection("brokers").where("previousEmails", "array-contains", newEmail).limit(2).get()
  ]);
  if (currentOwners.docs.some((d) => d.id !== brokerId)) {
    throw new EmailChangeError("Ya existe otro broker con ese correo.", 409);
  }
  if (previousOwners.docs.some((d) => d.id !== brokerId)) {
    throw new EmailChangeError("Ese correo lo usó antes otro broker y sigue asociado a su cuenta (pagos y contratos). Usa otro correo.", 409);
  }

  if (!repaired) {
    try {
      await auth.updateUser(brokerId, { email: newEmail, emailVerified: false });
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === "auth/email-already-exists") {
        throw new EmailChangeError("Ya existe otra cuenta de inicio de sesión con ese correo.", 409);
      }
      if (code === "auth/invalid-email") {
        throw new EmailChangeError("El formato del correo nuevo no es válido.");
      }
      throw err;
    }
  }

  try {
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(brokerRef);
      const existing: string[] = Array.isArray(snap.data()?.previousEmails) ? snap.data()!.previousEmails : [];
      // Se quita el correo nuevo de los anteriores (caso: se revierte un cambio),
      // se agrega el que se deja, sin duplicados, y se conservan solo los más recientes.
      const previousEmails = existing.filter((e) => e !== newEmail);
      if (oldEmail && !previousEmails.includes(oldEmail)) previousEmails.push(oldEmail);
      tx.update(brokerRef, {
        email: newEmail,
        previousEmails: previousEmails.slice(-MAX_PREVIOUS_EMAILS),
        emailChangedAt: new Date().toISOString(),
        emailChangedBy: actor.uid
      });
    });
  } catch (err) {
    if (repaired) throw err;
    // Que Auth y el perfil nunca queden con correos distintos: se deshace Auth —
    // pero solo si Auth sigue teniendo el correo que acabamos de poner (si otro
    // cambio simultáneo lo movió, no se le pisa).
    let reverted = false;
    try {
      const current = await auth.getUser(brokerId);
      if ((current.email || "").toLowerCase() === newEmail) {
        await auth.updateUser(brokerId, { email: oldEmail || undefined, emailVerified: authUser.emailVerified });
      }
      reverted = true;
    } catch (rollbackErr) {
      console.error(`CRÍTICO: falló revertir el correo de Auth de ${brokerId} (debía volver a ${oldEmail}):`, rollbackErr);
    }
    if (!reverted) {
      throw new EmailChangeError(
        `El cambio quedó a medias: el inicio de sesión ya usa ${newEmail} pero el perfil no se actualizó. ` +
          "Vuelve a intentar con el mismo correo nuevo para completarlo.",
        500
      );
    }
    throw err;
  }

  // Se pide cerrar las sesiones abiertas: los refresh tokens dejan de valer, así que
  // en cuanto un dispositivo intente renovar su sesión (como máximo en 1 hora, la
  // vida de un token ya emitido) tendrá que entrar de nuevo con el correo nuevo.
  // Si esto falla el cambio ya está hecho: se loguea, no se revierte.
  let sessionsRevoked = true;
  try {
    await auth.revokeRefreshTokens(brokerId);
  } catch (err) {
    sessionsRevoked = false;
    console.error(`No se pudieron cerrar las sesiones de ${brokerId} tras el cambio de correo:`, err);
  }

  try {
    await db.collection("accountEmailChangeLog").add({
      brokerId,
      oldEmail,
      newEmail,
      reason,
      repaired,
      sessionsRevoked,
      changedByUid: actor.uid,
      changedByEmail: actor.email || "",
      changedByName: actor.name,
      createdAt: FieldValue.serverTimestamp()
    });
  } catch (err) {
    console.error("No se pudo guardar el registro de auditoría del cambio de correo:", err);
  }

  return { oldEmail, newEmail, providerIds, alsoUsesGoogle: hasGoogle, sessionsRevoked, repaired };
}

/** "juan.perez@gmail.com" → "j***@gmail.com": identifica la cuenta sin exponerla entera. */
export function maskEmail(email: string): string {
  const [user, domain] = email.split("@");
  if (!user || !domain) return email;
  return `${user.charAt(0)}***@${domain}`;
}
