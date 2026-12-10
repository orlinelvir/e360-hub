// Contrato compartido del Redactor de Correos del Centro de Rondas (Reparación
// de Crédito). Lo importan el backend (app/api/credit-repair/emails/**), la
// UI (components/credit-repair/*) y el servicio (lib/services/outbound-email.ts).
// NO tiene dependencias de servidor ni de React — es seguro importarlo desde
// cualquier lado.

export type OutboundEmailStatus = "draft" | "scheduled" | "sent" | "failed" | "canceled";

/** broker = al broker dueño del cliente · client_direct = al cliente final (roster sin broker)
 *  self = el broker es su propio cliente · other = cualquier otro destinatario escrito a mano */
export type OutboundRecipientType = "broker" | "client_direct" | "self" | "other";

export interface OutboundEmailAttachment {
  fileName: string;
  /** Ruta en Firebase Storage: outbound-emails/{uid}/{draftId}/{uuid}-{nombre} */
  storagePath: string;
  contentType: string;
  size: number;
  /** URL firmada de lectura (15 min). Solo la agrega GET /api/credit-repair/emails; nunca se guarda. */
  url?: string | null;
}

/** A qué cliente (si alguno) pertenece el correo — para ligarlo a su historial. */
export interface OutboundCaseRef {
  kind: "admitted" | "roster";
  brokerId?: string;
  clientId?: string;
  rosterClientId?: string;
  clientName: string;
  brokerName?: string;
}

