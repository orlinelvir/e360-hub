import { createHash } from "crypto";
import { NextResponse } from "next/server";
import { adminDb, adminStorage, verifyAuthToken } from "@/lib/firebase-admin";
import { resolveUserRole, hasPermission, getRoleDefinition } from "@/lib/roles";
import { getResendClient } from "@/lib/email/client";
import { sendCustomEmail } from "@/lib/email/send";
import { isSafeHttpsUrl } from "@/lib/email/templates/CustomMessageEmail";
import {
  ALLOWED_ATTACHMENT_TYPES,
  EMAIL_ATTACHMENT_STORAGE_PREFIX,
  MAX_ATTACHMENTS,
  MAX_ATTACHMENT_BYTES,
  MAX_BATCH_RECIPIENTS,
  MAX_BODY_LENGTH,
  MAX_RECIPIENTS,
  MAX_SCHEDULE_DAYS,
  MAX_SUBJECT_LENGTH,
  MAX_TOTAL_ATTACHMENT_BYTES,
  MIN_SCHEDULE_LEAD_MS,
  isValidEmail,
  type BatchRecipient,
  type OutboundCaseRef,
  type OutboundEmailAttachment,
  type OutboundEmailRecord,
  type OutboundEmailStatus,
  type OutboundRecipientType,
} from "@/lib/credit-repair/email-types";

// Backend del Redactor de Correos del Centro de Rondas. Colección raíz
// outboundEmails/{id} (id = draftId del cliente), solo Admin SDK.

export const OUTBOUND_EMAILS_COLLECTION = "outboundEmails";
export const SIGNED_URL_EXPIRY_MS = 15 * 60 * 1000;

const MAX_SIGNATURE_LENGTH = 1000;
const MAX_CTA_LABEL_LENGTH = 60;
const MAX_CTA_URL_LENGTH = 2000;
const MAX_FIRST_NAME_LENGTH = 80;
const MAX_BATCH_FIRST_NAME_LENGTH = 60;
const MAX_EMAIL_LENGTH = 254;
const MAX_FILE_NAME_LENGTH = 200;
// Un poco menos de 30 días: el reloj de Resend corre unos segundos después del
// nuestro y rechazaría una hora que justo esté en el límite.
const SCHEDULE_SAFETY_MS = 60 * 1000;
const DRAFT_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

/** Error de validación de entrada → las rutas lo convierten en HTTP 400 con este mensaje. */
export class EmailValidationError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "EmailValidationError";
    this.status = status;
  }
}

// ── Acceso a Firestore ─────────────────────────────────────────────────────

export function outboundEmailsCollection(): FirebaseFirestore.CollectionReference {
  if (!adminDb) throw new Error("Servidor no configurado");
  return adminDb.collection(OUTBOUND_EMAILS_COLLECTION);
}

export async function getOutboundEmail(id: string): Promise<OutboundEmailRecord | null> {
  const snap = await outboundEmailsCollection().doc(id).get();
  return snap.exists ? ({ ...(snap.data() as OutboundEmailRecord), id: snap.id }) : null;
}

/** Guarda (reemplaza) el registro completo. Firestore no admite `undefined`, se eliminan. */
export async function saveOutboundEmail(record: OutboundEmailRecord): Promise<void> {
  const clean = JSON.parse(JSON.stringify(record)) as OutboundEmailRecord;
  await outboundEmailsCollection().doc(record.id).set(clean);
}

export async function updateOutboundEmail(id: string, patch: Partial<OutboundEmailRecord>): Promise<void> {
  const clean = JSON.parse(JSON.stringify({ ...patch, updatedAt: new Date().toISOString() }));
  await outboundEmailsCollection().doc(id).update(clean);
}

export async function deleteOutboundEmail(id: string): Promise<void> {
  await outboundEmailsCollection().doc(id).delete();
}

export interface ListOutboundEmailsOptions {
  /** Máximo a devolver (tope 200). */
  limit?: number;
  status?: OutboundEmailStatus | "all";
  brokerId?: string;
  clientId?: string;
  rosterClientId?: string;
  /** Los borradores son personales: solo se incluyen los de este uid (o todos si es undefined). */
  draftsOnlyForUid?: string;
}

/**
 * Más recientes primero. Sin índice compuesto: se ordena por createdAt en
 * Firestore y los filtros se aplican en memoria (por eso con filtros se lee
 * una ventana mayor antes de recortar).
 */
export async function listOutboundEmails(opts: ListOutboundEmailsOptions = {}): Promise<OutboundEmailRecord[]> {
  const limit = Math.min(Math.max(Math.floor(opts.limit || 100), 1), 200);
  const hasFilter = Boolean((opts.status && opts.status !== "all") || opts.brokerId || opts.clientId || opts.rosterClientId);
  const fetchSize = hasFilter ? 500 : Math.min(limit + 50, 250);

  const snap = await outboundEmailsCollection().orderBy("createdAt", "desc").limit(fetchSize).get();
  const out: OutboundEmailRecord[] = [];
  for (const doc of snap.docs) {
    const rec = { ...(doc.data() as OutboundEmailRecord), id: doc.id };
    if (opts.status && opts.status !== "all" && rec.status !== opts.status) continue;
    if (opts.brokerId && rec.caseRef?.brokerId !== opts.brokerId) continue;
    if (opts.clientId && rec.caseRef?.clientId !== opts.clientId) continue;
    if (opts.rosterClientId && rec.caseRef?.rosterClientId !== opts.rosterClientId) continue;
    if (rec.status === "draft" && opts.draftsOnlyForUid && rec.createdBy !== opts.draftsOnlyForUid) continue;
    out.push(rec);
    if (out.length >= limit) break;
  }
  return out;
}

