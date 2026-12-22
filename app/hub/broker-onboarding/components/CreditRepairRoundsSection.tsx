"use client";

import { useState, useEffect, useCallback, type ReactNode } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Scale,
  Search,
  UserPlus,
  Send,
  History,
  X,
  Loader2,
  Sparkles,
  Plus,
  Trash2,
  Mail,
  CheckCircle2,
  Paperclip,
  ExternalLink,
  ShieldAlert,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Users,
  LayoutDashboard,
  Inbox,
  PenSquare,
  Briefcase
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import type { OutboundCaseRef, OutboundEmailRecord } from "@/lib/credit-repair/email-types";
import CreditRepairPipeline from "./credit-repair/CreditRepairPipeline";
import type { OverviewCase } from "./credit-repair/overview-types";
import EmailComposerModal, { callEmailApi, type ComposerPrefill } from "./credit-repair/EmailComposerModal";
import EmailOutbox from "./credit-repair/EmailOutbox";
import BrokerDirectory from "./credit-repair/BrokerDirectory";
import { invalidateBrokerDirectory, patchCachedBrokerFlag, useBrokerDirectory } from "./credit-repair/use-broker-directory";
import { searchAndSortBrokers } from "./credit-repair/broker-search";
import { CREDIT_FLAG_LABEL } from "@/lib/credit-repair/broker-credit-state";
import type { BrokerDirectoryEntry } from "@/lib/credit-repair/broker-directory-types";
import { readPdfFile, looksScanned, pdfPagesToImages, compressImageFile, blobToBase64 } from "./credit-report/pdf-reader";

// Debe coincidir con MAX_IMAGES del lado del servidor
// (app/api/credit-repair/round-reports/extract/route.ts).
const MAX_EXTRACTION_IMAGES = 70;

// ---- Tipos ----

interface UnifiedCase {
  kind: "admitted" | "roster";
  key: string;
  brokerId?: string;
  clientId?: string;
  rosterClientId?: string;
  name: string;
  email: string;
  phone?: string;
  status: string;
  currentRoundNumber: number;
  brokerName?: string;
  brokerEmail?: string;
  monitoringStatus?: string;
  feeRoundStatus?: string;
  existingPlatform?: string;
}

interface BureauScoreInput {
  value: string;
  delta: string;
}

interface UtilizationRow {
  [key: string]: string;
  issuer: string;
  pct: string;
  balance: string;
  limit: string;
}

interface DerogatoryRow {
  [key: string]: string;
  issuer: string;
  balance: string;
  status: string;
}

interface RoundHistoryEntry {
  id: string;
  roundNumber: number;
  cutoffDate: string;
  isFinalRound: boolean;
  scores: { equifax: { value: number; delta: number }; transunion: { value: number; delta: number }; experian: { value: number; delta: number } };
  scoreBracketLabel: string;
  sentAt?: string;
  recipientEmail: string;
  recipientType: string;
  attachments: { fileName: string; storagePath: string; url: string | null }[];
}

const STATUS_LABELS: Record<string, string> = {
  pending_verification: "Pendiente de Verificación",
  active: "Activo",
  paused: "Pausado",
  cancelled: "Cancelado",
  declined: "Declinado",
  completed: "Completado"
};

function caseRefParams(c: UnifiedCase): string {
  if (c.kind === "roster") return `rosterClientId=${encodeURIComponent(c.rosterClientId!)}`;
  return `brokerId=${encodeURIComponent(c.brokerId!)}&clientId=${encodeURIComponent(c.clientId!)}`;
}

type RondasView = "clientes" | "panorama" | "brokers" | "bandeja";

const VIEW_STORAGE_KEY = "creditRepairRoundsView";
const VALID_VIEWS: RondasView[] = ["clientes", "panorama", "brokers", "bandeja"];

// Apertura del Redactor de Correos: `key` fuerza un montaje nuevo cada vez.
interface EmailComposerState {
  key: number;
  prefill?: ComposerPrefill;
  initialDraft?: OutboundEmailRecord;
}

function firstNameOf(fullName?: string): string {
  return (fullName || "").trim().split(/\s+/)[0] || "";
}

/** Convierte una fila del Panorama en el caso que esperan los modales existentes. */
function overviewToUnified(c: OverviewCase): UnifiedCase {
  return {
    kind: c.kind,
    key: c.key,
    brokerId: c.brokerId,
    clientId: c.clientId,
    rosterClientId: c.rosterClientId,
    name: c.name,
    email: c.email,
    phone: c.phone,
    status: c.status,
    currentRoundNumber: c.currentRoundNumber,
    brokerName: c.brokerName,
    brokerEmail: c.brokerEmail,
    monitoringStatus: c.monitoringStatus,
    feeRoundStatus: c.feeRoundStatus,
    existingPlatform: c.existingPlatform
  };
}

/** Datos con los que se abre el Redactor para un cliente: al broker si lo tiene, si no al cliente directo. */
function buildCasePrefill(c: UnifiedCase): ComposerPrefill {
  const brokerEmail = (c.brokerEmail || "").trim();
  const clientEmail = (c.email || "").trim();
  const caseRef: OutboundCaseRef =
    c.kind === "roster"
      ? { kind: "roster", rosterClientId: c.rosterClientId, clientName: c.name, brokerName: c.brokerName }
      : { kind: "admitted", brokerId: c.brokerId, clientId: c.clientId, clientName: c.name, brokerName: c.brokerName };

  if (brokerEmail) {
    const isSelf = brokerEmail.toLowerCase() === clientEmail.toLowerCase();
    return {
      to: [brokerEmail],
      recipientFirstName: firstNameOf(c.brokerName) || firstNameOf(c.name),
      recipientType: isSelf ? "self" : "broker",
      caseRef,
      roundNumber: c.currentRoundNumber || undefined
    };
  }
  return {
    to: clientEmail ? [clientEmail] : [],
    recipientFirstName: firstNameOf(c.name),
    recipientType: "client_direct",
    caseRef,
    roundNumber: c.currentRoundNumber || undefined
  };
}

