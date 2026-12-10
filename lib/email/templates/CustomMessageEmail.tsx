import type { ReactNode } from "react";
import { Text, Button, Section } from "@react-email/components";
import EmailLayout from "./EmailLayout";
import {
  parseMarkdownLite,
  markdownLiteToPlainText,
  type BlockNode,
  type InlineNode,
  type ListNode,
} from "@/lib/email/markdown-lite";

export interface CustomMessageEmailProps {
  recipientFirstName: string;
  /** Texto con formato mínimo (**negrita**, *cursiva*, listas, títulos con #). Párrafos separados por línea en blanco; los saltos simples se respetan. */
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

// El cuerpo se convierte a un ÁRBOL de datos (lib/email/markdown-lite.ts) y se
// pinta con elementos de React: React escapa todo el texto, así que nada de lo
// que escribe el staff puede inyectar HTML. Los saltos de línea simples son
// <br /> (más fiable que white-space en Outlook/Gmail).
const BODY_COLOR = "#C4CBD9";

function renderLines(text: string) {
  const lines = text.split(/\r?\n/);
  return lines.map((line, i) => (
    <span key={i}>
      {line}
      {i < lines.length - 1 && <br />}
    </span>
  ));
}

function renderInline(nodes: InlineNode[]): ReactNode[] {
  return nodes.map((node, i) => {
    switch (node.type) {
      case "text":
        return node.text;
      case "br":
        return <br key={i} />;
      case "bold":
        return (
          <strong key={i} style={{ color: "#ffffff", fontWeight: 700 }}>
            {renderInline(node.children)}
          </strong>
        );
      case "italic":
        return <em key={i}>{renderInline(node.children)}</em>;
      case "link":
        return (
          <a key={i} href={node.href} style={{ color: "#00E0F0", textDecoration: "underline" }}>
            {renderInline(node.children)}
          </a>
        );
    }
  });
}

function renderList(list: ListNode, key: number | string, nested = false, isLast = false): ReactNode {
  const Tag = list.ordered ? "ol" : "ul";
  return (
    <Tag
      key={key}
      start={list.ordered && list.start !== 1 ? list.start : undefined}
      style={{
        color: BODY_COLOR,
        fontSize: "14px",
        lineHeight: "23px",
        margin: nested ? "4px 0 4px" : isLast ? "0" : "0 0 14px",
        paddingLeft: "22px",
      }}
    >
      {list.items.map((item, i) => (
        <li key={i} style={{ margin: "0 0 4px" }}>
          {renderInline(item.children)}
          {item.sublists.map((sub, j) => renderList(sub, `${i}-${j}`, true))}
        </li>
      ))}
    </Tag>
  );
}

function renderBlocks(blocks: BlockNode[]): ReactNode {
  return blocks.map((block, idx) => {
    const isLast = idx === blocks.length - 1;
    if (block.type === "heading") {
      return (
        <Text
          key={idx}
          style={{
            color: block.level === 1 ? "#ffffff" : "#00E0F0",
            fontSize: block.level === 1 ? "18px" : block.level === 2 ? "15px" : "14px",
            fontWeight: 800,
            lineHeight: "24px",
            margin: idx === 0 ? "0 0 8px" : "18px 0 8px",
          }}
        >
          {renderInline(block.children)}
        </Text>
      );
    }
    if (block.type === "list") return renderList(block, idx, false, isLast);
    return (
      <Text
        key={idx}
        style={{
          color: BODY_COLOR,
          fontSize: "14px",
          lineHeight: "23px",
          margin: isLast ? "0" : "0 0 14px",
        }}
      >
        {renderInline(block.children)}
      </Text>
    );
  });
}

function renderBody(content: string) {
  const blocks = parseMarkdownLite(content);
  if (blocks.length === 0) return null;
  return renderBlocks(blocks);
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
      previewText={previewText || markdownLiteToPlainText(bodyText).slice(0, 110) || "Mensaje de Emprende 360"}
      eyebrow="Reparación de Crédito"
      audience="client"
      replyable
    >
      <Text style={{ color: "#ffffff", fontSize: "16px", fontWeight: 700, margin: "0 0 16px" }}>
        {firstName ? `Hola ${firstName},` : "Hola,"}
      </Text>

      <Section style={{ margin: "0 0 22px" }}>{renderBody(bodyText)}</Section>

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