// ── Autorización ───────────────────────────────────────────────────────────

export interface EmailActor {
  uid: string;
  email: string | null;
  role: string;
}

/** Misma intención que authorize() de /api/credit-repair/round-reports: token → rol → permiso → vertical. */
export async function authorizeEmailRequest(
  request: Request,
  permission: "edit_cases" | "view_cases"
): Promise<{ ok: true; actor: EmailActor } | { ok: false; response: NextResponse }> {
  const user = await verifyAuthToken(request);
  if (!user) return { ok: false, response: NextResponse.json({ error: "No autorizado" }, { status: 401 }) };
  if (!adminDb) return { ok: false, response: NextResponse.json({ error: "Servidor no configurado" }, { status: 500 }) };

  const role = await resolveUserRole(adminDb, user.uid, user.email);
  if (!hasPermission(role, permission)) {
    const msg = permission === "edit_cases" ? "Acceso restringido. Se requiere permiso para editar casos." : "Acceso restringido. Se requiere permiso para ver casos.";
    return { ok: false, response: NextResponse.json({ error: msg }, { status: 403 }) };
  }
  if (role !== "admin") {
    const allowedClusters = getRoleDefinition(role)?.allowedClusters ?? [];
    if (!allowedClusters.includes("credit_repair")) {
      return { ok: false, response: NextResponse.json({ error: "Acceso restringido. Esta herramienta es solo para Reparación de Crédito." }, { status: 403 }) };
    }
  }
  return { ok: true, actor: { uid: user.uid, email: user.email ? String(user.email).trim().toLowerCase() : null, role } };
}

export async function getActorName(actor: EmailActor): Promise<string> {
  try {
    if (adminDb) {
      const snap = await adminDb.collection("brokers").doc(actor.uid).get();
      const data = snap.data();
      const name = data?.displayName || data?.name;
      if (name) return String(name);
    }
  } catch (err) {
    console.error("No se pudo leer el nombre del remitente:", err);
  }
  return actor.email || "Staff";
}

// ── Validación de entrada ──────────────────────────────────────────────────

const CTRL_RE = /[\u0000-\u001f\u007f]/;
const EMAIL_UNSAFE_RE = /[<>,;"'()\\[\]\u0000-\u001f\u007f]/;

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Texto de una sola línea para cabeceras/nombres: rechaza CR/LF y caracteres de control (inyección de cabeceras). */
function singleLine(value: unknown, label: string, maxLen: number): string {
  const s = asString(value).trim();
  if (CTRL_RE.test(s)) throw new EmailValidationError(`${label} no puede tener saltos de línea ni caracteres especiales.`);
  if (s.length > maxLen) throw new EmailValidationError(`${label} no puede superar ${maxLen} caracteres.`);
  return s;
}

function normalizeEmailList(value: unknown, label: string, strict: boolean, max: number = MAX_RECIPIENTS): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new EmailValidationError(`${label} no es válido.`);
  const raw = value.map((v) => asString(v).trim()).filter(Boolean);
  if (raw.length > max) throw new EmailValidationError(`${label}: máximo ${max} destinatarios.`);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const email of raw) {
    if (CTRL_RE.test(email)) throw new EmailValidationError(`${label}: una dirección contiene caracteres no permitidos.`);
    if (email.length > MAX_EMAIL_LENGTH) throw new EmailValidationError(`${label}: una dirección es demasiado larga.`);
    if (strict && (!isValidEmail(email) || EMAIL_UNSAFE_RE.test(email))) {
      throw new EmailValidationError(`${label}: "${email}" no es un correo válido.`);
    }
    const key = email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(email);
  }
  return out;
}

function normalizeCaseRef(value: unknown): OutboundCaseRef | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (v.kind !== "admitted" && v.kind !== "roster") return null;
  const id = (x: unknown) => {
    const s = asString(x).trim();
    return s && s.length <= 200 && !s.includes("/") ? s : undefined;
  };
  const ref: OutboundCaseRef = {
    kind: v.kind,
    clientName: asString(v.clientName).trim().replace(CTRL_RE, " ").slice(0, 200),
  };
  const brokerId = id(v.brokerId);
  const clientId = id(v.clientId);
  const rosterClientId = id(v.rosterClientId);
  const brokerName = asString(v.brokerName).trim().replace(CTRL_RE, " ").slice(0, 200);
  if (brokerId) ref.brokerId = brokerId;
  if (clientId) ref.clientId = clientId;
  if (rosterClientId) ref.rosterClientId = rosterClientId;
  if (brokerName) ref.brokerName = brokerName;
  return ref;
}

function storagePrefixFor(uid: string, draftId: string): string {
  return `${EMAIL_ATTACHMENT_STORAGE_PREFIX}/${uid}/${draftId}/`;
}

/** La ruta debe ser outbound-emails/{uid}/{draftId}/{archivo} — sin segmentos '.'/'..', sin subcarpetas. */
function isOwnedStoragePath(path: string, uid: string, draftId: string): boolean {
  const prefix = storagePrefixFor(uid, draftId);
  if (!path.startsWith(prefix) || path.includes("\\") || CTRL_RE.test(path)) return false;
  const rest = path.slice(prefix.length);
  // Un nombre como "Reporte..pdf" es legítimo; solo se rechazan segmentos de navegación.
  return rest.length > 0 && rest !== "." && rest !== ".." && !rest.includes("/");
}

