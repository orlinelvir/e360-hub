"use client";

import { useState, useMemo, useCallback, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Search,
  Mail,
  Phone,
  CheckCircle2,
  Clock,
  AlertTriangle,
  XCircle,
  Edit3,
  X,
  Loader2,
  ThumbsUp,
  ThumbsDown,
  Banknote,
  MessageSquare,
  FileText,
  Paperclip,
  Download,
  Send,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Layers,
  Lock,
  Eye,
  EyeOff,
  PauseCircle,
  PlayCircle,
  Trash2,
  Archive,
  ArchiveRestore,
  Users,
  CreditCard,
  ShieldAlert,
  ShieldCheck,
  Image as ImageIcon
} from "lucide-react";
import { CaseNote, CaseNoteCategory, CaseDocument } from "../../types";
import {
  ReviewStatus,
  SyncStatus,
  CreditRepairStatus,
  REVIEW_STATUS_META,
  SYNC_STATUS_META,
  VALID_REVIEW_STATUSES,
  VALID_CREDIT_REPAIR_STATUSES,
  CREDIT_REPAIR_STATUS_META,
  isValidCreditRepairStatus,
  VALID_FUNDING_STAGES,
  FUNDING_STAGE_META,
  VALID_MONITORING_STATUSES,
  MONITORING_STATUS_META
} from "@/lib/services/case-status";
import { useHubHeaderOffset } from "../../hooks/useHubHeaderOffset";

export interface CaseItem {
  id: string;
  brokerId: string;
  brokerName: string;
  brokerEmail: string;
  brokerTier: string;
  name: string;
  email: string;
  phone: string;
  serviceName: string;
  serviceId?: string;
  pipelineCluster: string;
  amount: number;
  estimatedCommission: number;
  reviewStatus: string;
  syncStatus: string;
  createdAt: string;
  lastActivity?: string;
  notes?: string;
  adminNotes?: string;
  ghlContactId?: string;
  ghlOpportunityId?: string;
  // Solo Reparación de Crédito — no tiene Monto/Comisión (no maneja comisión
  // en el Hub, eso lo decide el broker directamente), en su lugar se muestra
  // el estado de la ronda de seguimiento de $10/mes.
  feeRoundNumber?: number;
  feeRoundStatus?: string;
  // Solo Reparación de Crédito — vocabulario propio (Activo/Pausado/
  // Cancelado/Declinado), separado del reviewStatus genérico que usan las
  // demás verticales. Ver lib/services/case-status.ts.
  creditRepairStatus?: string;
  // Solo Reparación de Crédito — ver checklist en el modal de detalle.
  officialFormConfirmed?: boolean;
  // Archivado — reversible, distinto del borrado permanente. Ver
  // "Centro de Duplicados" más abajo en este archivo.
  archived?: boolean;
  archivedAt?: string;
  archivedBy?: string;
  archivedReason?: string;
  // Solo Financiamiento/Real Estate — sub-etapa visible también para el
  // broker. El nombre del prestamista NUNCA viaja en este objeto a
  // propósito — ver CreditRepairCredentials-style reveal más abajo
  // (/api/admin/cases/financing, carga solo bajo demanda).
  fundingStage?: string;
  // Solo Reparación de Crédito — estado de la cuenta de monitoreo del
  // cliente (dato manual, CRC no lo expone por API). A diferencia del
  // prestamista, SÍ es visible para el broker.
  monitoringStatus?: string;
  monitoringStatusUpdatedAt?: string;
  // Señal de "radar" de Credit Repair Cloud — ya se guardaba al admitir,
  // antes nunca se exponía en el Master de Casos.
  crcSynced?: boolean;
  crcSyncError?: string;
  crcLeadId?: string;
}

interface FeeRoundDetail {
  id: string;
  roundNumber: number;
  status: string;
  createdAt: string;
  proofUrl: string | null;
  // Lectura de IA (ver /api/broker/clients/fee-proof) — nunca se le muestra
  // al broker, solo a staff en este modal/tablero.
  aiVerification?: {
    skipped: boolean;
    skipReason?: string;
    looksValid?: boolean;
    confidenceLabel?: "alta" | "media" | "baja";
    extractedAmount?: number | null;
    concerns?: string[];
  } | null;
}

interface CreditRepairCredentials {
  exists: boolean;
  hasExistingSubscription?: boolean;
  existingPlatform?: string;
  idType?: "ssn" | "itin";
  credentialEmail?: string;
  credentialPassword?: string;
  credentialToken?: string;
  last4Ssn?: string;
}

interface AdminCasesTabProps {
  cases: CaseItem[];
  loading: boolean;
  onRefresh: () => void;
  // Para saltar directo a un caso desde otra pestaña (ej. "casos atrasados"
  // en Actividad del Staff) en vez de solo mostrar el nombre sin acción posible.
  focusCase?: { brokerId: string; clientId: string } | null;
  onFocusCaseHandled?: () => void;
  // Borrar una admisión es irreversible — se oculta por completo para
  // cualquier rol que no sea admin estricto, igual que ya exige
  // DELETE /api/admin/cases server-side.
  isFullAdmin?: boolean;
}

const CLUSTER_META: Record<string, { emoji: string; label: string }> = {
  fondeo_rapido: { emoji: "💳", label: "Fondeo Rápido (MCA, Loans)" },
  real_estate: { emoji: "🏠", label: "Real Estate & Hipotecas" },
  credit_repair: { emoji: "⚖️", label: "Reparación de Crédito" },
  debt_consolidation: { emoji: "🤝", label: "Negociación de Deudas (AdiosDeudas)" },
  seguros: { emoji: "🛡️", label: "Seguros & Pólizas" },
  corporativo: { emoji: "🏢", label: "Corporativo (LLC, Taxes)" }
};

type SortKey = "name" | "amount" | "estimatedCommission" | "reviewStatus" | "createdAt";

// ---- Centro de Duplicados — normalización + unión de grupos ----
// Alta confianza: mismo correo o teléfono normalizado, dentro del mismo
// broker. Media confianza: nombres con ≥80% de coincidencia de tokens
// (cubre mayúsculas distintas y un nombre adicional agregado) sin contacto
// exacto compartido. Todo client-side — `cases` ya trae todo en memoria.
const normalizeEmail = (email: string) => email.trim().toLowerCase();
const normalizePhone = (phone: string) => phone.replace(/\D/g, "");
const normalizeNameForMatch = (name: string) =>
  name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
const nameTokens = (name: string) => normalizeNameForMatch(name).split(/\s+/).filter(Boolean);

function nameSimilarity(a: string, b: string): number {
  const ta = nameTokens(a);
  const tb = nameTokens(b);
  if (!ta.length || !tb.length) return 0;
  const [shorter, longer] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  const longerSet = new Set(longer);
  const matched = shorter.filter((t) => longerSet.has(t)).length;
  return matched / shorter.length;
}

interface DuplicateGroup {
  key: string;
  brokerName: string;
  cases: CaseItem[];
}

