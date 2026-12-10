"use client";

// Subida DIRECTA a Firebase Storage desde el navegador (salta el límite de
// ~4.5MB del cuerpo de una función de Vercel — la causa de los 413 anteriores).
// El servidor después lee el archivo por su ruta (Admin SDK). Las reglas
// (storage.rules) solo permiten crear bajo outbound-emails/{uid}/{draftId}/...
import { ref, uploadBytesResumable, deleteObject } from "firebase/storage";
import { storage } from "@/lib/firebase";
import {
  ALLOWED_ATTACHMENT_TYPES,
  EMAIL_ATTACHMENT_STORAGE_PREFIX,
  MAX_ATTACHMENT_BYTES,
  sanitizeFileName,
  type OutboundEmailAttachment,
} from "@/lib/credit-repair/email-types";

export function validateAttachmentFile(file: File): string | null {
  if (!(ALLOWED_ATTACHMENT_TYPES as readonly string[]).includes(file.type)) {
    return `"${file.name}" no es un PDF o imagen (JPG/PNG/WEBP).`;
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return `"${file.name}" pesa ${(file.size / 1024 / 1024).toFixed(1)}MB; el máximo es ${MAX_ATTACHMENT_BYTES / 1024 / 1024}MB por archivo.`;
  }
  return null;
}

export async function uploadEmailAttachment(
  uid: string,
  draftId: string,
  file: File,
  onProgress?: (fraction: number) => void
): Promise<OutboundEmailAttachment> {
  const problem = validateAttachmentFile(file);
  if (problem) throw new Error(problem);
  if (!storage) throw new Error("El almacenamiento no está disponible en este navegador.");

  const storagePath = `${EMAIL_ATTACHMENT_STORAGE_PREFIX}/${uid}/${draftId}/${crypto.randomUUID()}-${sanitizeFileName(file.name)}`;
  const task = uploadBytesResumable(ref(storage, storagePath), file, { contentType: file.type });

  await new Promise<void>((resolve, reject) => {
    task.on(
      "state_changed",
      (snap) => onProgress?.(snap.totalBytes ? snap.bytesTransferred / snap.totalBytes : 0),
      (err) => reject(new Error(err.code === "storage/unauthorized" ? "No se pudo subir el archivo (permiso denegado). Avisa a soporte." : `No se pudo subir "${file.name}": ${err.message}`)),
      () => resolve()
    );
  });

  return { fileName: file.name, storagePath, contentType: file.type, size: file.size };
}

/** Best-effort: las reglas no permiten borrar desde el cliente, así que esto solo
 *  limpia en el servidor vía DELETE del borrador. Se deja por si cambian las reglas. */
export async function tryDeleteUploaded(storagePath: string): Promise<void> {
  try {
    if (storage) await deleteObject(ref(storage, storagePath));
  } catch {
    /* sin permiso de borrado desde el cliente: el servidor limpia al enviar/borrar */
  }
}