function cleanFileName(name: string): string {
  // Sin ruta, sin caracteres de control; el nombre es solo informativo para el destinatario.
  return name.replace(CTRL_RE, "").replace(/[\\/]+/g, "_").trim().slice(-MAX_FILE_NAME_LENGTH);
}

function normalizeAttachments(value: unknown, uid: string, draftId: string): OutboundEmailAttachment[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new EmailValidationError("La lista de adjuntos no es válida.");
  if (value.length > MAX_ATTACHMENTS) throw new EmailValidationError(`Máximo ${MAX_ATTACHMENTS} adjuntos por correo.`);
  const seen = new Set<string>();
  const out: OutboundEmailAttachment[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") throw new EmailValidationError("Un adjunto no es válido.");
    const a = item as Record<string, unknown>;
    const storagePath = asString(a.storagePath);
    if (!isOwnedStoragePath(storagePath, uid, draftId)) {
      throw new EmailValidationError("Uno de los adjuntos no es válido. Vuelve a subirlo e inténtalo de nuevo.");
    }
    if (seen.has(storagePath)) continue;
    seen.add(storagePath);
    const fileName = cleanFileName(asString(a.fileName)) || "adjunto";
    out.push({
      fileName,
      storagePath,
      contentType: asString(a.contentType),
      size: Number.isFinite(Number(a.size)) ? Number(a.size) : 0,
    });
  }
  return out;
}

export function validateScheduledFor(value: unknown, now = Date.now()): string {
  const raw = asString(value).trim();
  if (!raw || !/^\d{4}-\d{2}-\d{2}T/.test(raw)) throw new EmailValidationError("Elige una fecha y hora válidas para programar el correo.");
  const ts = Date.parse(raw);
  if (Number.isNaN(ts)) throw new EmailValidationError("Elige una fecha y hora válidas para programar el correo.");
  if (ts < now + MIN_SCHEDULE_LEAD_MS) {
    throw new EmailValidationError("La hora programada debe ser al menos 2 minutos en el futuro. Si quieres enviarlo ya, usa «Enviar ahora».");
  }
  if (ts > now + MAX_SCHEDULE_DAYS * 24 * 60 * 60 * 1000 - SCHEDULE_SAFETY_MS) {
    throw new EmailValidationError(`Solo se puede programar hasta ${MAX_SCHEDULE_DAYS} días hacia adelante.`);
  }
  return new Date(ts).toISOString();
}

export function validateDraftId(value: unknown): string {
  const id = asString(value).trim();
  if (!DRAFT_ID_RE.test(id)) throw new EmailValidationError("Identificador de correo no válido.");
  return id;
}

/** Campos de contenido compartidos por el envío individual y el batch (mismo orden de validación de siempre). */
function normalizeMessageContent(b: Record<string, unknown>, strict: boolean) {
  const subject = singleLine(b.subject, "El asunto", MAX_SUBJECT_LENGTH);
  const recipientFirstName = singleLine(b.recipientFirstName, "El nombre del destinatario", MAX_FIRST_NAME_LENGTH);
  const bodyText = asString(b.bodyText).replace(/\u0000/g, "").trim();
  if (bodyText.length > MAX_BODY_LENGTH) throw new EmailValidationError(`El mensaje no puede superar ${MAX_BODY_LENGTH} caracteres.`);
  const signature = asString(b.signature).replace(/\u0000/g, "").trim();
  if (signature.length > MAX_SIGNATURE_LENGTH) throw new EmailValidationError(`La firma no puede superar ${MAX_SIGNATURE_LENGTH} caracteres.`);

  if (strict) {
    if (!subject) throw new EmailValidationError("Escribe el asunto del correo.");
    if (!bodyText) throw new EmailValidationError("Escribe el mensaje del correo.");
    if (/\[(?:suspicious link removed|link removed|enlace(?: sospechoso)? eliminado|link eliminado|url removed)\]/i.test(bodyText)) {
      throw new EmailValidationError("El mensaje todavía dice “[suspicious link removed]” (Gemini borró un enlace). Pega el enlace real o usa un botón.");
    }
  }

  let ctaUrl: string | null = asString(b.ctaUrl).trim() || null;
  let ctaLabel: string | null = singleLine(b.ctaLabel, "El texto del botón", MAX_CTA_LABEL_LENGTH) || null;
  if (ctaUrl) {
    if (ctaUrl.length > MAX_CTA_URL_LENGTH) throw new EmailValidationError("El enlace del botón es demasiado largo.");
    if (strict && !isSafeHttpsUrl(ctaUrl)) throw new EmailValidationError("El enlace del botón debe ser una dirección válida que empiece con https://");
  } else {
    ctaLabel = null;
  }
  if (!ctaUrl) ctaUrl = null;

  return { subject, recipientFirstName, bodyText, signature, ctaLabel, ctaUrl };
}

function normalizeRecipientType(value: unknown): OutboundRecipientType {
  return value === "broker" || value === "client_direct" || value === "self" ? value : "other";
}

export interface NormalizedCompose {
  mode: "send" | "schedule" | "draft";
  draftId: string;
  to: string[];
  cc: string[];
  bcc: string[];
  replyTo: string | null;
  recipientFirstName: string;
  recipientType: OutboundRecipientType;
  subject: string;
  bodyText: string;
  signature: string;
  ctaLabel: string | null;
  ctaUrl: string | null;
  attachments: OutboundEmailAttachment[];
  caseRef: OutboundCaseRef | null;
  scheduledFor: string | null;
}

