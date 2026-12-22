// Exportación del directorio de brokers a CSV. Lógica pura (sin React ni DOM):
// la pantalla solo arma el Blob y dispara la descarga.

import type { BrokerDirectoryEntry } from "./broker-directory-types";
import { CREDIT_FLAG_LABEL, CREDIT_STATE_LABEL, deriveBrokerCreditState } from "./broker-credit-state";

// Un teléfono como "+1 (555) 123-4567" empieza con "+" y es dato legítimo; cualquier
// otra celda que empiece con = + - @ (o tab/retorno) la interpretaría Excel como fórmula.
const PHONE_LIKE_RE = /^[+-]?[\d\s().-]+$/;

/** Una celda de CSV: neutraliza fórmulas (el nombre lo escribe el propio broker) y escapa comillas/saltos. */
export function csvCell(value: string | number | null | undefined): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=@\t\r]/.test(text) || (/^[+-]/.test(text) && !PHONE_LIKE_RE.test(text))) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

const HEADERS = [
  "Nombre",
  "Correo",
  "Teléfono",
  "Nivel",
  "Tipo",
  "Clientes de crédito en el Hub",
  "Marca manual",
  "Estado de Reparación de Crédito",
  "Último correo enviado",
  "Correos enviados",
  "Fecha de alta",
  "UID"
] as const;

/** CSV con BOM UTF-8 (Excel respeta los acentos) y saltos CRLF. */
export function buildBrokersCsv(brokers: BrokerDirectoryEntry[]): string {
  const rows = brokers.map((b) =>
    [
      b.name,
      b.email,
      b.phone,
      b.tier,
      b.role === "broker" ? "Broker" : "Equipo",
      b.creditRepairClients,
      b.creditRepairFlag ? CREDIT_FLAG_LABEL[b.creditRepairFlag] : "",
      CREDIT_STATE_LABEL[deriveBrokerCreditState(b)],
      b.lastEmailedAt ?? "",
      b.emailsSent,
      b.createdAt ?? "",
      b.uid
    ]
      .map(csvCell)
      .join(",")
  );
  return "\uFEFF" + [HEADERS.map(csvCell).join(","), ...rows].join("\r\n") + "\r\n";
}

export function brokersCsvFilename(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `brokers-reparacion-de-credito-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.csv`;
}
