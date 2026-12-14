"use client";

// Subida DIRECTA a Firebase Storage desde el navegador del staff (salta el
// límite de ~4.5MB de las funciones de Vercel). Después /api/admin/marketing-materials
// registra el archivo por su ruta. Reglas: storage.rules → marketing-materials/{uid}/...
import { ref, uploadBytesResumable } from "firebase/storage";
import { storage } from "@/lib/firebase";
import { sanitizeFileName } from "@/lib/credit-repair/email-types";
import {
  MARKETING_ALLOWED_TYPES,
  MARKETING_MAX_FILE_BYTES,
  MARKETING_STORAGE_PREFIX,
} from "@/lib/marketing-materials";

export function validateMarketingFile(file: File): string | null {
  if (!(MARKETING_ALLOWED_TYPES as readonly string[]).includes(file.type)) {
    return `"${file.name}" no es un tipo permitido (PDF, imagen JPG/PNG/WEBP, ZIP, MP4, Word o PowerPoint). Para otro formato usa la opción "Enlace".`;
  }
  if (file.size > MARKETING_MAX_FILE_BYTES) {
    return `"${file.name}" pesa ${(file.size / 1024 / 1024).toFixed(1)}MB; el máximo es ${MARKETING_MAX_FILE_BYTES / 1024 / 1024}MB. Para algo más grande usa la opción "Enlace".`;
  }
  return null;
}

export async function uploadMarketingFile(
  staffUid: string,
  brokerId: string,
  file: File,
  onProgress?: (fraction: number) => void
): Promise<{ storagePath: string; fileName: string }> {
  const problem = validateMarketingFile(file);
  if (problem) throw new Error(problem);
  if (!storage) throw new Error("El almacenamiento no está disponible en este navegador.");

  const storagePath = `${MARKETING_STORAGE_PREFIX}/${staffUid}/${brokerId}/${crypto.randomUUID()}-${sanitizeFileName(file.name)}`;
  const task = uploadBytesResumable(ref(storage, storagePath), file, { contentType: file.type });

  await new Promise<void>((resolve, reject) => {
    task.on(
      "state_changed",
      (snap) => onProgress?.(snap.totalBytes ? snap.bytesTransferred / snap.totalBytes : 0),
      (err) =>
        reject(
          new Error(
            err.code === "storage/unauthorized"
              ? "No se pudo subir el archivo (permiso denegado). Avisa a soporte."
              : `No se pudo subir "${file.name}": ${err.message}`
          )
        ),
      () => resolve()
    );
  });

  return { storagePath, fileName: file.name };
}