/** Valida y normaliza el cuerpo de POST /api/credit-repair/emails. Lanza EmailValidationError. */
export function normalizeComposeRequest(body: unknown, actor: EmailActor): NormalizedCompose {
  if (!body || typeof body !== "object") throw new EmailValidationError("Solicitud no válida.");
  const b = body as Record<string, unknown>;

  const mode = b.mode;
  if (mode !== "send" && mode !== "schedule" && mode !== "draft") throw new EmailValidationError("Modo de envío no válido.");
  const strict = mode !== "draft";
  const draftId = validateDraftId(b.draftId);

  // Un borrador puede guardar hasta MAX_BATCH_RECIPIENTS en Para (el redactor los enviaría por separado);
  // enviar/programar un solo correo compartido sigue limitado a MAX_RECIPIENTS.
  const to = normalizeEmailList(b.to, "Para", strict, strict ? MAX_RECIPIENTS : MAX_BATCH_RECIPIENTS);
  let cc = normalizeEmailList(b.cc, "CC", strict);
  let bcc = normalizeEmailList(b.bcc, "CCO", strict);
  if (strict && to.length === 0) throw new EmailValidationError("Agrega al menos un destinatario.");

  // Sin repetidos entre listas (el principal manda).
  const toKeys = new Set(to.map((e) => e.toLowerCase()));
  cc = cc.filter((e) => !toKeys.has(e.toLowerCase()));
  const ccKeys = new Set(cc.map((e) => e.toLowerCase()));
  bcc = bcc.filter((e) => !toKeys.has(e.toLowerCase()) && !ccKeys.has(e.toLowerCase()));
  if (b.sendCopyToMe === true && actor.email) {
    const mine = actor.email.toLowerCase();
    if (![...toKeys, ...ccKeys, ...bcc.map((e) => e.toLowerCase())].includes(mine)) bcc.push(actor.email);
  }

  let replyTo: string | null = null;
  const replyToList = Array.isArray(b.replyTo) ? b.replyTo : b.replyTo ? [b.replyTo] : [];
  if (replyToList.length > 0) {
    replyTo = normalizeEmailList(replyToList, "Responder a", true)[0] || null;
  }
  if (!replyTo && actor.email) replyTo = actor.email;

  const { subject, recipientFirstName, bodyText, signature, ctaLabel, ctaUrl } = normalizeMessageContent(b, strict);
  const recipientType = normalizeRecipientType(b.recipientType);

  const attachments = normalizeAttachments(b.attachments, actor.uid, draftId);
  const caseRef = normalizeCaseRef(b.caseRef);

  let scheduledFor: string | null = null;
  if (mode === "schedule") scheduledFor = validateScheduledFor(b.scheduledFor);

  return {
    mode, draftId, to, cc, bcc, replyTo, recipientFirstName, recipientType, subject, bodyText, signature,
    ctaLabel, ctaUrl, attachments, caseRef, scheduledFor,
  };
}

// ── Envío individual a varios destinatarios (batch) ────────────────────────

export interface NormalizedBatch {
  mode: "send" | "schedule";
  draftId: string;
  /** Únicos (sin distinguir mayúsculas), con el correo en minúsculas. */
  recipients: BatchRecipient[];
  /** Se aplican a cada correo. Nunca incluyen a un destinatario del lote (se descartan al normalizar). */
  cc: string[];
  bcc: string[];
  replyTo: string | null;
  recipientType: OutboundRecipientType;
  subject: string;
  bodyText: string;
  signature: string;
  ctaLabel: string | null;
  ctaUrl: string | null;
  attachments: OutboundEmailAttachment[];
  caseRef: OutboundCaseRef | null;
  scheduledFor: string | null;
}

/**
 * Valida y normaliza el cuerpo de POST /api/credit-repair/emails/batch. Lanza EmailValidationError.
 * Decisión: si un destinatario también aparece en CC/CCO, NO se rechaza; se descarta de CC/CCO en TODOS los
 * correos (ya recibe el suyo en "Para"), para que su dirección nunca sea visible para los demás ni reciba copias ajenas.
 */