// Union-Find simple, por broker — evita O(n²) comparaciones de contacto
// exacto (el O(n²) de nombre, en cambio, sí se necesita para media
// confianza, pero se acota por broker, no por el total de casos).
class DisjointSet {
  private parent = new Map<string, string>();
  add(id: string) {
    if (!this.parent.has(id)) this.parent.set(id, id);
  }
  find(id: string): string {
    let root = id;
    while (this.parent.get(root) !== root) root = this.parent.get(root)!;
    return root;
  }
  union(a: string, b: string) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

function findDuplicateGroups(cases: CaseItem[]): { highGroups: DuplicateGroup[]; mediumGroups: DuplicateGroup[]; total: number } {
  const activeCases = cases.filter((c) => !c.archived);
  const byBroker = new Map<string, CaseItem[]>();
  activeCases.forEach((c) => {
    if (!byBroker.has(c.brokerId)) byBroker.set(c.brokerId, []);
    byBroker.get(c.brokerId)!.push(c);
  });

  const highGroups: DuplicateGroup[] = [];
  const mediumGroups: DuplicateGroup[] = [];

  byBroker.forEach((brokerCases, brokerId) => {
    // --- Alta confianza: mismo correo o teléfono normalizado ---
    const highDsu = new DisjointSet();
    brokerCases.forEach((c) => highDsu.add(c.id));
    const emailMap = new Map<string, string>();
    const phoneMap = new Map<string, string>();
    brokerCases.forEach((c) => {
      const em = normalizeEmail(c.email || "");
      const ph = normalizePhone(c.phone || "");
      if (em) {
        if (emailMap.has(em)) highDsu.union(c.id, emailMap.get(em)!);
        else emailMap.set(em, c.id);
      }
      if (ph && ph.length >= 7) {
        if (phoneMap.has(ph)) highDsu.union(c.id, phoneMap.get(ph)!);
        else phoneMap.set(ph, c.id);
      }
    });

    const highBuckets = new Map<string, CaseItem[]>();
    brokerCases.forEach((c) => {
      const root = highDsu.find(c.id);
      if (!highBuckets.has(root)) highBuckets.set(root, []);
      highBuckets.get(root)!.push(c);
    });
    highBuckets.forEach((items) => {
      if (items.length > 1) {
        highGroups.push({ key: `h-${brokerId}-${items[0].id}`, brokerName: items[0].brokerName, cases: items });
      }
    });

    // --- Media confianza: nombres muy similares, SIN ya estar agrupados
    // por contacto exacto arriba (si ya comparten correo/teléfono, ya
    // aparecieron en highGroups — no duplicar el aviso). ---
    const mediumDsu = new DisjointSet();
    brokerCases.forEach((c) => mediumDsu.add(c.id));
    for (let i = 0; i < brokerCases.length; i++) {
      for (let j = i + 1; j < brokerCases.length; j++) {
        const a = brokerCases[i];
        const b = brokerCases[j];
        if (highDsu.find(a.id) === highDsu.find(b.id)) continue;
        if (nameSimilarity(a.name, b.name) >= 0.8) mediumDsu.union(a.id, b.id);
      }
    }
    const mediumBuckets = new Map<string, CaseItem[]>();
    brokerCases.forEach((c) => {
      const root = mediumDsu.find(c.id);
      if (!mediumBuckets.has(root)) mediumBuckets.set(root, []);
      mediumBuckets.get(root)!.push(c);
    });
    mediumBuckets.forEach((items) => {
      if (items.length > 1) {
        mediumGroups.push({ key: `m-${brokerId}-${items[0].id}`, brokerName: items[0].brokerName, cases: items });
      }
    });
  });

  return { highGroups, mediumGroups, total: highGroups.length + mediumGroups.length };
}

// Plantillas rápidas para "Notas para el Broker" en casos de Reparación de
// Crédito — ese tab YA dispara un correo real al broker (sendBrokerNoteEmail),
// solo le faltaba ser específico a esta vertical en vez de un cuadro en
// blanco. El staff puede editar el texto antes de enviarlo.
const CREDIT_REPAIR_NOTE_TEMPLATES: { label: string; text: string }[] = [
  {
    label: "Documento pendiente",
    text: "Hola, nos falta un documento para continuar con el caso de Reparación de Crédito: [especifica cuál]. Por favor súbelo o pide que el cliente lo complete lo antes posible."
  },
  {
    label: "Ronda procesada",
    text: "Tu cliente completó exitosamente la ronda de seguimiento de este mes. Te avisamos si necesitamos algo más de tu parte."
  },
  {
    label: "Actualización general",
    text: "Actualización sobre el caso de Reparación de Crédito de tu cliente: "
  }
];

// Definido fuera de AdminCasesTab (no inline) para que no se recree en cada
// render — ver react-hooks/static-components.
function RowGroup({
  badge,
  count,
  items,
  collapsed,
  onToggle,
  renderRow
}: {
  badge: React.ReactNode;
  count: number;
  items: CaseItem[];
  collapsed: boolean;
  onToggle: () => void;
  renderRow: (c: CaseItem) => React.ReactNode;
}) {
  return (
    <>
      <tr>
        <td colSpan={8} className="p-0 border-y border-gray-800">
          <button
            type="button"
            onClick={onToggle}
            className="w-full flex items-center gap-2.5 px-4 py-2.5 bg-[#05101F] hover:bg-[#0A182D] transition-colors text-left"
          >
            {collapsed ? <ChevronRight size={14} className="text-gray-500 shrink-0" /> : <ChevronDown size={14} className="text-gray-500 shrink-0" />}
            {badge}
            <span className="text-[10px] text-gray-500 font-mono">({count})</span>
          </button>
        </td>
      </tr>
      {!collapsed && items.map((c) => renderRow(c))}
    </>
  );
}

// Una fila compacta de caso dentro de una tarjeta de grupo duplicado — no es
// la misma fila de tabla que el feed principal (ahí no caben radios de
// selección ni hace falta tanto detalle, el grupo ya es pequeño).
function DuplicateCaseRow({
  c,
  selectable,
  selected,
  onSelect,
  onArchiveIndividual,
  onDeleteIndividual,
  getStatusBadge,
  formatMoney
}: {
  c: CaseItem;
  selectable: boolean;
  selected?: boolean;
  onSelect?: () => void;
  onArchiveIndividual?: () => void;
  onDeleteIndividual?: () => void;
  getStatusBadge: (st: string) => React.ReactNode;
  formatMoney: (n: number) => string;
}) {
  return (
    <div className="flex items-center gap-3 px-3.5 py-2.5 rounded-xl bg-[#05101F] border border-gray-800">
      {selectable && (
        <input
          type="radio"
          checked={!!selected}
          onChange={onSelect}
          className="shrink-0 accent-cyan-500"
          title="Conservar este caso"
        />
      )}
      <div className="min-w-0 flex-1">
        <p className="text-xs font-bold text-white truncate">{c.name || "Sin nombre"}</p>
        <p className="text-[11px] text-gray-500 truncate">
          {c.email || "—"} · {c.phone || "—"} · {c.serviceName}
        </p>
        <p className="text-[10px] text-gray-600 font-mono mt-0.5">{c.createdAt || "—"} · {c.brokerName}</p>
      </div>
      {c.amount > 0 && <span className="text-[11px] font-mono text-emerald-400 shrink-0">{formatMoney(c.amount)}</span>}
      {getStatusBadge(c.reviewStatus)}
      {onArchiveIndividual && (
        <button
          type="button"
          onClick={onArchiveIndividual}
          className="shrink-0 px-2.5 py-1.5 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/30 rounded-lg text-[10px] font-bold transition-colors flex items-center gap-1"
        >
          <Archive size={12} />
          <span>Archivar</span>
        </button>
      )}
      {onDeleteIndividual && (
        <button
          type="button"
          onClick={onDeleteIndividual}
          className="shrink-0 px-2.5 py-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 rounded-lg text-[10px] font-bold transition-colors flex items-center gap-1"
        >
          <Trash2 size={12} />
          <span>Eliminar</span>
        </button>
      )}
    </div>
  );
}

// Confirmación para el borrado PERMANENTE de uno o varios duplicados — a
// diferencia del borrado de un solo caso en el modal de detalle (que pide
// escribir el nombre exacto), aquí puede haber varios nombres a la vez, así
// que la fricción equivalente es escribir la palabra "ELIMINAR". Se usa
// tanto para el borrado masivo (grupo de alta confianza) como para el
// borrado individual (fila de media confianza).
function ConfirmDeleteModal({
  casesToDelete,
  keepCase,
  deleting,
  error,
  onCancel,
  onConfirm
}: {
  casesToDelete: CaseItem[];
  keepCase?: CaseItem;
  deleting: boolean;
  error: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const [confirmText, setConfirmText] = useState("");

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="bg-[#0A182D] border border-red-500/40 rounded-2xl p-6 max-w-md w-full shadow-2xl space-y-4"
      >
        <div className="flex items-center gap-2 text-red-400">
          <AlertTriangle size={18} />
          <h4 className="font-extrabold text-sm">Eliminar permanentemente</h4>
        </div>

        {keepCase && (
          <p className="text-xs text-gray-400 leading-relaxed">
            Se conservará: <strong className="text-white">{keepCase.name}</strong> ({keepCase.serviceName})
          </p>
        )}

        <div className="space-y-1.5">
          <p className="text-xs text-gray-400">
            Se borrarán <strong className="text-red-300">{casesToDelete.length}</strong> caso(s), con todas sus notas,
            documentos y archivos adjuntos. <strong className="text-red-300">No se puede deshacer.</strong>
          </p>
          <div className="bg-[#05101F] border border-gray-800 rounded-xl p-2.5 space-y-1 max-h-32 overflow-y-auto">
            {casesToDelete.map((c) => (
              <p key={c.id} className="text-[11px] text-gray-300 truncate">
                • {c.name} ({c.serviceName})
              </p>
            ))}
          </div>
        </div>

        {error && <p className="text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg p-2.5">{error}</p>}

        <div>
          <label className="block text-[10px] uppercase font-bold text-gray-400 mb-1">
            Escribe ELIMINAR para confirmar
          </label>
          <input
            type="text"
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            placeholder="ELIMINAR"
            className="w-full bg-[#05101F] border border-gray-800 focus:border-red-400 rounded-xl px-3.5 py-2.5 text-white placeholder-gray-600 outline-none transition-colors text-xs"
          />
        </div>

        <div className="flex items-center justify-end gap-3 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 rounded-xl border border-gray-700 text-gray-300 hover:bg-gray-800 transition-colors text-xs font-semibold"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={deleting || confirmText.trim().toUpperCase() !== "ELIMINAR"}
            className="px-4 py-2 bg-red-500 hover:bg-red-400 text-black rounded-xl text-xs font-extrabold transition-colors flex items-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {deleting ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
            <span>{deleting ? "Eliminando..." : "Eliminar Definitivamente"}</span>
          </button>
        </div>
      </motion.div>
    </div>
  );
}

function DuplicatesCenter({
  highGroups,
  mediumGroups,
  onArchiveGroup,
  onArchiveCase,
  onDeleteCases,
  archivingKey,
  isFullAdmin,
  formatMoney,
  getStatusBadge
}: {
  highGroups: DuplicateGroup[];
  mediumGroups: DuplicateGroup[];
  onArchiveGroup: (group: DuplicateGroup, keepId: string) => void;
  onArchiveCase: (c: CaseItem) => void;
  onDeleteCases: (casesToDelete: CaseItem[]) => Promise<void>;
  archivingKey: string | null;
  isFullAdmin?: boolean;
  formatMoney: (n: number) => string;
  getStatusBadge: (st: string) => React.ReactNode;
}) {
  // El que se conserva por defecto es el caso más reciente del grupo — el
  // admin puede cambiarlo con los radios antes de confirmar.
  const defaultKeepId = (items: CaseItem[]) =>
    [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0].id;

  const [keepSelections, setKeepSelections] = useState<Record<string, string>>({});

  // Borrado permanente — pendingDelete guarda qué se va a borrar (y, si
  // viene de un grupo de alta confianza, cuál se conserva) hasta que se
  // confirme o cancele en ConfirmDeleteModal.
  const [pendingDelete, setPendingDelete] = useState<{ casesToDelete: CaseItem[]; keepCase?: CaseItem } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    setDeleteError("");
    try {
      await onDeleteCases(pendingDelete.casesToDelete);
      setPendingDelete(null);
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : "Error al eliminar los casos");
    } finally {
      setDeleting(false);
    }
  };

  if (highGroups.length === 0 && mediumGroups.length === 0) {
    return (
      <div className="py-16 text-center text-gray-500 bg-[#0A182D]/40 border border-gray-800 rounded-2xl">
        No se detectaron duplicados — ni por correo/teléfono exacto, ni por nombre similar.
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div>
        <div className="flex items-center gap-2 mb-3">
          <h3 className="text-sm font-extrabold text-white">Alta confianza — mismo correo o teléfono</h3>
          <span className="text-[10px] text-gray-500 font-mono">({highGroups.length})</span>
        </div>
        {highGroups.length === 0 ? (
          <p className="text-xs text-gray-500">Ninguno por ahora.</p>
        ) : (
          <div className="space-y-4">
            {highGroups.map((group) => {
              const keepId = keepSelections[group.key] ?? defaultKeepId(group.cases);
              const archiving = archivingKey === group.key;
              const keepCase = group.cases.find((c) => c.id === keepId);
              const restOfGroup = group.cases.filter((c) => c.id !== keepId);
              return (
                <div key={group.key} className="bg-[#0A182D]/70 border border-amber-500/20 rounded-2xl p-4 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-[11px] text-gray-400">
                      <strong className="text-white">{group.cases.length}</strong> casos duplicados de{" "}
                      <strong className="text-white">{group.brokerName}</strong>
                    </p>
                    <div className="flex items-center gap-2">
                      {isFullAdmin && (
                        <button
                          type="button"
                          onClick={() => setPendingDelete({ casesToDelete: restOfGroup, keepCase })}
                          disabled={archiving}
                          className="px-3 py-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 rounded-lg text-[11px] font-bold transition-colors flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <Trash2 size={13} />
                          <span>Eliminar duplicados</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onArchiveGroup(group, keepId)}
                        disabled={archiving}
                        className="px-3 py-1.5 bg-cyan-500 hover:bg-cyan-400 text-black rounded-lg text-[11px] font-extrabold transition-colors flex items-center gap-1.5 disabled:opacity-50"
                      >
                        {archiving ? <Loader2 size={13} className="animate-spin" /> : <Archive size={13} />}
                        <span>{archiving ? "Archivando..." : "Archivar duplicados"}</span>
                      </button>
                    </div>
                  </div>
                  <div className="space-y-2">
                    {group.cases.map((c) => (
                      <DuplicateCaseRow
                        key={c.id}
                        c={c}
                        selectable
                        selected={c.id === keepId}
                        onSelect={() => setKeepSelections((prev) => ({ ...prev, [group.key]: c.id }))}
                        getStatusBadge={getStatusBadge}
                        formatMoney={formatMoney}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div>
        <div className="flex items-center gap-2 mb-3">
          <h3 className="text-sm font-extrabold text-white">Posibles duplicados — revisar (nombre similar)</h3>
          <span className="text-[10px] text-gray-500 font-mono">({mediumGroups.length})</span>
        </div>
        {mediumGroups.length === 0 ? (
          <p className="text-xs text-gray-500">Ninguno por ahora.</p>
        ) : (
          <div className="space-y-4">
            {mediumGroups.map((group) => (
              <div key={group.key} className="bg-[#0A182D]/70 border border-gray-800 rounded-2xl p-4 space-y-3">
                <p className="text-[11px] text-gray-400">
                  <strong className="text-white">{group.cases.length}</strong> casos con nombre similar de{" "}
                  <strong className="text-white">{group.brokerName}</strong> — sin correo/teléfono exacto en común, revisa manualmente.
                </p>
                <div className="space-y-2">
                  {group.cases.map((c) => (
                    <DuplicateCaseRow
                      key={c.id}
                      c={c}
                      selectable={false}
                      onArchiveIndividual={() => onArchiveCase(c)}
                      onDeleteIndividual={isFullAdmin ? () => setPendingDelete({ casesToDelete: [c] }) : undefined}
                      getStatusBadge={getStatusBadge}
                      formatMoney={formatMoney}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {pendingDelete && (
        <ConfirmDeleteModal
          casesToDelete={pendingDelete.casesToDelete}
          keepCase={pendingDelete.keepCase}
          deleting={deleting}
          error={deleteError}
          onCancel={() => {
            setPendingDelete(null);
            setDeleteError("");
          }}
          onConfirm={handleConfirmDelete}
        />
      )}
    </div>
  );
}

interface FeesRadarRow {
  brokerId: string;
  brokerName: string;
  clientId: string;
  clientName: string;
  monitoringStatus: string;
  roundId: string;
  roundNumber: number;
  status: string;
  daysPending: number;
  proofUrl: string | null;
  aiVerification: {
    skipped: boolean;
    looksValid?: boolean;
    confidenceLabel?: string;
  } | null;
}

// "💳 Fees de Reparación de Crédito" — tablero de radar que Fernando pidió
// explícitamente ("E360 no debe seguir perdiendo ingresos"): una fila por
// ronda pendiente, ordenada por días de atraso, con acciones rápidas sin
// tener que abrir el expediente completo de cada caso. Trae su propio fetch
// (el GET general de /api/admin/cases no incluye datos de ronda) — mismo
// criterio que el Centro de Duplicados, que también vive aislado del feed
// principal.
function FeesRadar({ cases, onOpenCase }: { cases: CaseItem[]; onOpenCase: (c: CaseItem) => void }) {
  const [rows, setRows] = useState<FeesRadarRow[] | null>(null);
  const [loadingRows, setLoadingRows] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  const [savingRoundId, setSavingRoundId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadingRows(true);
    setError("");
    try {
      const res = await fetch("/api/admin/cases/credit-repair-fees");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo cargar el radar de fees.");
      setRows(data.cases || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setLoadingRows(false);
    }
  }, []);

  useEffect(() => {
    // setTimeout evita el warning de "setState síncrono dentro de un efecto"
    // (mismo patrón ya usado en el useEffect de focusCase más abajo).
    setTimeout(() => load(), 0);
  }, [load]);

  const markPaid = async (row: FeesRadarRow, status: "paid" | "pending_review") => {
    setSavingRoundId(row.roundId);
    try {
      const res = await fetch("/api/admin/cases/credit-repair-fees", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brokerId: row.brokerId, clientId: row.clientId, roundId: row.roundId, status }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo actualizar la ronda.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setSavingRoundId(null);
    }
  };

  if (loadingRows && rows === null) {
    return (
      <div className="py-16 text-center text-gray-400 text-sm flex items-center justify-center gap-3">
        <Loader2 size={18} className="animate-spin text-cyan-400" />
        <span>Cargando radar de fees...</span>
      </div>
    );
  }

  const pendingRows = (rows || []).filter((r) => r.status === "pending_review").sort((a, b) => b.daysPending - a.daysPending);
  const paidRows = (rows || []).filter((r) => r.status === "paid");

  return (
    <div className="space-y-6">
      {error && <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-xs text-red-300">{error}</div>}

      <div>
        <div className="flex items-center gap-2 mb-3">
          <h3 className="text-sm font-extrabold text-white">Fees pendientes de pago</h3>
          <span className="text-[10px] text-gray-500 font-mono">({pendingRows.length})</span>
        </div>
        {pendingRows.length === 0 ? (
          <p className="text-xs text-gray-500">Ningún fee pendiente — todo al día.</p>
        ) : (
          <div className="space-y-2">
            {pendingRows.map((r) => {
              const caseItem = cases.find((c) => c.brokerId === r.brokerId && c.id === r.clientId);
              return (
                <div
                  key={r.roundId}
                  className="bg-[#0A182D]/70 border border-amber-500/20 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center gap-3 justify-between"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-white truncate">
                      {r.clientName} <span className="text-gray-500 font-normal">· {r.brokerName}</span>
                    </p>
                    <p className="text-[11px] text-gray-400 mt-0.5">
                      Ronda {r.roundNumber} · {r.daysPending} día{r.daysPending === 1 ? "" : "s"} pendiente
                      {r.monitoringStatus === "inactive" && <span className="text-red-400 font-bold"> · Cuenta de monitoreo inactiva</span>}
                    </p>
                    {r.aiVerification && !r.aiVerification.skipped && (
                      <p className="text-[10px] text-gray-500 mt-1">
                        Lectura IA: {r.aiVerification.looksValid ? "parece válido" : "parece inconsistente"} · confianza {r.aiVerification.confidenceLabel}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {r.proofUrl && (
                      <a
                        href={r.proofUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#05101F] border border-gray-800 hover:border-cyan-500/40 text-gray-300 rounded-lg text-[11px] font-bold"
                      >
                        <ImageIcon size={12} /> Comprobante
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => markPaid(r, "paid")}
                      disabled={savingRoundId === r.roundId}
                      className="px-2.5 py-1.5 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 rounded-lg text-[11px] font-bold disabled:opacity-50"
                    >
                      Marcar Pagado
                    </button>
                    {caseItem && (
                      <button
                        type="button"
                        onClick={() => onOpenCase(caseItem)}
                        className="px-2.5 py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-200 rounded-lg text-[11px] font-bold"
                      >
                        Ver caso
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div>
        <div className="flex items-center gap-2 mb-3">
          <h3 className="text-sm font-extrabold text-white">Pagados recientemente</h3>
          <span className="text-[10px] text-gray-500 font-mono">({paidRows.length})</span>
        </div>
        {paidRows.length === 0 ? (
          <p className="text-xs text-gray-500">Ninguno todavía.</p>
        ) : (
          <div className="space-y-2">
            {paidRows.map((r) => (
              <div key={r.roundId} className="bg-[#0A182D]/40 border border-gray-800 rounded-xl p-3 flex items-center justify-between text-xs">
                <span className="text-gray-300">
                  {r.clientName} <span className="text-gray-500">· {r.brokerName}</span> · Ronda {r.roundNumber}
                </span>
                <span className="text-emerald-400 font-bold">Pagado</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default function AdminCasesTab({ cases, loading, onRefresh, focusCase, onFocusCaseHandled, isFullAdmin }: AdminCasesTabProps) {
  // Solo la barra de filtros queda sticky (ver useHubHeaderOffset) — el thead
  // y los encabezados de grupo se intentaron apilar aquí antes (commit
  // 9e13c47) pero un desajuste en el offset acumulado los dejaba tapando la
  // fila de abajo, y se quitaron por completo. Un solo elemento sticky, con
  // un solo offset medido en vivo, no tiene ese riesgo de desajuste.
  const headerOffset = useHubHeaderOffset();
  const [search, setSearch] = useState<string>("");
  const [selectedCluster, setSelectedCluster] = useState<string>("all");
  const [selectedServiceId, setSelectedServiceId] = useState<string>("all");
  // "active" (Activos) es el valor por defecto — antes era "all" y los casos
  // ya resueltos (aprobado/declinado) o archivados se quedaban mezclados con
  // los que de verdad necesitan atención. Ver REVIEW_STATUS_META/filtrado abajo.
  const [selectedStatus, setSelectedStatus] = useState<string>("active");
  // Vista actual del tab: feed normal de casos, o el Centro de Duplicados.
  const [viewMode, setViewMode] = useState<"list" | "duplicates" | "fees">("list");
  const [selectedBroker, setSelectedBroker] = useState<string>("all");
  // Por defecto el más reciente primero — es el orden que ya tenían los
  // casos al llegar del backend, así que ordenar no cambia el comportamiento
  // visible hasta que el admin elige otra columna.
  const [sortKey, setSortKey] = useState<SortKey>("createdAt");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  // "Por Estado" convierte la tabla plana en bloques colapsables (Linear
  // llama a esto "grouping") — el pedido original era literalmente "veo todo
  // amontonado", y agrupar por Estado es lo que más lo resuelve de un tiro.
  const [groupBy, setGroupBy] = useState<"none" | "status">("none");
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());

  const toggleGroupCollapsed = (key: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  // Modal de Detalle / Edición
  const [activeCase, setActiveCase] = useState<CaseItem | null>(null);
  const [editStatus, setEditStatus] = useState<string>("");
  const [editCommission, setEditCommission] = useState<string>("");
  const [statusReason, setStatusReason] = useState<string>("");
  const [saving, setSaving] = useState<boolean>(false);

  // Borrado de admisión duplicada (solo admin — ver isFullAdmin arriba)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState<boolean>(false);
  const [deleteConfirmName, setDeleteConfirmName] = useState<string>("");
  const [deleting, setDeleting] = useState<boolean>(false);
  const [deleteError, setDeleteError] = useState<string>("");
  const [saveError, setSaveError] = useState<string>("");

  // Archivado — reversible, cualquiera con permiso de edición de casos (no
  // exige isFullAdmin como el borrado permanente de arriba). Sin pedir
  // escribir el nombre, solo un motivo opcional.
  const [showArchiveConfirm, setShowArchiveConfirm] = useState<boolean>(false);
  const [archiveReasonInput, setArchiveReasonInput] = useState<string>("");
  const [archivingCase, setArchivingCase] = useState<boolean>(false);
  const [archiveCaseError, setArchiveCaseError] = useState<string>("");

  // Expediente de Caso: notas segmentadas por audiencia + documentos
  const [activeDetailTab, setActiveDetailTab] = useState<CaseNoteCategory | "documents">("case");
  const [caseNotes, setCaseNotes] = useState<CaseNote[]>([]);
  const [loadingNotes, setLoadingNotes] = useState<boolean>(false);
  const [newNoteContent, setNewNoteContent] = useState<string>("");
  const [savingNote, setSavingNote] = useState<boolean>(false);
  const [caseDocuments, setCaseDocuments] = useState<(CaseDocument & { downloadUrl: string | null })[]>([]);
  const [loadingDocuments, setLoadingDocuments] = useState<boolean>(false);
  const [uploadingDocument, setUploadingDocument] = useState<boolean>(false);
  const [isNotifyingPending, setIsNotifyingPending] = useState<boolean>(false);

  // Credenciales de plataforma (Reparación de Crédito) — a propósito NO se
  // cargan automáticamente al abrir el caso como notas/documentos: son datos
  // sensibles (contraseña, últimos 4 de SSN) que solo deben descifrarse
  // cuando el empleado realmente las pide, con un clic explícito.
  const [credentials, setCredentials] = useState<CreditRepairCredentials | null>(null);
  const [loadingCredentials, setLoadingCredentials] = useState<boolean>(false);
  const [credentialsError, setCredentialsError] = useState<string>("");
  const [revealSecret, setRevealSecret] = useState<boolean>(false);
  const [notifyPendingMsg, setNotifyPendingMsg] = useState<string>("");
  const [noteFeedback, setNoteFeedback] = useState<{ text: string; ok: boolean } | null>(null);

  // Prestamista (Financiamiento/Real Estate) — mismo criterio que las
  // credenciales de arriba: dato que se mantiene oculto del broker por
  // decisión del negocio, así que ni siquiera se carga automáticamente acá;
  // solo bajo un clic explícito del empleado (ver /api/admin/cases/financing).
  const [lenderName, setLenderName] = useState<string | null>(null);
  const [lenderNameDraft, setLenderNameDraft] = useState<string>("");
  const [loadingLender, setLoadingLender] = useState<boolean>(false);
  const [lenderError, setLenderError] = useState<string>("");
  const [savingLender, setSavingLender] = useState<boolean>(false);
  const [editFundingStage, setEditFundingStage] = useState<string>("");
  const [savingFundingStage, setSavingFundingStage] = useState<boolean>(false);
  const [fundingStageError, setFundingStageError] = useState<string>("");

  // Cuenta de monitoreo (Reparación de Crédito) — dato manual, visible
  // también para el broker (a diferencia del prestamista de arriba).
  const [editMonitoringStatus, setEditMonitoringStatus] = useState<string>("");
  const [savingMonitoringStatus, setSavingMonitoringStatus] = useState<boolean>(false);
  const [monitoringStatusError, setMonitoringStatusError] = useState<string>("");
  const [isNotifyingMonitoring, setIsNotifyingMonitoring] = useState<boolean>(false);
  const [notifyMonitoringMsg, setNotifyMonitoringMsg] = useState<string>("");

  // Historial de rondas de fee ($10/mes) del caso abierto — igual que
  // credenciales/prestamista, se carga solo bajo demanda al entrar a la
  // sección (no automático con el resto del modal).
  const [feeRounds, setFeeRounds] = useState<FeeRoundDetail[] | null>(null);
  const [loadingFeeRounds, setLoadingFeeRounds] = useState<boolean>(false);
  const [feeRoundsError, setFeeRoundsError] = useState<string>("");
  const [savingFeeRoundId, setSavingFeeRoundId] = useState<string | null>(null);

  const formatMoney = (amount: number) => {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(amount);
  };

  // Clusters realmente presentes en `cases` — que ya viene filtrado server-side
  // por los `allowedClusters` del rol de quien ve la pantalla (igual que
  // uniqueBrokers/uniqueServiceTypes abajo). Antes el <select> mostraba los 5
  // clusters fijos sin importar el rol, así que un especialista de un solo
  // cluster veía 4 opciones que siempre iban a devolver cero resultados.
  const uniqueClusters = useMemo(() => {
    const set = new Set<string>();
    cases.forEach((c) => { if (c.pipelineCluster) set.add(c.pipelineCluster); });
    return Array.from(set);
  }, [cases]);

  // Lista única de brokers para el dropdown
  const uniqueBrokers = useMemo(() => {
    const map = new Map<string, string>();
    cases.forEach((c) => {
      if (c.brokerId && !map.has(c.brokerId)) {
        map.set(c.brokerId, c.brokerName);
      }
    });
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [cases]);

  // Tipos de financiamiento (serviceId) disponibles dentro del cluster elegido
  // — se derivan de los casos reales en vez de una lista fija, así un
  // servicio nuevo aparece automáticamente sin tocar este componente.
  const uniqueServiceTypes = useMemo(() => {
    const map = new Map<string, string>();
    cases
      .filter((c) => selectedCluster === "all" || c.pipelineCluster === selectedCluster)
      .forEach((c) => {
        if (c.serviceId && !map.has(c.serviceId)) {
          map.set(c.serviceId, c.serviceName);
        }
      });
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [cases, selectedCluster]);

  const duplicateGroups = useMemo(() => findDuplicateGroups(cases), [cases]);
  const [archivingGroupKey, setArchivingGroupKey] = useState<string | null>(null);

  // Único punto de entrada para archivar/desarchivar — lo usan tanto el
  // modal de detalle como el Centro de Duplicados (bulk e individual).
  const archiveCase = useCallback(
    async (c: CaseItem, archived: boolean, archivedReason?: string) => {
      const res = await fetch("/api/admin/cases", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brokerId: c.brokerId,
          clientId: c.id,
          archived,
          ...(archived && archivedReason ? { archivedReason } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Error al archivar el caso");
      onRefresh();
    },
    [onRefresh]
  );

  // Mantiene el caso con createdAt más reciente, archiva el resto del grupo
  // de alta confianza — el admin puede ajustar la selección antes en la UI
  // del Centro de Duplicados (ver DuplicatesCenter/keepSelections).
  const handleBulkArchiveGroup = useCallback(
    async (group: DuplicateGroup, keepId: string) => {
      setArchivingGroupKey(group.key);
      try {
        const toArchive = group.cases.filter((c) => c.id !== keepId);
        await Promise.all(
          toArchive.map((c) => archiveCase(c, true, "Duplicado — mismo correo/teléfono"))
        );
      } catch (e) {
        alert(e instanceof Error ? e.message : "Error al archivar el grupo de duplicados");
      } finally {
        setArchivingGroupKey(null);
      }
    },
    [archiveCase]
  );

  // Borrado permanente de uno o varios duplicados — mismo endpoint DELETE
  // que ya usa handleDeleteCase (requiere isFullAdmin, ver botón en
  // DuplicatesCenter). Secuencial (no Promise.all) para que un error en un
  // caso puntual no deje confusión sobre cuáles sí se borraron.
  const deleteCasesPermanently = useCallback(
    async (casesToDelete: CaseItem[]) => {
      for (const c of casesToDelete) {
        const res = await fetch("/api/admin/cases", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ brokerId: c.brokerId, clientId: c.id, confirmName: c.name }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `Error al eliminar "${c.name}"`);
      }
      onRefresh();
    },
    [onRefresh]
  );

  // Filtrado reactivo
  const filteredCases = useMemo(() => {
    const filtered = cases.filter((c) => {
      // Búsqueda
      if (search.trim()) {
        const q = search.toLowerCase();
        const matches =
          c.name.toLowerCase().includes(q) ||
          c.email.toLowerCase().includes(q) ||
          c.phone.toLowerCase().includes(q) ||
          c.brokerName.toLowerCase().includes(q) ||
          c.serviceName.toLowerCase().includes(q);
        if (!matches) return false;
      }
      // Cluster
      if (selectedCluster !== "all" && c.pipelineCluster !== selectedCluster) {
        return false;
      }
      // Tipo específico de financiamiento
      if (selectedServiceId !== "all" && c.serviceId !== selectedServiceId) {
        return false;
      }
      // Status — "archived" es el único valor que SÍ quiere ver archivados;
      // todos los demás (incluido "all") los excluyen siempre, ya que
      // "Todos los Estados" históricamente significa "todos los estados de
      // revisión", no "incluidos los que ya se resolvieron y se archivaron".
      if (selectedStatus === "archived") {
        if (!c.archived) return false;
      } else {
        if (c.archived) return false;
        if (selectedStatus === "active") {
          if (c.reviewStatus !== "pending_docs" && c.reviewStatus !== "in_review") return false;
        } else if (selectedStatus !== "all" && c.reviewStatus !== selectedStatus) {
          return false;
        }
      }
      // Broker
      if (selectedBroker !== "all" && c.brokerId !== selectedBroker) {
        return false;
      }
      return true;
    });

    const dir = sortDir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      switch (sortKey) {
        case "name":
          return a.name.localeCompare(b.name) * dir;
        case "amount":
          return (a.amount - b.amount) * dir;
        case "estimatedCommission":
          return (a.estimatedCommission - b.estimatedCommission) * dir;
        case "reviewStatus": {
          const ai = VALID_REVIEW_STATUSES.indexOf(a.reviewStatus as ReviewStatus);
          const bi = VALID_REVIEW_STATUSES.indexOf(b.reviewStatus as ReviewStatus);
          return (ai - bi) * dir;
        }
        case "createdAt":
        default:
          return a.createdAt.localeCompare(b.createdAt) * dir;
      }
    });
  }, [cases, search, selectedCluster, selectedServiceId, selectedStatus, selectedBroker, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      // Monto/Comisión/Fecha tiene más sentido empezar de mayor a menor;
      // Cliente/Estado de menor a mayor (alfabético / orden del pipeline).
      setSortDir(key === "amount" || key === "estimatedCommission" || key === "createdAt" ? "desc" : "asc");
    }
  };

  const getSortIcon = (column: SortKey) => {
    if (sortKey !== column) return <ArrowUpDown size={11} className="text-gray-600" />;
    return sortDir === "asc" ? <ArrowUp size={11} className="text-cyan-400" /> : <ArrowDown size={11} className="text-cyan-400" />;
  };

  // Grupos por Estado, en el orden lógico del pipeline (no alfabético) — se
  // respeta el orden/columna elegidos dentro de cada grupo, ya que parten de
  // filteredCases que ya viene ordenado.
  const groupedCases = useMemo(() => {
    if (groupBy !== "status") return null;
    const groups = new Map<string, CaseItem[]>();
    VALID_REVIEW_STATUSES.forEach((status) => groups.set(status, []));
    filteredCases.forEach((c) => {
      const key = VALID_REVIEW_STATUSES.includes(c.reviewStatus as ReviewStatus) ? c.reviewStatus : "pending_docs";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(c);
    });
    return Array.from(groups.entries()).filter(([, items]) => items.length > 0);
  }, [filteredCases, groupBy]);

  // KPIs agregados de la selección actual
  const kpis = useMemo(() => {
    let totalVol = 0;
    let totalComm = 0;
    let fundedCount = 0;

    filteredCases.forEach((c) => {
      totalVol += c.amount;
      totalComm += c.estimatedCommission;
      if (c.reviewStatus === "funded" || c.reviewStatus === "approved") {
        fundedCount++;
      }
    });

    return {
      count: filteredCases.length,
      totalVolume: totalVol,
      totalCommission: totalComm,
      fundedCount,
    };
  }, [filteredCases]);

  const fetchCaseNotes = useCallback(async (brokerId: string, clientId: string) => {
    setLoadingNotes(true);
    try {
      const res = await fetch(`/api/admin/cases/notes?brokerId=${brokerId}&clientId=${clientId}`);
      const data = await res.json();
      if (res.ok) setCaseNotes(data.notes || []);
    } catch (err) {
      console.error("Error cargando notas del caso:", err);
    } finally {
      setLoadingNotes(false);
    }
  }, []);

  const fetchCaseDocuments = useCallback(async (brokerId: string, clientId: string) => {
    setLoadingDocuments(true);
    try {
      const res = await fetch(`/api/admin/cases/documents?brokerId=${brokerId}&clientId=${clientId}`);
      const data = await res.json();
      if (res.ok) setCaseDocuments(data.documents || []);
    } catch (err) {
      console.error("Error cargando documentos del caso:", err);
    } finally {
      setLoadingDocuments(false);
    }
  }, []);

  const openDetailModal = (c: CaseItem) => {
    setActiveCase(c);
    setEditStatus(c.pipelineCluster === "credit_repair" ? (c.creditRepairStatus || "pending_verification") : c.reviewStatus);
    setEditCommission(String(c.estimatedCommission || 0));
    setStatusReason("");
    setSaveError("");
    setNotifyPendingMsg("");
    setNoteFeedback(null);
    setActiveDetailTab("case");
    setNewNoteContent("");
    setCaseNotes([]);
    setCaseDocuments([]);
    setCredentials(null);
    setCredentialsError("");
    setRevealSecret(false);
    setShowDeleteConfirm(false);
    setDeleteConfirmName("");
    setDeleteError("");
    setShowArchiveConfirm(false);
    setArchiveReasonInput("");
    setArchiveCaseError("");
    setLenderName(null);
    setLenderNameDraft("");
    setLenderError("");
    setEditFundingStage(c.fundingStage || "");
    setFundingStageError("");
    setEditMonitoringStatus(c.monitoringStatus || "");
    setMonitoringStatusError("");
    setNotifyMonitoringMsg("");
    setFeeRounds(null);
    setFeeRoundsError("");
    fetchCaseNotes(c.brokerId, c.id);
    fetchCaseDocuments(c.brokerId, c.id);
  };

  const fetchCredentials = async () => {
    if (!activeCase) return;
    setLoadingCredentials(true);
    setCredentialsError("");
    try {
      const res = await fetch(`/api/admin/cases/credentials?brokerId=${activeCase.brokerId}&clientId=${activeCase.id}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudieron cargar las credenciales.");
      setCredentials(data);
    } catch (err) {
      setCredentialsError(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setLoadingCredentials(false);
    }
  };

  const fetchLender = async () => {
    if (!activeCase) return;
    setLoadingLender(true);
    setLenderError("");
    try {
      const res = await fetch(`/api/admin/cases/financing?brokerId=${activeCase.brokerId}&clientId=${activeCase.id}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo cargar el prestamista.");
      setLenderName(data.lenderName || "");
      setLenderNameDraft(data.lenderName || "");
    } catch (err) {
      setLenderError(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setLoadingLender(false);
    }
  };

  const saveLender = async () => {
    if (!activeCase) return;
    setSavingLender(true);
    setLenderError("");
    try {
      const res = await fetch("/api/admin/cases/financing", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brokerId: activeCase.brokerId, clientId: activeCase.id, lenderName: lenderNameDraft }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo guardar el prestamista.");
      setLenderName(lenderNameDraft);
    } catch (err) {
      setLenderError(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setSavingLender(false);
    }
  };

  const saveFundingStage = async (value: string) => {
    if (!activeCase) return;
    setSavingFundingStage(true);
    setFundingStageError("");
    try {
      const res = await fetch("/api/admin/cases", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brokerId: activeCase.brokerId, clientId: activeCase.id, fundingStage: value || null }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo guardar la etapa.");
      setEditFundingStage(value);
      onRefresh();
    } catch (err) {
      setFundingStageError(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setSavingFundingStage(false);
    }
  };

  const saveMonitoringStatus = async (value: string) => {
    if (!activeCase) return;
    setSavingMonitoringStatus(true);
    setMonitoringStatusError("");
    try {
      const res = await fetch("/api/admin/cases", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brokerId: activeCase.brokerId, clientId: activeCase.id, monitoringStatus: value || null }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo guardar el estado de monitoreo.");
      setEditMonitoringStatus(value);
      setNotifyMonitoringMsg("");
      onRefresh();
    } catch (err) {
      setMonitoringStatusError(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setSavingMonitoringStatus(false);
    }
  };

  const handleNotifyMonitoringInactive = async () => {
    if (!activeCase) return;
    setIsNotifyingMonitoring(true);
    setNotifyMonitoringMsg("");
    try {
      const res = await fetch("/api/admin/cases", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brokerId: activeCase.brokerId,
          clientId: activeCase.id,
          monitoringStatus: "inactive",
          notifyMonitoringInactive: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo notificar al broker.");
      setNotifyMonitoringMsg("Correo y notificación enviados al broker.");
    } catch (err) {
      setNotifyMonitoringMsg(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setIsNotifyingMonitoring(false);
    }
  };

  const fetchFeeRounds = async () => {
    if (!activeCase) return;
    setLoadingFeeRounds(true);
    setFeeRoundsError("");
    try {
      const res = await fetch(`/api/admin/cases/credit-repair-fees?brokerId=${activeCase.brokerId}&clientId=${activeCase.id}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo cargar el historial de fees.");
      setFeeRounds(data.rounds || []);
    } catch (err) {
      setFeeRoundsError(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setLoadingFeeRounds(false);
    }
  };

  const markFeeRound = async (roundId: string, status: "paid" | "pending_review") => {
    if (!activeCase) return;
    setSavingFeeRoundId(roundId);
    try {
      const res = await fetch("/api/admin/cases/credit-repair-fees", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brokerId: activeCase.brokerId, clientId: activeCase.id, roundId, status }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo actualizar la ronda.");
      await fetchFeeRounds();
      onRefresh();
    } catch (err) {
      setFeeRoundsError(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setSavingFeeRoundId(null);
    }
  };

  useEffect(() => {
    if (!focusCase) return;
    const match = cases.find((c) => c.brokerId === focusCase.brokerId && c.id === focusCase.clientId);
    if (!match) return;
    // setTimeout evita el warning de "setState síncrono dentro de un efecto"
    // (mismo patrón ya usado en TicketDetail.tsx).
    setTimeout(() => {
      openDetailModal(match);
      onFocusCaseHandled?.();
    }, 0);
    // openDetailModal se recrea en cada render — solo debe reaccionar a que
    // cambie el caso objetivo o a que termine de cargar la lista de casos.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusCase, cases]);

  const handleSaveCase = async (statusOverride?: string) => {
    if (!activeCase) return;
    setSaving(true);
    setSaveError("");
    try {
      const res = await fetch("/api/admin/cases", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brokerId: activeCase.brokerId,
          clientId: activeCase.id,
          reviewStatus: statusOverride || editStatus,
          // Reparación de Crédito no maneja comisión en el Hub — ver
          // isCreditRepair/getFeeRoundLabel. El backend también lo ignora
          // aunque se envíe, pero ni lo intentamos desde acá.
          ...(isCreditRepair(activeCase) ? {} : { estimatedCommission: Number(editCommission) || 0 }),
          statusReason: statusReason.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Error al actualizar caso");

      if (statusOverride) {
        setEditStatus(statusOverride);
      } else {
        setActiveCase(null);
      }
      onRefresh();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Error desconocido";
      setSaveError(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCase = async () => {
    if (!activeCase) return;
    setDeleting(true);
    setDeleteError("");
    try {
      const res = await fetch("/api/admin/cases", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brokerId: activeCase.brokerId,
          clientId: activeCase.id,
          confirmName: deleteConfirmName
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Error al eliminar el caso");

      setShowDeleteConfirm(false);
      setDeleteConfirmName("");
      setActiveCase(null);
      onRefresh();
    } catch (err: unknown) {
      setDeleteError(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setDeleting(false);
    }
  };

  // Archivar desde el modal de detalle (reversible — a diferencia de
  // handleDeleteCase de arriba, no pide escribir el nombre).
  const handleArchiveToggle = async (archived: boolean) => {
    if (!activeCase) return;
    setArchivingCase(true);
    setArchiveCaseError("");
    try {
      await archiveCase(activeCase, archived, archived ? (archiveReasonInput.trim() || undefined) : undefined);
      setShowArchiveConfirm(false);
      setArchiveReasonInput("");
      setActiveCase(null);
    } catch (err: unknown) {
      setArchiveCaseError(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setArchivingCase(false);
    }
  };

  const handleNotifyPending = async () => {
    if (!activeCase) return;
    setIsNotifyingPending(true);
    setNotifyPendingMsg("");
    try {
      const res = await fetch("/api/admin/cases/notify-pending", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brokerId: activeCase.brokerId, clientId: activeCase.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Error al notificar al cliente");
      setNotifyPendingMsg("Le enviamos el enlace del formulario al broker para que se lo comparta a su cliente.");
    } catch (err) {
      setNotifyPendingMsg(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setIsNotifyingPending(false);
    }
  };

  const handleAddNote = async () => {
    if (!activeCase || !newNoteContent.trim() || activeDetailTab === "documents") return;
    setSavingNote(true);
    setSaveError("");
    setNoteFeedback(null);
    try {
      const res = await fetch("/api/admin/cases/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brokerId: activeCase.brokerId,
          clientId: activeCase.id,
          category: activeDetailTab,
          content: newNoteContent.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Error al guardar la nota");

      setNewNoteContent("");
      fetchCaseNotes(activeCase.brokerId, activeCase.id);

      // Solo "Notas para el Broker" dispara un correo real — confirmarlo en
      // pantalla en vez de asumir que salió, que fue justo la confusión que
      // llevó a pensar que el sistema de notas no funcionaba.
      if (activeDetailTab === "broker") {
        if (data.emailResult?.sent) {
          setNoteFeedback({ text: "✓ Correo enviado al broker.", ok: true });
        } else {
          setNoteFeedback({ text: `⚠ La nota se guardó, pero el correo no se envió: ${data.emailResult?.error || "error desconocido"}`, ok: false });
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Error desconocido";
      setSaveError(msg);
    } finally {
      setSavingNote(false);
    }
  };

  const handleUploadDocument = async (file: File) => {
    if (!activeCase) return;
    setUploadingDocument(true);
    setSaveError("");
    try {
      const formData = new FormData();
      formData.append("brokerId", activeCase.brokerId);
      formData.append("clientId", activeCase.id);
      formData.append("file", file);

      const res = await fetch("/api/admin/cases/documents", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Error al subir el documento");

      fetchCaseDocuments(activeCase.brokerId, activeCase.id);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Error desconocido";
      setSaveError(msg);
    } finally {
      setUploadingDocument(false);
    }
  };

  // Estado de la Solicitud — lo que de verdad importa (revisión/aprobación),
  // separado del resultado técnico de sincronización con GHL (getSyncBadge).
  const REVIEW_ICONS: Record<ReviewStatus, typeof CheckCircle2> = {
    pending_docs: Clock,
    in_review: Clock,
    approved: CheckCircle2,
    rejected: XCircle,
    funded: CheckCircle2
  };

  const getStatusBadge = (st: string) => {
    const reviewStatus = (VALID_REVIEW_STATUSES.includes(st as ReviewStatus) ? st : "pending_docs") as ReviewStatus;
    const meta = REVIEW_STATUS_META[reviewStatus];
    const Icon = REVIEW_ICONS[reviewStatus];
    return (
      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${meta.bg} ${meta.color} border ${meta.border} flex items-center gap-1`}>
        <Icon size={11} /> {meta.label}
      </span>
    );
  };

  const CREDIT_REPAIR_ICONS: Record<CreditRepairStatus, typeof CheckCircle2> = {
    pending_verification: Clock,
    active: CheckCircle2,
    paused: PauseCircle,
    cancelled: XCircle,
    declined: XCircle,
    completed: CheckCircle2
  };

  const getCreditRepairBadge = (st?: string) => {
    const status = (isValidCreditRepairStatus(st) ? st : "pending_verification") as CreditRepairStatus;
    const meta = CREDIT_REPAIR_STATUS_META[status];
    const Icon = CREDIT_REPAIR_ICONS[status];
    return (
      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${meta.bg} ${meta.color} border ${meta.border} flex items-center gap-1`}>
        <Icon size={11} /> {meta.label}
      </span>
    );
  };

  const getSyncBadge = (st: string) => {
    const syncStatus = (st === "synced" || st === "failed" ? st : "pending") as SyncStatus;
    const meta = SYNC_STATUS_META[syncStatus];
    return (
      <span className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold ${meta.bg} ${meta.color} border ${meta.border}`}>
        {syncStatus === "failed" ? <AlertTriangle size={9} className="inline mr-0.5" /> : null} GHL: {meta.label}
      </span>
    );
  };

  const getClusterBadge = (cluster: string) => {
    switch (cluster) {
      case "fondeo_rapido":
        return <span className="px-2 py-0.5 rounded text-[9px] font-mono font-bold bg-blue-500/10 text-blue-400 border border-blue-500/30 uppercase">Fondeo Rápido</span>;
      case "real_estate":
        return <span className="px-2 py-0.5 rounded text-[9px] font-mono font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 uppercase">Real Estate</span>;
      case "credit_repair":
        return <span className="px-2 py-0.5 rounded text-[9px] font-mono font-bold bg-purple-500/10 text-purple-400 border border-purple-500/30 uppercase">Rep. Crédito</span>;
      case "debt_consolidation":
        return <span className="px-2 py-0.5 rounded text-[9px] font-mono font-bold bg-rose-500/10 text-rose-400 border border-rose-500/30 uppercase">AdiosDeudas</span>;
      case "seguros":
        return <span className="px-2 py-0.5 rounded text-[9px] font-mono font-bold bg-cyan-500/10 text-cyan-400 border border-cyan-500/30 uppercase">Seguros</span>;
      case "corporativo":
        return <span className="px-2 py-0.5 rounded text-[9px] font-mono font-bold bg-amber-500/10 text-amber-400 border border-amber-500/30 uppercase">Corporativo</span>;
      default:
        return <span className="px-2 py-0.5 rounded text-[9px] font-mono font-bold bg-gray-800 text-gray-400 uppercase">{cluster}</span>;
    }
  };

  const isCreditRepair = (c: CaseItem) => c.pipelineCluster === "credit_repair";
  const isFinancingCase = (c: CaseItem) => c.pipelineCluster === "fondeo_rapido" || c.pipelineCluster === "real_estate";

  // Reparación de Crédito no tiene Monto ni Comisión reales — es una cuota
  // mensual de $10 de seguimiento, no un préstamo con comisión de broker.
  // Fernando fue explícito: nada de costos/comisión para esta vertical en
  // el Hub, eso lo decide el broker directamente con su cliente.
  const getFeeRoundLabel = (c: CaseItem) => {
    if (!c.feeRoundNumber) return "Sin ronda de seguimiento aún";
    const paid = c.feeRoundStatus === "paid";
    return `Ronda ${c.feeRoundNumber} · ${paid ? "Pagada" : "Pendiente de Pago"}`;
  };

  const renderCaseRow = (c: CaseItem) => (
    <tr key={`${c.brokerId}-${c.id}`} className="hover:bg-[#05101F]/80 transition-colors">
      <td className="p-4">
        <p className="font-bold text-white text-sm flex items-center gap-1.5">
          {c.name}
          {c.archived && (
            <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-gray-700/50 text-gray-400 border border-gray-600 inline-flex items-center gap-1">
              <Archive size={9} /> Archivado
            </span>
          )}
        </p>
        <p className="text-[11px] text-gray-400 flex items-center gap-1 mt-0.5">
          <Mail size={12} /> {c.email || "(sin email)"}
        </p>
        {c.phone && (
          <p className="text-[11px] text-gray-500 flex items-center gap-1">
            <Phone size={12} /> {c.phone}
          </p>
        )}
      </td>
      <td className="p-4">
        <p className="font-semibold text-gray-200">{c.serviceName}</p>
        <div className="mt-1">{getClusterBadge(c.pipelineCluster)}</div>
      </td>
      <td className="p-4">
        <p className="font-bold text-cyan-400">{c.brokerName}</p>
        <span className="text-[10px] text-gray-500 font-mono">{c.brokerTier}</span>
      </td>
      {isCreditRepair(c) ? (
        <td colSpan={2} className="p-4 text-center">
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-500/10 text-purple-400 border border-purple-500/30">
            {getFeeRoundLabel(c)}
          </span>
        </td>
      ) : (
        <>
          <td className="p-4 text-right font-mono font-bold text-emerald-400 text-sm">
            {formatMoney(c.amount)}
          </td>
          <td className="p-4 text-right font-mono font-bold text-cyan-300 text-sm">
            {formatMoney(c.estimatedCommission)}
          </td>
        </>
      )}
      <td className="p-4 text-center">
        <div className="flex flex-col items-center gap-1">
          {isCreditRepair(c) ? getCreditRepairBadge(c.creditRepairStatus) : getStatusBadge(c.reviewStatus)}
          {c.syncStatus === "failed" && getSyncBadge(c.syncStatus)}
        </div>
      </td>
      <td className="p-4 text-center text-gray-500 font-mono text-[11px]">
        <div>{c.createdAt || "—"}</div>
        {c.lastActivity && (
          <div className="text-gray-600 mt-0.5 truncate max-w-[160px]" title={c.lastActivity}>
            {c.lastActivity}
          </div>
        )}
      </td>
      <td className="p-4 text-center">
        <button
          onClick={() => openDetailModal(c)}
          className="px-3 py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-200 rounded-lg text-xs font-bold transition-colors inline-flex items-center gap-1.5"
        >
          <Edit3 size={13} />
          <span>Gestionar</span>
        </button>
      </td>
    </tr>
  );

  return (
    <div className="space-y-6">
      {/* 0. Tabs de vista: Master Feed normal vs Centro de Duplicados */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setViewMode("list")}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 ${
            viewMode === "list" ? "bg-cyan-500 text-black" : "bg-[#0A182D] text-gray-400 hover:text-white border border-gray-800"
          }`}
        >
          📋 Casos
        </button>
        <button
          type="button"
          onClick={() => setViewMode("duplicates")}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 ${
            viewMode === "duplicates" ? "bg-cyan-500 text-black" : "bg-[#0A182D] text-gray-400 hover:text-white border border-gray-800"
          }`}
        >
          <Users size={13} />
          <span>🔍 Duplicados</span>
          {duplicateGroups.total > 0 && (
            <span className={`ml-1 px-1.5 py-0.5 rounded-full text-[10px] font-mono ${viewMode === "duplicates" ? "bg-black/20" : "bg-amber-500/20 text-amber-400"}`}>
              {duplicateGroups.total}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setViewMode("fees")}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 ${
            viewMode === "fees" ? "bg-cyan-500 text-black" : "bg-[#0A182D] text-gray-400 hover:text-white border border-gray-800"
          }`}
        >
          <CreditCard size={13} />
          <span>💳 Fees</span>
        </button>
      </div>

      {viewMode === "fees" ? (
        <FeesRadar cases={cases} onOpenCase={openDetailModal} />
      ) : viewMode === "duplicates" ? (
        <DuplicatesCenter
          highGroups={duplicateGroups.highGroups}
          mediumGroups={duplicateGroups.mediumGroups}
          onArchiveGroup={handleBulkArchiveGroup}
          onArchiveCase={(c) =>
            archiveCase(c, true, "Posible duplicado — nombre similar").catch((e) =>
              alert(e instanceof Error ? e.message : "Error al archivar el caso")
            )
          }
          onDeleteCases={deleteCasesPermanently}
          archivingKey={archivingGroupKey}
          isFullAdmin={isFullAdmin}
          formatMoney={formatMoney}
          getStatusBadge={getStatusBadge}
        />
      ) : (
      <>
      {/* 1. KPIs de la Vista Filtrada */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#0A182D]/70 border border-gray-800 rounded-2xl p-4 shadow-sm">
          <p className="text-[10px] text-gray-400 uppercase font-bold tracking-wider">Total Solicitudes</p>
          <p className="text-2xl font-extrabold text-white mt-1">{kpis.count}</p>
          <p className="text-[11px] text-gray-500 mt-0.5">Casos en la vista actual</p>
        </div>

        <div className="bg-[#0A182D]/70 border border-gray-800 rounded-2xl p-4 shadow-sm">
          <p className="text-[10px] text-gray-400 uppercase font-bold tracking-wider">Volumen Filtrado</p>
          <p className="text-2xl font-extrabold text-emerald-400 mt-1">{formatMoney(kpis.totalVolume)}</p>
          <p className="text-[11px] text-gray-500 mt-0.5">Monto total solicitado</p>
        </div>

        <div className="bg-[#0A182D]/70 border border-gray-800 rounded-2xl p-4 shadow-sm">
          <p className="text-[10px] text-gray-400 uppercase font-bold tracking-wider">Comisiones Estimadas</p>
          <p className="text-2xl font-extrabold text-cyan-400 mt-1">{formatMoney(kpis.totalCommission)}</p>
          <p className="text-[11px] text-gray-500 mt-0.5">Honorarios proyectados</p>
        </div>

        <div className="bg-[#0A182D]/70 border border-gray-800 rounded-2xl p-4 shadow-sm">
          <p className="text-[10px] text-gray-400 uppercase font-bold tracking-wider">Aprobados / Fondeados</p>
          <p className="text-2xl font-extrabold text-white mt-1">
            {kpis.fundedCount}
            <span className="text-xs text-emerald-400 font-normal ml-2">
              ({kpis.count > 0 ? Math.round((kpis.fundedCount / kpis.count) * 100) : 0}%)
            </span>
          </p>
          <p className="text-[11px] text-gray-500 mt-0.5">Tasa de éxito comercial</p>
        </div>
      </div>

      {/* 2. Barra de Filtros y Búsqueda — sticky justo debajo del header del
          Hub, para que no se pierda al bajar por un Master Feed largo. */}
      <div
        style={{ top: headerOffset }}
        className="sticky z-30 bg-[#0B1C33] border border-gray-800 rounded-2xl p-4 space-y-3 shadow-lg shadow-black/20"
      >
        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-3">
          {/* Buscador */}
          <div className="relative md:col-span-1">
            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar cliente, broker, teléfono..."
              className="w-full bg-[#05101F] border border-gray-800 rounded-xl py-2 pl-9 pr-3 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-cyan-500"
            />
          </div>

          {/* Selector Cluster */}
          <div>
            <select
              value={selectedCluster}
              onChange={(e) => { setSelectedCluster(e.target.value); setSelectedServiceId("all"); }}
              className="w-full bg-[#05101F] border border-gray-800 rounded-xl py-2 px-3 text-xs text-gray-300 focus:outline-none focus:border-cyan-500"
            >
              <option value="all">📁 Todos los Clusters</option>
              {uniqueClusters.map((cluster) => {
                const meta = CLUSTER_META[cluster];
                return (
                  <option key={cluster} value={cluster}>
                    {meta ? `${meta.emoji} ${meta.label}` : cluster}
                  </option>
                );
              })}
            </select>
          </div>

          {/* Selector Tipo específico de financiamiento */}
          <div>
            <select
              value={selectedServiceId}
              onChange={(e) => setSelectedServiceId(e.target.value)}
              className="w-full bg-[#05101F] border border-gray-800 rounded-xl py-2 px-3 text-xs text-gray-300 focus:outline-none focus:border-cyan-500"
            >
              <option value="all">🏷️ Todos los Tipos</option>
              {uniqueServiceTypes.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>

          {/* Selector Estado */}
          <div>
            <select
              value={selectedStatus}
              onChange={(e) => setSelectedStatus(e.target.value)}
              className="w-full bg-[#05101F] border border-gray-800 rounded-xl py-2 px-3 text-xs text-gray-300 focus:outline-none focus:border-cyan-500"
            >
              <option value="active">🟢 Activos</option>
              <option value="all">⚡ Todos los Estados</option>
              {VALID_REVIEW_STATUSES.map((rs) => (
                <option key={rs} value={rs}>{REVIEW_STATUS_META[rs].label}</option>
              ))}
              <option value="archived">📦 Archivados</option>
            </select>
          </div>

          {/* Selector Broker */}
          <div>
            <select
              value={selectedBroker}
              onChange={(e) => setSelectedBroker(e.target.value)}
              className="w-full bg-[#05101F] border border-gray-800 rounded-xl py-2 px-3 text-xs text-gray-300 focus:outline-none focus:border-cyan-500"
            >
              <option value="all">👤 Todos los Brokers ({uniqueBrokers.length})</option>
              {uniqueBrokers.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex items-center gap-2 pt-1 border-t border-gray-800/60">
          <Layers size={13} className="text-gray-500" />
          <span className="text-[10px] text-gray-500 uppercase font-bold tracking-wider">Agrupar por:</span>
          <button
            type="button"
            onClick={() => setGroupBy("none")}
            className={`px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase transition-colors ${
              groupBy === "none" ? "bg-cyan-500 text-black" : "bg-[#05101F] text-gray-400 hover:text-white border border-gray-800"
            }`}
          >
            Sin agrupar
          </button>
          <button
            type="button"
            onClick={() => setGroupBy("status")}
            className={`px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase transition-colors ${
              groupBy === "status" ? "bg-cyan-500 text-black" : "bg-[#05101F] text-gray-400 hover:text-white border border-gray-800"
            }`}
          >
            Estado
          </button>
        </div>
      </div>

      {/* 3. Tabla Principal de Casos */}
      {loading ? (
        <div className="py-16 text-center text-gray-400 text-sm flex items-center justify-center gap-3">
          <Loader2 size={18} className="animate-spin text-cyan-400" />
          <span>Cargando Master Feed de Solicitudes...</span>
        </div>
      ) : filteredCases.length === 0 ? (
        <div className="py-16 text-center text-gray-500 bg-[#0A182D]/40 border border-gray-800 rounded-2xl">
          No se encontraron solicitudes con los filtros seleccionados.
        </div>
      ) : (
        <div className="bg-[#0A182D]/50 border border-gray-800 rounded-2xl overflow-hidden shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-gray-300">
              <thead className="bg-[#05101F] text-gray-400 uppercase font-mono text-[10px] tracking-wider border-b border-gray-800">
                <tr>
                  <th className="p-4">
                    <button type="button" onClick={() => toggleSort("name")} className="flex items-center gap-1 hover:text-white transition-colors">
                      Cliente / Solicitante {getSortIcon("name")}
                    </button>
                  </th>
                  <th className="p-4">Servicio & Cluster</th>
                  <th className="p-4">Broker Atribuido</th>
                  <th className="p-4 text-right">
                    <button type="button" onClick={() => toggleSort("amount")} className="flex items-center gap-1 ml-auto hover:text-white transition-colors">
                      Monto {getSortIcon("amount")}
                    </button>
                  </th>
                  <th className="p-4 text-right">
                    <button type="button" onClick={() => toggleSort("estimatedCommission")} className="flex items-center gap-1 ml-auto hover:text-white transition-colors">
                      Comisión {getSortIcon("estimatedCommission")}
                    </button>
                  </th>
                  <th className="p-4 text-center">
                    <button type="button" onClick={() => toggleSort("reviewStatus")} className="flex items-center gap-1 mx-auto hover:text-white transition-colors">
                      Estado {getSortIcon("reviewStatus")}
                    </button>
                  </th>
                  <th className="p-4 text-center">
                    <button type="button" onClick={() => toggleSort("createdAt")} className="flex items-center gap-1 mx-auto hover:text-white transition-colors">
                      Fecha / Última Actividad {getSortIcon("createdAt")}
                    </button>
                  </th>
                  <th className="p-4 text-center">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-800/60">
                {groupedCases
                  ? groupedCases.map(([status, items]) => (
                      <RowGroup
                        key={status}
                        badge={getStatusBadge(status)}
                        count={items.length}
                        items={items}
                        collapsed={collapsedGroups.has(status)}
                        onToggle={() => toggleGroupCollapsed(status)}
                        renderRow={renderCaseRow}
                      />
                    ))
                  : filteredCases.map((c) => renderCaseRow(c))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      </>
      )}

      {/* 4. MODAL DE GESTIÓN Y EDICIÓN DEL CASO */}
      <AnimatePresence>
        {activeCase && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              className="bg-[#0A182D] border border-cyan-500/40 rounded-3xl p-6 md:p-8 max-w-3xl w-full max-h-[90vh] overflow-y-auto shadow-2xl space-y-6 relative"
            >
              <div className="flex items-start justify-between border-b border-gray-800 pb-4">
                <div>
                  <span className="text-[10px] font-mono font-bold text-cyan-400 uppercase tracking-widest">
                    Expediente Central E360
                  </span>
                  <h3 className="text-xl font-extrabold text-white mt-1">{activeCase.name}</h3>
                  <p className="text-xs text-gray-400 mt-0.5">{activeCase.serviceName}</p>
                </div>
                <button
                  onClick={() => setActiveCase(null)}
                  className="p-2 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-400 hover:text-white transition-colors"
                >
                  <X size={18} />
                </button>
              </div>

              {saveError && (
                <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-xs text-red-300">
                  {saveError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="bg-[#05101F] p-4 rounded-xl border border-gray-800 space-y-2">
                  <p className="text-[10px] text-gray-500 uppercase font-mono font-bold">Datos del Solicitante</p>
                  <p className="text-gray-300"><strong>Email:</strong> {activeCase.email || "—"}</p>
                  <p className="text-gray-300"><strong>Teléfono:</strong> {activeCase.phone || "—"}</p>
                  {isCreditRepair(activeCase) ? (
                    <p className="text-gray-300"><strong>Seguimiento:</strong> {getFeeRoundLabel(activeCase)}</p>
                  ) : (
                    <p className="text-gray-300"><strong>Monto Solicitado:</strong> {formatMoney(activeCase.amount)}</p>
                  )}
                </div>

                <div className="bg-[#05101F] p-4 rounded-xl border border-gray-800 space-y-2">
                  <p className="text-[10px] text-gray-500 uppercase font-mono font-bold">Broker & Atribución</p>
                  <p className="text-gray-300"><strong>Broker:</strong> {activeCase.brokerName}</p>
                  <p className="text-gray-300"><strong>Email:</strong> {activeCase.brokerEmail}</p>
                  <p className="text-gray-300"><strong>Tier:</strong> {activeCase.brokerTier}</p>
                  <div className="pt-1">{getSyncBadge(activeCase.syncStatus)}</div>
                </div>
              </div>

              {isCreditRepair(activeCase) && (
                <div className="bg-[#05101F] p-4 rounded-xl border border-gray-800 space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <p className="text-[10px] text-gray-500 uppercase font-mono font-bold flex items-center gap-1.5">
                      <Lock size={11} /> Credenciales de Plataforma
                    </p>
                    {!credentials && (
                      <button
                        type="button"
                        onClick={fetchCredentials}
                        disabled={loadingCredentials}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-purple-500/10 hover:bg-purple-500/20 text-purple-400 border border-purple-500/30 rounded-lg text-[11px] font-bold transition-colors disabled:opacity-50"
                      >
                        {loadingCredentials ? <Loader2 size={13} className="animate-spin" /> : <Eye size={13} />}
                        {loadingCredentials ? "Cargando..." : "Ver Credenciales"}
                      </button>
                    )}
                  </div>

                  {credentialsError && <p className="text-red-400">{credentialsError}</p>}

                  {credentials && !credentials.exists && (
                    <p className="text-gray-500">El broker no sometió datos de plataforma para este cliente.</p>
                  )}

                  {credentials && credentials.exists && (
                    <div className="space-y-1.5">
                      <p className="text-gray-300">
                        <strong>¿Ya tenía suscripción?:</strong> {credentials.hasExistingSubscription ? "Sí" : "No, hay que crearla"}
                      </p>
                      {credentials.hasExistingSubscription && (
                        <p className="text-gray-300"><strong>Plataforma:</strong> {credentials.existingPlatform || "—"}</p>
                      )}
                      <p className="text-gray-300">
                        <strong>Identificación:</strong> {credentials.idType === "itin" ? "ITIN" : "SSN"}
                      </p>
                      <p className="text-gray-300"><strong>Correo de acceso:</strong> {credentials.credentialEmail || "—"}</p>

                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setRevealSecret((v) => !v)}
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-cyan-400 hover:text-cyan-300"
                        >
                          {revealSecret ? <EyeOff size={13} /> : <Eye size={13} />}
                          {revealSecret ? "Ocultar" : "Mostrar"} datos sensibles
                        </button>
                      </div>

                      {credentials.idType === "itin" ? (
                        <p className="text-gray-300">
                          <strong>Token MyFreeScoreNow:</strong>{" "}
                          <span className="font-mono">{revealSecret ? (credentials.credentialToken || "—") : "••••••••"}</span>
                        </p>
                      ) : (
                        <>
                          <p className="text-gray-300">
                            <strong>Contraseña:</strong>{" "}
                            <span className="font-mono">{revealSecret ? (credentials.credentialPassword || "—") : "••••••••"}</span>
                          </p>
                          <p className="text-gray-300">
                            <strong>Últimos 4 de SSN:</strong>{" "}
                            <span className="font-mono">{revealSecret ? (credentials.last4Ssn || "—") : "••••"}</span>
                          </p>
                        </>
                      )}
                    </div>
                  )}

                  <div className="pt-1 border-t border-gray-800">
                    {activeCase.crcSynced === true ? (
                      <p className="flex items-center gap-1.5 text-emerald-400 text-[11px] font-bold">
                        <ShieldCheck size={13} /> Sincronizado con Credit Repair Cloud
                      </p>
                    ) : activeCase.crcSynced === false ? (
                      <p className="flex items-center gap-1.5 text-red-400 text-[11px] font-bold">
                        <ShieldAlert size={13} /> Error de sincronización con CRC{activeCase.crcSyncError ? `: ${activeCase.crcSyncError}` : ""}
                      </p>
                    ) : (
                      <p className="text-gray-500 text-[11px]">Sin intento de sincronización con CRC registrado.</p>
                    )}
                  </div>
                </div>
              )}

              {isCreditRepair(activeCase) && (
                <div className="bg-[#05101F] p-4 rounded-xl border border-gray-800 space-y-3 text-xs">
                  <p className="text-[10px] text-gray-500 uppercase font-mono font-bold flex items-center gap-1.5">
                    <AlertTriangle size={11} /> Cuenta de Monitoreo del Cliente
                  </p>
                  <div className="space-y-1.5">
                    <label className="block text-[10px] uppercase font-bold text-gray-400">Estado (dato manual — CRC no lo reporta)</label>
                    <select
                      value={editMonitoringStatus}
                      onChange={(e) => saveMonitoringStatus(e.target.value)}
                      disabled={savingMonitoringStatus}
                      className="w-full bg-[#0A182D] border border-gray-800 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500 disabled:opacity-50"
                    >
                      <option value="">Sin verificar</option>
                      {VALID_MONITORING_STATUSES.map((ms) => (
                        <option key={ms} value={ms}>{MONITORING_STATUS_META[ms].label}</option>
                      ))}
                    </select>
                    {monitoringStatusError && <p className="text-red-400">{monitoringStatusError}</p>}
                  </div>
                  {editMonitoringStatus === "inactive" && (
                    <button
                      type="button"
                      onClick={handleNotifyMonitoringInactive}
                      disabled={isNotifyingMonitoring}
                      className="inline-flex items-center gap-1.5 px-3 py-2 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 rounded-lg text-[11px] font-bold transition-colors disabled:opacity-50"
                    >
                      <Mail size={13} />
                      {isNotifyingMonitoring ? "Enviando..." : "Notificar cuenta inactiva al broker"}
                    </button>
                  )}
                  {notifyMonitoringMsg && <p className="text-[11px] text-gray-400">{notifyMonitoringMsg}</p>}
                </div>
              )}

              {isFinancingCase(activeCase) && (
                <div className="bg-[#05101F] p-4 rounded-xl border border-gray-800 space-y-4 text-xs">
                  <p className="text-[10px] text-gray-500 uppercase font-mono font-bold flex items-center gap-1.5">
                    <Lock size={11} /> Financiamiento (interno — nunca visible para el broker)
                  </p>

                  <div className="space-y-1.5">
                    <label className="block text-[10px] uppercase font-bold text-gray-400">Progreso visible para el broker</label>
                    <select
                      value={editFundingStage}
                      onChange={(e) => saveFundingStage(e.target.value)}
                      disabled={savingFundingStage}
                      className="w-full bg-[#0A182D] border border-gray-800 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500 disabled:opacity-50"
                    >
                      <option value="">Sin etapa asignada</option>
                      {VALID_FUNDING_STAGES.map((fs) => (
                        <option key={fs} value={fs}>{FUNDING_STAGE_META[fs].label}</option>
                      ))}
                    </select>
                    {fundingStageError && <p className="text-red-400">{fundingStageError}</p>}
                  </div>

                  <div className="space-y-1.5 pt-3 border-t border-gray-800">
                    <div className="flex items-center justify-between">
                      <label className="block text-[10px] uppercase font-bold text-gray-400">Prestamista / Fondeador</label>
                      {lenderName === null && (
                        <button
                          type="button"
                          onClick={fetchLender}
                          disabled={loadingLender}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-purple-500/10 hover:bg-purple-500/20 text-purple-400 border border-purple-500/30 rounded-lg text-[11px] font-bold transition-colors disabled:opacity-50"
                        >
                          {loadingLender ? <Loader2 size={13} className="animate-spin" /> : <Eye size={13} />}
                          {loadingLender ? "Cargando..." : "Ver / Editar"}
                        </button>
                      )}
                    </div>
                    {lenderError && <p className="text-red-400">{lenderError}</p>}
                    {lenderName !== null && (
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={lenderNameDraft}
                          onChange={(e) => setLenderNameDraft(e.target.value)}
                          placeholder="Ej. Cliq Capital"
                          className="flex-1 bg-[#0A182D] border border-gray-800 rounded-lg px-3 py-2 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-cyan-500"
                        />
                        <button
                          type="button"
                          onClick={saveLender}
                          disabled={savingLender}
                          className="px-3 py-2 bg-cyan-500 hover:bg-cyan-400 text-black rounded-lg text-[11px] font-bold transition-colors disabled:opacity-50 flex items-center gap-1.5"
                        >
                          {savingLender ? <Loader2 size={13} className="animate-spin" /> : null}
                          Guardar
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {isCreditRepair(activeCase) ? (
                (() => {
                  const hasSignedDocument = caseDocuments.some((d) => d.documentType === "signed_agreement");
                  const hasOfficialForm = Boolean(activeCase.officialFormConfirmed);
                  if (hasSignedDocument && hasOfficialForm) return null;
                  return (
                    <div className="bg-amber-500/5 border border-amber-500/30 rounded-2xl p-4 space-y-2">
                      <p className="text-[11px] font-bold text-amber-400 uppercase">Checklist de Verificación</p>
                      <ul className="space-y-1.5 text-xs">
                        <li className="flex items-center gap-2">
                          {hasOfficialForm ? <CheckCircle2 size={14} className="text-emerald-400 shrink-0" /> : <XCircle size={14} className="text-amber-400 shrink-0" />}
                          <span className={hasOfficialForm ? "text-gray-300" : "text-amber-300"}>Formulario oficial de E360 completado</span>
                        </li>
                        <li className="flex items-center gap-2">
                          {hasSignedDocument ? <CheckCircle2 size={14} className="text-emerald-400 shrink-0" /> : <XCircle size={14} className="text-amber-400 shrink-0" />}
                          <span className={hasSignedDocument ? "text-gray-300" : "text-amber-300"}>Documento firmado (con logo) subido</span>
                        </li>
                      </ul>
                      <button
                        type="button"
                        onClick={handleNotifyPending}
                        disabled={isNotifyingPending}
                        className="inline-flex items-center gap-1.5 px-3 py-2 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/30 rounded-lg text-[11px] font-bold transition-colors disabled:opacity-50"
                      >
                        <Mail size={13} />
                        {isNotifyingPending ? "Enviando..." : "Notificar al Cliente por Correo"}
                      </button>
                      {notifyPendingMsg && <p className="text-[11px] text-gray-400">{notifyPendingMsg}</p>}
                    </div>
                  );
                })()
              ) : (
                activeCase.reviewStatus === "pending_docs" && (
                  <div className="bg-amber-500/5 border border-amber-500/30 rounded-2xl p-4 space-y-2">
                    <p className="text-[11px] font-bold text-amber-400 uppercase">Falta el formulario oficial</p>
                    <p className="text-xs text-gray-300">
                      Este caso no tiene ningún documento — el cliente puede no saber que le falta este paso.
                    </p>
                    <button
                      type="button"
                      onClick={handleNotifyPending}
                      disabled={isNotifyingPending}
                      className="inline-flex items-center gap-1.5 px-3 py-2 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/30 rounded-lg text-[11px] font-bold transition-colors disabled:opacity-50"
                    >
                      <Mail size={13} />
                      {isNotifyingPending ? "Enviando..." : "Notificar al Cliente por Correo"}
                    </button>
                    {notifyPendingMsg && <p className="text-[11px] text-gray-400">{notifyPendingMsg}</p>}
                  </div>
                )
              )}

              {/* Acciones Rápidas de Decisión */}
              <div className="flex flex-wrap items-center gap-2">
                {isCreditRepair(activeCase) ? (
                  <>
                    <button
                      type="button"
                      onClick={() => handleSaveCase("active")}
                      disabled={saving}
                      className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 disabled:opacity-50 ${
                        editStatus === "active" ? "bg-emerald-500 text-black" : "bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500/20"
                      }`}
                    >
                      <PlayCircle size={14} /> Activar
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditStatus("paused")}
                      disabled={saving}
                      className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 disabled:opacity-50 ${
                        editStatus === "paused" ? "bg-cyan-500 text-black" : "bg-cyan-500/10 text-cyan-400 border border-cyan-500/30 hover:bg-cyan-500/20"
                      }`}
                    >
                      <PauseCircle size={14} /> Pausar
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditStatus("cancelled")}
                      disabled={saving}
                      className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 disabled:opacity-50 ${
                        editStatus === "cancelled" ? "bg-gray-600 text-white" : "bg-gray-700/40 text-gray-400 border border-gray-600 hover:bg-gray-700/60"
                      }`}
                    >
                      <XCircle size={14} /> Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditStatus("declined")}
                      disabled={saving}
                      className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 disabled:opacity-50 ${
                        editStatus === "declined" ? "bg-gray-600 text-white" : "bg-gray-700/40 text-gray-400 border border-gray-600 hover:bg-gray-700/60"
                      }`}
                    >
                      <ThumbsDown size={14} /> Declinar
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => handleSaveCase("approved")}
                      disabled={saving}
                      className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 disabled:opacity-50 ${
                        editStatus === "approved" ? "bg-cyan-500 text-black" : "bg-cyan-500/10 text-cyan-400 border border-cyan-500/30 hover:bg-cyan-500/20"
                      }`}
                    >
                      <ThumbsUp size={14} /> Aprobar
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditStatus("rejected")}
                      disabled={saving}
                      className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 disabled:opacity-50 ${
                        editStatus === "rejected" ? "bg-gray-600 text-white" : "bg-gray-700/40 text-gray-400 border border-gray-600 hover:bg-gray-700/60"
                      }`}
                    >
                      <ThumbsDown size={14} /> Declinar
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSaveCase("funded")}
                      disabled={saving}
                      className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 disabled:opacity-50 ${
                        editStatus === "funded" ? "bg-emerald-500 text-black" : "bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500/20"
                      }`}
                    >
                      <Banknote size={14} /> Marcar Fondeado
                    </button>
                  </>
                )}
              </div>

              {/* Controles de Actualización */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] font-bold text-gray-300 uppercase mb-1.5">
                    Estado de la Solicitud
                  </label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value)}
                    className="w-full bg-[#05101F] border border-gray-800 rounded-xl p-3 text-xs text-white focus:outline-none focus:border-cyan-500"
                  >
                    {isCreditRepair(activeCase)
                      ? VALID_CREDIT_REPAIR_STATUSES.map((rs) => (
                          <option key={rs} value={rs}>{CREDIT_REPAIR_STATUS_META[rs].label}</option>
                        ))
                      : VALID_REVIEW_STATUSES.map((rs) => (
                          <option key={rs} value={rs}>{REVIEW_STATUS_META[rs].label}</option>
                        ))}
                  </select>
                </div>

                {isCreditRepair(activeCase) ? (
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="block text-[11px] font-bold text-gray-300 uppercase">
                        Seguimiento de $10/mes
                      </label>
                      {feeRounds === null && (
                        <button
                          type="button"
                          onClick={fetchFeeRounds}
                          disabled={loadingFeeRounds}
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-cyan-400 hover:text-cyan-300 disabled:opacity-50"
                        >
                          {loadingFeeRounds ? <Loader2 size={12} className="animate-spin" /> : <CreditCard size={12} />}
                          {loadingFeeRounds ? "Cargando..." : "Ver historial"}
                        </button>
                      )}
                    </div>
                    <div className="w-full bg-[#05101F] border border-gray-800 rounded-xl p-3 text-xs text-gray-300 space-y-2">
                      {getFeeRoundLabel(activeCase)}
                      <p className="text-[10px] text-gray-500 normal-case font-normal">
                        Reparación de Crédito no maneja comisión en el Hub — eso lo define el broker directamente con su cliente.
                      </p>

                      {feeRoundsError && <p className="text-red-400 normal-case font-normal">{feeRoundsError}</p>}

                      {feeRounds && feeRounds.length > 0 && (
                        <div className="space-y-2 pt-2 border-t border-gray-800">
                          {feeRounds.map((r) => (
                            <div key={r.id} className="bg-[#0A182D] border border-gray-800 rounded-lg p-2.5 space-y-1.5 normal-case font-normal">
                              <div className="flex items-center justify-between">
                                <span className="font-bold text-white">Ronda {r.roundNumber}</span>
                                <span className={r.status === "paid" ? "text-emerald-400 font-bold" : "text-amber-400 font-bold"}>
                                  {r.status === "paid" ? "Pagada" : "Pendiente"}
                                </span>
                              </div>
                              {r.proofUrl && (
                                <a
                                  href={r.proofUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-cyan-400 hover:text-cyan-300 text-[11px] font-bold"
                                >
                                  <ImageIcon size={12} /> Ver comprobante
                                </a>
                              )}
                              {r.aiVerification && !r.aiVerification.skipped && (
                                <p className="text-[10px] text-gray-400">
                                  Lectura IA: {r.aiVerification.looksValid ? "parece válido" : "parece inconsistente"} · confianza {r.aiVerification.confidenceLabel}
                                  {r.aiVerification.concerns && r.aiVerification.concerns.length > 0 && ` · ${r.aiVerification.concerns.join("; ")}`}
                                </p>
                              )}
                              <div className="flex items-center gap-2 pt-1">
                                <button
                                  type="button"
                                  onClick={() => markFeeRound(r.id, "paid")}
                                  disabled={savingFeeRoundId === r.id || r.status === "paid"}
                                  className="px-2.5 py-1 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 rounded-md text-[10px] font-bold disabled:opacity-40"
                                >
                                  Marcar Pagado
                                </button>
                                <button
                                  type="button"
                                  onClick={() => markFeeRound(r.id, "pending_review")}
                                  disabled={savingFeeRoundId === r.id || r.status === "pending_review"}
                                  className="px-2.5 py-1 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/30 rounded-md text-[10px] font-bold disabled:opacity-40"
                                >
                                  Marcar Pendiente
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="block text-[11px] font-bold text-gray-300 uppercase mb-1.5">
                      Comisión Broker ($)
                    </label>
                    <input
                      type="number"
                      value={editCommission}
                      onChange={(e) => setEditCommission(e.target.value)}
                      className="w-full bg-[#05101F] border border-gray-800 rounded-xl p-3 text-xs text-white focus:outline-none focus:border-cyan-500"
                    />
                  </div>
                )}
              </div>

              {(editStatus === "rejected" || editStatus === "paused" || editStatus === "cancelled" || editStatus === "declined") && (
                <div>
                  <label className="block text-[11px] font-bold text-gray-300 uppercase mb-1.5">
                    Razón del Cambio (se incluye en el correo al broker)
                  </label>
                  <textarea
                    value={statusReason}
                    onChange={(e) => setStatusReason(e.target.value)}
                    rows={3}
                    placeholder={
                      isCreditRepair(activeCase)
                        ? "Ej: El cliente pidió pausar el servicio por 2 meses..."
                        : "Ej: El cliente no cumple con el mínimo de FICO requerido para este producto..."
                    }
                    className="w-full bg-[#05101F] border border-gray-800 rounded-xl p-3 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-cyan-500 resize-none"
                  />
                </div>
              )}

              {/* Expediente de Caso: Notas segmentadas + Documentos */}
              <div className="border border-gray-800 rounded-2xl overflow-hidden">
                <div className="flex items-center overflow-x-auto bg-[#05101F] border-b border-gray-800">
                  {[
                    { id: "observation" as const, label: "Notas de Observación", icon: FileText, hint: "Interna" },
                    { id: "case" as const, label: "Notas del Caso", icon: MessageSquare, hint: "Interna" },
                    { id: "broker" as const, label: "Notas para el Broker", icon: Mail, hint: "Envía correo" },
                    { id: "documents" as const, label: "Documentos", icon: Paperclip, hint: null },
                  ].map((tab) => {
                    const Icon = tab.icon;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => { setActiveDetailTab(tab.id); setNoteFeedback(null); }}
                        title={tab.hint || undefined}
                        className={`flex items-center gap-1.5 px-4 py-2.5 text-[11px] font-bold whitespace-nowrap border-b-2 transition-colors ${
                          activeDetailTab === tab.id
                            ? "border-cyan-400 text-cyan-400"
                            : "border-transparent text-gray-500 hover:text-gray-300"
                        }`}
                      >
                        <Icon size={13} />
                        <span>{tab.label}</span>
                        {tab.hint && (
                          <span className={`text-[8px] font-mono normal-case px-1.5 py-0.5 rounded ${tab.id === "broker" ? "bg-emerald-500/20 text-emerald-400" : "bg-gray-700 text-gray-400"}`}>
                            {tab.hint}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="p-4 space-y-3 max-h-64 overflow-y-auto">
                  {activeDetailTab === "documents" ? (
                    <>
                      {loadingDocuments ? (
                        <p className="text-xs text-gray-500 flex items-center gap-2"><Loader2 size={13} className="animate-spin" /> Cargando documentos...</p>
                      ) : caseDocuments.length === 0 ? (
                        <p className="text-xs text-gray-500">Sin documentos adjuntos todavía.</p>
                      ) : (
                        caseDocuments.map((doc) => (
                          <div key={doc.id} className="flex items-center justify-between bg-[#05101F] border border-gray-800 rounded-xl p-3 text-xs">
                            <div className="min-w-0">
                              <p className="text-gray-200 font-semibold truncate">{doc.fileName}</p>
                              <p className="text-[10px] text-gray-500">{doc.uploadedByName} · {new Date(doc.createdAt).toLocaleString()}</p>
                            </div>
                            {doc.downloadUrl && (
                              <a
                                href={doc.downloadUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-2 text-cyan-400 hover:text-cyan-300 shrink-0"
                              >
                                <Download size={16} />
                              </a>
                            )}
                          </div>
                        ))
                      )}
                    </>
                  ) : loadingNotes ? (
                    <p className="text-xs text-gray-500 flex items-center gap-2"><Loader2 size={13} className="animate-spin" /> Cargando notas...</p>
                  ) : caseNotes.filter((n) => n.category === activeDetailTab).length === 0 ? (
                    <p className="text-xs text-gray-500">Sin notas todavía en esta categoría.</p>
                  ) : (
                    caseNotes
                      .filter((n) => n.category === activeDetailTab)
                      .map((note) => (
                        <div key={note.id} className="bg-[#05101F] border border-gray-800 rounded-xl p-3 text-xs">
                          <div className="flex items-center justify-between mb-1">
                            <span className="font-bold text-cyan-400">{note.authorName}</span>
                            <span className="text-[10px] text-gray-500">{new Date(note.createdAt).toLocaleString()}</span>
                          </div>
                          <p className="text-gray-300 whitespace-pre-wrap">{note.content}</p>
                        </div>
                      ))
                  )}
                </div>

                <div className="p-3 border-t border-gray-800 bg-[#05101F]/60">
                  {activeDetailTab === "documents" ? (
                    <label className="flex items-center justify-center gap-2 px-4 py-2.5 bg-gray-800 hover:bg-gray-700 text-gray-200 rounded-xl text-xs font-bold cursor-pointer transition-colors">
                      {uploadingDocument ? <Loader2 size={14} className="animate-spin" /> : <Paperclip size={14} />}
                      <span>{uploadingDocument ? "Subiendo..." : "Subir Documento (PDF/Imagen, máx. 8MB)"}</span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,application/pdf"
                        className="hidden"
                        disabled={uploadingDocument}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) handleUploadDocument(file);
                          e.target.value = "";
                        }}
                      />
                    </label>
                  ) : (
                    <div className="space-y-2">
                      {activeDetailTab === "broker" && isCreditRepair(activeCase) && (
                        <div className="flex flex-wrap gap-1.5">
                          {CREDIT_REPAIR_NOTE_TEMPLATES.map((t) => (
                            <button
                              key={t.label}
                              type="button"
                              onClick={() => setNewNoteContent(t.text)}
                              className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-[#0A182D] text-purple-400 border border-purple-500/30 hover:bg-purple-500/10 transition-colors"
                            >
                              {t.label}
                            </button>
                          ))}
                        </div>
                      )}
                      <div className="relative">
                        <textarea
                          rows={2}
                          value={newNoteContent}
                          onChange={(e) => setNewNoteContent(e.target.value)}
                          placeholder={
                            activeDetailTab === "broker"
                              ? "Escribe una actualización — se le enviará por correo al broker de inmediato..."
                              : "Escribe una nota interna sobre este caso (no se envía a nadie)..."
                          }
                          className="w-full bg-[#0A182D] border border-gray-800 rounded-xl p-3 pr-12 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-cyan-500 resize-none"
                        />
                        <button
                          type="button"
                          onClick={handleAddNote}
                          disabled={!newNoteContent.trim() || savingNote}
                          className="absolute right-2.5 bottom-2.5 p-2 bg-cyan-500 text-black rounded-lg disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                        >
                          {savingNote ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                        </button>
                      </div>
                      {noteFeedback && (
                        <p className={`text-[11px] ${noteFeedback.ok ? "text-emerald-400" : "text-amber-400"}`}>
                          {noteFeedback.text}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Botones de Acción */}
              <div className="flex items-center justify-between gap-3 pt-4 border-t border-gray-800">
                <div className="flex items-center gap-2">
                  {activeCase.archived ? (
                    <button
                      type="button"
                      onClick={() => handleArchiveToggle(false)}
                      disabled={archivingCase}
                      className="px-4 py-2.5 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 rounded-xl text-xs font-bold transition-colors flex items-center gap-2 disabled:opacity-50"
                    >
                      {archivingCase ? <Loader2 size={14} className="animate-spin" /> : <ArchiveRestore size={14} />}
                      <span>{archivingCase ? "Restaurando..." : "Desarchivar"}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowArchiveConfirm(true)}
                      className="px-4 py-2.5 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/30 rounded-xl text-xs font-bold transition-colors flex items-center gap-2"
                    >
                      <Archive size={14} />
                      <span>Archivar</span>
                    </button>
                  )}
                  {isFullAdmin && (
                    <button
                      type="button"
                      onClick={() => setShowDeleteConfirm(true)}
                      className="px-4 py-2.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 rounded-xl text-xs font-bold transition-colors flex items-center gap-2"
                    >
                      <Trash2 size={14} />
                      <span>Eliminar Caso</span>
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setActiveCase(null)}
                    className="px-5 py-2.5 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded-xl text-xs font-bold transition-colors"
                  >
                    Cerrar
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSaveCase()}
                    disabled={saving}
                    className="px-6 py-2.5 bg-cyan-500 hover:bg-cyan-400 text-black rounded-xl text-xs font-extrabold transition-colors flex items-center gap-2 shadow-[0_0_15px_rgba(0,224,240,0.3)] disabled:opacity-50"
                  >
                    {saving ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
                    <span>{saving ? "Guardando..." : "Guardar Estado y Comisión"}</span>
                  </button>
                </div>
              </div>
            </motion.div>

            {/* Confirmación de Borrado — escribir el nombre exacto evita borrar
                el duplicado equivocado cuando hay varias admisiones similares. */}
            {showDeleteConfirm && activeCase && (
              <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
                <motion.div
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.95 }}
                  className="bg-[#0A182D] border border-red-500/40 rounded-2xl p-6 max-w-md w-full shadow-2xl space-y-4"
                >
                  <div className="flex items-center gap-2 text-red-400">
                    <AlertTriangle size={18} />
                    <h4 className="font-extrabold text-sm">Eliminar admisión permanentemente</h4>
                  </div>

                  <p className="text-xs text-gray-400 leading-relaxed">
                    Esto borra el caso de <strong className="text-white">{activeCase.name}</strong> ({activeCase.serviceName}) y todas
                    sus notas, documentos y archivos adjuntos. <strong className="text-red-300">No se puede deshacer.</strong>
                  </p>

                  {(activeCase.ghlContactId || activeCase.ghlOpportunityId) && (
                    <p className="text-[11px] text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded-lg p-2.5 leading-relaxed">
                      Este caso tiene contacto/oportunidad sincronizados en GHL (ID: {activeCase.ghlContactId || activeCase.ghlOpportunityId}).
                      Esta acción NO borra nada en GHL — revísalo ahí manualmente si corresponde.
                    </p>
                  )}

                  {deleteError && (
                    <p className="text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg p-2.5">{deleteError}</p>
                  )}

                  <div>
                    <label className="block text-[10px] uppercase font-bold text-gray-400 mb-1">
                      Escribe el nombre exacto del cliente para confirmar
                    </label>
                    <input
                      type="text"
                      value={deleteConfirmName}
                      onChange={(e) => setDeleteConfirmName(e.target.value)}
                      placeholder={activeCase.name}
                      className="w-full bg-[#05101F] border border-gray-800 focus:border-red-400 rounded-xl px-3.5 py-2.5 text-white placeholder-gray-600 outline-none transition-colors text-xs"
                    />
                  </div>

                  <div className="flex items-center justify-end gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setShowDeleteConfirm(false);
                        setDeleteConfirmName("");
                        setDeleteError("");
                      }}
                      className="px-4 py-2 rounded-xl border border-gray-700 text-gray-300 hover:bg-gray-800 transition-colors text-xs font-semibold"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={handleDeleteCase}
                      disabled={deleting || deleteConfirmName.trim().toLowerCase() !== activeCase.name.trim().toLowerCase()}
                      className="px-4 py-2 bg-red-500 hover:bg-red-400 text-black rounded-xl text-xs font-extrabold transition-colors flex items-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {deleting ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                      <span>{deleting ? "Eliminando..." : "Eliminar Definitivamente"}</span>
                    </button>
                  </div>
                </motion.div>
              </div>
            )}

            {/* Confirmación de Archivado — a diferencia del borrado de
                arriba, es reversible, así que no pide escribir el nombre. */}
            {showArchiveConfirm && activeCase && (
              <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
                <motion.div
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.95 }}
                  className="bg-[#0A182D] border border-amber-500/40 rounded-2xl p-6 max-w-md w-full shadow-2xl space-y-4"
                >
                  <div className="flex items-center gap-2 text-amber-400">
                    <Archive size={18} />
                    <h4 className="font-extrabold text-sm">Archivar caso</h4>
                  </div>

                  <p className="text-xs text-gray-400 leading-relaxed">
                    <strong className="text-white">{activeCase.name}</strong> ({activeCase.serviceName}) dejará de aparecer en la
                    vista Activos. Puedes desarchivarlo en cualquier momento desde &quot;📦 Archivados&quot; — los datos no se tocan.
                  </p>

                  {archiveCaseError && (
                    <p className="text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg p-2.5">{archiveCaseError}</p>
                  )}

                  <div>
                    <label className="block text-[10px] uppercase font-bold text-gray-400 mb-1">
                      Motivo (opcional)
                    </label>
                    <input
                      type="text"
                      value={archiveReasonInput}
                      onChange={(e) => setArchiveReasonInput(e.target.value)}
                      placeholder="Ej. duplicado, cliente inactivo..."
                      className="w-full bg-[#05101F] border border-gray-800 focus:border-amber-400 rounded-xl px-3.5 py-2.5 text-white placeholder-gray-600 outline-none transition-colors text-xs"
                    />
                  </div>

                  <div className="flex items-center justify-end gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setShowArchiveConfirm(false);
                        setArchiveReasonInput("");
                        setArchiveCaseError("");
                      }}
                      className="px-4 py-2 rounded-xl border border-gray-700 text-gray-300 hover:bg-gray-800 transition-colors text-xs font-semibold"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={() => handleArchiveToggle(true)}
                      disabled={archivingCase}
                      className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-black rounded-xl text-xs font-extrabold transition-colors flex items-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {archivingCase ? <Loader2 size={14} className="animate-spin" /> : <Archive size={14} />}
                      <span>{archivingCase ? "Archivando..." : "Archivar"}</span>
                    </button>
                  </div>
                </motion.div>
              </div>
            )}
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
