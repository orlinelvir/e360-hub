import { adminAuth } from "@/lib/firebase-admin";
import { APP_BASE_URL } from "@/lib/email/client";

/**
 * Enlace de restablecimiento de contraseña que apunta a la página propia del
 * Hub (/hub/restablecer), en español y con la marca de E360 — en vez de la
 * página genérica en inglés de Firebase (e360-app.firebaseapp.com/__/auth/action).
 *
 * Se le pide a Firebase un enlace estándar (sin continueUrl, así que ya no
 * depende de que el dominio esté en "Authorized domains") y solo se reutiliza
 * su código de un solo uso (oobCode); la página propia lo canjea con
 * verifyPasswordResetCode / confirmPasswordReset.
 */
export async function buildBrandedResetLink(email: string): Promise<string> {
  if (!adminAuth) {
    throw new Error("Firebase Auth no está configurado en el servidor");
  }
  const firebaseLink = await adminAuth.generatePasswordResetLink(email);
  const oobCode = new URL(firebaseLink).searchParams.get("oobCode");
  if (!oobCode) {
    throw new Error("Firebase no devolvió un código de restablecimiento");
  }
  return `${APP_BASE_URL}/hub/restablecer?oobCode=${encodeURIComponent(oobCode)}`;
}