export function normalizeBatchRequest(body: unknown, actor: EmailActor): NormalizedBatch {
  if (!body || typeof body !== "object") throw new EmailValidationError("Solicitud no válida.");
  const b = body as Record<string, unknown>;

  const mode = b.mode;
  if (mode !== "send" && mode !== "schedule") throw new EmailValidationError("Modo de envío no válido.");
  const draftId = validateDraftId(b.draftId);

  if (!Array.isArray(b.recipients)) throw new EmailValidationError("Agrega al menos un destinatario.");
  if (b.recipients.length > MAX_BATCH_RECIPIENTS * 4) throw new EmailValidationError(`Máximo ${MAX_BATCH_RECIPIENTS} destinatarios por envío individual.`);
  const seen = new Set<string>();
  const recipients: BatchRecipient[] = [];
  for (const item of b.recipients) {
    if (!item || typeof item !== "object") throw new EmailValidationError("Un destinatario no es válido.");
    const r = item as Record<string, unknown>;
    const rawEmail = asString(r.email).trim();
    if (!rawEmail) throw new EmailValidationError("Un destinatario no tiene correo.");
    const email = normalizeEmailList([rawEmail], "Destinatario", true)[0].toLowerCase();
    const firstName = singleLine(r.firstName, "El nombre del destinatario", MAX_BATCH_FIRST_NAME_LENGTH);
    if (seen.has(email)) continue;
    seen.add(email);
    recipients.push({ email, firstName });
  }
  if (recipients.length === 0) throw new EmailValidationError("Agrega al menos un destinatario.");
  if (recipients.length > MAX_BATCH_RECIPIENTS) {
    throw new EmailValidationError(`Máximo ${MAX_BATCH_RECIPIENTS} destinatarios por envío individual.`);
  }

  const recipientKeys = new Set(recipients.map((r) => r.email));
  const cc = normalizeEmailList(b.cc, "CC", true).filter((e) => !recipientKeys.has(e.toLowerCase()));
  const bccRaw = normalizeEmailList(b.bcc, "CCO", true).filter((e) => !recipientKeys.has(e.toLowerCase()));
  // Sin repetidos entre CC y CCO (CC manda), igual que en el envío normal.
  const ccKeys = new Set(cc.map((e) => e.toLowerCase()));
  const bcc = bccRaw.filter((e) => !ccKeys.has(e.toLowerCase()));

  // Responder a: el remitente (igual que el envío normal), para que las respuestas lleguen al staff.
  const replyTo = actor.email || null;

  // recipientFirstName no existe en el batch (cada destinatario trae el suyo): se ignora aquí.
  const { subject, bodyText, signature, ctaLabel, ctaUrl } = normalizeMessageContent({ ...b, recipientFirstName: "" }, true);
  const recipientType = normalizeRecipientType(b.recipientType);
  const attachments = normalizeAttachments(b.attachments, actor.uid, draftId);
  const caseRef = normalizeCaseRef(b.caseRef);
  const scheduledFor = mode === "schedule" ? validateScheduledFor(b.scheduledFor) : null;

  return { mode, draftId, recipients, cc, bcc, replyTo, recipientType, subject, bodyText, signature, ctaLabel, ctaUrl, attachments, caseRef, scheduledFor };
}

/**
 * Id determinista del registro de un destinatario: {draftId}-{12 hex de sha256(correo en minúsculas)}.
 * Cabe en 64 caracteres y cumple DRAFT_ID_RE; si el draftId es muy largo se recorta (el hash incluye
 * entonces el draftId completo para no mezclar lotes distintos).
 */
export function batchRecordId(draftId: string, email: string): string {
  const e = email.trim().toLowerCase();
  const long = draftId.length > 51;
  const hash = createHash("sha256").update(long ? `${draftId}\u0001${e}` : e).digest("hex").slice(0, 12);
  return `${long ? draftId.slice(0, 51) : draftId}-${hash}`;
}

// ── Adjuntos (Storage) ─────────────────────────────────────────────────────

export interface LoadedAttachments {
  /** Metadatos verificados (tamaño y tipo reales leídos de Storage). */
  records: OutboundEmailAttachment[];
  buffers: { filename: string; content: Buffer; contentType: string }[];
}

/**
 * Lee de Storage cada adjunto (Admin SDK) y vuelve a validar tamaño real, tipo
 * y — para PDFs — la firma '%PDF-'. `ownerUid`/`draftId` fijan la carpeta
 * permitida, así nadie puede adjuntar archivos de otro usuario.
 */
export async function loadAttachments(
  attachments: OutboundEmailAttachment[],
  ownerUid: string,
  draftId: string
): Promise<LoadedAttachments> {
  if (attachments.length === 0) return { records: [], buffers: [] };
  if (attachments.length > MAX_ATTACHMENTS) throw new EmailValidationError(`Máximo ${MAX_ATTACHMENTS} adjuntos por correo.`);
  if (!adminStorage) throw new EmailValidationError("El almacenamiento de archivos no está disponible en el servidor.", 500);
  const bucket = adminStorage.bucket();

  const records: OutboundEmailAttachment[] = [];
  const buffers: LoadedAttachments["buffers"] = [];
  let total = 0;

  for (const att of attachments) {
    if (!isOwnedStoragePath(att.storagePath, ownerUid, draftId)) {
      throw new EmailValidationError("Uno de los adjuntos no es válido. Vuelve a subirlo e inténtalo de nuevo.");
    }
    const file = bucket.file(att.storagePath);
    let size: number;
    let contentType: string;
    try {
      const [meta] = await file.getMetadata();
      size = Number(meta.size);
      contentType = String(meta.contentType || "").toLowerCase();
    } catch {
      throw new EmailValidationError(`No se encontró el archivo "${att.fileName}". Vuelve a adjuntarlo.`);
    }
    if (!Number.isFinite(size) || size <= 0) throw new EmailValidationError(`El archivo "${att.fileName}" está vacío.`);
    if (size > MAX_ATTACHMENT_BYTES) {
      throw new EmailValidationError(`El archivo "${att.fileName}" supera el máximo de ${MAX_ATTACHMENT_BYTES / 1024 / 1024}MB.`);
    }
    if (!(ALLOWED_ATTACHMENT_TYPES as readonly string[]).includes(contentType)) {
      throw new EmailValidationError(`El archivo "${att.fileName}" debe ser un PDF o una imagen (JPG, PNG o WEBP).`);
    }
    total += size;
    if (total > MAX_TOTAL_ATTACHMENT_BYTES) {
      throw new EmailValidationError(`Los adjuntos suman más de ${MAX_TOTAL_ATTACHMENT_BYTES / 1024 / 1024}MB en total. Quita alguno o comprímelo.`);
    }

    const [content] = await file.download();
    if (contentType === "application/pdf" && content.subarray(0, 5).toString("latin1") !== "%PDF-") {
      throw new EmailValidationError(`El archivo "${att.fileName}" no es un PDF válido.`);
    }
    records.push({ fileName: att.fileName, storagePath: att.storagePath, contentType, size: content.length });
    buffers.push({ filename: att.fileName, content, contentType });
  }
  return { records, buffers };
}