export interface OutboundEmailRecord {
  /** = draftId generado en el cliente (crypto.randomUUID) — también el id del doc. */
  id: string;
  status: OutboundEmailStatus;
  to: string[];
  cc: string[];
  bcc: string[];
  replyTo: string | null;
  recipientFirstName: string;
  recipientType: OutboundRecipientType;
  subject: string;
  /** Texto plano; los párrafos se separan con línea en blanco. */
  bodyText: string;
  /** Firma que se imprime al final (ej. "Fernando Elvir — Emprende 360"). */
  signature: string;
  ctaLabel: string | null;
  ctaUrl: string | null;
  attachments: OutboundEmailAttachment[];
  caseRef: OutboundCaseRef | null;
  /** ISO 8601 UTC. Solo presente cuando status = scheduled (o fue programado). */
  scheduledFor: string | null;
  /** id del correo en Resend (para cancelar / reprogramar / consultar estado). */
  resendEmailId: string | null;
  /** Último evento de Resend: scheduled|sent|delivered|bounced|complained|canceled|failed|... */
  lastEvent: string | null;
  sentAt: string | null;
  error: string | null;
  /** Presente cuando el correo salió como parte de un envío individual a varios destinatarios (id del lote). */
  batchId?: string | null;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

// ── Límites (los valida el cliente Y el servidor) ──────────────────────────
export const MAX_ATTACHMENTS = 5;
export const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;
/** Resend permite 40MB por correo DESPUÉS de base64 (+33%): 25MB crudos ≈ 33MB. */
export const MAX_TOTAL_ATTACHMENT_BYTES = 25 * 1024 * 1024;
export const ALLOWED_ATTACHMENT_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;
/** Resend solo permite programar hasta 30 días hacia adelante. */
export const MAX_SCHEDULE_DAYS = 30;
/** Mínimo de anticipación para programar (menos que esto = enviar ahora). */
export const MIN_SCHEDULE_LEAD_MS = 2 * 60 * 1000;
export const MAX_RECIPIENTS = 10;
export const MAX_SUBJECT_LENGTH = 200;
export const MAX_BODY_LENGTH = 20_000;
/** Envío individual (un correo por destinatario): máximo de destinatarios por lote. */
export const MAX_BATCH_RECIPIENTS = 25;

// ── Contratos de la API (todas autenticadas con Authorization: Bearer <idToken>) ──
//
// POST /api/credit-repair/emails          (permiso edit_cases + cluster credit_repair)
//   body JSON = ComposeEmailRequest → { success: true, email: OutboundEmailRecord }
//   · mode "send"     → envía ahora
//   · mode "schedule" → requiere scheduledFor (ISO, entre now+2min y now+30d)
//   · mode "draft"    → guarda/actualiza borrador (campos mínimos; no envía)
//   Siempre responde JSON, incluso en error: { error: string } con status 4xx/5xx.
//
// GET  /api/credit-repair/emails?status=scheduled|sent|draft|failed|canceled|all&brokerId=&clientId=&rosterClientId=&limit=
//   → { emails: OutboundEmailRecord[] }  (más recientes primero; refresca lastEvent/status
//     de los programados cuya hora ya pasó consultando a Resend)
//
// PATCH /api/credit-repair/emails/{id}
//   body { action: "cancel" }                         → cancela un programado
//   body { action: "reschedule", scheduledFor: ISO }  → cambia la hora de un programado
//   body { action: "send_now" }                       → cancela el programado y lo envía ya
//   → { success: true, email: OutboundEmailRecord }
//
// DELETE /api/credit-repair/emails/{id}              → borra un borrador (y sus adjuntos)
//
// POST /api/credit-repair/emails/preview             (mismo auth)
//   body { subject, bodyText, signature, recipientFirstName, ctaLabel?, ctaUrl? }
//   → { html: string }   (HTML exacto del correo final, para un <iframe srcDoc>)

export interface ComposeEmailRequest {
  mode: "send" | "schedule" | "draft";
  /** UUID generado en el cliente ANTES de subir los adjuntos; se usa como id del doc. */
  draftId: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  /** Si true, el servidor agrega al remitente (el usuario autenticado) en BCC. */
  sendCopyToMe?: boolean;
  recipientFirstName: string;
  recipientType: OutboundRecipientType;
  subject: string;
  bodyText: string;
  signature: string;
  ctaLabel?: string | null;
  ctaUrl?: string | null;
  attachments?: OutboundEmailAttachment[];
  caseRef?: OutboundCaseRef | null;
  scheduledFor?: string | null;
}

// POST /api/credit-repair/emails/batch   (mismo auth que /emails; permiso edit_cases)
//   ENVÍO INDIVIDUAL: un correo SEPARADO por destinatario, cada uno con su propio saludo ("Hola Héctor"),
//   para que nadie vea los correos de los demás. Mismo asunto/cuerpo/firma/CTA/adjuntos para todos;
//   cc/bcc (si hay) se aplican a cada correo. Se crea un OutboundEmailRecord por destinatario con
//   batchId = draftId. Adjuntos: viven en la carpeta del borrador (outbound-emails/{uid}/{draftId}/...);
//   el servidor los COPIA a la carpeta de cada registro (outbound-emails/{uid}/{recordId}/...) para que
//   cada correo sea autónomo (borrar/cancelar uno no afecta a los demás).
//   Idempotente: el id de cada registro es determinista (draftId + correo), así que reintentar el mismo
//   lote no duplica los ya enviados/programados y solo reintenta los fallidos.
//   Responde 200 aunque algunos fallen: revisar results[]. Errores de validación global → 4xx { error }.
export interface BatchRecipient {
  email: string;
  /** Primer nombre para "Hola {firstName}" ("" → "Hola,"). */
  firstName: string;
}

export interface ComposeBatchRequest {
  mode: "send" | "schedule";
  /** Id del borrador/carpeta de adjuntos (también será el batchId). */
  draftId: string;
  recipients: BatchRecipient[];
  cc?: string[];
  bcc?: string[];
  recipientType: OutboundRecipientType;
  subject: string;
  bodyText: string;
  signature: string;
  ctaLabel?: string | null;
  ctaUrl?: string | null;
  attachments?: OutboundEmailAttachment[];
  caseRef?: OutboundCaseRef | null;
  scheduledFor?: string | null;
}

export interface BatchResultItem {
  email: string;
  ok: boolean;
  /** Registro guardado (status sent|scheduled si ok; failed si no). */
  record: OutboundEmailRecord | null;
  /** Mensaje en español listo para mostrar (solo si !ok). */
  error?: string;
}

export interface ComposeBatchResponse {
  /** true solo si TODOS salieron. */
  success: boolean;
  batchId: string;
  sent: number;
  failed: number;
  results: BatchResultItem[];
}

export const EMAIL_ATTACHMENT_STORAGE_PREFIX = "outbound-emails";

export function sanitizeFileName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .slice(-120);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export function isValidEmail(value: string): boolean {
  return EMAIL_RE.test(value.trim());
}
