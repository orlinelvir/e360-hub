// Material de mercadeo que el equipo (Samantha) entrega a cada broker en la
// reunión de entrega y que el broker conserva para siempre en Recursos.
// Constantes compartidas entre el navegador (subida directa a Storage), las
// rutas API y la UI. Sin imports de servidor: lo usan componentes "use client".

export const MARKETING_STORAGE_PREFIX = "marketing-materials";

// Límite por archivo. La subida va DIRECTO a Storage desde el navegador (salta
// el tope de ~4.5MB de las funciones de Vercel); para algo más grande (video,
// carpeta completa de marca) el equipo usa "Enlace" con Drive/Dropbox/Canva.
export const MARKETING_MAX_FILE_BYTES = 50 * 1024 * 1024;

// Debe coincidir con la lista de contentType de storage.rules.
export const MARKETING_ALLOWED_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/zip",
  "application/x-zip-compressed",
  "video/mp4",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
] as const;

export const MARKETING_CATEGORIES = [
  { id: "paquete", label: "Paquete de mercadeo" },
  { id: "logo", label: "Logo y marca" },
  { id: "manual_marca", label: "Manual de marca" },
  { id: "redes", label: "Redes sociales" },
  { id: "web", label: "Página web" },
  { id: "otro", label: "Otro" },
] as const;

export type MarketingCategoryId = (typeof MARKETING_CATEGORIES)[number]["id"];

export function isMarketingCategory(value: unknown): value is MarketingCategoryId {
  return MARKETING_CATEGORIES.some((c) => c.id === value);
}

export function marketingCategoryLabel(id: string): string {
  return MARKETING_CATEGORIES.find((c) => c.id === id)?.label ?? "Otro";
}

export interface MarketingMaterial {
  id: string;
  title: string;
  description: string;
  category: MarketingCategoryId;
  kind: "file" | "link";
  // Enlaces: la URL guardada. Archivos: URL firmada temporal (la genera el
  // servidor en cada lectura, nunca se guarda).
  url: string | null;
  fileName?: string;
  contentType?: string;
  size?: number;
  createdAt: string;
  createdByName: string;
}

export function formatFileSize(bytes?: number): string {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