/** URL firmada de lectura (15 min) por adjunto; nunca se guarda en Firestore. */
export async function withSignedAttachmentUrls(record: OutboundEmailRecord): Promise<OutboundEmailRecord> {
  const storage = adminStorage;
  if (!storage || record.attachments.length === 0) {
    return { ...record, attachments: record.attachments.map((a) => ({ ...a, url: null })) };
  }
  const attachments = await Promise.all(
    record.attachments.map(async (a) => {
      try {
        const [url] = await storage.bucket().file(a.storagePath).getSignedUrl({ action: "read", expires: Date.now() + SIGNED_URL_EXPIRY_MS });
        return { ...a, url };
      } catch (err) {
        console.error(`No se pudo generar URL firmada para ${a.storagePath}:`, err);
        return { ...a, url: null };
      }
    })
  );
  return { ...record, attachments };
}

/** Borrado best-effort de los archivos de un correo (solo dentro de su carpeta). */
export async function deleteAttachmentFiles(record: OutboundEmailRecord): Promise<void> {
  if (!adminStorage) return;
  const bucket = adminStorage.bucket();
  await Promise.all(
    record.attachments.map(async (a) => {
      if (!isOwnedStoragePath(a.storagePath, record.createdBy, record.id)) return;
      try {
        await bucket.file(a.storagePath).delete({ ignoreNotFound: true });
      } catch (err) {
        console.error(`No se pudo borrar el adjunto ${a.storagePath}:`, err);
      }
    })
  );
}

/**
 * Borra los archivos de la carpeta del borrador que el correo ya NO referencia
 * (adjuntos quitados con la papelera, subidas abandonadas, etc.). Las reglas de
 * Storage no dejan borrar desde el navegador, así que la limpieza vive aquí.
 * Con keep=[] borra toda la carpeta. Best-effort: nunca lanza.
 */
export async function pruneDraftFolder(uid: string, draftId: string, keep: string[] = []): Promise<void> {
  if (!adminStorage) return;
  try {
    const prefix = `${EMAIL_ATTACHMENT_STORAGE_PREFIX}/${uid}/${draftId}/`;
    const [files] = await adminStorage.bucket().getFiles({ prefix });
    const keepSet = new Set(keep);
    await Promise.all(
      files
        .filter((f) => !keepSet.has(f.name))
        .map((f) => f.delete({ ignoreNotFound: true }).catch((err) => console.error(`No se pudo limpiar ${f.name}:`, err)))
    );
  } catch (err) {
    console.error("No se pudo limpiar la carpeta de adjuntos del correo:", err);
  }
}

/**
 * Copia (en Storage, sin descargar) los adjuntos verificados de la carpeta del borrador a la carpeta
 * propia del registro (outbound-emails/{uid}/{recordId}/{mismo nombre}). Así cada correo del batch es
 * autónomo: cancelarlo o borrarlo solo toca su carpeta. Idempotente (omite los que ya existen).
 * Lanza si alguna copia falla.
 */
export async function copyAttachmentsToRecordFolder(
  attachments: OutboundEmailAttachment[],
  uid: string,
  draftId: string,
  recordId: string
): Promise<OutboundEmailAttachment[]> {
  if (attachments.length === 0) return [];
  if (!adminStorage) throw new Error("Storage no disponible");
  const bucket = adminStorage.bucket();
  const srcPrefix = storagePrefixFor(uid, draftId);
  const destPrefix = storagePrefixFor(uid, recordId);
  return Promise.all(
    attachments.map(async (a) => {
      if (!isOwnedStoragePath(a.storagePath, uid, draftId)) throw new Error("Ruta de adjunto no permitida");
      const dest = destPrefix + a.storagePath.slice(srcPrefix.length);
      const destFile = bucket.file(dest);
      const [exists] = await destFile.exists();
      if (!exists) await bucket.file(a.storagePath).copy(destFile);
      return { fileName: a.fileName, storagePath: dest, contentType: a.contentType, size: a.size };
    })
  );
}

// ── Envío vía Resend ───────────────────────────────────────────────────────

export interface DeliveryContext {
  scheduled: boolean;
  hasAttachments: boolean;
}

/** Traduce un error de Resend a un mensaje claro para el staff + el status HTTP que corresponde. */
export function friendlyResendError(errorName: string | undefined, ctx: DeliveryContext): { status: number; message: string } {
  const name = (errorName || "").toLowerCase();
  if (name.includes("concurrent_idempotent")) {
    return { status: 409, message: "Este correo ya se está enviando. Espera unos segundos y revisa la Bandeja de salida." };
  }
  if (name.includes("invalid_idempotent")) {
    return { status: 409, message: "Este correo ya fue procesado. Revisa la Bandeja de salida antes de volver a intentarlo." };
  }
  if (name.includes("api_key")) {
    return { status: 502, message: "El servicio de correo no está configurado correctamente. Avisa a soporte." };
  }
  if (name.includes("rate_limit")) {
    return { status: 502, message: "Se están enviando demasiados correos a la vez. Espera un momento e inténtalo de nuevo." };
  }
  let message = ctx.scheduled
    ? "No se pudo programar el correo."
    : "No se pudo enviar el correo.";
  if (ctx.scheduled && ctx.hasAttachments) {
    message += " Es posible que los correos programados no admitan adjuntos; prueba enviándolo ahora o programándolo sin adjuntos.";
  } else {
    message += " Revisa los destinatarios y los adjuntos, e inténtalo de nuevo en un momento.";
  }
  return { status: 502, message };
}