export default function CreditRepairRoundsSection() {
  const { user } = useAuth();
  const [cases, setCases] = useState<UnifiedCase[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [showAddRoster, setShowAddRoster] = useState(false);
  const [composerCase, setComposerCase] = useState<UnifiedCase | null>(null);
  const [historyCase, setHistoryCase] = useState<UnifiedCase | null>(null);
  const [monitoringCase, setMonitoringCase] = useState<UnifiedCase | null>(null);
  const [view, setView] = useState<RondasView>("clientes");
  const [emailComposer, setEmailComposer] = useState<EmailComposerState | null>(null);
  const [emailRefreshKey, setEmailRefreshKey] = useState(0);
  const [scheduledCount, setScheduledCount] = useState<number | null>(null);

  const openEmailComposer = useCallback((prefill?: ComposerPrefill, initialDraft?: OutboundEmailRecord) => {
    setEmailComposer({ key: Date.now(), prefill, initialDraft });
  }, []);

  const changeView = useCallback((next: RondasView) => {
    setView(next);
    try {
      sessionStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      /* sessionStorage no disponible: la pestaña simplemente no se recuerda */
    }
  }, []);

  useEffect(() => {
    // Restaura la pestaña elegida (setTimeout evita el setState síncrono dentro del efecto).
    const t = setTimeout(() => {
      try {
        const saved = sessionStorage.getItem(VIEW_STORAGE_KEY) as RondasView | null;
        if (saved && VALID_VIEWS.includes(saved)) setView(saved);
      } catch {
        /* ignorar */
      }
    }, 0);
    return () => clearTimeout(t);
  }, []);

  // Cuenta de correos programados para la insignia de la pestaña "Bandeja de salida".
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    callEmailApi<{ emails: OutboundEmailRecord[] }>(user, "/api/credit-repair/emails?status=scheduled&limit=100")
      .then((data) => {
        if (!cancelled) setScheduledCount((data.emails || []).filter((e) => e.status === "scheduled").length);
      })
      .catch(() => {
        if (!cancelled) setScheduledCount(null);
      });
    return () => {
      cancelled = true;
    };
  }, [user, emailRefreshKey, view]);

  // Tras enviar/programar un correo o cambiar algo, el Panorama y la Bandeja se vuelven a cargar.
  const bumpRefresh = useCallback(() => setEmailRefreshKey((k) => k + 1), []);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError("");
    try {
      const token = await user.getIdToken();
      const headers = { Authorization: `Bearer ${token}` };
      const [casesRes, rosterRes] = await Promise.all([
        fetch("/api/admin/cases", { headers }),
        fetch("/api/credit-repair/roster", { headers })
      ]);
      const casesData = await casesRes.json();
      const rosterData = await rosterRes.json();
      if (!casesRes.ok) throw new Error(casesData.error || "No se pudieron cargar los casos.");
      if (!rosterRes.ok) throw new Error(rosterData.error || "No se pudo cargar el roster.");

      interface RawAdmittedCase {
        id: string; brokerId: string; brokerName?: string; brokerEmail?: string;
        name: string; email: string; phone?: string; pipelineCluster: string;
        feeRoundNumber?: number; creditRepairStatus?: string; archived?: boolean;
        monitoringStatus?: string; feeRoundStatus?: string;
      }
      interface RawRosterClient {
        id: string; name: string; email: string; phone?: string; status: string;
        currentRoundNumber?: number; linkedBrokerName?: string; linkedBrokerEmail?: string;
        monitoringStatus?: string; feeRoundStatus?: string; existingPlatform?: string;
      }

      const admitted: UnifiedCase[] = ((casesData.cases || []) as RawAdmittedCase[])
        .filter((c) => c.pipelineCluster === "credit_repair" && !c.archived)
        .map((c) => ({
          kind: "admitted" as const,
          key: `admitted:${c.brokerId}:${c.id}`,
          brokerId: c.brokerId,
          clientId: c.id,
          name: c.name,
          email: c.email,
          phone: c.phone,
          status: c.creditRepairStatus || "pending_verification",
          currentRoundNumber: c.feeRoundNumber || 0,
          brokerName: c.brokerName,
          brokerEmail: c.brokerEmail,
          monitoringStatus: c.monitoringStatus,
          feeRoundStatus: c.feeRoundStatus
        }));

      const roster: UnifiedCase[] = ((rosterData.clients || []) as RawRosterClient[]).map((c) => ({
        kind: "roster" as const,
        key: `roster:${c.id}`,
        rosterClientId: c.id,
        name: c.name,
        email: c.email,
        phone: c.phone,
        status: c.status,
        currentRoundNumber: c.currentRoundNumber || 0,
        brokerName: c.linkedBrokerName,
        brokerEmail: c.linkedBrokerEmail,
        monitoringStatus: c.monitoringStatus,
        feeRoundStatus: c.feeRoundStatus,
        existingPlatform: c.existingPlatform
      }));

      setCases([...admitted, ...roster].sort((a, b) => a.name.localeCompare(b.name)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    // setTimeout evita el warning de "setState síncrono dentro de un efecto".
    setTimeout(() => load(), 0);
  }, [load]);

  const filteredCases = (cases || []).filter((c) => {
    const q = search.toLowerCase();
    return !q || c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q) || (c.brokerName || "").toLowerCase().includes(q);
  });

  return (
    <div className="space-y-6">
      <div className="bg-gradient-to-r from-[#0A182D] via-[#102747] to-[#0A182D] border border-rose-500/30 rounded-3xl p-6 md:p-8 relative overflow-hidden shadow-2xl">
        <div className="absolute -bottom-10 -right-10 w-96 h-96 bg-rose-600/10 blur-[100px] rounded-full pointer-events-none" />
        <div className="relative z-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="flex items-center gap-5">
            <div className="w-16 h-16 bg-gradient-to-br from-rose-400/20 to-rose-600/20 border border-rose-400/40 rounded-2xl flex items-center justify-center text-rose-400 shrink-0">
              <Scale size={32} />
            </div>
            <div>
              <span className="inline-block px-3 py-1 bg-rose-500/10 border border-rose-500/30 rounded-full text-[10px] font-mono font-bold text-rose-400 uppercase tracking-widest mb-1">
                Reparación de Crédito
              </span>
              <h2 className="text-2xl md:text-3xl font-extrabold text-white">Centro de Rondas</h2>
              <p className="text-xs text-gray-400 mt-1 max-w-xl leading-relaxed">
                Compón y envía el reporte técnico de cada ronda — con redacción asistida por IA y adjuntos reales — para clientes admitidos o directos, sin pasar por el Master de Casos.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => openEmailComposer()}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-rose-500 hover:bg-rose-400 text-black font-extrabold rounded-xl text-xs transition-colors"
            >
              <PenSquare size={15} /> Nuevo correo
            </button>
            <button
              type="button"
              onClick={() => setShowAddRoster(true)}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/40 font-extrabold rounded-xl text-xs transition-colors"
            >
              <UserPlus size={15} /> Nuevo Cliente Directo
            </button>
          </div>
        </div>
      </div>

      <div role="tablist" aria-label="Vista del Centro de Rondas" className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#0A182D] border border-gray-800 rounded-xl">
        {([
          { id: "clientes", label: "Clientes", icon: <Users size={14} /> },
          { id: "panorama", label: "Panorama", icon: <LayoutDashboard size={14} /> },
          { id: "brokers", label: "Brokers", icon: <Briefcase size={14} /> },
          { id: "bandeja", label: "Bandeja de salida", icon: <Inbox size={14} /> }
        ] as { id: RondasView; label: string; icon: ReactNode }[]).map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={view === t.id}
            onClick={() => changeView(t.id)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-colors ${
              view === t.id ? "bg-rose-500/15 text-rose-300 border border-rose-500/40" : "text-gray-400 hover:text-white border border-transparent"
            }`}
          >
            {t.icon} {t.label}
            {t.id === "bandeja" && scheduledCount !== null && scheduledCount > 0 && (
              <span
                title={`${scheduledCount} correo${scheduledCount === 1 ? "" : "s"} programado${scheduledCount === 1 ? "" : "s"}`}
                className="min-w-[18px] px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px] font-extrabold leading-none text-center"
              >
                {scheduledCount}
              </span>
            )}
          </button>
        ))}
      </div>

      {view === "panorama" && (
        <CreditRepairPipeline
          refreshKey={emailRefreshKey}
          onCompose={(c) => openEmailComposer(buildCasePrefill(overviewToUnified(c)))}
          onComposeToBroker={(b) =>
            openEmailComposer({
              to: b.brokerEmail ? [b.brokerEmail] : [],
              recipientFirstName: firstNameOf(b.brokerName),
              recipientType: "broker",
              caseRef: null
            })
          }
          onNewRound={(c) => setComposerCase(overviewToUnified(c))}
          onHistory={(c) => setHistoryCase(overviewToUnified(c))}
          onMonitoring={(c) => setMonitoringCase(overviewToUnified(c))}
        />
      )}

      {view === "brokers" && (
        <BrokerDirectory
          refreshKey={emailRefreshKey}
          onCompose={(list) =>
            openEmailComposer({
              to: list.map((b) => b.email).filter(Boolean),
              recipientFirstName: list.length === 1 ? firstNameOf(list[0].name) : undefined,
              recipientType: "broker",
              caseRef: null
            })
          }
        />
      )}

      {view === "bandeja" && (
        <EmailOutbox
          refreshKey={emailRefreshKey}
          onEditDraft={(record) => openEmailComposer(undefined, record)}
          onCompose={() => openEmailComposer()}
        />
      )}

      {view === "clientes" && (
      <>
      <div className="flex items-center gap-2">
        <div className="relative flex-1 max-w-md">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nombre, correo o broker..."
            className="w-full bg-[#0A182D] border border-gray-800 rounded-xl pl-9 pr-3 py-2.5 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-rose-500/50"
          />
        </div>
      </div>

      {error && <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-xs text-red-300">{error}</div>}

      {loading && cases === null ? (
        <div className="py-16 text-center text-gray-400 text-sm flex items-center justify-center gap-3">
          <Loader2 size={18} className="animate-spin text-rose-400" />
          <span>Cargando roster de Reparación de Crédito...</span>
        </div>
      ) : filteredCases.length === 0 ? (
        <div className="py-16 text-center text-gray-500 bg-[#0A182D]/40 border border-gray-800 rounded-2xl">
          Ningún cliente todavía — admite uno desde Mis Clientes o agrégalo aquí como cliente directo.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredCases.map((c) => (
            <div key={c.key} className="bg-[#0A182D]/50 border border-gray-800/80 rounded-2xl p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-extrabold text-white text-sm truncate">{c.name}</p>
                  <p className="text-[11px] text-gray-500 truncate">{c.email}</p>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full border text-[10px] font-extrabold uppercase tracking-wider shrink-0 ${
                    c.kind === "roster" ? "bg-cyan-500/10 text-cyan-400 border-cyan-500/30" : "bg-gray-800 text-gray-400 border-gray-700"
                  }`}
                >
                  {c.kind === "roster" ? "Directo" : "Admitido"}
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-gray-400">{STATUS_LABELS[c.status] || c.status}</span>
                <span className="text-gray-400">Ronda actual: <strong className="text-white">{c.currentRoundNumber}</strong></span>
              </div>
              {c.brokerName && <p className="text-[11px] text-gray-500">Broker: {c.brokerName}</p>}

              {(c.monitoringStatus === "inactive" || c.feeRoundStatus === "pending_review") && (
                <div className="flex flex-wrap gap-1.5">
                  {c.monitoringStatus === "inactive" && (
                    <span className="inline-flex items-center gap-1 px-2 py-1 bg-red-500/10 text-red-400 border border-red-500/30 rounded-lg text-[10px] font-bold">
                      <ShieldAlert size={11} /> Monitoreo inactivo
                    </span>
                  )}
                  {c.feeRoundStatus === "pending_review" && (
                    <span className="inline-flex items-center gap-1 px-2 py-1 bg-amber-500/10 text-amber-400 border border-amber-500/30 rounded-lg text-[10px] font-bold">
                      <AlertTriangle size={11} /> Fee pendiente
                    </span>
                  )}
                </div>
              )}

              <div className="flex items-center gap-2 pt-2 border-t border-gray-800/60">
                <button
                  type="button"
                  onClick={() => setComposerCase(c)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 rounded-xl text-[11px] font-bold transition-colors"
                >
                  <Send size={13} /> Nueva Ronda
                </button>
                <button
                  type="button"
                  onClick={() => openEmailComposer(buildCasePrefill(c))}
                  title={c.brokerEmail ? "Escribir un correo al broker de este cliente" : "Escribir un correo a este cliente"}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-[#05101F] hover:bg-gray-800 text-gray-300 border border-gray-800 rounded-xl text-[11px] font-bold transition-colors"
                >
                  <Mail size={13} /> Correo
                </button>
                <button
                  type="button"
                  onClick={() => setHistoryCase(c)}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-[#05101F] hover:bg-gray-800 text-gray-300 border border-gray-800 rounded-xl text-[11px] font-bold transition-colors"
                >
                  <History size={13} /> Historial
                </button>
                <button
                  type="button"
                  onClick={() => setMonitoringCase(c)}
                  title="Estado de cuenta de monitoreo"
                  className="inline-flex items-center justify-center p-2 bg-[#05101F] hover:bg-gray-800 text-gray-300 border border-gray-800 rounded-xl transition-colors"
                >
                  <ShieldAlert size={13} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      </>
      )}

      <AnimatePresence>
        {showAddRoster && <AddRosterClientModal onClose={() => setShowAddRoster(false)} onCreated={() => { setShowAddRoster(false); load(); bumpRefresh(); }} />}
      </AnimatePresence>

      <AnimatePresence>
        {composerCase && (
          <RoundComposerModal
            caseItem={composerCase}
            onClose={() => setComposerCase(null)}
            onSent={() => { setComposerCase(null); load(); bumpRefresh(); }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {historyCase && <RoundHistoryModal caseItem={historyCase} onClose={() => setHistoryCase(null)} />}
      </AnimatePresence>

      <AnimatePresence>
        {monitoringCase && (
          <MonitoringStatusModal
            caseItem={monitoringCase}
            onClose={() => setMonitoringCase(null)}
            onUpdated={() => { setMonitoringCase(null); load(); bumpRefresh(); }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {emailComposer && (
          <EmailComposerModal
            key={emailComposer.key}
            prefill={emailComposer.prefill}
            initialDraft={emailComposer.initialDraft}
            onClose={() => setEmailComposer(null)}
            onSent={() => {
              invalidateBrokerDirectory(); // "Último contacto" de los brokers cambió
              bumpRefresh();
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

// ==================================================
// Estado de cuenta de monitoreo — funciona para casos admitidos (vía
// /api/admin/cases, mismo campo que ya usa Torre de Control) y para el
// roster directo (vía /api/credit-repair/roster, construido para esto
// específicamente — antes esos clientes no tenían forma de marcarlo).
// ==================================================

function MonitoringStatusModal({ caseItem, onClose, onUpdated }: { caseItem: UnifiedCase; onClose: () => void; onUpdated: () => void }) {
  const { user } = useAuth();
  const [status, setStatus] = useState(caseItem.monitoringStatus || "unknown");
  const [saving, setSaving] = useState(false);
  const [notifying, setNotifying] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const patch = async (body: Record<string, unknown>) => {
    if (!user) return;
    const token = await user.getIdToken();
    if (caseItem.kind === "roster") {
      const res = await fetch("/api/credit-repair/roster", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ id: caseItem.rosterClientId, ...body })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo actualizar.");
    } else {
      const res = await fetch("/api/admin/cases", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ brokerId: caseItem.brokerId, clientId: caseItem.clientId, ...body })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo actualizar.");
    }
  };

  const handleSave = async (value: string) => {
    setSaving(true);
    setError("");
    try {
      await patch({ monitoringStatus: value || null });
      setStatus(value);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setSaving(false);
    }
  };

  const handleNotify = async () => {
    setNotifying(true);
    setError("");
    setMessage("");
    try {
      await patch({ monitoringStatus: "inactive", notifyMonitoringInactive: true });
      setMessage("Correo y notificación enviados.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setNotifying(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="bg-[#0A182D] border border-gray-800 rounded-2xl max-w-sm w-full p-6 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-white">Cuenta de Monitoreo</h3>
          <button
            onClick={() => { onUpdated(); onClose(); }}
            className="p-1.5 hover:bg-gray-800 rounded-lg"
          >
            <X size={16} className="text-gray-400" />
          </button>
        </div>
        <p className="text-[11px] text-gray-500">{caseItem.name}{caseItem.existingPlatform ? ` · ${caseItem.existingPlatform}` : ""}</p>

        <select
          value={status}
          onChange={(e) => handleSave(e.target.value)}
          disabled={saving}
          className="w-full bg-[#05101F] border border-gray-800 rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-rose-500/50 disabled:opacity-50"
        >
          <option value="unknown">Sin verificar</option>
          <option value="active">Cuenta Activa</option>
          <option value="inactive">Cuenta Inactiva / Sin Pagar</option>
        </select>

        {status === "inactive" && (
          <button
            type="button"
            onClick={handleNotify}
            disabled={notifying}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 rounded-xl text-xs font-bold transition-colors disabled:opacity-50"
          >
            <Mail size={14} /> {notifying ? "Enviando..." : "Notificar cuenta inactiva"}
          </button>
        )}

        {message && <p className="text-[11px] text-emerald-400">{message}</p>}
        {error && <p className="text-[11px] text-red-400">{error}</p>}
      </motion.div>
    </div>
  );
}

// ==================================================
// Alta rápida de cliente directo (sin broker / roster)
// ==================================================

interface RosterConflict {
  kind: "admitted" | "roster" | "broker_flag";
  message: string;
}

function AddRosterClientModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const { user } = useAuth();
  // El directorio es una carga pesada (lee los clientes de todos los brokers): solo se pide
  // cuando el staff empieza a buscar un broker, no por abrir el alta.
  const [loadBrokers, setLoadBrokers] = useState(false);
  const { brokers, loading: brokersLoading, error: brokersError, reload: reloadBrokers } = useBrokerDirectory(user, loadBrokers);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  // Broker asociado: se elige de la lista real (así nunca hay errores de tipeo en el correo al que
  // se le escribe). "Escribir a mano" queda para un broker que no está registrado en el Hub.
  const [selectedBroker, setSelectedBroker] = useState<BrokerDirectoryEntry | null>(null);
  const [brokerQuery, setBrokerQuery] = useState("");
  const [manualBroker, setManualBroker] = useState(false);
  const [linkedBrokerName, setLinkedBrokerName] = useState("");
  const [linkedBrokerEmail, setLinkedBrokerEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [conflicts, setConflicts] = useState<RosterConflict[] | null>(null);

  const brokerMatches = brokerQuery.trim() ? searchAndSortBrokers(brokers, brokerQuery, "name").slice(0, 6) : [];

  // Cualquier cambio en el formulario invalida el aviso de duplicados anterior.
  const edit = <T,>(setter: (v: T) => void) => (v: T) => {
    setter(v);
    setConflicts(null);
  };

  const handleSubmit = async (force = false) => {
    if (!user || !name.trim() || !email.trim() || submitting) return;
    // Texto escrito en "Buscar broker" sin elegir a nadie: se perdería en silencio y el
    // cliente quedaría sin broker.
    if (!selectedBroker && !manualBroker && brokerQuery.trim()) {
      setError("Elige un broker de la lista o borra la búsqueda para crear el cliente sin broker.");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const token = await user.getIdToken();
      const res = await fetch("/api/credit-repair/roster", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          phone: phone.trim() || undefined,
          linkedBrokerId: selectedBroker?.uid,
          linkedBrokerName: !selectedBroker && manualBroker ? linkedBrokerName.trim() || undefined : undefined,
          linkedBrokerEmail: !selectedBroker && manualBroker ? linkedBrokerEmail.trim() || undefined : undefined,
          force: force || undefined
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data.code === "conflict" && Array.isArray(data.conflicts)) {
        setConflicts(data.conflicts as RosterConflict[]);
        return;
      }
      if (!res.ok) throw new Error(data.error || "No se pudo crear el cliente.");
      // El servidor marca al broker como "tiene clientes" si no lo estaba: se refleja en la caché.
      if (selectedBroker) patchCachedBrokerFlag([selectedBroker.uid], "has_clients");
      else invalidateBrokerDirectory();
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass =
    "w-full bg-[#05101F] border border-gray-800 rounded-xl px-3 py-2.5 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-rose-500/50";

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="bg-[#0A182D] border border-gray-800 rounded-2xl max-w-md w-full max-h-[90vh] overflow-y-auto p-6 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-white">Nuevo Cliente Directo</h3>
          <button onClick={onClose} aria-label="Cerrar" className="p-1.5 hover:bg-gray-800 rounded-lg"><X size={16} className="text-gray-400" /></button>
        </div>
        <p className="text-[11px] text-gray-500">
          Para clientes de Reparación de Crédito sin broker real detrás, o donde un miembro del staff es su propio cliente. No pasa por el Master de Casos.
        </p>
        <div className="space-y-3">
          <input value={name} onChange={(e) => edit(setName)(e.target.value)} disabled={submitting} aria-label="Nombre completo" placeholder="Nombre completo" className={inputClass} />
          <input value={email} onChange={(e) => edit(setEmail)(e.target.value)} disabled={submitting} aria-label="Correo del cliente" placeholder="Correo" type="email" className={inputClass} />
          <input value={phone} onChange={(e) => setPhone(e.target.value)} aria-label="Teléfono" placeholder="Teléfono (opcional)" className={inputClass} />

          <div className="pt-2 border-t border-gray-800 space-y-3">
            <p className="text-[10px] uppercase font-bold text-gray-500">Broker asociado (opcional)</p>

            {selectedBroker ? (
              <div className="flex items-start justify-between gap-2 p-3 rounded-xl border border-rose-500/30 bg-rose-500/5">
                <div className="min-w-0 text-xs">
                  <p className="font-bold text-white truncate">{selectedBroker.name}</p>
                  <p className="text-gray-400 truncate">{selectedBroker.email || "Sin correo registrado"}</p>
                  <p className="text-[10px] text-gray-500 mt-0.5">
                    {selectedBroker.creditRepairClients} cliente{selectedBroker.creditRepairClients === 1 ? "" : "s"} de crédito en el Hub
                    {selectedBroker.creditRepairFlag ? ` · ${CREDIT_FLAG_LABEL[selectedBroker.creditRepairFlag]}` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => { setSelectedBroker(null); setConflicts(null); }}
                  disabled={submitting}
                  aria-label="Quitar broker"
                  className="p-1 rounded-md text-gray-400 hover:text-white"
                >
                  <X size={14} />
                </button>
              </div>
            ) : manualBroker ? (
              <>
                <input value={linkedBrokerName} onChange={(e) => setLinkedBrokerName(e.target.value)} aria-label="Nombre del broker" placeholder="Nombre del broker" className={inputClass} />
                <input value={linkedBrokerEmail} onChange={(e) => setLinkedBrokerEmail(e.target.value)} aria-label="Correo del broker" placeholder="Correo del broker" type="email" className={inputClass} />
                <button type="button" onClick={() => setManualBroker(false)} className="text-[11px] text-rose-300 hover:text-rose-200 font-bold">
                  Mejor buscarlo en la lista de brokers
                </button>
              </>
            ) : (
              <>
                <input
                  value={brokerQuery}
                  onChange={(e) => { setBrokerQuery(e.target.value); setLoadBrokers(true); setError(""); }}
                  onFocus={() => setLoadBrokers(true)}
                  disabled={submitting}
                  aria-label="Buscar broker"
                  placeholder={brokersLoading && brokers.length === 0 ? "Cargando brokers…" : "Buscar broker por nombre o correo"}
                  className={inputClass}
                />
                {brokersError && (
                  <p className="text-[11px] text-amber-300">
                    No se pudo cargar la lista de brokers: {brokersError}{" "}
                    <button type="button" onClick={() => void reloadBrokers()} className="font-bold underline">Reintentar</button>
                  </p>
                )}
                {brokerMatches.length > 0 && (
                  <ul className="rounded-xl border border-gray-800 divide-y divide-gray-800 overflow-hidden">
                    {brokerMatches.map((b) => (
                      <li key={b.uid}>
                        <button
                          type="button"
                          onClick={() => { setSelectedBroker(b); setBrokerQuery(""); setConflicts(null); setError(""); }}
                          disabled={submitting}
                          className="w-full text-left px-3 py-2 text-xs hover:bg-gray-800/60 disabled:opacity-50"
                        >
                          <span className="font-bold text-white">{b.name}</span>
                          <span className="block text-gray-400 truncate">{b.email || "Sin correo registrado"}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {brokerQuery.trim() && brokerMatches.length === 0 && !brokersLoading && !brokersError && (
                  <p className="text-[11px] text-gray-500">Ningún broker coincide.</p>
                )}
                <button type="button" onClick={() => setManualBroker(true)} className="text-[11px] text-gray-400 hover:text-white font-bold">
                  Su broker no está registrado: escribir a mano
                </button>
              </>
            )}
          </div>
        </div>

        {conflicts && (
          <div role="alert" className="space-y-2 p-3 rounded-xl border border-amber-500/40 bg-amber-500/10">
            <p className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
              <AlertTriangle size={13} /> Revisa antes de crear: posible duplicado
            </p>
            <ul className="list-disc pl-4 space-y-1 text-[11px] text-amber-100">
              {conflicts.map((c, i) => (
                <li key={i}>{c.message}</li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2 pt-1">
              <button type="button" onClick={() => setConflicts(null)} className="px-3 py-1.5 rounded-lg border border-gray-700 text-gray-200 hover:text-white text-[11px] font-bold">
                Corregir datos
              </button>
              <button
                type="button"
                onClick={() => void handleSubmit(true)}
                disabled={submitting}
                className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-[11px] font-bold disabled:opacity-50"
              >
                Crear de todos modos
              </button>
            </div>
          </div>
        )}

        {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
        {!conflicts && (
          <button
            type="button"
            onClick={() => void handleSubmit(false)}
            disabled={submitting || !name.trim() || !email.trim()}
            className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-rose-500 hover:bg-rose-400 disabled:bg-gray-700 disabled:text-gray-500 text-black font-bold rounded-xl text-sm transition-colors"
          >
            {submitting ? <Loader2 size={16} className="animate-spin" /> : <UserPlus size={16} />}
            {submitting ? "Revisando y creando..." : "Crear Cliente"}
          </button>
        )}
      </motion.div>
    </div>
  );
}

// ==================================================
// Composer de ronda — formulario estructurado -> borrador IA -> envío
// ==================================================

function RoundComposerModal({ caseItem, onClose, onSent }: { caseItem: UnifiedCase; onClose: () => void; onSent: () => void }) {
  const { user } = useAuth();
  const nextRound = caseItem.currentRoundNumber + 1;

  const [cutoffDate, setCutoffDate] = useState(new Date().toISOString().slice(0, 10));
  const [isFinalRound, setIsFinalRound] = useState(false);
  const [recipientType, setRecipientType] = useState<"broker" | "client_direct" | "self">(caseItem.brokerEmail ? "broker" : "client_direct");
  const [recipientEmail, setRecipientEmail] = useState(caseItem.brokerEmail || caseItem.email || "");
  const [recipientFirstName, setRecipientFirstName] = useState((caseItem.brokerName || caseItem.name || "").split(" ")[0] || "");

  const [scores, setScores] = useState<Record<"equifax" | "transunion" | "experian", BureauScoreInput>>({
    equifax: { value: "", delta: "" },
    transunion: { value: "", delta: "" },
    experian: { value: "", delta: "" }
  });
  const [scoreBracketLabel, setScoreBracketLabel] = useState("");
  const [deletions, setDeletions] = useState("0");
  const [additions, setAdditions] = useState("0");
  const [itemsRemoved, setItemsRemoved] = useState("");

  const [utilization, setUtilization] = useState<UtilizationRow[]>([]);
  const [chargeOffs, setChargeOffs] = useState<DerogatoryRow[]>([]);
  const [collections, setCollections] = useState<DerogatoryRow[]>([]);
  const [collectionsClean, setCollectionsClean] = useState(true);
  const [otherDamage, setOtherDamage] = useState("");
  const [identityIssues, setIdentityIssues] = useState("");

  const [diagnosisNarrative, setDiagnosisNarrative] = useState("");
  const [clientInstructions, setClientInstructions] = useState("");
  const [legalStrategy, setLegalStrategy] = useState("");

  const [attachments, setAttachments] = useState<File[]>([]);
  const [contextNote, setContextNote] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisStage, setAnalysisStage] = useState<"idle" | "extracting" | "drafting">("idle");
  const [hasAnalyzed, setHasAnalyzed] = useState(false);
  const [showManualDetails, setShowManualDetails] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  const buildDiagnosisPayload = () => ({
    utilization: utilization.map((u) => ({ issuer: u.issuer, pct: Number(u.pct) || 0, balance: Number(u.balance) || 0, limit: Number(u.limit) || 0 })),
    chargeOffs: chargeOffs.map((c) => ({ issuer: c.issuer, balance: Number(c.balance) || 0, status: c.status })),
    collections: collections.map((c) => ({ issuer: c.issuer, balance: Number(c.balance) || 0, status: c.status })),
    collectionsClean,
    other: otherDamage.trim() || undefined,
    identityIssues: identityIssues.split(",").map((s) => s.trim()).filter(Boolean)
  });

  // Flujo principal: un solo clic hace lo que Fernando ya hacía a mano en
  // Gemini — sube el/los PDF, la IA lee el reporte, calcula puntajes/cuentas
  // y redacta el correo completo. El borrador se arma directo de la
  // respuesta de extracción (no del estado, que todavía no se habría
  // actualizado) para encadenar ambos pasos sin esperar un re-render.
  const handleAnalyze = async () => {
    if (!user || attachments.length === 0) return;
    setAnalyzing(true);
    setAnalysisStage("extracting");
    setError("");
    try {
      // Igual que el Revisor de Reporte de Crédito: si TODOS los PDFs ya
      // traen texto legible, se manda texto (barato) en vez de rasterizar
      // cada página a imagen — rasterizar siempre era lo que hacía que un
      // reporte de solo un par de archivos ya superara el límite de tamaño
      // de solicitud de la plataforma por el overhead de base64 (confirmado
      // en producción: 413 "Content Too Large" con solo 2 adjuntos).
      // Si algún archivo es una foto/captura, o algún PDF sale escaneado, se
      // cae de vuelta al camino de imágenes para todos los adjuntos — mismo
      // modo para toda la solicitud, sin mezclar.
      const onlyPdfs = attachments.every((f) => f.type === "application/pdf");
      const pdfDocs: { doc: Awaited<ReturnType<typeof readPdfFile>>["doc"]; file: File }[] = [];
      let anyScanned = false;
      const textParts0: string[] = [];

      if (onlyPdfs) {
        // Siempre se leen TODOS los archivos (nunca se corta a medias) — si
        // alguno sale escaneado, igual hace falta el doc de cada uno para
        // rasterizarlos todos en el camino de imágenes más abajo.
        for (const file of attachments) {
          const { doc, text } = await readPdfFile(file);
          pdfDocs.push({ doc, file });
          if (looksScanned(text)) anyScanned = true;
          else textParts0.push(`=== ${file.name} ===\n${text}`);
        }
      }
      const textParts = onlyPdfs && !anyScanned ? textParts0 : null;

      const images: { mimeType: string; data: string }[] = [];
      let combinedText = "";

      if (textParts) {
        combinedText = textParts.join("\n\n");
      } else {
        for (const { doc } of pdfDocs) {
          if (images.length >= MAX_EXTRACTION_IMAGES) break;
          const blobs = await pdfPagesToImages(doc, MAX_EXTRACTION_IMAGES - images.length);
          for (const blob of blobs) images.push({ mimeType: "image/jpeg", data: await blobToBase64(blob) });
        }
        for (const file of attachments) {
          if (images.length >= MAX_EXTRACTION_IMAGES) break;
          if (file.type === "application/pdf") continue; // ya procesado arriba
          const blob = await compressImageFile(file);
          images.push({ mimeType: "image/jpeg", data: await blobToBase64(blob) });
        }
      }

      const contextText = `Cliente: ${caseItem.name}.${caseItem.brokerName ? ` Broker: ${caseItem.brokerName}.` : ""} Ronda ${nextRound}${
        isFinalRound ? " (final/de cierre)" : ""
      }.${contextNote.trim() ? ` ${contextNote.trim()}` : ""}`;

      const token = await user.getIdToken();
      const extractRes = await fetch("/api/credit-repair/round-reports/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(textParts ? { text: combinedText, contextText } : { images, contextText })
      });
      const extractData = await extractRes.json();
      if (!extractRes.ok) throw new Error(extractData.error || "No se pudo extraer el diagnóstico.");
      const ext = extractData.extraction;

      const scoresPayload = {
        equifax: { value: Number(ext.scores?.equifax?.value) || 0, delta: Number(ext.scores?.equifax?.delta) || 0 },
        transunion: { value: Number(ext.scores?.transunion?.value) || 0, delta: Number(ext.scores?.transunion?.delta) || 0 },
        experian: { value: Number(ext.scores?.experian?.value) || 0, delta: Number(ext.scores?.experian?.delta) || 0 }
      };
      const factorUpdatesPayload = {
        deletions: Number(ext.factorUpdates?.deletions) || 0,
        additions: Number(ext.factorUpdates?.additions) || 0,
        itemsRemoved: Array.isArray(ext.factorUpdates?.itemsRemoved) ? ext.factorUpdates.itemsRemoved : []
      };
      const diagnosisPayload = {
        utilization: (ext.diagnosis?.utilization || []).map((u: { issuer: string; pct: number; balance: number; limit: number }) => ({
          issuer: u.issuer, pct: Number(u.pct) || 0, balance: Number(u.balance) || 0, limit: Number(u.limit) || 0
        })),
        chargeOffs: (ext.diagnosis?.chargeOffs || []).map((c: { issuer: string; balance: number; status: string }) => ({
          issuer: c.issuer, balance: Number(c.balance) || 0, status: c.status
        })),
        collections: (ext.diagnosis?.collections || []).map((c: { issuer: string; balance: number; status: string }) => ({
          issuer: c.issuer, balance: Number(c.balance) || 0, status: c.status
        })),
        collectionsClean: Boolean(ext.diagnosis?.collectionsClean),
        other: ext.diagnosis?.other || undefined,
        identityIssues: Array.isArray(ext.diagnosis?.identityIssues) ? ext.diagnosis.identityIssues : []
      };

      // Refleja lo extraído en los campos manuales (colapsados por defecto,
      // ahí quedan por si hay que corregir algo) — el redactado de abajo ya
      // usa estos mismos valores directo de la respuesta, no de este estado.
      setScores({
        equifax: { value: String(ext.scores?.equifax?.value ?? ""), delta: String(ext.scores?.equifax?.delta ?? "") },
        transunion: { value: String(ext.scores?.transunion?.value ?? ""), delta: String(ext.scores?.transunion?.delta ?? "") },
        experian: { value: String(ext.scores?.experian?.value ?? ""), delta: String(ext.scores?.experian?.delta ?? "") }
      });
      setScoreBracketLabel(ext.scoreBracketLabel || "");
      setDeletions(String(factorUpdatesPayload.deletions));
      setAdditions(String(factorUpdatesPayload.additions));
      setItemsRemoved(factorUpdatesPayload.itemsRemoved.join(", "));
      setUtilization(diagnosisPayload.utilization.map((u: { issuer: string; pct: number; balance: number; limit: number }) => ({ issuer: u.issuer, pct: String(u.pct), balance: String(u.balance), limit: String(u.limit) })));
      setChargeOffs(diagnosisPayload.chargeOffs.map((c: { issuer: string; balance: number; status: string }) => ({ issuer: c.issuer, balance: String(c.balance), status: c.status })));
      setCollections(diagnosisPayload.collections.map((c: { issuer: string; balance: number; status: string }) => ({ issuer: c.issuer, balance: String(c.balance), status: c.status })));
      setCollectionsClean(diagnosisPayload.collectionsClean);
      setOtherDamage(diagnosisPayload.other || "");
      setIdentityIssues(diagnosisPayload.identityIssues.join(", "));

      setAnalysisStage("drafting");
      const draftRes = await fetch("/api/credit-repair/round-reports/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          clientName: caseItem.name,
          recipientName: recipientFirstName,
          recipientType,
          roundNumber: nextRound,
          isFinalRound,
          cutoffDate,
          scores: scoresPayload,
          scoreBracketLabel: ext.scoreBracketLabel || "",
          factorUpdates: factorUpdatesPayload,
          diagnosis: diagnosisPayload
        })
      });
      const draftData = await draftRes.json();
      if (!draftRes.ok) throw new Error(draftData.error || "No se pudo generar el borrador.");
      setDiagnosisNarrative(draftData.draft.diagnosisNarrative || "");
      setClientInstructions(draftData.draft.clientInstructions || "");
      setLegalStrategy(draftData.draft.legalStrategy || "");
      setHasAnalyzed(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setAnalyzing(false);
      setAnalysisStage("idle");
    }
  };

  const buildScoresPayload = () => ({
    equifax: { value: Number(scores.equifax.value) || 0, delta: Number(scores.equifax.delta) || 0 },
    transunion: { value: Number(scores.transunion.value) || 0, delta: Number(scores.transunion.delta) || 0 },
    experian: { value: Number(scores.experian.value) || 0, delta: Number(scores.experian.delta) || 0 }
  });

  const handleDraft = async () => {
    if (!user) return;
    setDrafting(true);
    setError("");
    try {
      const token = await user.getIdToken();
      const res = await fetch("/api/credit-repair/round-reports/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          clientName: caseItem.name,
          recipientName: recipientFirstName,
          recipientType,
          roundNumber: nextRound,
          isFinalRound,
          cutoffDate,
          scores: buildScoresPayload(),
          scoreBracketLabel,
          factorUpdates: { deletions: Number(deletions) || 0, additions: Number(additions) || 0, itemsRemoved: itemsRemoved.split(",").map((s) => s.trim()).filter(Boolean) },
          diagnosis: buildDiagnosisPayload()
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo generar el borrador.");
      setDiagnosisNarrative(data.draft.diagnosisNarrative || "");
      setClientInstructions(data.draft.clientInstructions || "");
      setLegalStrategy(data.draft.legalStrategy || "");
      setHasAnalyzed(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setDrafting(false);
    }
  };

  const handleSend = async () => {
    if (!user) return;
    if (!recipientEmail.trim() || !recipientFirstName.trim() || !diagnosisNarrative.trim() || !clientInstructions.trim() || !legalStrategy.trim()) {
      setError("Faltan campos requeridos — revisa el destinatario y las 3 secciones narrativas.");
      return;
    }
    setSending(true);
    setError("");
    try {
      const token = await user.getIdToken();
      const body = new FormData();
      if (caseItem.kind === "roster") body.append("rosterClientId", caseItem.rosterClientId!);
      else { body.append("brokerId", caseItem.brokerId!); body.append("clientId", caseItem.clientId!); }
      body.append("clientName", caseItem.name);
      body.append("isFinalRound", String(isFinalRound));
      body.append("cutoffDate", cutoffDate);
      body.append("scores", JSON.stringify(buildScoresPayload()));
      body.append("scoreBracketLabel", scoreBracketLabel);
      body.append("factorUpdates", JSON.stringify({ deletions: Number(deletions) || 0, additions: Number(additions) || 0, itemsRemoved: itemsRemoved.split(",").map((s) => s.trim()).filter(Boolean) }));
      body.append("diagnosis", JSON.stringify(buildDiagnosisPayload()));
      body.append("diagnosisNarrative", diagnosisNarrative);
      body.append("clientInstructions", clientInstructions);
      body.append("legalStrategy", legalStrategy);
      body.append("recipientEmail", recipientEmail.trim());
      body.append("recipientFirstName", recipientFirstName.trim());
      body.append("recipientType", recipientType);
      attachments.forEach((f) => body.append("attachments", f));

      const res = await fetch("/api/credit-repair/round-reports", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo enviar la ronda.");
      onSent();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="bg-[#0A182D] border border-rose-500/30 rounded-3xl max-w-3xl w-full max-h-[92vh] overflow-y-auto p-6 space-y-5"
      >
        <div className="flex items-center justify-between border-b border-gray-800 pb-4">
          <div>
            <span className="text-[10px] font-mono font-bold text-rose-400 uppercase tracking-widest">Centro de Rondas</span>
            <h3 className="text-lg font-extrabold text-white mt-1">Ronda {nextRound} — {caseItem.name}</h3>
          </div>
          <button onClick={onClose} className="p-2 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-400 hover:text-white"><X size={18} /></button>
        </div>

        {error && <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-xs text-red-300">{error}</div>}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-[10px] uppercase font-bold text-gray-400 mb-1">Fecha de corte</label>
            <input type="date" value={cutoffDate} onChange={(e) => setCutoffDate(e.target.value)} className="w-full bg-[#05101F] border border-gray-800 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-rose-500/50" />
          </div>
          <div>
            <label className="block text-[10px] uppercase font-bold text-gray-400 mb-1">Destinatario</label>
            <select value={recipientType} onChange={(e) => setRecipientType(e.target.value as typeof recipientType)} className="w-full bg-[#05101F] border border-gray-800 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-rose-500/50">
              <option value="broker">Broker</option>
              <option value="client_direct">Cliente directo</option>
              <option value="self">Staff interno (su propio expediente)</option>
            </select>
          </div>
          <label className="flex items-center gap-2 pt-5 text-xs text-gray-300">
            <input type="checkbox" checked={isFinalRound} onChange={(e) => setIsFinalRound(e.target.checked)} className="accent-rose-500" />
            Ronda final (sin fee)
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <input value={recipientFirstName} onChange={(e) => setRecipientFirstName(e.target.value)} placeholder="Primer nombre del destinatario" className="w-full bg-[#05101F] border border-gray-800 rounded-lg px-3 py-2 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-rose-500/50" />
          <input value={recipientEmail} onChange={(e) => setRecipientEmail(e.target.value)} placeholder="Correo del destinatario" type="email" className="w-full bg-[#05101F] border border-gray-800 rounded-lg px-3 py-2 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-rose-500/50" />
        </div>

        <div className="bg-cyan-500/5 border border-cyan-500/20 rounded-xl p-4 space-y-3">
          <p className="text-[10px] uppercase font-bold text-cyan-400">Sube el reporte y deja que la IA redacte el correo</p>
          <label className="flex items-center gap-2 px-4 py-3 bg-[#05101F] border border-dashed border-gray-700 hover:border-cyan-500/40 rounded-xl cursor-pointer text-xs text-gray-400">
            <Paperclip size={14} />
            {attachments.length > 0 ? `${attachments.length} archivo(s) seleccionado(s)` : "Arrastra o selecciona el/los PDF o imágenes del reporte de esta ronda"}
            <input
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp,application/pdf"
              className="hidden"
              onChange={(e) => { setAttachments(Array.from(e.target.files || [])); setHasAnalyzed(false); }}
            />
          </label>
          <input
            value={contextNote}
            onChange={(e) => setContextNote(e.target.value)}
            placeholder='Nota rápida opcional (ej. "la ronda anterior fue la 4, ahora vamos a la 5")'
            className="w-full bg-[#05101F] border border-gray-800 rounded-lg px-3 py-2 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-cyan-500/50"
          />
          <button
            type="button"
            onClick={handleAnalyze}
            disabled={analyzing || attachments.length === 0}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 bg-cyan-500 hover:bg-cyan-400 disabled:bg-gray-700 disabled:text-gray-500 text-black font-extrabold rounded-xl text-xs transition-colors"
          >
            {analyzing ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
            {analyzing
              ? (analysisStage === "extracting" ? "Leyendo documentos..." : "Redactando en tu voz...")
              : (hasAnalyzed ? "Volver a Analizar y Redactar" : "Analizar y Redactar con IA")}
          </button>
          <p className="text-[10px] text-gray-500">
            Estos mismos archivos se adjuntan al correo final — no hace falta subirlos dos veces. La IA lee el reporte, calcula los puntajes/cuentas y redacta las 3 secciones del correo abajo, listas para revisar y enviar.
          </p>
        </div>

        {hasAnalyzed && (
          <div className="space-y-3">
            <NarrativeField label="Diagnóstico Estratégico y Daño Activo" value={diagnosisNarrative} onChange={setDiagnosisNarrative} />
            <NarrativeField label="Tu Jugada Operativa (instrucciones al cliente)" value={clientInstructions} onChange={setClientInstructions} />
            <NarrativeField label={isFinalRound ? "Plan de Mantenimiento" : `Nuestra Jugada Legal (Ronda ${nextRound + 1})`} value={legalStrategy} onChange={setLegalStrategy} />
          </div>
        )}

        <div className="border border-gray-800 rounded-xl overflow-hidden">
          <button
            type="button"
            onClick={() => setShowManualDetails((v) => !v)}
            className="w-full flex items-center justify-between px-4 py-3 bg-[#05101F] text-xs font-bold text-gray-300 hover:text-white transition-colors"
          >
            <span>Ver/editar datos extraídos (puntajes, cuentas y otros)</span>
            {showManualDetails ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
          {showManualDetails && (
            <div className="p-4 space-y-3 border-t border-gray-800">
              <div className="bg-[#05101F] border border-gray-800 rounded-xl p-4 space-y-3">
                <p className="text-[10px] uppercase font-bold text-gray-500">Puntajes de esta ronda</p>
                <div className="grid grid-cols-3 gap-3">
                  {(["equifax", "transunion", "experian"] as const).map((bureau) => (
                    <div key={bureau} className="space-y-1.5">
                      <p className="text-[10px] text-gray-400 uppercase font-bold">{bureau}</p>
                      <input
                        type="number"
                        placeholder="Puntaje"
                        value={scores[bureau].value}
                        onChange={(e) => setScores((s) => ({ ...s, [bureau]: { ...s[bureau], value: e.target.value } }))}
                        className="w-full bg-[#0A182D] border border-gray-800 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-rose-500/50"
                      />
                      <input
                        type="number"
                        placeholder="+/- pts"
                        value={scores[bureau].delta}
                        onChange={(e) => setScores((s) => ({ ...s, [bureau]: { ...s[bureau], delta: e.target.value } }))}
                        className="w-full bg-[#0A182D] border border-gray-800 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-rose-500/50"
                      />
                    </div>
                  ))}
                </div>
                <input value={scoreBracketLabel} onChange={(e) => setScoreBracketLabel(e.target.value)} placeholder='Franja general (ej. "Fair", "Bad", "Good/Very Good")' className="w-full bg-[#0A182D] border border-gray-800 rounded-lg px-3 py-2 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-rose-500/50" />
              </div>

              <div className="bg-[#05101F] border border-gray-800 rounded-xl p-4 space-y-3">
                <p className="text-[10px] uppercase font-bold text-gray-500">Actualización de esta ronda</p>
                <div className="grid grid-cols-2 gap-3">
                  <input type="number" placeholder="Eliminaciones" value={deletions} onChange={(e) => setDeletions(e.target.value)} className="w-full bg-[#0A182D] border border-gray-800 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-rose-500/50" />
                  <input type="number" placeholder="Adiciones nuevas" value={additions} onChange={(e) => setAdditions(e.target.value)} className="w-full bg-[#0A182D] border border-gray-800 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-rose-500/50" />
                </div>
                <input value={itemsRemoved} onChange={(e) => setItemsRemoved(e.target.value)} placeholder="Elementos eliminados, separados por coma" className="w-full bg-[#0A182D] border border-gray-800 rounded-lg px-3 py-2 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-rose-500/50" />
              </div>

              <DiagnosisRowsEditor title="Utilización" rows={utilization} setRows={setUtilization} fields={["issuer", "pct", "balance", "limit"]} />
              <DiagnosisRowsEditor title="Charge-Offs" rows={chargeOffs} setRows={setChargeOffs} fields={["issuer", "balance", "status"]} />
              <DiagnosisRowsEditor title="Colecciones" rows={collections} setRows={setCollections} fields={["issuer", "balance", "status"]} />

              <label className="flex items-center gap-2 text-xs text-gray-300">
                <input type="checkbox" checked={collectionsClean} onChange={(e) => setCollectionsClean(e.target.checked)} className="accent-rose-500" />
                Sin colecciones activas (clean slate)
              </label>

              <textarea value={otherDamage} onChange={(e) => setOtherDamage(e.target.value)} placeholder="Otro daño relevante (ej. morosidad histórica) — opcional" rows={2} className="w-full bg-[#05101F] border border-gray-800 rounded-xl px-3 py-2.5 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-rose-500/50" />

              <input
                value={identityIssues}
                onChange={(e) => setIdentityIssues(e.target.value)}
                placeholder="Datos personales desactualizados (nombre, fecha de nacimiento, dirección, empleador) — separados por coma, opcional"
                className="w-full bg-[#05101F] border border-gray-800 rounded-xl px-3 py-2.5 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-rose-500/50"
              />

              <button
                type="button"
                onClick={handleDraft}
                disabled={drafting}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 rounded-xl text-xs font-bold transition-colors disabled:opacity-50"
              >
                {drafting ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
                {drafting ? "Redactando..." : "Regenerar borrador con estos datos"}
              </button>
            </div>
          )}
        </div>

        {attachments.length > 0 && (
          <p className="text-[11px] text-gray-500 flex items-center gap-1.5">
            <Paperclip size={12} /> {attachments.length} adjunto(s) del Paso 1 se enviarán con este correo.
          </p>
        )}

        <button
          type="button"
          onClick={handleSend}
          disabled={sending}
          className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-rose-500 hover:bg-rose-400 disabled:bg-gray-700 disabled:text-gray-500 text-black font-bold rounded-xl text-sm transition-colors"
        >
          {sending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
          {sending ? "Enviando..." : "Enviar Ronda"}
        </button>
      </motion.div>
    </div>
  );
}

function NarrativeField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <label className="block text-[10px] uppercase font-bold text-gray-400 mb-1.5">{label}</label>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={5}
        className="w-full bg-[#05101F] border border-gray-800 rounded-xl px-3 py-2.5 text-xs text-gray-200 leading-relaxed focus:outline-none focus:border-rose-500/50"
        placeholder="Genera el borrador con IA o escribe directamente..."
      />
    </div>
  );
}

function DiagnosisRowsEditor<T extends Record<string, string>>({
  title,
  rows,
  setRows,
  fields
}: {
  title: string;
  rows: T[];
  setRows: (rows: T[]) => void;
  fields: (keyof T)[];
}) {
  const addRow = () => {
    const empty = Object.fromEntries(fields.map((f) => [f, ""])) as T;
    setRows([...rows, empty]);
  };
  const updateRow = (idx: number, field: keyof T, value: string) => {
    setRows(rows.map((r, i) => (i === idx ? { ...r, [field]: value } : r)));
  };
  const removeRow = (idx: number) => setRows(rows.filter((_, i) => i !== idx));

  return (
    <div className="bg-[#05101F] border border-gray-800 rounded-xl p-4 space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-[10px] uppercase font-bold text-gray-500">{title}</p>
        <button type="button" onClick={addRow} className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-400 hover:text-rose-300">
          <Plus size={12} /> Agregar
        </button>
      </div>
      {rows.length === 0 && <p className="text-[11px] text-gray-600">Sin cuentas registradas.</p>}
      {rows.map((row, idx) => (
        <div key={idx} className="flex items-center gap-2">
          {fields.map((field) => (
            <input
              key={String(field)}
              value={row[field]}
              onChange={(e) => updateRow(idx, field, e.target.value)}
              placeholder={String(field)}
              className="flex-1 min-w-0 bg-[#0A182D] border border-gray-800 rounded-lg px-2 py-1.5 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-rose-500/50"
            />
          ))}
          <button type="button" onClick={() => removeRow(idx)} className="shrink-0 p-1.5 text-gray-500 hover:text-red-400">
            <Trash2 size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

// ==================================================
// Historial de rondas (línea de tiempo) de un caso
// ==================================================

function RoundHistoryModal({ caseItem, onClose }: { caseItem: UnifiedCase; onClose: () => void }) {
  const { user } = useAuth();
  const [rounds, setRounds] = useState<RoundHistoryEntry[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!user) return;
    setTimeout(async () => {
      setLoading(true);
      setError("");
      try {
        const token = await user.getIdToken();
        const res = await fetch(`/api/credit-repair/round-reports?${caseRefParams(caseItem)}`, { headers: { Authorization: `Bearer ${token}` } });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "No se pudo cargar el historial.");
        setRounds(data.rounds || []);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Error desconocido");
      } finally {
        setLoading(false);
      }
    }, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, caseItem.key]);

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="bg-[#0A182D] border border-gray-800 rounded-3xl max-w-2xl w-full max-h-[85vh] overflow-y-auto p-6 space-y-4"
      >
        <div className="flex items-center justify-between border-b border-gray-800 pb-4">
          <h3 className="text-lg font-extrabold text-white">Historial — {caseItem.name}</h3>
          <button onClick={onClose} className="p-2 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-400 hover:text-white"><X size={18} /></button>
        </div>

        {error && <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-xs text-red-300">{error}</div>}

        {loading && rounds === null ? (
          <div className="py-10 text-center text-gray-400 text-sm flex items-center justify-center gap-3">
            <Loader2 size={18} className="animate-spin text-rose-400" /> Cargando historial...
          </div>
        ) : (rounds || []).length === 0 ? (
          <p className="text-xs text-gray-500 py-6 text-center">Todavía no se ha enviado ninguna ronda para este cliente.</p>
        ) : (
          <div className="space-y-3">
            {(rounds || []).map((r) => (
              <div key={r.id} className="bg-[#05101F] border border-gray-800 rounded-xl p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-bold text-white">
                    Ronda {r.roundNumber}{r.isFinalRound ? " (Final)" : ""}
                  </p>
                  <span className="text-[10px] text-gray-500">{r.cutoffDate}</span>
                </div>
                <div className="flex items-center gap-4 text-[11px] text-gray-400">
                  <span>Equifax {r.scores.equifax.value}</span>
                  <span>TransUnion {r.scores.transunion.value}</span>
                  <span>Experian {r.scores.experian.value}</span>
                  <span className="text-gray-500">· {r.scoreBracketLabel}</span>
                </div>
                <div className="flex items-center gap-2 text-[11px] text-gray-500">
                  <Mail size={12} /> {r.recipientEmail} ({r.recipientType})
                  {r.sentAt && <CheckCircle2 size={12} className="text-emerald-400 ml-2" />}
                </div>
                {r.attachments.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {r.attachments.map((a, idx) =>
                      a.url ? (
                        <a key={idx} href={a.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 px-2 py-1 bg-[#0A182D] border border-gray-800 hover:border-cyan-500/40 rounded-lg text-[10px] text-gray-300">
                          <ExternalLink size={10} /> {a.fileName}
                        </a>
                      ) : null
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </motion.div>
    </div>
  );
}
