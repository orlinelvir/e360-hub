// Validación de tipo de archivo compartida entre los formularios del Hub
// (cliente) y las rutas de API (servidor) — sin imports de servidor, para que
// los componentes de cliente también puedan usarla.
//
// Por qué existe: el atributo `accept` de un <input type="file"> es solo una
// sugerencia — en Windows basta con elegir "Todos los archivos" para subir
// cualquier cosa (un .html, un .docx...) — y algunos navegadores/sistemas
// reportan `file.type` vacío para archivos que sí son imágenes válidas
// (.jfif, capturas guardadas por ciertas herramientas). Antes cada ruta
// comparaba `file.type` contra una lista y devolvía un mensaje genérico, sin
// decir cuál archivo fallaba ni por qué — el broker no tenía forma de
// arreglarlo solo.

export type FileKind = "pdf" | "image_or_pdf";

export const IMAGE_OR_PDF_MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
export const PDF_MIME_TYPES = ["application/pdf"] as const;

const EXTENSION_TO_MIME: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  jfif: "image/jpeg",
  png: "image/png",
  webp: "image/webp"
};

export function getFileExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot < 0 || dot === name.length - 1) return "";
  return name.slice(dot + 1).toLowerCase();
}

// Confía en el tipo que reporta el navegador; solo si viene vacío o genérico
// (application/octet-stream) lo deduce por la extensión del nombre.
export function resolveMimeType(file: { name: string; type: string }): string {
  const reported = (file.type || "").toLowerCase();
  if (reported && reported !== "application/octet-stream") return reported;
  return EXTENSION_TO_MIME[getFileExtension(file.name)] || reported;
}

export function allowedTypesFor(kind: FileKind): readonly string[] {
  return kind === "pdf" ? PDF_MIME_TYPES : IMAGE_OR_PDF_MIME_TYPES;
}

// Devuelve null si el archivo es válido, o un mensaje en español que nombra
// el archivo y dice exactamente qué hacer.
export function validateFileType(file: { name: string; type: string }, kind: FileKind): string | null {
  const mime = resolveMimeType(file);
  if (allowedTypesFor(kind).includes(mime)) return null;

  const ext = getFileExtension(file.name);
  const name = `"${file.name}"`;

  if (ext === "html" || ext === "htm" || mime === "text/html") {
    return kind === "pdf"
      ? `${name} es una página web (.html), no un PDF. Ábrela en tu navegador, elige Imprimir → "Guardar como PDF" y sube ese PDF.`
      : `${name} es una página web (.html). Sube una captura de pantalla (PNG o JPG) o el PDF del comprobante.`;
  }

  if (ext === "heic" || ext === "heif" || mime === "image/heic" || mime === "image/heif") {
    return kind === "pdf"
      ? `${name} es una foto en formato HEIC, no un PDF. Sube un archivo PDF.`
      : `${name} está en formato HEIC (foto de iPhone) y no es compatible. Toma una captura de pantalla del pago, o conviértela a JPG.`;
  }

  return kind === "pdf"
    ? `${name} no es un PDF. Sube un archivo PDF.`
    : `${name} no es una imagen ni un PDF. Sube una captura de pantalla (PNG, JPG o WEBP) o un PDF.`;
}