export interface DeliveryInput {
  record: Pick<OutboundEmailRecord, "to" | "cc" | "bcc" | "replyTo" | "subject" | "recipientFirstName" | "bodyText" | "signature" | "ctaLabel" | "ctaUrl">;
  buffers: LoadedAttachments["buffers"];
  scheduledAt?: string;
  idempotencyKey: string;
}

export type DeliveryResult =
  | { ok: true; resendEmailId: string | null }
  | { ok: false; status: number; message: string; detail: string };

export async function deliverViaResend(input: DeliveryInput): Promise<DeliveryResult> {
  const r = input.record;
  const result = await sendCustomEmail({
    to: r.to,
    cc: r.cc,
    bcc: r.bcc,
    replyTo: r.replyTo || undefined,
    subject: r.subject,
    recipientFirstName: r.recipientFirstName,
    bodyText: r.bodyText,
    signature: r.signature,
    ctaLabel: r.ctaLabel,
    ctaUrl: r.ctaUrl,
    attachments: input.buffers,
    scheduledAt: input.scheduledAt,
    idempotencyKey: input.idempotencyKey,
  });
  if (!result.sent) {
    const friendly = friendlyResendError(result.errorName, { scheduled: Boolean(input.scheduledAt), hasAttachments: input.buffers.length > 0 });
    return { ok: false, status: friendly.status, message: friendly.message, detail: result.error || "" };
  }
  return { ok: true, resendEmailId: result.id || null };
}

/** ¿Resend rechazó por límite de peticiones (429)? Para reintentar con espera en el envío por lotes. */
export function isRateLimitFailure(delivery: DeliveryResult): boolean {
  if (delivery.ok) return false;
  return delivery.status === 429 || /too many requests|rate.?limit/i.test(delivery.detail) || /demasiados correos a la vez/i.test(delivery.message);
}

/** Clave de idempotencia: mismo borrador + mismo contenido = mismo envío (un doble clic no duplica; editar y reenviar sí). */
export function buildIdempotencyKey(parts: string[]): string {
  const hash = createHash("sha256").update(parts.join("\u0001")).digest("hex").slice(0, 24);
  return `cr-email-${hash}`;
}

// ── Sincronización con Resend (Bandeja de salida) ──────────────────────────

const REFRESH_SENT_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;
const SETTLED_EVENTS = new Set(["delivered", "bounced", "complained", "opened", "clicked"]);
const SCHEDULED_RECONCILE_CAP = 15;
const SENT_REFRESH_CAP = 10;
const RESEND_CALL_GAP_MS = 550; // ~2 req/s
const RECONCILE_BUDGET_MS = 35_000;
const RECHECK_SCHEDULED_AFTER_MS = 60_000;
const RECHECK_SENT_AFTER_MS = 120_000;

// Evita que cada refresco de la bandeja vuelva a consultar a Resend por los mismos correos.
const lastChecked = new Map<string, number>();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Cambios a guardar según el último evento reportado por Resend (null = nada que cambiar). */
export function patchFromResendEvent(rec: OutboundEmailRecord, lastEvent: string, nowIso: string): Partial<OutboundEmailRecord> | null {
  switch (lastEvent) {
    case "canceled":
      return rec.status === "canceled" && rec.lastEvent === lastEvent ? null : { status: "canceled", lastEvent };
    case "failed":
    case "bounced":
    case "suppressed": {
      const error =
        lastEvent === "bounced"
          ? "El correo no pudo entregarse (la dirección no existe o no puede recibirlo)."
          : lastEvent === "suppressed"
          ? "El correo no se envió porque el destinatario está en la lista de direcciones bloqueadas."
          : "El correo no pudo enviarse.";
      return { status: "failed", lastEvent, error };
    }
    case "sent":
    case "delivered":
    case "opened":
    case "clicked":
    case "complained":
    case "delivery_delayed": {
      if (rec.status === "sent" && rec.lastEvent === lastEvent) return null;
      return { status: "sent", lastEvent, sentAt: rec.sentAt || rec.scheduledFor || nowIso };
    }
    default:
      return rec.lastEvent === lastEvent ? null : { lastEvent };
  }
}

export interface ReconcileResult {
  changed: boolean;
  /** Motivo por el que no se pudo consultar a Resend (null si la consulta funcionó). */
  error: string | null;
}

/**
 * Consulta a Resend y aplica/guarda el estado real de un correo. Antes un fallo
 * de Resend (p. ej. llave restringida a "solo enviar") se tragaba en silencio y
 * el correo se quedaba en "Programado" para siempre: ahora el motivo se devuelve
 * y se registra.
 */
