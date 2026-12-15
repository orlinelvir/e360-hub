"use client";

// Bandeja de salida del Redactor de Correos: programados, enviados, borradores
// y correos con problemas. Se alimenta de GET /api/credit-repair/emails y actúa
// con PATCH/DELETE /api/credit-repair/emails/{id} (ver lib/credit-repair/email-types.ts).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { motion } from "framer-motion";
import {
  Search,
  Loader2,
  RefreshCw,
  PenSquare,
  Clock,
  CheckCircle2,
  FileEdit,
  AlertTriangle,
  Mail,
  Eye,
  CalendarClock,
  Ban,
  Send,
  Pencil,
  Copy,
  Trash2,
  Users,
  Paperclip,
  ExternalLink,
  X,
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import type { OutboundEmailRecord } from "@/lib/credit-repair/email-types";
import { callEmailApi, errorMessage, markAsNewDraft, useDialogFocus, trapTabKey } from "./EmailComposerModal";
import ScheduleSendMenu from "./ScheduleSendMenu";
import { formatRelative, formatScheduleLong } from "./schedule-options";

export interface EmailOutboxProps {
  /** Cambia este número para forzar una recarga (ej. después de enviar desde el Redactor). */
  refreshKey?: number;
  filterCase?: { brokerId?: string; clientId?: string; rosterClientId?: string; clientName?: string };
  onEditDraft: (record: OutboundEmailRecord) => void;
  onCompose: () => void;
}

type Bucket = "scheduled" | "sent" | "draft" | "problems";

const TABS: { key: Bucket; label: string; icon: ReactNode }[] = [
  { key: "scheduled", label: "Programados", icon: <Clock size={13} /> },
  { key: "sent", label: "Enviados", icon: <CheckCircle2 size={13} /> },
  { key: "draft", label: "Borradores", icon: <FileEdit size={13} /> },
  { key: "problems", label: "Con problemas", icon: <AlertTriangle size={13} /> },
];

const EMPTY_MESSAGES: Record<Bucket, string> = {
  scheduled: "No hay correos programados. Usa la flecha junto a “Enviar” en el Redactor para programar uno.",
  sent: "Todavía no se ha enviado ningún correo desde aquí.",
  draft: "No tienes borradores guardados.",
  problems: "No hay correos con problemas. Todo en orden.",
};

const REFRESH_MS = 60_000;

function normalizeEvent(event: string | null): string {
  return (event || "").toLowerCase().replace(/^email\./, "").trim();
}

function bucketOf(r: OutboundEmailRecord): Bucket {
  if (r.status === "scheduled") return "scheduled";
  if (r.status === "draft") return "draft";
  if (r.status === "failed" || r.status === "canceled") return "problems";
  const ev = normalizeEvent(r.lastEvent);
  if (ev === "bounced" || ev === "complained" || ev === "failed" || ev === "suppressed") return "problems";
  return "sent";
}

function badgeFor(r: OutboundEmailRecord): { label: string; className: string } {
  const gray = "bg-gray-800 text-gray-400 border-gray-700";
  const red = "bg-red-500/10 text-red-400 border-red-500/30";
  const green = "bg-emerald-500/10 text-emerald-400 border-emerald-500/30";
  const amber = "bg-amber-500/10 text-amber-400 border-amber-500/30";
  const cyan = "bg-cyan-500/10 text-cyan-400 border-cyan-500/30";

  if (r.status === "draft") return { label: "Borrador", className: gray };
  if (r.status === "scheduled") return { label: "Programado", className: amber };
  if (r.status === "canceled") return { label: "Cancelado", className: gray };
  if (r.status === "failed") return { label: "Falló", className: red };

  switch (normalizeEvent(r.lastEvent)) {
    case "delivered":
      return { label: "Entregado", className: green };
    case "opened":
      return { label: "Abierto", className: green };
    case "clicked":
      return { label: "Con clic", className: green };
    case "bounced":
      return { label: "Rebotó", className: red };
    case "complained":
      return { label: "Marcado como spam", className: red };
    case "suppressed":
      return { label: "No entregado", className: red };
    case "failed":
      return { label: "Falló", className: red };
    case "delivery_delayed":
      return { label: "Entrega demorada", className: amber };
    default:
      return { label: "Enviado", className: cyan };
  }
}

const BATCH_CHIP_TITLE = "Se envió por separado a cada destinatario";

function BatchChip() {
  return (
    <span
      title={BATCH_CHIP_TITLE}
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-rose-500/30 bg-rose-500/10 text-rose-300 text-[10px] font-bold"
    >
      <Users size={10} /> Envío individual
    </span>
  );
}

function safeDate(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

function recipientsSummary(r: OutboundEmailRecord): string {
  if (r.to.length === 0) return "Sin destinatario";
  const extra = r.to.length - 1 + r.cc.length;
  return extra > 0 ? `${r.to[0]} +${extra}` : r.to[0];
}

function timeLine(r: OutboundEmailRecord, now: Date): string {
  const when = (d: Date | null, prefix: string) => (d ? `${prefix} ${formatRelative(d, now)} · ${formatScheduleLong(d, now)}` : "");
  switch (r.status) {
    case "scheduled":
      return when(safeDate(r.scheduledFor), "Se envía");
    case "sent":
      return when(safeDate(r.sentAt) || safeDate(r.updatedAt), "Enviado");
    case "draft":
      return when(safeDate(r.updatedAt), "Guardado");
    case "canceled":
      return when(safeDate(r.updatedAt), "Cancelado");
    default:
      return when(safeDate(r.updatedAt), "Falló");
  }
}

/** Copia de un correo como borrador NUEVO (id nuevo). Los adjuntos no se copian:
 *  el servidor los borra al enviar/eliminar el original, así que se vuelven a subir. */
export function duplicateAsDraft(r: OutboundEmailRecord): OutboundEmailRecord {
  const nowIso = new Date().toISOString();
  return markAsNewDraft({
    ...r,
    id: crypto.randomUUID(),
    status: "draft",
    attachments: [],
    scheduledFor: null,
    resendEmailId: null,
    lastEvent: null,
    sentAt: null,
    error: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  });
}

/** Fondo oscuro de un diálogo: lleva el foco adentro al abrir, lo devuelve al cerrar,
 *  mantiene el Tab dentro y cierra con Esc. */
function DialogFrame({ className, onEscape, onBackdropClick, children }: { className: string; onEscape: () => void; onBackdropClick: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useDialogFocus(ref);
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className={`${className} outline-none`}
      onClick={onBackdropClick}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onEscape();
        } else trapTabKey(e, ref.current);
      }}
    >
      {children}
    </div>
  );
}

