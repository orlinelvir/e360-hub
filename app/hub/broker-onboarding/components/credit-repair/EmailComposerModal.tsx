"use client";

// Redactor de Correos del Centro de Rondas: correo libre (asunto + mensaje +
// adjuntos) al broker, al cliente o a quien haga falta, con envío inmediato o
// programado. NO usa IA. Contrato de la API: lib/credit-repair/email-types.ts.
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from "react";
import { motion } from "framer-motion";
import type { User } from "firebase/auth";
import {
  X,
  Loader2,
  Send,
  ChevronDown,
  Paperclip,
  FileText,
  Image as ImageIcon,
  Eye,
  Pencil,
  Save,
  Plus,
  Link2,
  CreditCard,
  Check,
  CheckCircle2,
  AlertTriangle,
  Undo2,
  CalendarClock,
  RotateCcw,
  Trash2,
  LayoutTemplate,
  Bold,
  Italic,
  List,
  Heading2,
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import {
  conversionLooksLossy,
  extractEmailParts,
  hasRemovedLinkPlaceholder,
  htmlToMarkdownLite,
  looksLikeRichHtml,
  normalizePlainPaste,
  removeLinkPlaceholders,
  toggleInlineMark,
  toggleLinePrefix,
} from "./paste-format";
import {
  MAX_ATTACHMENTS,
  MAX_ATTACHMENT_BYTES,
  MAX_BATCH_RECIPIENTS,
  MAX_TOTAL_ATTACHMENT_BYTES,
  MAX_BODY_LENGTH,
  MAX_RECIPIENTS,
  MAX_SUBJECT_LENGTH,
  isValidEmail,
  type ComposeBatchRequest,
  type ComposeBatchResponse,
  type ComposeEmailRequest,
  type OutboundCaseRef,
  type OutboundEmailAttachment,
  type OutboundEmailRecord,
  type OutboundRecipientType,
} from "@/lib/credit-repair/email-types";
import { CREDIT_REPAIR_FEE_BUTTON_LABEL, CREDIT_REPAIR_PAYMENT_LINK } from "@/lib/credit-repair/fee";
import { uploadEmailAttachment, validateAttachmentFile, tryDeleteUploaded } from "@/lib/storage/email-attachments";
import ScheduleSendMenu from "./ScheduleSendMenu";
import { formatScheduleLong } from "./schedule-options";
import { EMAIL_TEMPLATES, renderTemplate, type EmailTemplate, type TemplateVars } from "./email-templates";
import type { BrokerDirectoryEntry } from "@/lib/credit-repair/broker-directory-types";
import { brokerFirstName, searchAndSortBrokers } from "./broker-search";
import { invalidateBrokerDirectory, useBrokerDirectory } from "./use-broker-directory";
import BrokerPicker, { TierBadge, clientsLabel, type BrokerDirectoryState, type BrokerPickerCapacity, type BrokerTarget } from "./BrokerPicker";
import BatchResultPanel from "./BatchResultPanel";

// ── Constantes ─────────────────────────────────────────────────────────────

const UNDO_MS = 8000;
const AUTOSAVE_MS = 15000;
const PREVIEW_DEBOUNCE_MS = 700;
const DONE_AUTOCLOSE_MS = 3200;

const RECIPIENT_TYPE_OPTIONS: { value: OutboundRecipientType; label: string }[] = [
  { value: "broker", label: "Al broker" },
  { value: "client_direct", label: "Al cliente directo" },
  { value: "self", label: "El broker es su propio cliente" },
  { value: "other", label: "Otro" },
];

/** Lo que el servidor recuerda de una dirección (GET /api/credit-repair/emails/recipients). */
interface RecipientMemory {
  firstName: string;
  recipientType: OutboundRecipientType;
  updatedAt: string;
}

const ATTACHMENT_HINTS = [
  { key: "crc", label: "Documento de Credit Repair Cloud" },
  { key: "report", label: "Reporte de crédito actualizado" },
] as const;

// Un pegado que empieza como lista o título (necesita estar al inicio de una línea).
const PASTE_BLOCK_START_RE = /^(?:#{1,6}\s|[-*•◦○▪‣–]\s|\d{1,3}[.)]\s)/;

const INPUT_CLASS =
  "w-full bg-[#05101F] border border-gray-800 rounded-lg px-3 py-2 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-rose-500/50 disabled:opacity-60";
const LABEL_CLASS = "block text-[10px] uppercase font-bold text-gray-400 mb-1";

// ── API (compartido con la Bandeja de salida) ──────────────────────────────

export class EmailApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "EmailApiError";
    this.status = status;
  }
}

function messageForStatus(status: number): string {
  if (status === 413) return "Los archivos son demasiado grandes para enviarse. Prueba con archivos más pequeños o quita alguno.";
  if (status === 401) return "Tu sesión expiró. Recarga la página e inicia sesión de nuevo.";
  if (status === 403) return "No tienes permiso para hacer esto.";
  if (status === 404) return "No encontramos ese correo. Puede que ya se haya enviado o eliminado.";
  if (status === 408 || status === 502 || status === 503 || status === 504) {
    return "El servidor tardó demasiado en responder. Revisa la Bandeja de salida antes de volver a intentar, para no duplicar el correo.";
  }
  return `El servidor respondió algo inesperado (código ${status}). Intenta de nuevo en un momento.`;
}

/** Llama a la API de correos con el token de Firebase y siempre devuelve JSON o lanza un error en español
 *  (nunca "Unexpected token": las respuestas 413/HTML de la plataforma se traducen). */
export async function callEmailApi<T>(
  user: User,
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal } = {}
): Promise<T> {
  const token = await user.getIdToken();
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method || "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: init.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new EmailApiError("No pudimos conectar con el servidor. Revisa tu conexión a internet e intenta de nuevo.", 0);
  }

  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  const record = data && typeof data === "object" ? (data as Record<string, unknown>) : null;

  if (!res.ok) {
    const apiMessage = record && typeof record.error === "string" && record.error.trim() ? record.error : null;
    throw new EmailApiError(apiMessage || messageForStatus(res.status), res.status);
  }
  if (!record) throw new EmailApiError(messageForStatus(res.status === 200 ? 500 : res.status), res.status);
  return record as T;
}

export function errorMessage(err: unknown, fallback = "Ocurrió un error inesperado. Intenta de nuevo."): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

// ── Accesibilidad de diálogos (compartido con la Bandeja de salida) ────────

const FOCUSABLE_SELECTOR = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function visibleFocusables(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => el.getClientRects().length > 0);
}

/** Al montar el diálogo mueve el foco adentro (al campo indicado o al primer control visible)
 *  y al desmontarlo lo devuelve a donde estaba. El contenedor debe tener tabIndex={-1}. */