export async function reconcileOne(rec: OutboundEmailRecord): Promise<ReconcileResult> {
  const resend = getResendClient();
  if (!resend || !rec.resendEmailId) return { changed: false, error: null };
  try {
    const { data, error } = await resend.emails.get(rec.resendEmailId);
    if (error || !data) {
      const reason = `${error?.name || "error"}: ${error?.message || "Resend no devolvió datos"}`;
      console.error(`Resend no permitió consultar el correo ${rec.id}: ${reason}`);
      return { changed: false, error: reason };
    }
    const patch = patchFromResendEvent(rec, data.last_event, new Date().toISOString());
    if (!patch) return { changed: false, error: null };
    Object.assign(rec, patch, { updatedAt: new Date().toISOString() });
    await updateOutboundEmail(rec.id, patch);
    return { changed: true, error: null };
  } catch (err) {
    console.error(`No se pudo sincronizar el correo ${rec.id} con Resend:`, err);
    return { changed: false, error: err instanceof Error ? err.message : "Error desconocido" };
  }
}

// Orden en que avanza un correo; un evento atrasado (p. ej. "sent" llegando después
// de "delivered") no debe hacerlo retroceder.
const EVENT_RANK: Record<string, number> = { scheduled: 0, sent: 1, delivery_delayed: 1, delivered: 2, opened: 3, clicked: 4 };

/**
 * Aplica un evento de webhook de Resend (email.sent, email.delivered, email.bounced…) al
 * registro correspondiente. Devuelve false si el correo no es del Redactor (hay otros correos
 * del Hub que no se guardan aquí) o si el evento no cambia nada.
 */
export async function applyResendWebhookEvent(resendEmailId: string, eventType: string): Promise<boolean> {
  const lastEvent = eventType.replace(/^email\./, "");
  // "scheduled" es la confirmación inicial del propio envío; "received" son correos entrantes.
  if (lastEvent === "scheduled" || lastEvent === "received") return false;

  const snap = await outboundEmailsCollection().where("resendEmailId", "==", resendEmailId).limit(1).get();
  if (snap.empty) return false;
  const rec = { ...(snap.docs[0].data() as OutboundEmailRecord), id: snap.docs[0].id };

  // Un correo cancelado a propósito no vuelve a "enviado" por un evento tardío.
  if (rec.status === "canceled") return false;
  const incomingRank = EVENT_RANK[lastEvent];
  const currentRank = EVENT_RANK[normalizeStoredEvent(rec.lastEvent)];
  if (incomingRank !== undefined && currentRank !== undefined && rec.status === "sent" && incomingRank < currentRank) return false;

  const patch = patchFromResendEvent(rec, lastEvent, new Date().toISOString());
  if (!patch) return false;
  await updateOutboundEmail(rec.id, patch);
  return true;
}

function normalizeStoredEvent(event: string | null): string {
  return (event || "").toLowerCase().replace(/^email\./, "").trim();
}

/**
 * Pone al día (en el sitio) los correos de la lista: programados cuya hora ya
 * pasó y enviados recientes sin confirmación de entrega. Secuencial y con
 * pausa para respetar el límite de Resend; tolera fallos.
 */
export interface ReconcileSummary {
  /** Cuántos correos se intentó verificar contra Resend en esta pasada. */
  checked: number;
  updated: number;
  /** Primer motivo de fallo, si Resend rechazó las consultas (null si todo bien). */
  error: string | null;
}

export async function reconcileOutboundEmails(list: OutboundEmailRecord[]): Promise<ReconcileSummary> {
  const summary: ReconcileSummary = { checked: 0, updated: 0, error: null };
  if (!getResendClient()) return { ...summary, error: "RESEND_API_KEY no está configurada en el servidor." };
  const now = Date.now();
  const started = now;

  const scheduled = list
    .filter((r) => r.status === "scheduled" && r.resendEmailId && r.scheduledFor && Date.parse(r.scheduledFor) <= now)
    .filter((r) => now - (lastChecked.get(r.id) || 0) > RECHECK_SCHEDULED_AFTER_MS)
    .slice(0, SCHEDULED_RECONCILE_CAP);
  const sent = list
    .filter((r) => r.status === "sent" && r.resendEmailId && r.sentAt && now - Date.parse(r.sentAt) < REFRESH_SENT_WINDOW_MS)
    .filter((r) => !r.lastEvent || !SETTLED_EVENTS.has(r.lastEvent))
    .filter((r) => now - (lastChecked.get(r.id) || 0) > RECHECK_SENT_AFTER_MS)
    .slice(0, SENT_REFRESH_CAP);

  let first = true;
  for (const rec of [...scheduled, ...sent]) {
    if (Date.now() - started > RECONCILE_BUDGET_MS) break;
    if (!first) await sleep(RESEND_CALL_GAP_MS);
    first = false;
    lastChecked.set(rec.id, Date.now());
    const result = await reconcileOne(rec);
    summary.checked++;
    if (result.changed) summary.updated++;
    if (result.error && !summary.error) summary.error = result.error;
  }
  // Solo es un problema si NINGUNA consulta funcionó; un fallo suelto (429) se reintenta solo.
  if (summary.updated > 0) summary.error = null;
  return summary;
}

// ── Respuestas de error compartidas por las rutas ──────────────────────────

/** Convierte cualquier excepción en una respuesta JSON (las rutas nunca devuelven HTML). */
export function emailRouteError(err: unknown, label: string): NextResponse {
  if (err instanceof EmailValidationError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  console.error(`${label}:`, err);
  return NextResponse.json({ error: "Ocurrió un error inesperado. Inténtalo de nuevo en un momento." }, { status: 500 });
}
