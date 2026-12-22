import { createHash } from "crypto";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase-admin";
import { MAX_BATCH_RECIPIENTS, isValidEmail, type OutboundRecipientType } from "@/lib/credit-repair/email-types";

// Memoria del Redactor de Correos: por cada dirección a la que ya se le escribió se recuerda el primer
// nombre del saludo ("Hola Héctor") y el tipo de destinatario (broker / cliente directo / …), para que
// la próxima vez que alguien del equipo agregue esa dirección en "Para" ya salgan rellenos.
//
// Colección raíz outboundRecipientMemory/{sha256(correo)} — solo Admin SDK (firestore.rules la bloquea).
// Es compartida por todo el equipo de Reparación de Crédito (quien ya le escribió a esa persona
// "le enseña" al resto cómo se llama). Solo se guarda lo que ya vive en los correos enviados.
export const RECIPIENT_MEMORY_COLLECTION = "outboundRecipientMemory";

const VALID_TYPES: readonly OutboundRecipientType[] = ["broker", "client_direct", "self", "other"];

export interface RecipientMemoryEntry {
  firstName: string;
  recipientType: OutboundRecipientType;
  updatedAt: string;
}

export interface RememberInput {
  email: string;
  /** Vacío = no se conoce el nombre: se recuerda el tipo pero NO se pisa un nombre ya guardado. */
  firstName: string;
  recipientType: OutboundRecipientType;
}

function memoryRef(email: string) {
  const id = createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
  return adminDb!.collection(RECIPIENT_MEMORY_COLLECTION).doc(id);
}

/** Guarda (o actualiza) lo recordado de cada dirección. Nunca lanza: es de apoyo, jamás debe tumbar un envío. */
export async function rememberRecipients(entries: RememberInput[], actorUid: string): Promise<void> {
  try {
    if (!adminDb || entries.length === 0) return;
    const seen = new Set<string>();
    const batch = adminDb.batch();
    let count = 0;
    for (const entry of entries) {
      const email = entry.email.trim().toLowerCase();
      if (!isValidEmail(email) || seen.has(email) || !VALID_TYPES.includes(entry.recipientType)) continue;
      seen.add(email);
      const firstName = entry.firstName.trim();
      batch.set(
        memoryRef(email),
        {
          email,
          recipientType: entry.recipientType,
          ...(firstName ? { firstName } : {}),
          updatedAt: new Date().toISOString(),
          updatedBy: actorUid,
          useCount: FieldValue.increment(1),
        },
        { merge: true }
      );
      if (++count >= 500) break;
    }
    if (count > 0) await batch.commit();
  } catch (err) {
    console.error("No se pudo guardar la memoria de destinatarios del Redactor:", err);
  }
}

/** Lo recordado de cada dirección (clave = correo en minúsculas). Las que no se conocen simplemente no aparecen. */
export async function lookupRecipientMemory(rawEmails: string[]): Promise<Record<string, RecipientMemoryEntry>> {
  if (!adminDb) return {};
  const emails = [...new Set(rawEmails.map((e) => e.trim().toLowerCase()).filter(isValidEmail))].slice(0, MAX_BATCH_RECIPIENTS);
  if (emails.length === 0) return {};
  const snaps = await adminDb.getAll(...emails.map(memoryRef));
  const out: Record<string, RecipientMemoryEntry> = {};
  snaps.forEach((snap, i) => {
    if (!snap.exists) return;
    const data = snap.data() as Record<string, unknown>;
    const type = data.recipientType;
    if (typeof type !== "string" || !VALID_TYPES.includes(type as OutboundRecipientType)) return;
    out[emails[i]] = {
      firstName: typeof data.firstName === "string" ? data.firstName : "",
      recipientType: type as OutboundRecipientType,
      updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : "",
    };
  });
  return out;
}