export function useDialogFocus(ref: RefObject<HTMLElement | null>, initialFocusId?: string) {
  useEffect(() => {
    const container = ref.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (container) {
      const target = (initialFocusId ? document.getElementById(initialFocusId) : null) ?? visibleFocusables(container)[0] ?? container;
      target.focus({ preventScroll: true });
    }
    return () => {
      if (previous && previous.isConnected) previous.focus({ preventScroll: true });
    };
    // Solo al montar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/** Mantiene el Tab dentro del contenedor del diálogo (úsalo en su onKeyDown). */
export function trapTabKey(e: ReactKeyboardEvent, container: HTMLElement | null) {
  if (e.key !== "Tab" || !container) return;
  const inner = container.querySelector<HTMLElement>('[role="alertdialog"]') ?? container;
  const items = visibleFocusables(inner);
  if (items.length === 0) {
    e.preventDefault();
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  if (e.shiftKey && (active === first || active === container || !inner.contains(active))) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (active === last || !inner.contains(active))) {
    e.preventDefault();
    first.focus();
  }
}

// Duplicados creados desde la Bandeja: su id es nuevo y NO existe todavía en el servidor.
const newDraftMarks = new WeakSet<OutboundEmailRecord>();
export function markAsNewDraft(record: OutboundEmailRecord): OutboundEmailRecord {
  newDraftMarks.add(record);
  return record;
}

// ── Utilidades ─────────────────────────────────────────────────────────────

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function typeLabel(contentType: string): string {
  switch (contentType) {
    case "application/pdf":
      return "PDF";
    case "image/jpeg":
      return "JPG";
    case "image/png":
      return "PNG";
    case "image/webp":
      return "WEBP";
    default:
      return contentType;
  }
}

function firstNameOf(full?: string | null): string {
  return (full || "").trim().split(/\s+/)[0] || "";
}

function isHttpsUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  try {
    return new URL(trimmed).protocol === "https:";
  } catch {
    return false;
  }
}

function dedupeEmails(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const email = raw.trim().toLowerCase();
    if (!email || seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

/** Separa un texto pegado/escrito en correos válidos e inválidos. */
function parseEmails(raw: string): { valid: string[]; invalid: string[] } {
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const token of raw.split(/[\s,;]+/).map((t) => t.trim()).filter(Boolean)) {
    (isValidEmail(token) ? valid : invalid).push(token);
  }
  return { valid, invalid };
}

const MENTIONS_ATTACHMENT_RE = /adjunt|attach/i;

// ── Envío individual (un correo por destinatario) ──────────────────────────

type RecipientField3 = "to" | "cc" | "bcc";

/** Cuántos correos admite un campo, dado lo que hay en los otros.
 *  · Envío por separado (hay 2+ en Para y no se apagó): Para hasta MAX_BATCH_RECIPIENTS; Cc + Cco (compartidos) hasta MAX_RECIPIENTS.
 *  · Un solo correo: MAX_RECIPIENTS entre Para, Cc y Cco. */
function recipientLimit(field: RecipientField3, counts: { to: number; cc: number; bcc: number }, individualOff: boolean): number {
  if (field === "to") return individualOff ? Math.max(0, MAX_RECIPIENTS - counts.cc - counts.bcc) : MAX_BATCH_RECIPIENTS;
  const other = field === "cc" ? counts.bcc : counts.cc;
  const sharedWithTo = counts.to >= 2 && !individualOff ? 0 : counts.to;
  return Math.max(0, MAX_RECIPIENTS - other - sharedWithTo);
}

function clipRecipients(
  field: RecipientField3,
  next: string[],
  counts: { to: number; cc: number; bcc: number },
  individualOff: boolean
): { clipped: string[]; message: string } {
  let limit = recipientLimit(field, counts, individualOff);
  let clipped = next.slice(0, limit);
  if (field === "to" && !individualOff && clipped.length < 2) {
    // Un solo destinatario no se envía por separado: aplica el tope de un correo compartido.
    limit = Math.max(0, MAX_RECIPIENTS - counts.cc - counts.bcc);
    clipped = clipped.slice(0, limit);
  }
  if (clipped.length >= next.length) return { clipped, message: "" };
  const individualActive = field === "to" ? !individualOff : counts.to >= 2 && !individualOff;
  let message: string;
  if (field === "to") {
    message = individualOff
      ? `Máximo ${MAX_RECIPIENTS} destinatarios en total (Para, Cc y Cco) en un solo correo. Activa “Enviar por separado a cada uno” para escribir hasta ${MAX_BATCH_RECIPIENTS} en Para.`
      : clipped.length < 2
        ? `Máximo ${MAX_RECIPIENTS} destinatarios en total (Para, Cc y Cco).`
        : `Máximo ${MAX_BATCH_RECIPIENTS} destinatarios en Para con el envío por separado.`;
  } else {
    message = individualActive
      ? `Máximo ${MAX_RECIPIENTS} destinatarios entre Cc y Cco (se copian en cada correo del envío por separado).`
      : `Máximo ${MAX_RECIPIENTS} destinatarios en total (Para, Cc y Cco).`;
  }
  return { clipped, message };
}

interface BatchRow {
  email: string;
  firstName: string;
  ok: boolean;
  error: string;
  scheduledFor: string | null;
  record: OutboundEmailRecord | null;
}

/** Mezcla los resultados que devolvió el servidor en las filas que ya teníamos (por correo, sin importar mayúsculas).
 *  Un destinatario que el servidor no mencionó cuenta como fallido, nunca como enviado. */
function applyBatchResults(rows: BatchRow[], raw: unknown, requested: Set<string>): BatchRow[] {
  const byEmail = new Map<string, Record<string, unknown>>();
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (item && typeof item === "object" && typeof (item as { email?: unknown }).email === "string") {
        byEmail.set((item as { email: string }).email.trim().toLowerCase(), item as Record<string, unknown>);
      }
    }
  }
  return rows.map((row) => {
    const key = row.email.toLowerCase();
    if (!requested.has(key)) return row;
    const res = byEmail.get(key);
    if (!res) return { ...row, ok: false, error: "El servidor no confirmó este envío. Reintenta o revisa la Bandeja de salida." };
    const record = res.record && typeof res.record === "object" ? (res.record as OutboundEmailRecord) : null;
    if (res.ok === true) return { ...row, ok: true, error: "", record, scheduledFor: record?.scheduledFor ?? row.scheduledFor };
    const message = typeof res.error === "string" && res.error.trim() ? res.error : "No se pudo enviar este correo.";
    return { ...row, ok: false, error: message, record };
  });
}

// ── Tipos públicos ─────────────────────────────────────────────────────────

export interface ComposerPrefill {
  to?: string[];
  recipientFirstName?: string;
  recipientType?: OutboundRecipientType;
  caseRef?: OutboundCaseRef | null;
  subject?: string;
  bodyText?: string;
  /** Opcional: número de ronda para la variable {{ronda}} de las plantillas. */
  roundNumber?: number;
}

export interface EmailComposerModalProps {
  prefill?: ComposerPrefill;
  /** Borrador existente a editar (se reutiliza su id). */
  initialDraft?: OutboundEmailRecord;
  onClose: () => void;
  onSent: (record: OutboundEmailRecord) => void;
}

interface UploadEntry {
  id: string;
  file: File;
  progress: number;
  error: string | null;
  hint?: string;
}

type Phase = "idle" | "undo" | "sending" | "done" | "result";
type SaveState = "idle" | "saving" | "saved" | "error";
type SendAction = { kind: "send" } | { kind: "schedule"; date: Date };
type Dialog =
  | null
  | { kind: "discard" }
  | { kind: "template"; key: string }
  | { kind: "noattach"; action: SendAction };

interface Recipients {
  to: string[];
  cc: string[];
  bcc: string[];
  invalid: string[];
}

// ── Campo de destinatarios con chips ───────────────────────────────────────

const MAX_SUGGESTIONS = 6;
const NO_USED: Map<string, string> = new Map();

function RecipientField({
  label,
  values,
  onChange,
  input,
  onInputChange,
  suggestions,
  placeholder,
  inputId,
  labelAction,
  directory,
  brokerByEmail,
  used = NO_USED,
  onPickBroker,
}: {
  label: string;
  values: string[];
  onChange: (next: string[]) => void;
  input: string;
  onInputChange: (value: string) => void;
  suggestions?: string[];
  placeholder?: string;
  inputId?: string;
  /** Contenido a la derecha de la etiqueta (p. ej. el botón "Buscar brokers"). */
  labelAction?: ReactNode;
  /** Directorio de brokers: activa el autocompletado. */
  directory?: BrokerDirectoryState;
  brokerByEmail?: Map<string, BrokerDirectoryEntry>;
  /** correo en minúsculas → campo donde ya está ("Para" | "Cc" | "Cco"). */
  used?: Map<string, string>;
  onPickBroker?: (broker: BrokerDirectoryEntry) => void;
}) {
  const [hint, setHint] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const listId = useId();
  const optionId = (i: number) => `${listId}-opt-${i}`;

  const commit = (raw: string) => {
    const { valid, invalid } = parseEmails(raw);
    if (valid.length > 0) onChange(dedupeEmails([...values, ...valid]));
    onInputChange(invalid.join(" "));
    setHint(invalid.length > 0 ? `"${invalid[0]}" no parece un correo válido.` : "");
  };

  const available = (suggestions || []).filter((s) => !values.some((v) => v.toLowerCase() === s.toLowerCase()));

  // ── Autocompletado de brokers (estilo Gmail) ──
  const autocomplete = !!directory && !!onPickBroker;
  const query = input.trim();
  const searching = autocomplete && open && query.length > 0;
  const looksLikeEmail = query.includes("@");
  const isSelectable = (b: BrokerDirectoryEntry) => !!b.email && !used.has(b.email.toLowerCase());
  const brokers = directory?.brokers;

  const results = useMemo(() => {
    if (!searching || !brokers) return [];
    const found = searchAndSortBrokers(brokers, query, "name");
    const free = found.filter((b) => !!b.email && !used.has(b.email.toLowerCase()));
    const blocked = found.filter((b) => !b.email || used.has(b.email.toLowerCase()));
    return [...free, ...blocked].slice(0, MAX_SUGGESTIONS);
  }, [searching, brokers, query, used]);

  let statusMessage = "";
  if (searching && results.length === 0 && !looksLikeEmail && directory) {
    if (directory.brokers.length === 0) {
      if (directory.loading) statusMessage = "Cargando brokers…";
      else if (directory.error) statusMessage = "No se pudo cargar la lista de brokers";
    } else {
      statusMessage = "Sin coincidencias entre los brokers registrados";
    }
  }
  const showList = searching && (results.length > 0 || statusMessage !== "");
  const activeIdx = showList && active >= 0 && active < results.length && isSelectable(results[active]) ? active : -1;

  const pick = (broker: BrokerDirectoryEntry) => {
    if (!onPickBroker || !isSelectable(broker)) return;
    onPickBroker(broker);
    onInputChange("");
    setHint("");
    setActive(-1);
  };

  const moveActive = (dir: 1 | -1) => {
    const n = results.length;
    if (n === 0) return;
    let i = activeIdx;
    for (let step = 0; step < n; step += 1) {
      i = i < 0 ? (dir === 1 ? 0 : n - 1) : (i + dir + n) % n;
      if (isSelectable(results[i])) {
        setActive(i);
        return;
      }
    }
    setActive(-1);
  };

  return (
    <div className="relative">
      <div className="flex items-end justify-between gap-2 mb-1">
        <label htmlFor={inputId} className={`${LABEL_CLASS} mb-0`}>{label}</label>
        {labelAction}
      </div>
      <div
        className={`bg-[#05101F] border rounded-xl px-2.5 py-2 flex flex-wrap items-center gap-1.5 focus-within:border-rose-500/50 ${
          hint ? "border-red-500/50" : "border-gray-800"
        }`}
      >
        {values.map((email) => {
          const known = brokerByEmail?.get(email.toLowerCase());
          return (
            <span
              key={email}
              title={known ? `${known.name} <${email}>` : undefined}
              className="inline-flex items-center gap-1 max-w-full pl-2.5 pr-1 py-1 bg-rose-500/10 border border-rose-500/30 rounded-full text-[11px] text-rose-100"
            >
              <span className="truncate max-w-[260px]">
                {known && known.name.toLowerCase() !== email ? (
                  <>
                    <span className="font-bold">{known.name}</span> <span className="text-rose-200/60">{email}</span>
                  </>
                ) : (
                  email
                )}
              </span>
              <button
                type="button"
                onClick={() => onChange(values.filter((v) => v !== email))}
                aria-label={`Quitar ${known ? `${known.name} (${email})` : email}`}
                className="p-0.5 shrink-0 rounded-full text-rose-300 hover:text-white hover:bg-rose-500/30"
              >
                <X size={11} />
              </button>
            </span>
          );
        })}
        <input
          id={inputId}
          type="text"
          inputMode="email"
          autoComplete="off"
          role={autocomplete ? "combobox" : undefined}
          aria-autocomplete={autocomplete ? "list" : undefined}
          aria-expanded={autocomplete ? showList : undefined}
          aria-controls={autocomplete && showList ? listId : undefined}
          aria-activedescendant={activeIdx >= 0 ? optionId(activeIdx) : undefined}
          value={input}
          placeholder={values.length === 0 ? placeholder || (autocomplete ? "Escribe un nombre o correo" : "correo@ejemplo.com") : ""}
          onChange={(e) => {
            const v = e.target.value;
            setOpen(true);
            setActive(-1);
            // Coma o punto y coma confirman; el espacio solo confirma si ya es un correo (si no, es parte de un nombre).
            const confirms = /[,;]$/.test(v) || (/\s$/.test(v) && v.includes("@"));
            if (confirms && v.trim()) commit(v);
            else {
              onInputChange(v);
              if (hint) setHint("");
            }
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (showList) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                moveActive(e.key === "ArrowDown" ? 1 : -1);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setOpen(false);
                setActive(-1);
                return;
              }
              if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey && activeIdx >= 0) {
                e.preventDefault();
                pick(results[activeIdx]);
                return;
              }
              // Enter sobre un texto que no es un correo: toma la primera coincidencia en vez de marcar error.
              if (e.key === "Enter" && !parseEmails(input).valid.length) {
                const first = results.find(isSelectable);
                if (first) {
                  e.preventDefault();
                  pick(first);
                  return;
                }
              }
            } else if (autocomplete && (e.key === "ArrowDown" || e.key === "ArrowUp") && query && !open) {
              e.preventDefault();
              setOpen(true);
              return;
            }
            if ((e.key === "Enter" || e.key === "Tab" || e.key === ",") && input.trim()) {
              e.preventDefault();
              commit(input);
            } else if (e.key === "Backspace" && !input && values.length > 0) {
              onChange(values.slice(0, -1));
            }
          }}
          onBlur={() => {
            setOpen(false);
            setActive(-1);
            if (input.trim()) commit(input);
          }}
          className="flex-1 min-w-[160px] bg-transparent text-xs text-white placeholder-gray-600 focus:outline-none py-1"
        />
      </div>
      {showList && (
        <div
          // El clic en una sugerencia no debe quitarle el foco al campo (si no, el blur confirmaría lo escrito como correo).
          onMouseDown={(e) => e.preventDefault()}
          className="absolute left-0 right-0 top-full mt-1 z-50 bg-[#0A182D] border border-gray-700 rounded-xl shadow-2xl overflow-hidden"
        >
          {results.length > 0 ? (
            <ul id={listId} role="listbox" aria-label={`Brokers para ${label}`} className="max-h-72 overflow-y-auto py-1">
              {results.map((b, i) => {
                const where = b.email ? used.get(b.email.toLowerCase()) : undefined;
                const disabled = !isSelectable(b);
                return (
                  <li
                    key={b.uid}
                    id={optionId(i)}
                    role="option"
                    aria-selected={i === activeIdx}
                    aria-disabled={disabled}
                    onClick={() => pick(b)}
                    onMouseEnter={() => !disabled && setActive(i)}
                    className={`px-3 py-2 ${disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"} ${i === activeIdx ? "bg-rose-500/15" : "hover:bg-white/5"}`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs font-bold text-white truncate">{b.name}</span>
                      <TierBadge tier={b.tier} />
                      <span className="ml-auto shrink-0 text-[10px] text-gray-500">{clientsLabel(b.creditRepairClients)}</span>
                    </div>
                    <p className={`text-[11px] truncate ${b.email ? "text-gray-400" : "text-amber-300"}`}>
                      {b.email || "Sin correo registrado"}
                      {where ? <span className="text-emerald-300"> · Ya está en {where}</span> : null}
                    </p>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="px-3 py-2 text-[11px] text-gray-500">{statusMessage}</p>
          )}
        </div>
      )}
      <span className="sr-only" role="status" aria-live="polite">
        {showList ? (results.length > 0 ? `${results.length} brokers sugeridos` : statusMessage) : ""}
      </span>
      {hint && <p className="text-[11px] text-red-300 mt-1">{hint}</p>}
      {available.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
          <span className="text-[10px] text-gray-500">Sugeridos:</span>
          {available.map((email) => (
            <button
              key={email}
              type="button"
              onClick={() => onChange(dedupeEmails([...values, email]))}
              className="inline-flex items-center gap-1 px-2 py-0.5 bg-[#05101F] border border-dashed border-gray-700 hover:border-rose-500/50 rounded-full text-[11px] text-gray-300 hover:text-white transition-colors"
            >
              <Plus size={10} /> {email}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Componente principal ───────────────────────────────────────────────────

export default function EmailComposerModal({ prefill, initialDraft, onClose, onSent }: EmailComposerModalProps) {
  const { user, profile } = useAuth();
  const uid = useId();
  const fid = (name: string) => `${uid}-${name}`;
  const panelRef = useRef<HTMLDivElement>(null);

  // Identidad del borrador: se genera UNA vez (o se reutiliza al editar uno existente).
  const [draftId] = useState(() => initialDraft?.id ?? crypto.randomUUID());

  const caseRef = initialDraft?.caseRef ?? prefill?.caseRef ?? null;
  // ¿El borrador ya existía en el servidor antes de abrir el Redactor? (los duplicados no)
  const [existedOnServer] = useState(() => !!initialDraft && !newDraftMarks.has(initialDraft));

  // ── Estado del formulario ──
  const [to, setTo] = useState<string[]>(() => dedupeEmails(initialDraft?.to ?? prefill?.to ?? []));
  const [cc, setCc] = useState<string[]>(() => initialDraft?.cc ?? []);
  const [bcc, setBcc] = useState<string[]>(() => initialDraft?.bcc ?? []);
  const [toInput, setToInput] = useState("");
  const [ccInput, setCcInput] = useState("");
  const [bccInput, setBccInput] = useState("");
  const [showCcBcc, setShowCcBcc] = useState(() => (initialDraft?.cc.length ?? 0) + (initialDraft?.bcc.length ?? 0) > 0);
  const [recipientType, setRecipientType] = useState<OutboundRecipientType>(
    () => initialDraft?.recipientType ?? prefill?.recipientType ?? (caseRef?.brokerName ? "broker" : "other")
  );
  const [greetingOverride, setGreetingOverride] = useState<string | null>(() => (initialDraft ? initialDraft.recipientFirstName : null));
  const [subject, setSubject] = useState(() => initialDraft?.subject ?? prefill?.subject ?? "");
  const [bodyText, setBodyText] = useState(() => initialDraft?.bodyText ?? prefill?.bodyText ?? "");
  const [signatureOverride, setSignatureOverride] = useState<string | null>(() => (initialDraft ? initialDraft.signature : null));
  const [showCta, setShowCta] = useState(() => !!(initialDraft?.ctaLabel || initialDraft?.ctaUrl));
  const [ctaLabel, setCtaLabel] = useState(() => initialDraft?.ctaLabel ?? "");
  const [ctaUrl, setCtaUrl] = useState(() => initialDraft?.ctaUrl ?? "");
  const [sendCopyToMe, setSendCopyToMe] = useState(false);
  // Envío individual: con 2+ en Para arranca ENCENDIDO; este flag solo recuerda que el usuario lo apagó.
  const [individualOff, setIndividualOff] = useState(false);
  // Primer nombre escrito a mano por destinatario (correo en minúsculas → nombre). Sin entrada = el del directorio.
  const [recipientNames, setRecipientNames] = useState<Record<string, string>>({});
  // Correo (en minúsculas) al que pertenece el saludo global ("Saludo"): al pasar a envío por separado
  // ese saludo se conserva para él en vez de perderse.
  const [greetingOwner, setGreetingOwner] = useState<string | null>(() => {
    const first = dedupeEmails(initialDraft?.to ?? prefill?.to ?? [])[0];
    return first ? first.toLowerCase() : null;
  });
  const [attachments, setAttachments] = useState<OutboundEmailAttachment[]>(() => initialDraft?.attachments ?? []);
  const [uploads, setUploads] = useState<UploadEntry[]>([]);
  const [attachNotes, setAttachNotes] = useState<string[]>([]);
  const [hintsUsed, setHintsUsed] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);

  // ── Estado de la interfaz ──
  const [phase, setPhaseState] = useState<Phase>("idle");
  const [formError, setFormError] = useState("");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [mobileView, setMobileView] = useState<"edit" | "preview">("edit");
  const [done, setDone] = useState<{ kind: "send" | "schedule"; record: OutboundEmailRecord | null; text: string; batch?: boolean } | null>(null);
  // Envío individual: filas con el resultado por destinatario (panel de resultados).
  const [batch, setBatch] = useState<{ kind: "send" | "schedule"; rows: BatchRow[] } | null>(null);
  const [sendingBatch, setSendingBatch] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [batchError, setBatchError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [tick, setTick] = useState(0);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const [previewHtml, setPreviewHtml] = useState("");
  const [previewLoading, setPreviewLoading] = useState(true);
  const [previewError, setPreviewError] = useState("");

  // ── Refs ──
  const phaseRef = useRef<Phase>("idle");
  const tickRef = useRef(0);
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedOnServerRef = useRef(false);
  const notifiedRef = useRef(false);
  const retryingRef = useRef(false);
  const batchReqRef = useRef<ComposeBatchRequest | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingHintRef = useRef<string | undefined>(undefined);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  // Aviso tras pegar un correo completo (de Gemini, etc.): qué se movió de lugar + "Deshacer".
  type PasteSnapshot = { subject: string; bodyText: string; greetingOverride: string | null; signatureOverride: string | null };
  const [pasteNotice, setPasteNotice] = useState<{
    message: string;
    undo: PasteSnapshot;
    /** Estado que dejó el pegado: "Deshacer" solo se ofrece mientras nada se haya editado después. */
    after: PasteSnapshot;
  } | null>(null);
  const ctaUrlRef = useRef<HTMLInputElement>(null);
  const templatesRef = useRef<HTMLDivElement>(null);
  const backdropDownRef = useRef(false);
  const buildRef = useRef<((mode: ComposeEmailRequest["mode"], rec: Recipients, scheduledFor?: string) => ComposeEmailRequest) | null>(null);
  const collectRef = useRef<(() => Recipients) | null>(null);
  const hasContentRef = useRef(false);
  const escRef = useRef<() => void>(() => {});

  const setPhase = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhaseState(next);
  }, []);

  const touch = useCallback(() => {
    tickRef.current += 1;
    setTick(tickRef.current);
    setDirty(true);
  }, []);

  // ── Memoria de destinatarios (saludo + tipo por dirección, de envíos anteriores) ──
  // Direcciones ya consultadas, lo que se recordó de ellas y si el usuario ya eligió el tipo a mano.
  const memoryAskedRef = useRef<Set<string>>(new Set());
  const memoryCacheRef = useRef<Record<string, RecipientMemory>>({});
  const typeTouchedRef = useRef(false);
  const [memoryNote, setMemoryNote] = useState<{ text: string; emails: string[] } | null>(null);

  // Cola secuencial: guardados de borrador y envío nunca se pisan entre sí
  // (un autoguardado tardío no puede revertir un correo ya enviado a "borrador").
  const enqueue = useCallback(<T,>(fn: () => Promise<T>): Promise<T> => {
    const next = queueRef.current.then(fn, fn);
    queueRef.current = next.catch(() => undefined);
    return next;
  }, []);

  // ── Derivados ──
  const defaultSignature = useMemo(() => {
    const name = profile?.displayName?.trim() || user?.displayName?.trim() || "";
    return name ? `${name} — Emprende 360` : "Emprende 360";
  }, [profile?.displayName, user?.displayName]);
  const signature = signatureOverride ?? defaultSignature;

  const derivedGreeting = useMemo(() => {
    if (recipientType === "other") return "";
    const fromPrefill = recipientType === prefill?.recipientType ? prefill?.recipientFirstName?.trim() : "";
    if (fromPrefill) return fromPrefill;
    const byType =
      recipientType === "client_direct"
        ? firstNameOf(caseRef?.clientName)
        : recipientType === "self"
          ? firstNameOf(caseRef?.brokerName) || firstNameOf(caseRef?.clientName)
          : firstNameOf(caseRef?.brokerName);
    return byType || prefill?.recipientFirstName?.trim() || "";
  }, [recipientType, prefill?.recipientType, prefill?.recipientFirstName, caseRef?.clientName, caseRef?.brokerName]);
  const greeting = greetingOverride ?? derivedGreeting;

  const templateVars: TemplateVars = {
    broker: caseRef?.brokerName || (recipientType === "self" ? caseRef?.clientName : undefined),
    cliente: caseRef?.clientName,
    ronda: prefill?.roundNumber,
  };

  const uploadingCount = uploads.filter((u) => !u.error).length;
  const hasContent =
    to.length > 0 || !!toInput.trim() || !!subject.trim() || !!bodyText.trim() || attachments.length > 0 || uploads.length > 0;
  const ctaValid = ctaLabel.trim() !== "" && isHttpsUrl(ctaUrl);
  const locked = phase !== "idle";

  useDialogFocus(panelRef, to.length > 0 ? fid("subject") : fid("to"));

  const suggestions = useMemo(() => dedupeEmails(prefill?.to ?? []), [prefill?.to]);

  // ── Directorio de brokers (búsqueda en Para/Cc/Cco y selector) ──
  const { brokers: directoryBrokers, loading: directoryLoading, error: directoryError, reload: reloadDirectory } = useBrokerDirectory(user);
  const directory = useMemo<BrokerDirectoryState>(
    () => ({ brokers: directoryBrokers, loading: directoryLoading, error: directoryError, reload: reloadDirectory }),
    // reloadDirectory cambia en cada render del hook; solo importa cuando cambian los datos.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [directoryBrokers, directoryLoading, directoryError]
  );
  const brokerByEmail = useMemo(() => {
    const map = new Map<string, BrokerDirectoryEntry>();
    for (const b of directoryBrokers) {
      const email = b.email.toLowerCase();
      if (email && !map.has(email)) map.set(email, b);
    }
    return map;
  }, [directoryBrokers]);
  // Correo → campo donde ya está (para no ofrecerlo dos veces).
  const usedEmails = useMemo(() => {
    const map = new Map<string, string>();
    (["to", "cc", "bcc"] as const).forEach((field) => {
      const label = field === "to" ? "Para" : field === "cc" ? "Cc" : "Cco";
      for (const email of field === "to" ? to : field === "cc" ? cc : bcc) {
        const key = email.toLowerCase();
        if (!map.has(key)) map.set(key, label);
      }
    });
    return map;
  }, [to, cc, bcc]);
  const autoGreetingRef = useRef<string | null>(null);

  // ── Envío individual ──
  const individual = to.length >= 2 && !individualOff;
  const recipientNameFor = (email: string): string => {
    const key = email.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(recipientNames, key)) return recipientNames[key];
    if (key === greetingOwner && greeting.trim()) return greeting.trim();
    const known = brokerByEmail.get(key);
    return known ? brokerFirstName(known.name) : "";
  };
  const previewGreeting = individual ? recipientNameFor(to[0]).trim() : greeting.trim();
  const pickerCapacity: BrokerPickerCapacity = {
    to: Math.max(0, recipientLimit("to", { to: to.length, cc: cc.length, bcc: bcc.length }, individualOff) - to.length),
    cc: Math.max(0, recipientLimit("cc", { to: to.length, cc: cc.length, bcc: bcc.length }, individualOff) - cc.length),
    bcc: Math.max(0, recipientLimit("bcc", { to: to.length, cc: cc.length, bcc: bcc.length }, individualOff) - bcc.length),
    individualAllowed: !individualOff,
    // Con Para vacío, elegir a UNO solo no activa el envío por separado: aplica el tope compartido.
    toSingle:
      !individualOff && to.length === 0 ? Math.max(0, recipientLimit("to", { to: 0, cc: cc.length, bcc: bcc.length }, true)) : undefined,
  };

  // ── Recopilar destinatarios (incluye lo que quedó escrito sin confirmar) ──
  const collectRecipients = (): Recipients => {
    const invalid: string[] = [];
    const absorb = (list: string[], raw: string) => {
      const parsed = parseEmails(raw);
      invalid.push(...parsed.invalid);
      return dedupeEmails([...list, ...parsed.valid]);
    };
    return { to: absorb(to, toInput), cc: absorb(cc, ccInput), bcc: absorb(bcc, bccInput), invalid };
  };

  const buildRequest = (mode: ComposeEmailRequest["mode"], rec: Recipients, scheduledFor?: string): ComposeEmailRequest => ({
    mode,
    draftId,
    to: rec.to,
    cc: rec.cc,
    bcc: rec.bcc,
    sendCopyToMe: mode === "draft" ? undefined : sendCopyToMe,
    recipientFirstName: greeting.trim(),
    recipientType,
    subject: subject.trim(),
    bodyText,
    signature: signature.trim(),
    ctaLabel: ctaLabel.trim() || null,
    ctaUrl: ctaUrl.trim() || null,
    attachments,
    caseRef,
    scheduledFor: scheduledFor ?? null,
  });

  const buildBatchRequest = (mode: "send" | "schedule", rec: Recipients, scheduledFor?: string): ComposeBatchRequest => ({
    mode,
    draftId,
    recipients: rec.to.map((email) => ({ email, firstName: recipientNameFor(email).trim() })),
    cc: rec.cc,
    bcc: rec.bcc,
    recipientType,
    subject: subject.trim(),
    bodyText,
    signature: signature.trim(),
    ctaLabel: ctaLabel.trim() || null,
    ctaUrl: ctaUrl.trim() || null,
    attachments,
    caseRef,
    scheduledFor: scheduledFor ?? null,
  });

  // Copia del estado más reciente para callbacks asíncronos (autoguardado, temporizador).
  useEffect(() => {
    buildRef.current = buildRequest;
    collectRef.current = collectRecipients;
    hasContentRef.current = hasContent;
  });

  // ── Guardar borrador ──
  const saveDraft = useCallback(async (): Promise<boolean> => {
    if (!user || phaseRef.current !== "idle" || !buildRef.current || !collectRef.current) return false;
    const startedTick = tickRef.current;
    setSaveState("saving");
    try {
      const rec = collectRef.current();
      const req = buildRef.current("draft", rec);
      await enqueue(() => callEmailApi<{ email: OutboundEmailRecord }>(user, "/api/credit-repair/emails", { method: "POST", body: req }));
      savedOnServerRef.current = true;
      if (tickRef.current === startedTick) setDirty(false);
      setSaveState("saved");
      setLastSavedAt(new Date());
      return true;
    } catch {
      setSaveState("error");
      return false;
    }
  }, [user, enqueue]);

  // Autoguardado: 15 s después del último cambio.
  useEffect(() => {
    if (tick === 0 || phase !== "idle") return;
    const timer = setTimeout(() => {
      if (hasContentRef.current) void saveDraft();
    }, AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [tick, phase, saveDraft]);

  // ── Vista previa en vivo ──
  const previewKey = JSON.stringify({
    subject: subject.trim() || "(Sin asunto)",
    bodyText: bodyText.trim() || "Aquí aparecerá tu mensaje.",
    signature: signature.trim(),
    recipientFirstName: previewGreeting,
    attachmentNames: attachments.map((a) => a.fileName),
    ...(ctaValid ? { ctaLabel: ctaLabel.trim(), ctaUrl: ctaUrl.trim() } : {}),
  });

  useEffect(() => {
    if (!user) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setPreviewLoading(true);
      try {
        const data = await callEmailApi<{ html: string }>(user, "/api/credit-repair/emails/preview", {
          method: "POST",
          body: JSON.parse(previewKey),
          signal: controller.signal,
        });
        setPreviewHtml(typeof data.html === "string" ? data.html : "");
        setPreviewError("");
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setPreviewError("No se pudo actualizar la vista previa. Puedes seguir escribiendo; se reintenta con el próximo cambio.");
      } finally {
        if (!controller.signal.aborted) setPreviewLoading(false);
      }
    }, PREVIEW_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [previewKey, user]);

  // ── Pegado inteligente (Gemini, ChatGPT, Word…) y barra de formato ──
  const setCaret = useCallback((start: number, end: number = start) => {
    requestAnimationFrame(() => {
      const el = bodyRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(start, end);
    });
  }, []);

  // Reemplaza un rango del mensaje usando el comando nativo del navegador cuando se puede: así
  // Ctrl+Z sigue deshaciendo el pegado / el formato. Si no, se asigna el estado directamente.
  const replaceBodyRange = (from: number, to: number, text: string) => {
    const el = bodyRef.current;
    const next = bodyText.slice(0, from) + text + bodyText.slice(to);
    let native = false;
    if (el && typeof document.execCommand === "function") {
      try {
        el.focus();
        el.setSelectionRange(from, to);
        const ok = text === "" ? (from === to ? true : document.execCommand("delete")) : document.execCommand("insertText", false, text);
        native = ok && el.value === next;
      } catch {
        native = false;
      }
    }
    if (!native) {
      setBodyText(next);
      touch();
    }
  };

  const handleBodyPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (locked) return;
    const html = e.clipboardData.getData("text/html");
    const plain = e.clipboardData.getData("text/plain");
    const ta = e.currentTarget;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const replacingAll = !bodyText.trim() || (start === 0 && end === bodyText.length);

    let markdown = "";
    // Si la conversión del HTML descartó casi todo el texto frente al texto plano, se prefiere el texto plano.
    if (html && looksLikeRichHtml(html)) {
      markdown = htmlToMarkdownLite(html);
      if (conversionLooksLossy(markdown, plain)) markdown = "";
    }
    let restructured = false;
    if (!markdown.trim()) {
      const n = normalizePlainPaste(plain);
      markdown = n.text;
      restructured = n.restructured;
    }
    if (!markdown.trim()) return; // nada que convertir: pegado normal del navegador

    // Pegar un fragmento en medio del texto: solo se convierte el formato, sin mover asunto/firma.
    if (!replacingAll) {
      if (markdown === plain && !restructured) return; // texto simple: deja que el navegador lo pegue
      e.preventDefault();
      let insert = markdown;
      // Una lista o un título pegados a media línea se salen de la línea: si no, dejarían de ser lista/título.
      if (PASTE_BLOCK_START_RE.test(markdown)) {
        const lineStart = start === 0 ? 0 : bodyText.lastIndexOf("\n", start - 1) + 1;
        if (bodyText.slice(lineStart, start).trim() !== "") insert = `\n${insert}`;
        if (end < bodyText.length && bodyText[end] !== "\n") insert = `${insert}\n`;
      }
      replaceBodyRange(start, end, insert);
      setCaret(start + insert.length);
      return;
    }

    // Pegar el correo completo: separa asunto, saludo y firma en sus propios campos.
    const parts = extractEmailParts(markdown);
    const nothingMoved = !parts.subject && !parts.greetingName && !parts.signature;
    // Texto corto/simple sin nada que reubicar (una URL, un teléfono…): pegado normal del navegador.
    if (markdown === plain && !restructured && nothingMoved) return;
    e.preventDefault();
    const snapshot: PasteSnapshot = { subject, bodyText, greetingOverride, signatureOverride };
    replaceBodyRange(0, bodyText.length, parts.body);
    const moved: string[] = [];
    if (parts.subject) {
      setSubject(parts.subject);
      moved.push(subject.trim() && subject.trim() !== parts.subject ? "el asunto (reemplaza al anterior)" : "el asunto");
    }
    if (parts.greetingName) {
      setGreetingOverride(parts.greetingName);
      moved.push(`el saludo (“Hola ${parts.greetingName},”)`);
    }
    if (parts.signature) {
      setSignatureOverride(parts.signature);
      moved.push("la firma");
    }
    const lead = restructured ? "Acomodé los párrafos del texto pegado." : "Pegado con formato.";
    const message = moved.length > 0 ? `${lead} Puse ${moved.join(", ")} en su propio campo.` : lead;
    setPasteNotice({
      message,
      undo: snapshot,
      after: {
        subject: parts.subject ?? subject,
        bodyText: parts.body,
        greetingOverride: parts.greetingName ?? greetingOverride,
        signatureOverride: parts.signature ?? signatureOverride,
      },
    });
    touch();
    // Correo largo: el cursor al inicio para leerlo desde arriba; corto: al final para seguir escribiendo.
    setCaret(parts.body.length > 400 ? 0 : parts.body.length);
  };

  // "Deshacer" solo mientras el formulario siga exactamente como lo dejó el pegado (si el usuario ya editó
  // el cuerpo, el asunto, el saludo o la firma, restaurar el estado anterior le borraría ese trabajo).
  const activePasteNotice =
    pasteNotice &&
    pasteNotice.after.subject === subject &&
    pasteNotice.after.bodyText === bodyText &&
    pasteNotice.after.greetingOverride === greetingOverride &&
    pasteNotice.after.signatureOverride === signatureOverride
      ? pasteNotice
      : null;

  const closePasteNotice = () => {
    setPasteNotice(null);
    bodyRef.current?.focus();
  };

  const undoPaste = () => {
    if (!activePasteNotice) return;
    const u = activePasteNotice.undo;
    setSubject(u.subject);
    setBodyText(u.bodyText);
    setGreetingOverride(u.greetingOverride);
    setSignatureOverride(u.signatureOverride);
    setPasteNotice(null);
    touch();
    bodyRef.current?.focus();
  };

  const applyFormat = (kind: "bold" | "italic" | "list" | "heading") => {
    const el = bodyRef.current;
    if (!el || locked) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const edit =
      kind === "bold" || kind === "italic"
        ? toggleInlineMark(bodyText, start, end, kind === "bold" ? "**" : "*")
        : toggleLinePrefix(bodyText, start, end, kind === "list" ? "list" : "heading");
    if (bodyText.slice(edit.from, edit.to) !== edit.text) replaceBodyRange(edit.from, edit.to, edit.text);
    setCaret(edit.selStart, edit.selEnd);
  };

  // Gemini reemplaza los enlaces que considera sospechosos por "[suspicious link removed]".
  // El marcador NO se borra hasta que el botón tenga su enlace: así nunca se envía un correo sin el enlace.
  const hasRemovedLink = hasRemovedLinkPlaceholder(bodyText);
  const addButtonForRemovedLink = () => {
    setShowCta(true);
    setCtaLabel((l) => l || "Abrir enlace");
    touch();
    requestAnimationFrame(() => ctaUrlRef.current?.focus());
  };
  const dropRemovedLinkMarker = () => {
    setBodyText((b) => removeLinkPlaceholders(b));
    touch();
    bodyRef.current?.focus();
  };

  // Textarea que crece con el contenido.
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(el.scrollHeight, 200)}px`;
  }, [bodyText, mobileView]);

  // Limpieza del temporizador de "Deshacer" si el componente se desmonta.
  useEffect(() => {
    return () => {
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    };
  }, []);

  // Cerrar el menú de plantillas al hacer clic fuera.
  useEffect(() => {
    if (!templatesOpen) return;
    const onDown = (e: MouseEvent) => {
      if (templatesRef.current && !templatesRef.current.contains(e.target as Node)) setTemplatesOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [templatesOpen]);

  // ── Destinatarios con tope ──
  // Si el saludo está vacío (o lo puso esta misma lógica) y en Para queda UN solo broker, saluda por su nombre.
  const reconcileGreeting = (nextTo: string[]) => {
    const auto = autoGreetingRef.current;
    const only = nextTo.length === 1 ? brokerByEmail.get(nextTo[0].toLowerCase()) : undefined;
    const name = only && (recipientType === "broker" || recipientType === "other") ? brokerFirstName(only.name) : "";
    const effective = (greetingOverride ?? derivedGreeting).trim();
    if (name) {
      if (effective === "" || (auto !== null && effective === auto)) {
        autoGreetingRef.current = name;
        setGreetingOverride(name);
      }
    } else if (auto !== null && greetingOverride === auto) {
      // Ya no es un único broker: el saludo automático deja de aplicar.
      autoGreetingRef.current = null;
      setGreetingOverride(null);
    }
  };

  // Cambia Para; si baja de 2 destinatarios, el envío por separado vuelve a su valor por defecto (encendido).
  const setToList = (next: string[]) => {
    setTo(next);
    // El saludo global sigue siendo de quien ya estaba; con 0-1 destinatarios pasa al único que quede.
    const wasSingle = to.length < 2;
    setGreetingOwner((prev) =>
      prev && next.some((e) => e.toLowerCase() === prev) ? prev : wasSingle && next.length > 0 ? next[0].toLowerCase() : null
    );
    if (next.length < 2) setIndividualOff(false);
  };

  const applyRecipients = (field: "to" | "cc" | "bcc", next: string[]): string[] => {
    const { clipped, message } = clipRecipients(field, next, { to: to.length, cc: cc.length, bcc: bcc.length }, individualOff);
    setFormError(message);
    if (field === "to") {
      setToList(clipped);
      const before = new Set(to.map((e) => e.toLowerCase()));
      if (recipientType === "other" && clipped.some((e) => !before.has(e.toLowerCase()) && brokerByEmail.has(e.toLowerCase()))) {
        setRecipientType("broker");
      }
      reconcileGreeting(clipped);
    } else if (field === "cc") setCc(clipped);
    else setBcc(clipped);
    touch();
    return clipped;
  };

  const setIndividualMode = (on: boolean) => {
    if (!on && to.length + cc.length + bcc.length > MAX_RECIPIENTS) {
      setFormError(
        `Para enviar un solo correo el máximo es ${MAX_RECIPIENTS} destinatarios en total (ahora hay ${to.length + cc.length + bcc.length}). Quita algunos o deja activado el envío por separado.`
      );
      return;
    }
    setIndividualOff(!on);
    setFormError("");
    touch();
  };

  const setRecipientName = (email: string, value: string) => {
    setRecipientNames((prev) => ({ ...prev, [email.toLowerCase()]: value }));
    touch();
  };

  // ── Aplicar lo recordado ──
  // Siempre lee el estado MÁS reciente (latestRef): la respuesta del servidor llega después de que el
  // usuario pudo seguir escribiendo, y nunca debe pisar lo que él ya puso a mano.
  const latestRef = useRef({ to, recipientType, greetingOverride, derivedGreeting, greeting, greetingOwner, individualOff, recipientNames });
  useEffect(() => {
    latestRef.current = { to, recipientType, greetingOverride, derivedGreeting, greeting, greetingOwner, individualOff, recipientNames };
  });
  // Si el correo viene de un caso o de un borrador, el tipo ya lo decidió ese contexto.
  const contextFixesType = !!(initialDraft || prefill?.recipientType || caseRef);

  const applyRecipientMemory = useCallback(
    (memory: Record<string, RecipientMemory>) => {
      const cur = latestRef.current;
      const known = cur.to.filter((e) => memory[e.toLowerCase()]);
      if (known.length === 0) return;
      let changed = false;
      let note = "";

      if (cur.to.length === 1) {
        const key = cur.to[0].toLowerCase();
        const mem = memory[key];
        const effective = (cur.greetingOverride ?? cur.derivedGreeting).trim();
        const canFillName = effective === "" || (autoGreetingRef.current !== null && effective === autoGreetingRef.current);
        if (mem.firstName && canFillName && effective !== mem.firstName) {
          autoGreetingRef.current = mem.firstName;
          setGreetingOverride(mem.firstName);
          changed = true;
        }
        // También queda como nombre propio de esa dirección: si luego se agrega a otra persona (envío por
        // separado), este nombre no se pierde.
        // Solo si el saludo no lo escribió la persona a mano (si no, ese nombre pisaría su saludo al pasar a envío por separado).
        if (mem.firstName && (canFillName || effective === mem.firstName)) {
          setRecipientNames((prev) => (Object.prototype.hasOwnProperty.call(prev, key) ? prev : { ...prev, [key]: mem.firstName }));
        }
        if (!typeTouchedRef.current && !contextFixesType && mem.recipientType !== cur.recipientType) {
          setRecipientType(mem.recipientType);
          changed = true;
        }
        if (changed) {
          const typeLabel = RECIPIENT_TYPE_OPTIONS.find((o) => o.value === mem.recipientType)?.label ?? "";
          note = `Recordamos a este destinatario de un envío anterior${mem.firstName ? `: saludo “Hola ${mem.firstName}”` : ""}${typeLabel ? ` · tipo “${typeLabel}”` : ""}.`;
        }
      } else if (cur.to.length >= 2 && !cur.individualOff) {
        // Envío por separado: cada dirección recupera SU nombre (el tipo es uno solo para todo el lote y no se toca).
        const fills: Record<string, string> = {};
        for (const email of known) {
          const key = email.toLowerCase();
          const mem = memory[key];
          if (!mem.firstName) continue;
          if (Object.prototype.hasOwnProperty.call(cur.recipientNames, key)) continue; // ya tiene su nombre
          if (key === cur.greetingOwner && cur.greeting.trim()) continue; // ya tiene un saludo escrito
          fills[key] = mem.firstName;
        }
        const keys = Object.keys(fills);
        if (keys.length > 0) {
          setRecipientNames((prev) => {
            const next = { ...prev };
            for (const k of keys) if (!Object.prototype.hasOwnProperty.call(next, k)) next[k] = fills[k];
            return next;
          });
          changed = true;
          note = `Recordamos el saludo de ${keys.length === 1 ? "1 destinatario" : `${keys.length} destinatarios`} de envíos anteriores.`;
        }
      }
      if (changed) {
        setMemoryNote({ text: note, emails: known.map((e) => e.toLowerCase()) });
        touch();
      }
    },
    [contextFixesType, touch]
  );

  // Al agregar direcciones en Para, consulta lo recordado (una sola vez por dirección) y lo aplica;
  // lo ya consultado se reaplica de la caché (p. ej. al quitar a la otra persona y quedar una sola).
  useEffect(() => {
    if (!user || to.length === 0) return;
    const fresh = to.map((e) => e.toLowerCase()).filter((e) => !memoryAskedRef.current.has(e));
    if (fresh.length === 0) {
      if (Object.keys(memoryCacheRef.current).length > 0) applyRecipientMemory(memoryCacheRef.current);
      return;
    }
    fresh.forEach((e) => memoryAskedRef.current.add(e));
    void callEmailApi<{ memory: Record<string, RecipientMemory> }>(user, `/api/credit-repair/emails/recipients?emails=${encodeURIComponent(fresh.join(","))}`)
      .then((res) => {
        memoryCacheRef.current = { ...memoryCacheRef.current, ...(res.memory ?? {}) };
        applyRecipientMemory(memoryCacheRef.current);
      })
      .catch(() => {
        // La memoria es solo una ayuda: si falla, se escribe el saludo a mano como siempre.
        fresh.forEach((e) => memoryAskedRef.current.delete(e));
      });
  }, [to, user, applyRecipientMemory]);

  // Agrega brokers (del autocompletado o del selector) al campo elegido.
  const addBrokers = (field: BrokerTarget, picked: BrokerDirectoryEntry[]) => {
    const emails = picked.map((b) => b.email).filter(Boolean);
    if (emails.length === 0) return;
    if (field !== "to") setShowCcBcc(true);
    const current = field === "to" ? to : field === "cc" ? cc : bcc;
    applyRecipients(field, dedupeEmails([...current, ...emails]));
  };

  // Aviso de privacidad: varios brokers visibles (Para/Cc) ven los correos de los demás.
  // Sin depender del directorio (puede no haber cargado): en un correo para brokers, cualquier
  // destinatario visible que no sea el remitente también cuenta.
  const myEmail = user?.email?.trim().toLowerCase() ?? "";
  // Con el envío por separado, Para NO se comparte (cada correo lleva un solo destinatario): solo Cc queda a la vista.
  const visibleBrokerEmails = useMemo(() => {
    const visible = individual ? dedupeEmails(cc) : dedupeEmails([...to, ...cc]);
    const exposed = visible.filter((email) => brokerByEmail.has(email) || (recipientType === "broker" && email !== myEmail));
    return exposed;
  }, [individual, to, cc, brokerByEmail, recipientType, myEmail]);
  const moveBrokersToBcc = () => {
    const moving = new Set(visibleBrokerEmails);
    const nextTo = to.filter((e) => !moving.has(e.toLowerCase()) || individual);
    setToList(nextTo);
    setCc(cc.filter((e) => !moving.has(e.toLowerCase())));
    setBcc(dedupeEmails([...bcc, ...visibleBrokerEmails]));
    setShowCcBcc(true);
    setFormError("");
    reconcileGreeting(nextTo);
    touch();
  };
  const putMyEmailInTo = () => {
    const mine = user?.email?.trim();
    if (mine) applyRecipients("to", dedupeEmails([...to, mine]));
  };

  const changeRecipientType = (next: OutboundRecipientType) => {
    typeTouchedRef.current = true;
    setMemoryNote(null);
    setRecipientType(next);
    setGreetingOverride(null); // el saludo vuelve a seguir al tipo de destinatario
    touch();
  };

  // ── Adjuntos ──
  const runUpload = useCallback(
    async (entry: UploadEntry) => {
      if (!user) return;
      let lastPct = -1;
      try {
        const att = await uploadEmailAttachment(user.uid, draftId, entry.file, (fraction) => {
          const pct = Math.round(fraction * 100);
          if (pct === lastPct) return;
          lastPct = pct;
          setUploads((prev) => prev.map((u) => (u.id === entry.id ? { ...u, progress: fraction } : u)));
        });
        setAttachments((prev) => [...prev, att]);
        setUploads((prev) => prev.filter((u) => u.id !== entry.id));
        if (entry.hint) setHintsUsed((prev) => (prev.includes(entry.hint!) ? prev : [...prev, entry.hint!]));
        touch();
      } catch (err) {
        setUploads((prev) => prev.map((u) => (u.id === entry.id ? { ...u, progress: 0, error: errorMessage(err, "No se pudo subir el archivo.") } : u)));
      }
    },
    [user, draftId, touch]
  );

  const addFiles = (files: File[], hint?: string) => {
    // Con el envío en marcha (deshacer / enviando) la solicitud ya quedó armada: no se aceptan más archivos.
    if (files.length === 0 || phaseRef.current !== "idle") return;
    const notes: string[] = [];
    const accepted: UploadEntry[] = [];
    let count = attachments.length + uploads.filter((u) => !u.error).length;
    let total = attachments.reduce((s, a) => s + a.size, 0) + uploads.filter((u) => !u.error).reduce((s, u) => s + u.file.size, 0);

    for (const file of files) {
      const problem = validateAttachmentFile(file);
      if (problem) {
        notes.push(problem);
        continue;
      }
      const duplicate =
        attachments.some((a) => a.fileName === file.name && a.size === file.size) ||
        uploads.some((u) => u.file.name === file.name && u.file.size === file.size) ||
        accepted.some((u) => u.file.name === file.name && u.file.size === file.size);
      if (duplicate) {
        notes.push(`"${file.name}" ya está adjunto.`);
        continue;
      }
      if (count >= MAX_ATTACHMENTS) {
        const msg = `Máximo ${MAX_ATTACHMENTS} archivos por correo.`;
        if (!notes.includes(msg)) notes.push(msg);
        continue;
      }
      if (total + file.size > MAX_TOTAL_ATTACHMENT_BYTES) {
        notes.push(`Con "${file.name}" se pasaría del límite de ${MAX_TOTAL_ATTACHMENT_BYTES / 1024 / 1024} MB en total.`);
        continue;
      }
      count += 1;
      total += file.size;
      accepted.push({ id: crypto.randomUUID(), file, progress: 0, error: null, hint });
    }

    setAttachNotes(notes);
    if (accepted.length === 0) return;
    setUploads((prev) => [...prev, ...accepted]);
    setFormError("");
    for (const entry of accepted) void runUpload(entry);
  };

  const removeAttachment = (att: OutboundEmailAttachment) => {
    setAttachments((prev) => prev.filter((a) => a.storagePath !== att.storagePath));
    void tryDeleteUploaded(att.storagePath);
    touch();
  };

  const retryUpload = (entry: UploadEntry) => {
    const fresh = { ...entry, progress: 0, error: null };
    setUploads((prev) => prev.map((u) => (u.id === entry.id ? fresh : u)));
    void runUpload(fresh);
  };

  // ── Plantillas ──
  const applyTemplate = (template: EmailTemplate) => {
    const result = renderTemplate(template, templateVars, recipientType);
    setSubject(result.subject);
    setBodyText(result.bodyText);
    if (result.ctaLabel) {
      setShowCta(true);
      setCtaLabel(result.ctaLabel);
      // Plantillas que ya traen su enlace correcto (p. ej. el pago del fee): no hay que pegarlo.
      if (result.ctaUrl) setCtaUrl(result.ctaUrl);
    } else if (ctaUrl.trim() === CREDIT_REPAIR_PAYMENT_LINK) {
      // El botón de pago del fee no debe quedarse pegado en una plantilla de otro tema.
      setShowCta(false);
      setCtaLabel("");
      setCtaUrl("");
    }
    touch();
  };

  // Botón de pago del fee de E360 con el enlace oficial, en un clic (sin buscar el link a mano).
  const addFeePaymentButton = () => {
    const current = ctaUrl.trim();
    if (current && current !== CREDIT_REPAIR_PAYMENT_LINK && !window.confirm("Ya tienes un botón con otro enlace. ¿Reemplazarlo por el botón de pago del fee?")) return;
    setShowCta(true);
    setCtaLabel(CREDIT_REPAIR_FEE_BUTTON_LABEL);
    setCtaUrl(CREDIT_REPAIR_PAYMENT_LINK);
    touch();
  };

  const pickTemplate = (template: EmailTemplate) => {
    setTemplatesOpen(false);
    const replacesOwnButton = !!template.ctaUrl && !!ctaUrl.trim() && ctaUrl.trim() !== template.ctaUrl;
    if (subject.trim() || bodyText.trim() || replacesOwnButton) setDialog({ kind: "template", key: template.key });
    else applyTemplate(template);
  };

  // ── Validación y envío ──
  const validate = (): Recipients | null => {
    const rec = collectRecipients();
    const fail = (message: string) => {
      setFormError(message);
      return null;
    };
    if (rec.invalid.length > 0) return fail(`"${rec.invalid[0]}" no parece un correo válido. Corrígelo o quítalo.`);
    if (rec.to.length === 0) return fail("Agrega al menos un destinatario en el campo Para.");
    if (rec.to.length >= 2 && !individualOff) {
      if (rec.to.length > MAX_BATCH_RECIPIENTS) return fail(`Máximo ${MAX_BATCH_RECIPIENTS} destinatarios en Para con el envío por separado (hay ${rec.to.length}). Quita algunos.`);
      if (rec.cc.length + rec.bcc.length > MAX_RECIPIENTS) return fail(`Máximo ${MAX_RECIPIENTS} destinatarios entre Cc y Cco (hay ${rec.cc.length + rec.bcc.length}); se copian en cada correo.`);
    } else if (rec.to.length + rec.cc.length + rec.bcc.length > MAX_RECIPIENTS) {
      return fail(`Máximo ${MAX_RECIPIENTS} destinatarios en total (Para, Cc y Cco) en un solo correo. Quita algunos${rec.to.length >= 2 ? " o activa “Enviar por separado a cada uno”" : ""}.`);
    }
    if (!subject.trim()) return fail("Escribe un asunto para el correo.");
    if (subject.trim().length > MAX_SUBJECT_LENGTH) return fail(`El asunto es muy largo (máximo ${MAX_SUBJECT_LENGTH} caracteres).`);
    if (!bodyText.trim()) return fail("Escribe el mensaje del correo.");
    if (hasRemovedLink) return fail("El mensaje todavía dice “[suspicious link removed]” (Gemini borró un enlace). Pega el enlace real, o agrega un botón con el enlace y quita el marcador.");
    if (bodyText.length > MAX_BODY_LENGTH) return fail(`El mensaje es muy largo (máximo ${MAX_BODY_LENGTH.toLocaleString("es")} caracteres).`);
    if (showCta || ctaLabel.trim() || ctaUrl.trim()) {
      if (ctaLabel.trim() && !ctaUrl.trim()) return fail("Agregaste el texto del botón pero falta su enlace.");
      if (ctaUrl.trim() && !isHttpsUrl(ctaUrl)) return fail("El enlace del botón debe empezar con https:// y no tener espacios.");
      if (ctaUrl.trim() && !ctaLabel.trim()) return fail("Escribe el texto del botón (por ejemplo, “Abrir enlace”).");
    }
    if (uploadingCount > 0) return fail("Espera a que terminen de subirse los archivos.");
    if (uploads.some((u) => u.error)) return fail("Hay archivos que no se pudieron subir. Reinténtalos o quítalos antes de enviar.");
    if (attachments.length > MAX_ATTACHMENTS) return fail(`Máximo ${MAX_ATTACHMENTS} archivos por correo.`);
    const total = attachments.reduce((s, a) => s + a.size, 0);
    if (total > MAX_TOTAL_ATTACHMENT_BYTES) return fail(`Los adjuntos suman más de ${MAX_TOTAL_ATTACHMENT_BYTES / 1024 / 1024} MB.`);
    setFormError("");
    return rec;
  };

  const runRequest = async (req: ComposeEmailRequest, kind: "send" | "schedule") => {
    if (!user) return;
    setPhase("sending");
    setFormError("");
    try {
      const data = await enqueue(() => callEmailApi<{ email?: OutboundEmailRecord }>(user, "/api/credit-repair/emails", { method: "POST", body: req }));
      const record = data.email;
      if (!record) throw new Error("El servidor no confirmó el envío. Revisa la Bandeja de salida antes de volver a intentar.");
      const when = new Date(record.scheduledFor || req.scheduledFor || Date.now());
      setDone({
        kind,
        record,
        text: kind === "schedule" ? `Programado para el ${formatScheduleLong(when)}` : `Enviado a ${record.to.join(", ")}`,
      });
      setPhase("done");
      invalidateBrokerDirectory(); // cambia "último contacto" de los brokers
    } catch (err) {
      setPhase("idle");
      setFormError(errorMessage(err));
    }
  };

  // Cierra una tanda del envío individual: todo salió → confirmación; si no → panel de resultados.
  const settleBatch = (kind: "send" | "schedule", rows: BatchRow[], req: ComposeBatchRequest) => {
    setBatch({ kind, rows });
    const okRows = rows.filter((r) => r.ok);
    if (okRows.length > 0) invalidateBrokerDirectory(); // cambia "último contacto" de los brokers
    if (okRows.length === rows.length) {
      const record = okRows.find((r) => r.record)?.record ?? null;
      const when = new Date(record?.scheduledFor || req.scheduledFor || Date.now());
      const n = rows.length;
      setDone({
        kind,
        record,
        batch: true,
        text:
          kind === "schedule"
            ? `Programado para el ${formatScheduleLong(when)}: ${n} correos individuales, uno por destinatario.`
            : `Enviado por separado a ${n} destinatarios: cada uno recibió su propio correo con su saludo.`,
      });
      setPhase("done");
    } else {
      setBatchError("");
      setPhase("result");
    }
  };

  const batchErrorMessage = (err: unknown): string => {
    // Sin respuesta (0 = se cortó la conexión) o error del servidor (408/5xx): el lote pudo haber
    // avanzado antes de fallar, así que no se puede asegurar que no salió nada.
    if (err instanceof EmailApiError && (err.status === 0 || err.status === 408 || err.status >= 500)) {
      return "Se perdió la respuesta del servidor y algunos correos pueden haber salido. Revisa la Bandeja de salida; si vuelves a enviar, los que ya salieron no se duplican.";
    }
    return errorMessage(err);
  };

  const runBatch = async (req: ComposeBatchRequest, kind: "send" | "schedule") => {
    if (!user) return;
    setPhase("sending");
    setSendingBatch(true);
    setFormError("");
    batchReqRef.current = req;
    try {
      const data = await enqueue(() => callEmailApi<Partial<ComposeBatchResponse>>(user, "/api/credit-repair/emails/batch", { method: "POST", body: req }));
      const initial: BatchRow[] = req.recipients.map((r) => ({ email: r.email, firstName: r.firstName, ok: false, error: "", scheduledFor: req.scheduledFor ?? null, record: null }));
      const rows = applyBatchResults(initial, data.results, new Set(req.recipients.map((r) => r.email.toLowerCase())));
      settleBatch(kind, rows, req);
    } catch (err) {
      setPhase("idle");
      setFormError(batchErrorMessage(err));
    } finally {
      setSendingBatch(false);
    }
  };

  // Reintenta SOLO a los fallidos con el mismo draftId (el servidor es idempotente: no duplica los ya enviados).
  const retryFailed = async () => {
    const base = batchReqRef.current;
    if (!user || !base || !batch || retryingRef.current || phaseRef.current !== "result") return;
    const failedRows = batch.rows.filter((r) => !r.ok);
    if (failedRows.length === 0) return;
    retryingRef.current = true;
    setRetrying(true);
    setBatchError("");
    const req: ComposeBatchRequest = { ...base, recipients: failedRows.map((r) => ({ email: r.email, firstName: r.firstName })) };
    try {
      const data = await enqueue(() => callEmailApi<Partial<ComposeBatchResponse>>(user, "/api/credit-repair/emails/batch", { method: "POST", body: req }));
      const rows = applyBatchResults(batch.rows, data.results, new Set(failedRows.map((r) => r.email.toLowerCase())));
      settleBatch(batch.kind, rows, base);
    } catch (err) {
      setBatchError(batchErrorMessage(err));
    } finally {
      retryingRef.current = false;
      setRetrying(false);
    }
  };

  const startAction = (action: SendAction) => {
    if (phaseRef.current !== "idle") return; // evita doble envío
    const rec = validate();
    if (!rec) return;
    // Aviso estilo Gmail: el texto habla de un adjunto pero no hay ninguno.
    if (attachments.length === 0 && MENTIONS_ATTACHMENT_RE.test(`${subject} ${bodyText}`)) {
      setDialog({ kind: "noattach", action });
      return;
    }
    commitAction(action, rec);
  };

  const commitAction = (action: SendAction, rec?: Recipients) => {
    if (phaseRef.current !== "idle") return;
    const recipients = rec ?? validate();
    if (!recipients) return;
    // Lo que quedó escrito sin confirmar pasa a ser chip.
    setToList(recipients.to);
    setCc(recipients.cc);
    setBcc(recipients.bcc);
    setToInput("");
    setCcInput("");
    setBccInput("");
    setDialog(null);
    setScheduleOpen(false);

    // Envío individual: 2+ en Para y el usuario no lo apagó → un correo por destinatario.
    const batchMode = recipients.to.length >= 2 && !individualOff;

    if (action.kind === "schedule") {
      if (batchMode) void runBatch(buildBatchRequest("schedule", recipients, action.date.toISOString()), "schedule");
      else void runRequest(buildRequest("schedule", recipients, action.date.toISOString()), "schedule");
      return;
    }
    // Enviar ahora: ventana de 8 s para deshacer antes de llamar a la API.
    const launch = batchMode
      ? (() => {
          const batchReq = buildBatchRequest("send", recipients);
          return () => void runBatch(batchReq, "send");
        })()
      : (() => {
          const req = buildRequest("send", recipients);
          return () => void runRequest(req, "send");
        })();
    setPhase("undo");
    undoTimerRef.current = setTimeout(() => {
      undoTimerRef.current = null;
      launch();
    }, UNDO_MS);
  };

  const undoSend = () => {
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    setPhase("idle");
  };

  // ── Cierre ──
  const finish = useCallback(() => {
    if (done && !notifiedRef.current) {
      notifiedRef.current = true;
      if (done.record) onSent(done.record);
    }
    onClose();
  }, [done, onSent, onClose]);

  // Cerrar el panel de resultados (envío individual con fallos): avisa al padre si al menos uno salió.
  const closeResult = () => {
    if (retryingRef.current) return;
    const firstOk = batch?.rows.find((r) => r.ok && r.record)?.record ?? null;
    if (firstOk && !notifiedRef.current) {
      notifiedRef.current = true;
      onSent(firstOk);
    }
    onClose();
  };

  // Nadie recibió el correo: volver al formulario con todo intacto (el mismo borrador y adjuntos).
  const backToEditing = () => {
    if (retryingRef.current) return;
    setBatch(null);
    setBatchError("");
    setPhase("idle");
  };

  const finishRef = useRef(finish);
  useEffect(() => {
    finishRef.current = finish;
  });
  useEffect(() => {
    if (phase !== "done") return;
    const timer = setTimeout(() => finishRef.current(), DONE_AUTOCLOSE_MS);
    return () => clearTimeout(timer);
  }, [phase]);

  const requestClose = () => {
    if (phase === "undo" || phase === "sending") return;
    if (phase === "result") {
      closeResult();
      return;
    }
    if (phase === "done") {
      finish();
      return;
    }
    if ((dirty || uploadingCount > 0) && hasContent) setDialog({ kind: "discard" });
    else onClose();
  };

  const saveAndClose = async () => {
    // Un archivo a medio subir no entra en el borrador: se espera a que termine.
    if (uploadingCount > 0) return;
    setDialog(null);
    const ok = await saveDraft();
    if (ok) onClose();
    else setFormError("No se pudo guardar el borrador. Revisa tu conexión e intenta de nuevo, o descártalo.");
  };

  const discardAndClose = () => {
    if (user) {
      const draftUrl = "/api/credit-repair/emails";
      const itemUrl = `${draftUrl}/${encodeURIComponent(draftId)}`;
      if (!existedOnServer) {
        // Borrador creado en esta sesión: se elimina del servidor junto con sus adjuntos.
        // Si hay archivos ya subidos pero el borrador nunca se guardó, se guarda primero para que
        // el servidor conozca esos archivos y pueda borrarlos (el navegador no tiene permiso de borrar).
        const needsSaveFirst = !savedOnServerRef.current && attachments.length > 0 && !!buildRef.current && !!collectRef.current;
        const req = needsSaveFirst ? buildRef.current!("draft", collectRef.current!()) : null;
        if (savedOnServerRef.current || req) {
          void enqueue(async () => {
            // Si el guardado falla (p. ej. un borrador que el servidor rechaza) igual se intenta borrar.
            if (req) await callEmailApi(user, draftUrl, { method: "POST", body: req }).catch(() => undefined);
            await callEmailApi(user, itemUrl, { method: "DELETE" });
          }).catch(() => undefined);
        }
      } else if (initialDraft && savedOnServerRef.current) {
        // Borrador que ya existía y cuyos cambios se autoguardaron: se restaura su contenido original.
        const original: ComposeEmailRequest = {
          mode: "draft",
          draftId,
          to: initialDraft.to,
          cc: initialDraft.cc,
          bcc: initialDraft.bcc,
          recipientFirstName: initialDraft.recipientFirstName,
          recipientType: initialDraft.recipientType,
          subject: initialDraft.subject,
          bodyText: initialDraft.bodyText,
          signature: initialDraft.signature,
          ctaLabel: initialDraft.ctaLabel,
          ctaUrl: initialDraft.ctaUrl,
          attachments: initialDraft.attachments.map(({ fileName, storagePath, contentType, size }) => ({ fileName, storagePath, contentType, size })),
          caseRef: initialDraft.caseRef,
          scheduledFor: null,
        };
        void enqueue(() => callEmailApi(user, draftUrl, { method: "POST", body: original })).catch(() => undefined);
      }
    }
    onClose();
  };

  // Esc: el menú de programar maneja su propio Esc.
  useEffect(() => {
    escRef.current = () => {
      if (dialog) setDialog(null);
      else if (scheduleOpen) return;
      else if (templatesOpen) setTemplatesOpen(false);
      else requestClose();
    };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") escRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ── Presentación ──
  const saveLabel =
    saveState === "saving"
      ? "Guardando borrador…"
      : saveState === "error"
        ? "No se pudo guardar el borrador"
        : lastSavedAt && !dirty
          ? `Borrador guardado a las ${lastSavedAt.getHours() % 12 || 12}:${String(lastSavedAt.getMinutes()).padStart(2, "0")} ${lastSavedAt.getHours() < 12 ? "AM" : "PM"}`
          : dirty
            ? "Cambios sin guardar"
            : "";

  const previewRecipients = to.length === 0 ? "—" : individual ? `${to[0]} y ${to.length - 1} más (un correo para cada uno)` : to.join(", ");

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-2 sm:p-4 bg-black/80 backdrop-blur-sm"
      onMouseDown={(e) => {
        backdropDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropDownRef.current && e.target === e.currentTarget) requestClose();
      }}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.97 }}
        ref={panelRef}
        tabIndex={-1}
        onKeyDown={(e) => trapTabKey(e, panelRef.current)}
        role="dialog"
        aria-modal="true"
        aria-label="Redactor de correos"
        className="relative outline-none bg-[#0A182D] border border-rose-500/30 rounded-3xl w-full max-w-6xl h-[94vh] flex flex-col overflow-hidden shadow-2xl"
      >
        {/* Encabezado */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-gray-800 shrink-0">
          <div className="min-w-0">
            <span className="text-[10px] font-mono font-bold text-rose-400 uppercase tracking-widest">Centro de Rondas</span>
            <h3 className="text-lg font-extrabold text-white mt-0.5 truncate">
              Redactor de Correos{caseRef?.clientName ? ` — ${caseRef.clientName}` : ""}
            </h3>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setMobileView((v) => (v === "edit" ? "preview" : "edit"))}
              className="lg:hidden inline-flex items-center gap-1.5 px-3 py-2 bg-[#05101F] border border-gray-800 hover:border-rose-500/40 rounded-xl text-[11px] font-bold text-gray-300"
            >
              {mobileView === "edit" ? <Eye size={13} /> : <Pencil size={13} />}
              {mobileView === "edit" ? "Vista previa" : "Editar"}
            </button>
            <button
              type="button"
              onClick={requestClose}
              disabled={phase === "undo" || phase === "sending"}
              aria-label="Cerrar"
              className="p-2 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-400 hover:text-white disabled:opacity-40"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Cuerpo: formulario + vista previa */}
        <div className="flex-1 min-h-0 flex">
          <div className={`flex-1 min-w-0 overflow-y-auto p-5 ${mobileView === "preview" ? "hidden lg:block" : ""}`}>
            <fieldset disabled={locked} className={`min-w-0 space-y-4 border-0 p-0 m-0 ${locked ? "opacity-60" : ""}`}>
              {/* Tipo de destinatario + saludo */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor={fid("type")} className={LABEL_CLASS}>Destinatario</label>
                  <select id={fid("type")} value={recipientType} onChange={(e) => changeRecipientType(e.target.value as OutboundRecipientType)} className={INPUT_CLASS}>
                    {RECIPIENT_TYPE_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor={fid("greeting")} className={LABEL_CLASS}>Saludo (“Hola …”)</label>
                  <input
                    id={fid("greeting")}
                    value={individual ? "" : greeting}
                    disabled={individual}
                    onChange={(e) => {
                      setGreetingOverride(e.target.value);
                      // Lo escrito a mano manda: se suelta el nombre recordado de esta dirección y el aviso.
                      const ownKey = to.length === 1 ? to[0].toLowerCase() : null;
                      if (ownKey) {
                        setRecipientNames((prev) =>
                          Object.prototype.hasOwnProperty.call(prev, ownKey) ? Object.fromEntries(Object.entries(prev).filter(([k]) => k !== ownKey)) : prev
                        );
                      }
                      setMemoryNote(null);
                      touch();
                    }}
                    placeholder={individual ? "Cada destinatario lleva su propio saludo (ver Destinatarios)" : "Primer nombre de quien recibe"}
                    className={INPUT_CLASS}
                  />
                </div>
              </div>

              {memoryNote && memoryNote.emails.some((k) => to.some((e) => e.toLowerCase() === k)) && (
                <p role="status" className="text-[11px] text-emerald-300/90 flex items-start gap-1.5 -mt-1">
                  <Check size={12} className="mt-0.5 shrink-0" /> {memoryNote.text}
                </p>
              )}

              {/* Para / Cc / Cco */}
              <div className="space-y-3">
                <RecipientField
                  inputId={fid("to")}
                  label="Para"
                  values={to}
                  onChange={(n) => applyRecipients("to", n)}
                  input={toInput}
                  onInputChange={setToInput}
                  suggestions={suggestions}
                  directory={directory}
                  brokerByEmail={brokerByEmail}
                  used={usedEmails}
                  onPickBroker={(b) => addBrokers("to", [b])}
                  labelAction={
                    <BrokerPicker
                      directory={directory}
                      used={usedEmails}
                      capacity={pickerCapacity}
                      disabled={locked}
                      portalRef={panelRef}
                      onAdd={addBrokers}
                    />
                  }
                />
                {to.length >= 2 && (
                  <div className={`rounded-xl border px-3 py-2.5 ${individual ? "border-rose-500/40 bg-rose-500/10" : "border-gray-800 bg-[#05101F]"}`}>
                    <div className="flex items-start gap-3">
                      <button
                        type="button"
                        role="switch"
                        id={fid("individual")}
                        aria-checked={individual}
                        onClick={() => setIndividualMode(!individual)}
                        className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 ${individual ? "bg-rose-500" : "bg-gray-700"}`}
                      >
                        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${individual ? "left-[18px]" : "left-0.5"}`} />
                      </button>
                      <div className="min-w-0">
                        <label htmlFor={fid("individual")} className="text-xs font-bold text-white cursor-pointer">
                          Enviar por separado a cada uno <span className="font-normal text-gray-300">(cada quien recibe su propio correo con su saludo)</span>
                        </label>
                        <p className="text-[11px] text-gray-400 mt-0.5">
                          {individual
                            ? `Se envían ${to.length} correos distintos: nadie ve los correos de los demás. Cc y Cco se copian en cada uno. Hasta ${MAX_BATCH_RECIPIENTS} en Para.`
                            : `Se enviará un solo correo y todos verán los correos de los demás (máx. ${MAX_RECIPIENTS} en total).`}
                        </p>
                      </div>
                    </div>
                  </div>
                )}
                {individual && (
                  <div className="rounded-xl border border-gray-800 bg-[#05101F]">
                    <p className="px-3 pt-2.5 pb-1 text-[10px] uppercase font-bold text-gray-400">
                      Destinatarios ({to.length}) <span className="normal-case font-normal text-gray-500">· escribe el primer nombre para el saludo</span>
                    </p>
                    <ul className="max-h-56 overflow-y-auto divide-y divide-gray-800/70 px-3 pb-1">
                      {to.map((email) => {
                        const known = brokerByEmail.get(email.toLowerCase());
                        const name = recipientNameFor(email).trim();
                        return (
                          <li key={email} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                            <div className="min-w-0 flex-1 basis-48">
                              {known && known.name.toLowerCase() !== email ? <p className="text-[11px] font-bold text-white truncate">{known.name}</p> : null}
                              <p className="text-[11px] text-gray-400 truncate" title={email}>{email}</p>
                            </div>
                            <input
                              value={recipientNameFor(email)}
                              onChange={(e) => setRecipientName(email, e.target.value)}
                              maxLength={40}
                              placeholder="Primer nombre"
                              aria-label={`Primer nombre para saludar a ${email}`}
                              className="w-32 bg-[#0A182D] border border-gray-800 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-rose-500/50 disabled:opacity-60"
                            />
                            <span className={`w-28 text-[11px] truncate ${name ? "text-rose-200" : "text-gray-500"}`}>{name ? `Hola ${name},` : "Hola,"}</span>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
                {!showCcBcc ? (
                  <button type="button" onClick={() => setShowCcBcc(true)} className="text-[11px] font-bold text-rose-400 hover:text-rose-300">
                    + Cc / Cco
                  </button>
                ) : (
                  <>
                    <RecipientField
                      inputId={fid("cc")}
                      label="Cc"
                      values={cc}
                      onChange={(n) => applyRecipients("cc", n)}
                      input={ccInput}
                      onInputChange={setCcInput}
                      directory={directory}
                      brokerByEmail={brokerByEmail}
                      used={usedEmails}
                      onPickBroker={(b) => addBrokers("cc", [b])}
                    />
                    <RecipientField
                      inputId={fid("bcc")}
                      label="Cco (copia oculta)"
                      values={bcc}
                      onChange={(n) => applyRecipients("bcc", n)}
                      input={bccInput}
                      onInputChange={setBccInput}
                      directory={directory}
                      brokerByEmail={brokerByEmail}
                      used={usedEmails}
                      onPickBroker={(b) => addBrokers("bcc", [b])}
                    />
                  </>
                )}
                {visibleBrokerEmails.length >= (individual ? 1 : 2) && (
                  <div role="status" className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                    <AlertTriangle size={14} className="shrink-0 text-amber-400" />
                    <span className="flex-1 min-w-[200px]">
                      {individual ? "Cada destinatario de Para verá los correos que pongas en Cc. Usa Cco para mantenerlos privados." : "Verán los correos de los demás. Usa Cco para mantenerlos privados."}
                    </span>
                    <button type="button" onClick={moveBrokersToBcc} className="font-bold text-amber-300 hover:text-white underline underline-offset-2 whitespace-nowrap">
                      Mover a Cco
                    </button>
                  </div>
                )}
                {to.length === 0 && !toInput.trim() && (cc.length > 0 || bcc.length > 0) && (
                  <div role="status" className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                    <AlertTriangle size={14} className="shrink-0 text-amber-400" />
                    <span className="flex-1 min-w-[200px]">Para está vacío: el envío necesita al menos un correo ahí. Pon tu correo o un destinatario en Para; el resto puede quedarse en Cco.</span>
                    {user?.email && (
                      <button type="button" onClick={putMyEmailInTo} className="font-bold text-amber-300 hover:text-white underline underline-offset-2 whitespace-nowrap">
                        Poner mi correo en Para
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Plantillas + asunto */}
              <div className="space-y-2">
                <div className="flex items-end justify-between gap-3">
                  <label htmlFor={fid("subject")} className={`${LABEL_CLASS} mb-0`}>Asunto</label>
                  <div className="relative" ref={templatesRef}>
                    <button
                      type="button"
                      onClick={() => setTemplatesOpen((v) => !v)}
                      aria-expanded={templatesOpen}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-[#05101F] border border-gray-800 hover:border-rose-500/40 rounded-lg text-[11px] font-bold text-gray-300 hover:text-white transition-colors"
                    >
                      <LayoutTemplate size={12} className="text-rose-400" /> Plantillas rápidas <ChevronDown size={12} />
                    </button>
                    {templatesOpen && (
                      <div className="absolute right-0 top-full mt-1.5 z-40 w-72 max-w-[calc(100vw-3rem)] bg-[#0A182D] border border-gray-700 rounded-2xl p-1.5 shadow-2xl">
                        {EMAIL_TEMPLATES.map((t) => (
                          <button
                            key={t.key}
                            type="button"
                            onClick={() => pickTemplate(t)}
                            className="w-full text-left px-3 py-2 rounded-xl hover:bg-rose-500/10 transition-colors"
                          >
                            <span className="block text-xs font-bold text-white">{t.label}</span>
                            <span className="block text-[10px] text-gray-500">{t.description}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                <input
                  id={fid("subject")}
                  value={subject}
                  onChange={(e) => {
                    setSubject(e.target.value);
                    touch();
                  }}
                  maxLength={MAX_SUBJECT_LENGTH + 50}
                  placeholder="Asunto del correo"
                  className={INPUT_CLASS}
                />
                {subject.length > MAX_SUBJECT_LENGTH - 40 && (
                  <p className={`text-[10px] ${subject.length > MAX_SUBJECT_LENGTH ? "text-red-300" : "text-gray-500"}`}>
                    {subject.length} / {MAX_SUBJECT_LENGTH}
                  </p>
                )}
              </div>

              {/* Mensaje */}
              <div>
                <div className="flex items-end justify-between gap-2 mb-1">
                  <label htmlFor={fid("body")} className={`${LABEL_CLASS} mb-0`}>Mensaje</label>
                  <div className="flex items-center gap-1" role="toolbar" aria-label="Formato del mensaje">
                    {([
                      ["bold", Bold, "Negrita"],
                      ["italic", Italic, "Cursiva"],
                      ["heading", Heading2, "Título"],
                      ["list", List, "Lista"],
                    ] as const).map(([kind, Icon, label]) => (
                      <button
                        key={kind}
                        type="button"
                        onClick={() => applyFormat(kind)}
                        disabled={locked}
                        title={label}
                        aria-label={label}
                        className="p-1.5 rounded-lg bg-[#05101F] border border-gray-800 text-gray-400 hover:text-white hover:border-rose-500/40 disabled:opacity-40 transition-colors"
                      >
                        <Icon size={13} />
                      </button>
                    ))}
                  </div>
                </div>
                <div role="status" aria-live="polite">
                {activePasteNotice && (
                  <div className="mb-2 flex items-start gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-200">
                    <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-emerald-400" />
                    <span className="flex-1">{activePasteNotice.message}</span>
                    <button type="button" onClick={undoPaste} className="font-bold text-emerald-300 hover:text-white underline underline-offset-2">Deshacer</button>
                    <button type="button" onClick={closePasteNotice} aria-label="Cerrar aviso" className="text-emerald-300/70 hover:text-white"><X size={12} /></button>
                  </div>
                )}
                {hasRemovedLink && (
                  <div className="mb-2 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                    <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-400" />
                    {ctaValid ? (
                      <>
                        <span className="flex-1">Ya tienes el botón con su enlace. Quita el marcador “[suspicious link removed]” del mensaje para poder enviarlo.</span>
                        <button type="button" onClick={dropRemovedLinkMarker} className="font-bold text-amber-300 hover:text-white underline underline-offset-2 whitespace-nowrap">Quitar marcador</button>
                      </>
                    ) : (
                      <>
                        <span className="flex-1">Gemini borró un enlace (dice “[suspicious link removed]”). Reemplázalo por el enlace real o agrega un botón con el enlace.</span>
                        <button type="button" onClick={addButtonForRemovedLink} className="font-bold text-amber-300 hover:text-white underline underline-offset-2 whitespace-nowrap">Usar un botón</button>
                      </>
                    )}
                  </div>
                )}
                </div>
                <textarea
                  id={fid("body")}
                  ref={bodyRef}
                  value={bodyText}
                  onChange={(e) => {
                    setBodyText(e.target.value);
                    touch();
                  }}
                  onPaste={handleBodyPaste}
                  placeholder={"Escribe o pega tu mensaje (también desde Gemini: se conservan negritas, listas y títulos).\nDeja una línea en blanco para separar párrafos. El saludo (“Hola …”) y la firma se agregan solos."}
                  className="w-full bg-[#05101F] border border-gray-800 rounded-xl px-3.5 py-3 text-[13px] leading-relaxed text-white placeholder-gray-600 focus:outline-none focus:border-rose-500/50 resize-none overflow-hidden disabled:opacity-60"
                />
                {bodyText.length > MAX_BODY_LENGTH - 3000 && (
                  <p className={`text-[10px] mt-1 ${bodyText.length > MAX_BODY_LENGTH ? "text-red-300" : "text-gray-500"}`}>
                    {bodyText.length.toLocaleString("es")} / {MAX_BODY_LENGTH.toLocaleString("es")}
                  </p>
                )}
              </div>

              {/* Firma */}
              <div>
                <label htmlFor={fid("signature")} className={LABEL_CLASS}>Firma</label>
                <textarea
                  id={fid("signature")}
                  value={signature}
                  rows={3}
                  onChange={(e) => {
                    setSignatureOverride(e.target.value);
                    touch();
                  }}
                  placeholder="Tu nombre — Emprende 360"
                  className={`${INPUT_CLASS} resize-none`}
                />
              </div>

              {/* Botón (CTA) opcional */}
              <div>
                {!showCta ? (
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                    <button type="button" onClick={() => setShowCta(true)} className="inline-flex items-center gap-1.5 text-[11px] font-bold text-rose-400 hover:text-rose-300">
                      <Link2 size={12} /> Agregar un botón con enlace
                    </button>
                    <button
                      type="button"
                      onClick={addFeePaymentButton}
                      title="Agrega el botón “Pagar fee de $10” con el enlace de pago oficial de E360"
                      className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-400 hover:text-emerald-300"
                    >
                      <CreditCard size={12} /> Botón de pago del fee ($10)
                    </button>
                  </div>
                ) : (
                  <div className="bg-[#05101F] border border-gray-800 rounded-xl p-3 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <p className="text-[10px] uppercase font-bold text-gray-400 flex items-center gap-1.5">
                        <Link2 size={11} className="text-rose-400" /> Botón con enlace (opcional)
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setShowCta(false);
                          setCtaLabel("");
                          setCtaUrl("");
                          touch();
                        }}
                        className="text-[11px] text-gray-500 hover:text-white"
                      >
                        Quitar
                      </button>
                    </div>
                    {ctaUrl.trim() === CREDIT_REPAIR_PAYMENT_LINK ? (
                      <p className="text-[11px] text-emerald-400 flex items-center gap-1.5">
                        <Check size={12} /> Enlace de pago oficial de E360 (fee de $10) — ya está listo.
                      </p>
                    ) : (
                      <button
                        type="button"
                        onClick={addFeePaymentButton}
                        className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-400 hover:text-emerald-300"
                      >
                        <CreditCard size={12} /> Usar el botón de pago del fee ($10)
                      </button>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input
                        value={ctaLabel}
                        onChange={(e) => {
                          setCtaLabel(e.target.value);
                          touch();
                        }}
                        placeholder="Texto del botón (ej. Ver documento)"
                        aria-label="Texto del botón"
                        maxLength={60}
                        className="w-full bg-[#0A182D] border border-gray-800 rounded-lg px-3 py-2 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-rose-500/50"
                      />
                      <input
                        ref={ctaUrlRef}
                        value={ctaUrl}
                        onChange={(e) => {
                          setCtaUrl(e.target.value);
                          touch();
                        }}
                        type="url"
                        placeholder="https://…"
                        aria-label="Enlace del botón"
                        className="w-full bg-[#0A182D] border border-gray-800 rounded-lg px-3 py-2 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-rose-500/50"
                      />
                    </div>
                    {ctaUrl.trim() && !isHttpsUrl(ctaUrl) && <p className="text-[11px] text-amber-300">El enlace debe empezar con https://</p>}
                  </div>
                )}
              </div>

              {/* Adjuntos */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className={`${LABEL_CLASS} mb-0`}>Adjuntos</span>
                  <span className="text-[10px] text-gray-500">
                    PDF, JPG, PNG o WEBP · hasta {MAX_ATTACHMENT_BYTES / 1024 / 1024} MB cada uno · máx. {MAX_ATTACHMENTS} archivos ({MAX_TOTAL_ATTACHMENT_BYTES / 1024 / 1024} MB en total)
                  </span>
                </div>

                <div className="flex flex-wrap gap-2">
                  {ATTACHMENT_HINTS.map((h) => {
                    const used = hintsUsed.includes(h.key);
                    return (
                      <button
                        key={h.key}
                        type="button"
                        onClick={() => {
                          pendingHintRef.current = h.key;
                          fileInputRef.current?.click();
                        }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-[11px] font-bold transition-colors ${
                          used
                            ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                            : "bg-cyan-500/5 border-cyan-500/30 text-cyan-300 hover:bg-cyan-500/10"
                        }`}
                      >
                        {used ? <Check size={12} /> : <Paperclip size={12} />} {h.label}
                      </button>
                    );
                  })}
                </div>

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (!dragging && !locked) setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    if (locked) return;
                    addFiles(Array.from(e.dataTransfer.files));
                  }}
                  onClick={() => {
                    if (locked) return;
                    pendingHintRef.current = undefined;
                    fileInputRef.current?.click();
                  }}
                  role="button"
                  tabIndex={locked ? -1 : 0}
                  aria-disabled={locked}
                  onKeyDown={(e) => {
                    if (locked) return;
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      pendingHintRef.current = undefined;
                      fileInputRef.current?.click();
                    }
                  }}
                  className={`flex items-center justify-center gap-2 px-4 py-5 border border-dashed rounded-xl cursor-pointer text-xs transition-colors ${
                    dragging ? "border-rose-400 bg-rose-500/10 text-rose-200" : "border-gray-700 bg-[#05101F] hover:border-rose-500/40 text-gray-400"
                  }`}
                >
                  <Paperclip size={14} /> Arrastra los archivos aquí o haz clic para seleccionarlos
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="application/pdf,image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const hint = pendingHintRef.current;
                    pendingHintRef.current = undefined;
                    addFiles(Array.from(e.target.files || []), hint);
                    e.target.value = "";
                  }}
                />

                {attachNotes.length > 0 && (
                  <div className="p-2.5 bg-amber-500/10 border border-amber-500/30 rounded-xl text-[11px] text-amber-200 space-y-0.5">
                    {attachNotes.map((n, i) => (
                      <p key={i}>{n}</p>
                    ))}
                  </div>
                )}

                {(attachments.length > 0 || uploads.length > 0) && (
                  <ul className="space-y-1.5">
                    {attachments.map((a) => (
                      <li key={a.storagePath} className="flex items-center gap-3 px-3 py-2 bg-[#05101F] border border-gray-800 rounded-xl">
                        {a.contentType === "application/pdf" ? <FileText size={16} className="text-rose-400 shrink-0" /> : <ImageIcon size={16} className="text-cyan-400 shrink-0" />}
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-white truncate">{a.fileName}</p>
                          <p className="text-[10px] text-gray-500">
                            {typeLabel(a.contentType)} · {formatBytes(a.size)}
                          </p>
                        </div>
                        <button type="button" onClick={() => removeAttachment(a)} aria-label={`Quitar ${a.fileName}`} className="p-1.5 rounded-lg text-gray-500 hover:text-red-300 hover:bg-red-500/10">
                          <Trash2 size={14} />
                        </button>
                      </li>
                    ))}
                    {uploads.map((u) => (
                      <li key={u.id} className="px-3 py-2 bg-[#05101F] border border-gray-800 rounded-xl space-y-1.5">
                        <div className="flex items-center gap-3">
                          {u.file.type === "application/pdf" ? <FileText size={16} className="text-rose-400 shrink-0" /> : <ImageIcon size={16} className="text-cyan-400 shrink-0" />}
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-white truncate">{u.file.name}</p>
                            <p className="text-[10px] text-gray-500">
                              {typeLabel(u.file.type)} · {formatBytes(u.file.size)}
                              {!u.error && ` · Subiendo… ${Math.round(u.progress * 100)}%`}
                            </p>
                          </div>
                          {u.error ? (
                            <div className="flex items-center gap-1">
                              <button type="button" onClick={() => retryUpload(u)} aria-label="Reintentar" className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-gray-800">
                                <RotateCcw size={14} />
                              </button>
                              <button type="button" onClick={() => setUploads((prev) => prev.filter((x) => x.id !== u.id))} aria-label="Quitar" className="p-1.5 rounded-lg text-gray-500 hover:text-red-300 hover:bg-red-500/10">
                                <Trash2 size={14} />
                              </button>
                            </div>
                          ) : (
                            <Loader2 size={14} className="animate-spin text-rose-400 shrink-0" />
                          )}
                        </div>
                        {u.error ? (
                          <p className="text-[11px] text-red-300">{u.error}</p>
                        ) : (
                          <div className="h-1 bg-gray-800 rounded-full overflow-hidden">
                            <div className="h-full bg-rose-400 transition-all duration-200" style={{ width: `${Math.round(u.progress * 100)}%` }} />
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Copia para mí */}
              <div>
                <label className={`flex items-center gap-2 text-xs w-fit ${individual ? "text-gray-500 cursor-not-allowed" : "text-gray-300 cursor-pointer"}`}>
                  <input
                    type="checkbox"
                    checked={individual ? false : sendCopyToMe}
                    disabled={individual}
                    onChange={(e) => setSendCopyToMe(e.target.checked)}
                    className="accent-rose-500"
                  />
                  Enviarme una copia
                </label>
                {individual && (
                  <p className="text-[11px] text-gray-500 mt-1">No disponible con el envío por separado: recibirías una copia por cada destinatario.</p>
                )}
              </div>
            </fieldset>
          </div>

          {/* Vista previa */}
          <aside
            className={`lg:w-[440px] xl:w-[480px] shrink-0 border-l border-gray-800 bg-[#071221] flex-col min-h-0 ${
              mobileView === "preview" ? "flex w-full" : "hidden lg:flex"
            }`}
          >
            <div className="px-4 py-3 border-b border-gray-800 shrink-0">
              <div className="flex items-center justify-between">
                <p className="text-[10px] uppercase font-bold tracking-wider text-gray-400 flex items-center gap-1.5">
                  <Eye size={12} className="text-rose-400" /> Vista previa
                </p>
                {previewLoading && <Loader2 size={13} className="animate-spin text-gray-500" />}
              </div>
              <p className="text-[11px] text-gray-500 mt-1 truncate">
                <span className="text-gray-400">Para:</span> {previewRecipients}
              </p>
              <p className="text-[11px] text-gray-300 truncate font-bold">{subject.trim() || "(Sin asunto)"}</p>
              {individual && <p className="text-[10px] text-rose-300 mt-0.5">Vista previa con el saludo del primer destinatario</p>}
            </div>
            <div className="flex-1 min-h-0 p-3">
              {previewHtml ? (
                <iframe title="Vista previa del correo" srcDoc={previewHtml} sandbox="" className="w-full h-full rounded-xl bg-[#05101F] border border-gray-800" />
              ) : (
                <div className="h-full rounded-xl border border-dashed border-gray-800 flex items-center justify-center text-[11px] text-gray-500 text-center px-6">
                  {previewError || "Generando la vista previa…"}
                </div>
              )}
            </div>
            {previewError && previewHtml && <p className="px-4 pb-3 text-[10px] text-amber-300">{previewError}</p>}
          </aside>
        </div>

        {/* Errores */}
        {formError && (
          <div role="alert" className="mx-5 mb-0 mt-2 p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-xs text-red-300 flex items-start gap-2 shrink-0">
            <AlertTriangle size={14} className="shrink-0 mt-0.5" />
            <span className="flex-1">{formError}</span>
            <button type="button" onClick={() => setFormError("")} aria-label="Cerrar aviso" className="text-red-300 hover:text-white">
              <X size={13} />
            </button>
          </div>
        )}

        {/* Pie: guardado + enviar */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-t border-gray-800 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => void saveDraft()}
              disabled={locked || !hasContent || saveState === "saving" || uploadingCount > 0}
              title={uploadingCount > 0 ? "Espera a que terminen de subirse los archivos" : undefined}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#05101F] hover:bg-gray-800 disabled:opacity-40 text-gray-300 border border-gray-800 rounded-xl text-[11px] font-bold transition-colors shrink-0"
            >
              {saveState === "saving" ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} Guardar borrador
            </button>
            <span className={`text-[11px] truncate hidden sm:block ${saveState === "error" ? "text-red-300" : "text-gray-500"}`}>{saveLabel}</span>
          </div>

          <div className="relative inline-flex shrink-0">
            <button
              type="button"
              onClick={() => startAction({ kind: "send" })}
              disabled={locked}
              className="inline-flex items-center gap-2 pl-5 pr-4 py-2.5 bg-rose-500 hover:bg-rose-400 disabled:bg-gray-700 disabled:text-gray-500 text-black font-extrabold rounded-l-xl text-xs transition-colors"
            >
              {phase === "sending" ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Enviar
            </button>
            <button
              type="button"
              data-schedule-trigger
              onClick={() => setScheduleOpen((v) => !v)}
              disabled={locked}
              aria-label="Programar envío"
              aria-haspopup="dialog"
              aria-expanded={scheduleOpen}
              title="Programar envío"
              className="px-2.5 bg-rose-500 hover:bg-rose-400 disabled:bg-gray-700 disabled:text-gray-500 text-black rounded-r-xl border-l border-black/25 transition-colors"
            >
              <ChevronDown size={15} />
            </button>
            {scheduleOpen && (
              <ScheduleSendMenu
                busy={locked}
                onClose={() => setScheduleOpen(false)}
                onPick={(date) => {
                  setScheduleOpen(false);
                  startAction({ kind: "schedule", date });
                }}
              />
            )}
          </div>
        </div>

        {/* Barra "Enviando… Deshacer" / "Programando…" */}
        {(phase === "undo" || phase === "sending") && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            role="status"
            aria-live="polite"
            className="absolute bottom-20 left-1/2 -translate-x-1/2 z-30 w-[min(92%,420px)] bg-[#05101F] border border-rose-500/40 rounded-xl shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <span className="flex items-center gap-2 text-xs font-bold text-white">
                <Loader2 size={14} className="animate-spin text-rose-400" />
                {phase === "undo" ? "Enviando…" : sendingBatch ? "Enviando un correo a cada destinatario…" : "Procesando…"}
              </span>
              {phase === "undo" && (
                <button type="button" onClick={undoSend} className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30 rounded-lg text-xs font-extrabold">
                  <Undo2 size={13} /> Deshacer
                </button>
              )}
            </div>
            {phase === "undo" && (
              <motion.div className="h-0.5 bg-rose-400" initial={{ width: "100%" }} animate={{ width: "0%" }} transition={{ duration: UNDO_MS / 1000, ease: "linear" }} />
            )}
          </motion.div>
        )}

        {/* Diálogos (descartar / plantilla / adjunto olvidado) */}
        {dialog && (
          <div className="absolute inset-0 z-40 flex items-center justify-center p-4 bg-black/60" onClick={() => setDialog(null)}>
            <div role="alertdialog" onClick={(e) => e.stopPropagation()} className="w-full max-w-sm bg-[#0A182D] border border-gray-700 rounded-2xl p-5 space-y-4 shadow-2xl">
              {dialog.kind === "discard" && (
                <>
                  <div>
                    <h4 className="text-sm font-extrabold text-white">¿Qué hacemos con este correo?</h4>
                    <p className="text-xs text-gray-400 mt-1">Tienes cambios sin guardar. Puedes guardarlo como borrador y seguir después desde la Bandeja de salida.</p>
                    {uploadingCount > 0 && (
                      <p className="text-[11px] text-amber-300 mt-2">Hay archivos que todavía se están subiendo. Espera a que terminen para guardar el borrador con ellos.</p>
                    )}
                  </div>
                  <div className="flex flex-col gap-2">
                    <button
                      type="button"
                      disabled={uploadingCount > 0}
                      onClick={() => void saveAndClose()}
                      className="px-4 py-2.5 bg-rose-500 hover:bg-rose-400 disabled:bg-gray-700 disabled:text-gray-500 disabled:cursor-not-allowed text-black font-extrabold rounded-xl text-xs"
                    >
                      Guardar borrador
                    </button>
                    <button type="button" onClick={discardAndClose} className="px-4 py-2.5 bg-red-500/10 hover:bg-red-500/20 text-red-300 border border-red-500/30 font-bold rounded-xl text-xs">
                      {existedOnServer ? "Descartar cambios" : "Descartar"}
                    </button>
                    <button type="button" onClick={() => setDialog(null)} className="px-4 py-2.5 bg-[#05101F] hover:bg-gray-800 text-gray-300 border border-gray-800 font-bold rounded-xl text-xs">
                      Seguir editando
                    </button>
                  </div>
                </>
              )}
              {dialog.kind === "template" && (
                <>
                  <div>
                    <h4 className="text-sm font-extrabold text-white">¿Reemplazar el contenido?</h4>
                    <p className="text-xs text-gray-400 mt-1">La plantilla sustituye el asunto y el mensaje que ya escribiste (y el botón con enlace, si la plantilla trae el suyo).</p>
                  </div>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setDialog(null)} className="flex-1 px-4 py-2.5 bg-[#05101F] hover:bg-gray-800 text-gray-300 border border-gray-800 font-bold rounded-xl text-xs">
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const t = EMAIL_TEMPLATES.find((x) => x.key === dialog.key);
                        setDialog(null);
                        if (t) applyTemplate(t);
                      }}
                      className="flex-1 px-4 py-2.5 bg-rose-500 hover:bg-rose-400 text-black font-extrabold rounded-xl text-xs"
                    >
                      Reemplazar
                    </button>
                  </div>
                </>
              )}
              {dialog.kind === "noattach" && (
                <>
                  <div>
                    <h4 className="text-sm font-extrabold text-white">¿Olvidaste adjuntar algo?</h4>
                    <p className="text-xs text-gray-400 mt-1">Tu mensaje menciona un adjunto, pero no hay ningún archivo en este correo.</p>
                  </div>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setDialog(null)} className="flex-1 px-4 py-2.5 bg-[#05101F] hover:bg-gray-800 text-gray-300 border border-gray-800 font-bold rounded-xl text-xs">
                      Volver y adjuntar
                    </button>
                    <button type="button" onClick={() => commitAction(dialog.action)} className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 bg-rose-500 hover:bg-rose-400 text-black font-extrabold rounded-xl text-xs">
                      {dialog.action.kind === "schedule" ? <CalendarClock size={13} /> : <Send size={13} />} {dialog.action.kind === "schedule" ? "Programar igual" : "Enviar igual"}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* Resultado del envío individual (con fallos) */}
        {phase === "result" && batch && (
          <BatchResultPanel
            kind={batch.kind}
            items={batch.rows.map((r) => ({ email: r.email, firstName: r.firstName, ok: r.ok, error: r.error, scheduledFor: r.scheduledFor }))}
            retrying={retrying}
            error={batchError}
            onRetry={() => void retryFailed()}
            onClose={closeResult}
            onEdit={batch.rows.every((r) => !r.ok) ? backToEditing : undefined}
          />
        )}

        {/* Confirmación final */}
        {phase === "done" && done && (
          <div className="absolute inset-0 z-50 bg-[#0A182D] flex flex-col items-center justify-center gap-3 p-6 text-center">
            <div className="w-14 h-14 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <CheckCircle2 size={28} />
            </div>
            <h4 className="text-lg font-extrabold text-white">
              {done.batch ? (done.kind === "schedule" ? "Envíos programados" : "Correos enviados") : done.kind === "schedule" ? "Envío programado" : "Correo enviado"}
            </h4>
            <p className="text-sm text-gray-300 max-w-md">{done.text}</p>
            {done.kind === "schedule" && <p className="text-xs text-gray-500 max-w-md">Puedes verlo, reprogramarlo o cancelarlo desde la Bandeja de salida hasta el momento del envío.</p>}
            <button type="button" onClick={finish} className="mt-2 px-5 py-2.5 bg-rose-500 hover:bg-rose-400 text-black font-extrabold rounded-xl text-xs">
              Listo
            </button>
          </div>
        )}
      </motion.div>
    </div>
  );
}
