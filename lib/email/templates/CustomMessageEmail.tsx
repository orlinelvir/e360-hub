import { Text, Button, Section } from "@react-email/components";
import EmailLayout from "./EmailLayout";

export interface CustomMessageEmailProps {
  recipientFirstName: string;
  /** Texto plano: párrafos separados por línea en blanco; los saltos simples se respetan. */
  bodyText: string;
  signature?: string;
  ctaLabel?: string | null;
  ctaUrl?: string | null;
  /** Nombres de los archivos adjuntos (solo informativo, se listan al final). */
  attachmentNames?: string[];
  /** Texto de vista previa en la bandeja del destinatario. */
  previewText?: string;
}

/** Solo URLs https válidas (sin espacios ni caracteres de control) pueden ser el botón del correo. */
export function isSafeHttpsUrl(value: string | null | undefined): value is string {
  if (!value) return false;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 2000 || /[\s\u0000-\u001f]/.test(trimmed)) return false;
  try {
    return new URL(trimmed).protocol === "https:";
  } catch {
    return false;
  }
}

// React escapa todo el texto que se le pasa como hijo, así que nada de lo que
// escribe el staff puede inyectar HTML; los saltos de línea simples se
// convierten en <br /> (más fiable que white-space en Outlook/Gmail).
function renderLines(text: string) {
  const lines = text.split(/\r?\n/);
  return lines.map((line, i) => (
    <span key={i}>
      {line}
      {i < lines.length - 1 && <br />}
    </span>
  ));
}

function renderParagraphs(content: string) {
  const paragraphs = content
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (paragraphs.length === 0) return null;

  return paragraphs.map((paragraph, idx) => (
    <Text
      key={idx}
      style={{
        color: "#C4CBD9",
        fontSize: "14px",
        lineHeight: "23px",
        margin: idx === paragraphs.length - 1 ? "0" : "0 0 14px",
      }}
    >
      {renderLines(paragraph)}
    </Text>
  ));
}

export default function CustomMessageEmail({
  recipientFirstName,
  bodyText,
  signature,
  ctaLabel,
  ctaUrl,
  attachmentNames,
  previewText,
}: CustomMessageEmailProps) {
  const firstName = recipientFirstName.trim();
  const showCta = isSafeHttpsUrl(ctaUrl);
  const cleanSignature = (signature || "").trim();
  const names = (attachmentNames || []).filter(Boolean);

  return (
    <EmailLayout
      previewText={previewText || bodyText.replace(/\s+/g, " ").trim().slice(0, 110) || "Mensaje de Emprende 360"}
      eyebrow="Reparación de Crédito"
      audience="client"
      replyable
    >
      <Text style={{ color: "#ffffff", fontSize: "16px", fontWeight: 700, margin: "0 0 16px" }}>
        {firstName ? `Hola ${firstName},` : "Hola,"}
      </Text>

      <Section style={{ margin: "0 0 22px" }}>{renderParagraphs(bodyText)}</Section>

      {showCta && (
        <Section style={{ margin: "0 0 22px" }}>
          <Button
            href={ctaUrl.trim()}
            style={{
              backgroundColor: "#00E0F0",
              color: "#031019",
              fontSize: "13px",
              fontWeight: 800,
              padding: "12px 22px",
              borderRadius: "12px",
              textDecoration: "none",
            }}
          >
            {(ctaLabel || "").trim() || "Abrir enlace"}
          </Button>
        </Section>
      )}

      {names.length > 0 && (
        <Section
          style={{
            backgroundColor: "#05101F",
            border: "1px solid #1B2C45",
            borderRadius: "14px",
            padding: "12px 20px",
            margin: "0 0 22px",
          }}
        >
          <Text style={{ color: "#00E0F0", fontSize: "11px", fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.05em", margin: "0 0 6px" }}>
            Archivos adjuntos
          </Text>
          {names.map((name, i) => (
            <Text key={i} style={{ color: "#C4CBD9", fontSize: "13px", lineHeight: "20px", margin: 0 }}>
              {name}
            </Text>
          ))}
        </Section>
      )}

      {cleanSignature && (
        <Text style={{ color: "#8A94A6", fontSize: "13px", lineHeight: "20px", margin: 0 }}>{renderLines(cleanSignature)}</Text>
      )}
    </EmailLayout>
  );
}