type ConfirmKind = "cancel" | "send_now" | "delete";

const BTN = "inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed";
const BTN_NEUTRAL = `${BTN} bg-[#05101F] hover:bg-gray-800 text-gray-300 border-gray-800`;
const BTN_PRIMARY = `${BTN} bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border-rose-500/30`;
const BTN_DANGER = `${BTN} bg-red-500/10 hover:bg-red-500/20 text-red-300 border-red-500/30`;

export default function EmailOutbox({ refreshKey = 0, filterCase, onEditDraft, onCompose }: EmailOutboxProps) {
  const { user } = useAuth();
  const [emails, setEmails] = useState<OutboundEmailRecord[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  // Resend no dejó confirmar el estado real de los correos (se quedan en "Programado" aunque ya salieron).
  const [syncError, setSyncError] = useState("");
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<Bucket>("scheduled");
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ kind: ConfirmKind; email: OutboundEmailRecord } | null>(null);
  const [rescheduling, setRescheduling] = useState<OutboundEmailRecord | null>(null);
  const [detail, setDetail] = useState<OutboundEmailRecord | null>(null);
  const [now, setNow] = useState(() => new Date());
  const requestRef = useRef(0);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const brokerId = filterCase?.brokerId;
  const clientId = filterCase?.clientId;
  const rosterClientId = filterCase?.rosterClientId;
  const clientName = filterCase?.clientName;

  const load = useCallback(async () => {
    if (!user) return;
    const requestId = ++requestRef.current;
    const params = new URLSearchParams({ status: "all", limit: "200" });
    if (brokerId) params.set("brokerId", brokerId);
    if (clientId) params.set("clientId", clientId);
    if (rosterClientId) params.set("rosterClientId", rosterClientId);
    try {
      const data = await callEmailApi<{ emails?: OutboundEmailRecord[]; sync?: { error?: string | null } }>(user, `/api/credit-repair/emails?${params.toString()}`);
      if (requestId !== requestRef.current) return; // llegó una respuesta más reciente
      setEmails(Array.isArray(data.emails) ? data.emails : []);
      setSyncError(data.sync?.error || "");
      setNow(new Date());
      setError("");
    } catch (err) {
      if (requestId !== requestRef.current) return;
      setError(errorMessage(err, "No se pudo cargar la bandeja de salida."));
    } finally {
      if (requestId === requestRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [user, brokerId, clientId, rosterClientId]);

  // Carga inicial y cada vez que cambia refreshKey o el filtro.
  useEffect(() => {
    // setTimeout evita el aviso de "setState síncrono dentro de un efecto" (mismo patrón del resto del Hub).
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load, refreshKey]);

  // Auto-refresco cada 60 s mientras la pestaña está visible, y al volver a ella.
  useEffect(() => {
    const tickId = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(tickId);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    };
  }, []);

  const showNotice = (message: string) => {
    setNotice(message);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setNotice(""), 7000);
  };

  const manualRefresh = () => {
    setRefreshing(true);
    void load();
  };

  // ── Acciones ──
  const runAction = async (email: OutboundEmailRecord, request: () => Promise<unknown>, okMessage: string) => {
    if (!user || busyId) return;
    setBusyId(email.id);
    setError("");
    try {
      await request();
      showNotice(okMessage);
      setDetail(null);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
      setConfirm(null);
      setRescheduling(null);
    }
  };

  const patch = (email: OutboundEmailRecord, body: Record<string, unknown>) =>
    callEmailApi<{ email?: OutboundEmailRecord }>(user!, `/api/credit-repair/emails/${encodeURIComponent(email.id)}`, { method: "PATCH", body });

  const doConfirm = () => {
    if (!confirm) return;
    const { kind, email } = confirm;
    if (kind === "cancel") void runAction(email, () => patch(email, { action: "cancel" }), "Envío cancelado. El correo no se enviará.");
    else if (kind === "send_now") void runAction(email, () => patch(email, { action: "send_now" }), "Correo enviado.");
    else
      void runAction(
        email,
        () => callEmailApi(user!, `/api/credit-repair/emails/${encodeURIComponent(email.id)}`, { method: "DELETE" }),
        "Borrador eliminado."
      );
  };

  const doReschedule = (email: OutboundEmailRecord, date: Date) =>
    void runAction(
      email,
      () => patch(email, { action: "reschedule", scheduledFor: date.toISOString() }),
      `Envío reprogramado para el ${formatScheduleLong(date)}.`
    );

  const duplicate = (email: OutboundEmailRecord) => {
    if (email.attachments.length > 0) showNotice("Copia creada. Los adjuntos no se copian: vuelve a adjuntar los archivos.");
    setDetail(null);
    onEditDraft(duplicateAsDraft(email));
  };

  // ── Datos derivados ──
  const counts = useMemo(() => {
    const c: Record<Bucket, number> = { scheduled: 0, sent: 0, draft: 0, problems: 0 };
    for (const r of emails || []) c[bucketOf(r)] += 1;
    return c;
  }, [emails]);

  // Cuántos correos cargados comparten cada batchId (solo los visibles en la lista; no es el total del envío).
  const batchSizes = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of emails || []) if (r.batchId) m.set(r.batchId, (m.get(r.batchId) || 0) + 1);
    return m;
  }, [emails]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (emails || []).filter((r) => {
      if (bucketOf(r) !== tab) return false;
      if (!q) return true;
      const haystack = [r.subject, r.bodyText, r.to.join(" "), r.cc.join(" "), r.caseRef?.clientName, r.caseRef?.brokerName, r.attachments.map((a) => a.fileName).join(" ")]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
    if (tab === "scheduled") {
      list.sort((a, b) => (safeDate(a.scheduledFor)?.getTime() ?? 0) - (safeDate(b.scheduledFor)?.getTime() ?? 0));
    }
    return list;
  }, [emails, tab, search]);

  // ── Piezas de interfaz ──
  const renderActions = (r: OutboundEmailRecord) => {
    const busy = busyId === r.id;
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" onClick={() => setDetail(r)} className={BTN_NEUTRAL}>
          <Eye size={12} /> Ver detalle
        </button>
        {r.status === "scheduled" && (
          <>
            <button type="button" disabled={busy} onClick={() => setRescheduling(r)} className={BTN_NEUTRAL}>
              <CalendarClock size={12} /> Reprogramar
            </button>
            <button type="button" disabled={busy} onClick={() => setConfirm({ kind: "send_now", email: r })} className={BTN_PRIMARY}>
              <Send size={12} /> Enviar ahora
            </button>
            <button type="button" disabled={busy} onClick={() => setConfirm({ kind: "cancel", email: r })} className={BTN_DANGER}>
              <Ban size={12} /> Cancelar envío
            </button>
          </>
        )}
        {r.status === "draft" && (
          <>
            <button type="button" disabled={busy} onClick={() => onEditDraft(r)} className={BTN_PRIMARY}>
              <Pencil size={12} /> Editar borrador
            </button>
            <button type="button" disabled={busy} onClick={() => duplicate(r)} className={BTN_NEUTRAL}>
              <Copy size={12} /> Duplicar
            </button>
            <button type="button" disabled={busy} onClick={() => setConfirm({ kind: "delete", email: r })} className={BTN_DANGER}>
              <Trash2 size={12} /> Borrar
            </button>
          </>
        )}
        {(r.status === "sent" || r.status === "failed" || r.status === "canceled") && (
          <button type="button" disabled={busy} onClick={() => duplicate(r)} className={BTN_NEUTRAL}>
            <Copy size={12} /> Duplicar
          </button>
        )}
        {busy && <Loader2 size={14} className="animate-spin text-rose-400" />}
      </div>
    );
  };

  const renderAttachments = (r: OutboundEmailRecord) =>
    r.attachments.length > 0 && (
      <div className="flex flex-wrap gap-1.5">
        {r.attachments.map((a, i) =>
          a.url ? (
            <a
              key={`${a.storagePath}-${i}`}
              href={a.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2 py-1 bg-[#05101F] border border-gray-800 hover:border-cyan-500/40 rounded-lg text-[10px] text-gray-300 max-w-[220px]"
            >
              <ExternalLink size={10} className="shrink-0" /> <span className="truncate">{a.fileName}</span>
            </a>
          ) : (
            <span key={`${a.storagePath}-${i}`} className="inline-flex items-center gap-1 px-2 py-1 bg-[#05101F] border border-gray-800 rounded-lg text-[10px] text-gray-500 max-w-[220px]">
              <Paperclip size={10} className="shrink-0" /> <span className="truncate">{a.fileName}</span>
            </span>
          )
        )}
      </div>
    );

  const confirmCopy = confirm
    ? confirm.kind === "cancel"
      ? {
          title: "¿Cancelar este envío?",
          text: `El correo “${confirm.email.subject || "(Sin asunto)"}” no se enviará. Quedará registrado como cancelado.`,
          action: "Cancelar envío",
          danger: true,
        }
      : confirm.kind === "send_now"
        ? {
            title: "¿Enviar ahora?",
            text: `Se enviará de inmediato a ${recipientsSummary(confirm.email)} en lugar de esperar a la hora programada.`,
            action: "Enviar ahora",
            danger: false,
          }
        : {
            title: "¿Borrar este borrador?",
            text: "Se eliminará junto con sus archivos adjuntos. No se puede deshacer.",
            action: "Borrar borrador",
            danger: true,
          }
    : null;

  return (
    <div className="space-y-4">
      {/* Encabezado */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-extrabold text-white flex items-center gap-2">
            <Mail size={18} className="text-rose-400" /> Bandeja de salida
          </h3>
          <p className="text-[11px] text-gray-500 mt-0.5">
            {clientName ? `Correos relacionados con ${clientName}. ` : ""}Se actualiza sola cada minuto.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={manualRefresh} disabled={refreshing} className={BTN_NEUTRAL} aria-label="Actualizar">
            <RefreshCw size={13} className={refreshing ? "animate-spin" : ""} /> Actualizar
          </button>
          <button type="button" onClick={onCompose} className="inline-flex items-center gap-2 px-4 py-2 bg-rose-500 hover:bg-rose-400 text-black font-extrabold rounded-xl text-xs transition-colors">
            <PenSquare size={14} /> Redactar correo
          </button>
        </div>
      </div>

      {/* Pestañas + búsqueda */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5" role="tablist">
          {TABS.map((t) => {
            const active = tab === t.key;
            const alert = t.key === "problems" && counts.problems > 0;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(t.key)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-[11px] font-bold transition-colors ${
                  active
                    ? "bg-rose-500/10 border-rose-500/40 text-rose-300"
                    : "bg-[#0A182D]/50 border-gray-800 text-gray-400 hover:text-white hover:border-gray-700"
                }`}
              >
                {t.icon} {t.label}
                <span className={`px-1.5 py-0.5 rounded-full text-[10px] ${alert ? "bg-red-500/20 text-red-300" : active ? "bg-rose-500/20 text-rose-200" : "bg-gray-800 text-gray-400"}`}>
                  {counts[t.key]}
                </span>
              </button>
            );
          })}
        </div>
        <div className="relative w-full lg:max-w-xs">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por asunto, destinatario o cliente..."
            className="w-full bg-[#0A182D] border border-gray-800 rounded-xl pl-9 pr-3 py-2.5 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-rose-500/50"
          />
        </div>
      </div>

      {notice && (
        <div role="status" className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-xs text-emerald-300 flex items-center justify-between gap-3">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice("")} aria-label="Cerrar aviso" className="text-emerald-300 hover:text-white">
            <X size={13} />
          </button>
        </div>
      )}
      {syncError && (
        <div role="status" className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl text-xs text-amber-200 leading-relaxed">
          <p className="font-bold mb-0.5">No se pudo confirmar el estado real de los correos</p>
          <p>
            Los correos que ya salieron pueden seguir apareciendo como «Programado» o «Enviado» porque Resend no dejó consultarlos.
            Motivo: <span className="font-mono">{syncError}</span>
          </p>
        </div>
      )}
      {error && (
        <div role="alert" className="p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-xs text-red-300 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button type="button" onClick={() => setError("")} aria-label="Cerrar aviso" className="text-red-300 hover:text-white">
            <X size={13} />
          </button>
        </div>
      )}

      {/* Lista */}
      {loading && emails === null ? (
        <div className="py-14 text-center text-gray-400 text-sm flex items-center justify-center gap-3">
          <Loader2 size={18} className="animate-spin text-rose-400" />
          <span>Cargando correos...</span>
        </div>
      ) : visible.length === 0 ? (
        <div className="py-14 px-6 text-center bg-[#0A182D]/40 border border-gray-800 rounded-2xl space-y-3">
          <p className="text-sm text-gray-400 max-w-md mx-auto">
            {search.trim() ? "No encontramos correos que coincidan con tu búsqueda." : EMPTY_MESSAGES[tab]}
          </p>
          {!search.trim() && (tab === "scheduled" || tab === "draft") && (
            <button type="button" onClick={onCompose} className={BTN_PRIMARY}>
              <PenSquare size={12} /> Redactar correo
            </button>
          )}
        </div>
      ) : (
        <ul className="space-y-3">
          {visible.map((r) => {
            const badge = badgeFor(r);
            return (
              <li key={r.id} className="bg-[#0A182D]/50 border border-gray-800/80 rounded-2xl p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-extrabold text-white text-sm truncate">{r.subject || "(Sin asunto)"}</p>
                    <p className="text-[11px] text-gray-400 truncate">
                      Para: {recipientsSummary(r)}
                      {r.caseRef?.clientName ? <span className="text-gray-500"> · Cliente: {r.caseRef.clientName}</span> : null}
                    </p>
                  </div>
                  <span className={`px-2.5 py-1 rounded-full border text-[10px] font-extrabold uppercase tracking-wider shrink-0 ${badge.className}`}>{badge.label}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-[11px] text-gray-500">{timeLine(r, now)}</p>
                  {r.batchId && <BatchChip />}
                </div>
                {r.error && r.status !== "sent" && <p className="text-[11px] text-red-300 bg-red-500/5 border border-red-500/20 rounded-lg px-2.5 py-1.5">{r.error}</p>}
                {renderAttachments(r)}
                <div className="pt-2 border-t border-gray-800/60">{renderActions(r)}</div>
              </li>
            );
          })}
        </ul>
      )}

      {/* Reprogramar */}
      {rescheduling && (
        <ScheduleSendMenu
          variant="dialog"
          title="Reprogramar envío"
          confirmLabel="Reprogramar"
          current={rescheduling.scheduledFor}
          busy={busyId === rescheduling.id}
          onClose={() => setRescheduling(null)}
          onPick={(date) => doReschedule(rescheduling, date)}
        />
      )}

      {/* Confirmaciones */}
      {confirm && confirmCopy && (
        <DialogFrame
          className="fixed inset-0 z-[130] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
          onEscape={() => !busyId && setConfirm(null)}
          onBackdropClick={() => !busyId && setConfirm(null)}
        >
          <div role="alertdialog" aria-modal="true" aria-label={confirmCopy.title} onClick={(e) => e.stopPropagation()} className="w-full max-w-sm bg-[#0A182D] border border-gray-700 rounded-2xl p-5 space-y-4 shadow-2xl">
            <div>
              <h4 className="text-sm font-extrabold text-white">{confirmCopy.title}</h4>
              <p className="text-xs text-gray-400 mt-1 leading-relaxed">{confirmCopy.text}</p>
            </div>
            <div className="flex gap-2">
              <button type="button" disabled={!!busyId} onClick={() => setConfirm(null)} className="flex-1 px-4 py-2.5 bg-[#05101F] hover:bg-gray-800 text-gray-300 border border-gray-800 font-bold rounded-xl text-xs disabled:opacity-50">
                Volver
              </button>
              <button
                type="button"
                disabled={!!busyId}
                onClick={doConfirm}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 font-extrabold rounded-xl text-xs disabled:opacity-60 ${
                  confirmCopy.danger ? "bg-red-500 hover:bg-red-400 text-white" : "bg-rose-500 hover:bg-rose-400 text-black"
                }`}
              >
                {busyId && <Loader2 size={13} className="animate-spin" />} {confirmCopy.action}
              </button>
            </div>
          </div>
        </DialogFrame>
      )}

      {/* Detalle */}
      {detail && (
        <DialogFrame
          className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
          onEscape={() => setDetail(null)}
          onBackdropClick={() => setDetail(null)}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            role="dialog"
            aria-modal="true"
            aria-label="Detalle del correo"
            onClick={(e) => e.stopPropagation()}
            className="bg-[#0A182D] border border-gray-800 rounded-3xl max-w-2xl w-full max-h-[88vh] overflow-y-auto p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-3 border-b border-gray-800 pb-4">
              <div className="min-w-0">
                <span className={`inline-block px-2.5 py-1 rounded-full border text-[10px] font-extrabold uppercase tracking-wider mb-2 ${badgeFor(detail).className}`}>{badgeFor(detail).label}</span>
                <h3 className="text-lg font-extrabold text-white break-words">{detail.subject || "(Sin asunto)"}</h3>
                <p className="text-[11px] text-gray-500 mt-1">{timeLine(detail, now)}</p>
                {detail.batchId && (
                  <p className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-gray-400">
                    <BatchChip />
                    {(batchSizes.get(detail.batchId) || 0) > 1 && <span>{batchSizes.get(detail.batchId)} correos de este envío en la lista</span>}
                  </p>
                )}
              </div>
              <button type="button" onClick={() => setDetail(null)} aria-label="Cerrar" className="p-2 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-400 hover:text-white shrink-0">
                <X size={18} />
              </button>
            </div>

            {detail.error && detail.status !== "sent" && <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-xs text-red-300">{detail.error}</div>}

            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
              <dt className="text-gray-500">Para</dt>
              <dd className="text-gray-200 break-words">{detail.to.join(", ") || "—"}</dd>
              {detail.cc.length > 0 && (
                <>
                  <dt className="text-gray-500">Cc</dt>
                  <dd className="text-gray-200 break-words">{detail.cc.join(", ")}</dd>
                </>
              )}
              {detail.bcc.length > 0 && (
                <>
                  <dt className="text-gray-500">Cco</dt>
                  <dd className="text-gray-200 break-words">{detail.bcc.join(", ")}</dd>
                </>
              )}
              {detail.caseRef?.clientName && (
                <>
                  <dt className="text-gray-500">Cliente</dt>
                  <dd className="text-gray-200">{detail.caseRef.clientName}</dd>
                </>
              )}
              <dt className="text-gray-500">Redactado por</dt>
              <dd className="text-gray-200">{detail.createdByName || "—"}</dd>
            </dl>

            <div className="bg-[#05101F] border border-gray-800 rounded-xl p-4 space-y-3">
              {detail.recipientFirstName && <p className="text-sm font-bold text-white">Hola {detail.recipientFirstName},</p>}
              {detail.bodyText
                .split(/\n\s*\n/)
                .map((p) => p.trim())
                .filter(Boolean)
                .map((p, i) => (
                  <p key={i} className="text-[13px] leading-relaxed text-gray-300 whitespace-pre-wrap">
                    {p}
                  </p>
                ))}
              {detail.ctaLabel && detail.ctaUrl && (
                <p className="text-[11px] text-gray-400">
                  Botón: <strong className="text-cyan-300">{detail.ctaLabel}</strong> → <span className="break-all">{detail.ctaUrl}</span>
                </p>
              )}
              {detail.signature && <p className="text-xs text-gray-500 whitespace-pre-wrap">{detail.signature}</p>}
            </div>

            {detail.attachments.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[10px] uppercase font-bold text-gray-400">Adjuntos</p>
                {renderAttachments(detail)}
              </div>
            )}

            <div className="pt-3 border-t border-gray-800">{renderActions(detail)}</div>
          </motion.div>
        </DialogFrame>
      )}
    </div>
  );
}
