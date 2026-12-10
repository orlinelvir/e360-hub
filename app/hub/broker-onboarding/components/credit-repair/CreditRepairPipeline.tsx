"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Search,
  Send,
  History,
  Mail,
  ShieldAlert,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Loader2,
  RefreshCw,
  Users,
  UserCheck,
  Clock,
  CalendarClock,
  Building2,
  X,
  LayoutGrid,
  Layers,
  CalendarDays,
  Siren
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { CREDIT_REPAIR_STATUS_META, VALID_CREDIT_REPAIR_STATUSES } from "@/lib/services/case-status";
import { STALE_ROUND_DAYS } from "./overview-types";
import type { OverviewCase, OverviewResponse } from "./overview-types";

// ---- Props ----

export interface CreditRepairPipelineProps {
  onCompose: (c: OverviewCase) => void;
  onComposeToBroker: (b: { brokerId?: string; brokerName: string; brokerEmail: string }) => void;
  onNewRound: (c: OverviewCase) => void;
  onHistory: (c: OverviewCase) => void;
  onMonitoring: (c: OverviewCase) => void;
  /** Súbelo (refreshKey + 1) para volver a cargar el Panorama. */
  refreshKey?: number;
}

// ---- Tipos y constantes internas ----

type ViewMode = "broker" | "stage" | "upcoming" | "attention";
type FilterKey = "active" | "overdue" | "due7" | "fee" | "monitoring" | "direct" | "noRound";

const VIEW_STORAGE_KEY = "creditRepairPipelineView";
const VALID_VIEWS: ViewMode[] = ["broker", "stage", "upcoming", "attention"];
const DAY_MS = 24 * 60 * 60 * 1000;
const CLOSED_STATUSES = ["completed", "cancelled", "declined"];
// A partir de cuántos brokers el Panorama por broker arranca contraído.
const AUTO_COLLAPSE_AFTER = 6;

interface EnrichedCase {
  c: OverviewCase;
  /** Días (calendario local) hasta la próxima ronda; negativo = vencida; null = no aplica. */
  dueDays: number | null;
  lastMs: number | null;
  /** Días desde la última ronda (o desde el alta si aún no hay ninguna). */
  daysSinceLast: number | null;
  noRound: boolean;
  feePending: boolean;
  monitoringInactive: boolean;
  stale: boolean;
  brokerKey: string | null;
}

// ---- Fechas (siempre en la zona horaria local del usuario) ----

/** ISO o YYYY-MM-DD → ms. Las fechas sin hora se anclan a mediodía local. */
function toMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const ms = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12).getTime() : Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

/** Número de día de calendario local (para restar días sin errores de horario de verano). */
function localDayNumber(ms: number): number {
  const d = new Date(ms);
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
}

function formatDate(ms: number | null): string {
  if (ms === null) return "—";
  return new Date(ms).toLocaleDateString("es", { day: "numeric", month: "short", year: "numeric" });
}

function formatDateTime(ms: number): string {
  return new Date(ms).toLocaleString("es", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

function relativeDays(days: number): string {
  if (days < 0) return `hace ${-days} ${-days === 1 ? "día" : "días"}`;
  if (days === 0) return "hoy";
  if (days === 1) return "mañana";
  return `en ${days} días`;
}

// ---- Derivados ----

function enrichCases(cases: OverviewCase[], todayMs: number): EnrichedCase[] {
  const today = localDayNumber(todayMs);

  // Un cliente del roster puede traer solo el correo del broker (sin id):
  // si ese correo ya pertenece a un broker con id, se agrupan juntos.
  const idByEmail = new Map<string, string>();
  for (const c of cases) {
    const email = (c.brokerEmail || "").trim().toLowerCase();
    if (c.ownerBrokerId && email) idByEmail.set(email, c.ownerBrokerId);
  }

  return cases.map((c) => {
    const dueMs = toMs(c.nextRoundDueAt);
    const dueDays = dueMs === null ? null : localDayNumber(dueMs) - today;
    const lastMs = c.lastRound ? (toMs(c.lastRound.sentAt) ?? toMs(c.lastRound.cutoffDate)) : null;
    const refMs = lastMs ?? toMs(c.createdAt);
    const daysSinceLast = refMs === null ? null : today - localDayNumber(refMs);
    const noRound = !c.lastRound && c.currentRoundNumber === 0;

    const email = (c.brokerEmail || "").trim().toLowerCase();
    const name = (c.brokerName || "").trim().toLowerCase();
    let brokerKey: string | null = null;
    if (c.ownerBrokerId) brokerKey = `id:${c.ownerBrokerId}`;
    else if (email) brokerKey = idByEmail.has(email) ? `id:${idByEmail.get(email)}` : `em:${email}`;
    else if (name) brokerKey = `nm:${name}`;

    return {
      c,
      dueDays,
      lastMs,
      daysSinceLast,
      noRound,
      feePending: c.feeRoundStatus === "pending_review",
      monitoringInactive: c.monitoringStatus === "inactive",
      stale: dueDays !== null && daysSinceLast !== null && daysSinceLast > STALE_ROUND_DAYS,
      brokerKey
    };
  });
}

function matchesFilter(e: EnrichedCase, key: FilterKey): boolean {
  switch (key) {
    case "active": return e.c.status === "active";
    case "overdue": return e.dueDays !== null && e.dueDays < 0;
    case "due7": return e.dueDays !== null && e.dueDays >= 0 && e.dueDays <= 7;
    case "fee": return e.feePending;
    case "monitoring": return e.monitoringInactive;
    case "direct": return e.brokerKey === null;
    case "noRound": return e.noRound && !CLOSED_STATUSES.includes(e.c.status);
  }
}

/** Más urgente primero: vencidas, luego por fecha; los que no tienen fecha, al final por nombre. */
function compareByUrgency(a: EnrichedCase, b: EnrichedCase): number {
  if (a.dueDays !== null && b.dueDays !== null && a.dueDays !== b.dueDays) return a.dueDays - b.dueDays;
  if (a.dueDays !== null && b.dueDays === null) return -1;
  if (a.dueDays === null && b.dueDays !== null) return 1;
  return a.c.name.localeCompare(b.c.name);
}

function attentionReasons(e: EnrichedCase): string[] {
  const reasons: string[] = [];
  if (e.feePending) reasons.push("Fee pendiente");
  if (e.monitoringInactive) reasons.push("Monitoreo inactivo");
  if (e.stale && e.daysSinceLast !== null) {
    reasons.push(e.noRound ? `Sin ronda desde el alta (${e.daysSinceLast} días)` : `Sin ronda hace ${e.daysSinceLast} días`);
  }
  return reasons;
}

const FILTER_CHIPS: { key: FilterKey; label: string }[] = [
  { key: "fee", label: "Fee pendiente" },
  { key: "monitoring", label: "Monitoreo inactivo" },
  { key: "direct", label: "Sin broker / Directos" },
  { key: "overdue", label: "Ronda vencida" },
  { key: "noRound", label: "Sin ronda aún" }
];

const VIEW_OPTIONS: { id: ViewMode; label: string; icon: React.ReactNode }[] = [
  { id: "broker", label: "Por broker", icon: <Building2 size={13} /> },
  { id: "stage", label: "Por etapa", icon: <Layers size={13} /> },
  { id: "upcoming", label: "Próximas rondas", icon: <CalendarDays size={13} /> },
  { id: "attention", label: "Atención", icon: <Siren size={13} /> }
];

type UpcomingBucketId = "overdue" | "week" | "two_weeks" | "later" | "none";

const UPCOMING_BUCKETS: { id: UpcomingBucketId; label: string; hint: string; tone: string }[] = [
  { id: "overdue", label: "Vencidas", hint: "Ya les toca ronda", tone: "text-red-400" },
  { id: "week", label: "Esta semana", hint: "En los próximos 7 días", tone: "text-amber-400" },
  { id: "two_weeks", label: "Próximas 2 semanas", hint: "Entre 8 y 21 días", tone: "text-blue-400" },
  { id: "later", label: "Más adelante", hint: "A más de 3 semanas", tone: "text-gray-300" },
  { id: "none", label: "Sin ronda aún", hint: "Todavía no reciben su primera ronda", tone: "text-cyan-400" }
];

function upcomingBucketOf(e: EnrichedCase): UpcomingBucketId | null {
  if (e.dueDays === null) return null;
  if (e.dueDays < 0) return "overdue";
  if (e.noRound) return "none";
  if (e.dueDays <= 7) return "week";
  if (e.dueDays <= 21) return "two_weeks";
  return "later";
}

// ---- Piezas de UI ----

function KpiCard({
  label,
  value,
  icon,
  tone,
  active,
  onClick
}: {
  label: string;
  value: number;
  icon: React.ReactNode;
  tone: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`text-left bg-[#0A182D]/60 border rounded-2xl p-4 transition-colors ${
        active ? "border-rose-500/60 ring-1 ring-rose-500/30" : "border-gray-800/80 hover:border-gray-700"
      }`}
    >
      <div className={`flex items-center gap-2 text-[10px] font-extrabold uppercase tracking-wider ${tone}`}>
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <p className="text-2xl font-extrabold text-white mt-1.5">{value}</p>
    </button>
  );
}

function ClientRow({
  e,
  showBroker,
  reasons,
  actions
}: {
  e: EnrichedCase;
  showBroker: boolean;
  reasons?: string[];
  actions: Pick<CreditRepairPipelineProps, "onCompose" | "onNewRound" | "onHistory" | "onMonitoring">;
}) {
  const { c } = e;
  const meta = CREDIT_REPAIR_STATUS_META[c.status as keyof typeof CREDIT_REPAIR_STATUS_META];
  const dueTone = e.dueDays === null ? "text-gray-500" : e.dueDays < 0 ? "text-red-400" : e.dueDays <= 7 ? "text-amber-400" : "text-gray-300";
  const dueMs = toMs(c.nextRoundDueAt);
  const monitoringDot =
    c.monitoringStatus === "inactive" ? "bg-red-500" : c.monitoringStatus === "active" ? "bg-emerald-500" : "bg-gray-600";
  const monitoringTitle =
    c.monitoringStatus === "inactive" ? "Monitoreo inactivo / sin pagar" : c.monitoringStatus === "active" ? "Monitoreo activo" : "Monitoreo sin verificar";

  return (
    <div className="bg-[#0A182D]/50 border border-gray-800/80 rounded-2xl p-4 flex flex-col xl:flex-row xl:items-center gap-3">
      <div className="min-w-0 xl:w-60 shrink-0">
        <p className="font-extrabold text-white text-sm truncate">{c.name}</p>
        <p className="text-[11px] text-gray-500 truncate">{c.email || "Sin correo"}</p>
        {showBroker && (
          <p className="text-[11px] text-gray-500 truncate">
            {c.brokerName ? `Broker: ${c.brokerName}` : "Sin broker (directo)"}
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5 xl:w-72 shrink-0">
        <span className="px-2 py-1 rounded-lg bg-rose-500/10 text-rose-400 border border-rose-500/30 text-[10px] font-extrabold">
          {c.currentRoundNumber > 0 ? `R${c.currentRoundNumber}` : "Sin ronda"}
        </span>
        <span
          className={`px-2 py-1 rounded-full border text-[10px] font-extrabold uppercase tracking-wider ${
            meta ? `${meta.bg} ${meta.color} ${meta.border}` : "bg-gray-800 text-gray-400 border-gray-700"
          }`}
        >
          {meta?.label || c.status}
        </span>
        {c.kind === "roster" && (
          <span className="px-2 py-1 rounded-full border text-[10px] font-extrabold uppercase tracking-wider bg-cyan-500/10 text-cyan-400 border-cyan-500/30">
            Directo
          </span>
        )}
        <span title={monitoringTitle} className="inline-flex items-center gap-1 text-[10px] text-gray-400">
          <span className={`w-2.5 h-2.5 rounded-full ${monitoringDot}`} />
          Monitoreo
        </span>
        {e.feePending && (
          <span className="inline-flex items-center gap-1 px-2 py-1 bg-amber-500/10 text-amber-400 border border-amber-500/30 rounded-lg text-[10px] font-bold">
            <AlertTriangle size={11} /> Fee pendiente
          </span>
        )}
      </div>

      <div className="grid grid-cols-2 gap-x-4 text-[11px] flex-1 min-w-0">
        <div>
          <p className="text-gray-600 uppercase tracking-wider text-[9px] font-bold">Última ronda</p>
          <p className="text-gray-300">{e.lastMs !== null ? formatDate(e.lastMs) : "Ninguna aún"}</p>
          {e.lastMs !== null && c.lastRound?.isFinalRound && <p className="text-cyan-400 text-[10px]">Ronda final</p>}
        </div>
        <div>
          <p className="text-gray-600 uppercase tracking-wider text-[9px] font-bold">Próxima ronda</p>
          {e.dueDays === null ? (
            <p className="text-gray-500">—</p>
          ) : (
            <>
              <p className={`font-bold ${dueTone}`}>{relativeDays(e.dueDays)}</p>
              <p className="text-gray-500 text-[10px]">{formatDate(dueMs)}</p>
            </>
          )}
        </div>
      </div>

      {reasons && reasons.length > 0 && (
        <div className="flex flex-wrap gap-1.5 xl:max-w-56">
          {reasons.map((r) => (
            <span key={r} className="px-2 py-1 bg-red-500/10 text-red-300 border border-red-500/30 rounded-lg text-[10px] font-bold">
              {r}
            </span>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => actions.onCompose(c)}
          title="Escribir un correo"
          className="inline-flex items-center gap-1.5 px-3 py-2 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 rounded-xl text-[11px] font-bold transition-colors"
        >
          <Mail size={13} /> Correo
        </button>
        <button
          type="button"
          onClick={() => actions.onNewRound(c)}
          className="inline-flex items-center gap-1.5 px-3 py-2 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 rounded-xl text-[11px] font-bold transition-colors"
        >
          <Send size={13} /> Nueva ronda
        </button>
        <button
          type="button"
          onClick={() => actions.onHistory(c)}
          className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#05101F] hover:bg-gray-800 text-gray-300 border border-gray-800 rounded-xl text-[11px] font-bold transition-colors"
        >
          <History size={13} /> Historial
        </button>
        <button
          type="button"
          onClick={() => actions.onMonitoring(c)}
          title="Estado de cuenta de monitoreo"
          aria-label="Estado de cuenta de monitoreo"
          className="inline-flex items-center justify-center p-2 bg-[#05101F] hover:bg-gray-800 text-gray-300 border border-gray-800 rounded-xl transition-colors"
        >
          <ShieldAlert size={13} />
        </button>
      </div>
    </div>
  );
}

function Section({
  title,
  subtitle,
  count,
  titleTone,
  collapsed,
  onToggle,
  chips,
  right,
  children
}: {
  title: string;
  subtitle?: string;
  count: number;
  titleTone?: string;
  collapsed: boolean;
  onToggle: () => void;
  chips?: React.ReactNode;
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-[#0A182D]/30 border border-gray-800/80 rounded-2xl overflow-hidden">
      <div className="flex items-center gap-3 px-4 py-3">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={!collapsed}
          className="flex-1 min-w-0 flex items-center gap-3 text-left"
        >
          {collapsed ? <ChevronRight size={16} className="text-gray-500 shrink-0" /> : <ChevronDown size={16} className="text-gray-500 shrink-0" />}
          <div className="min-w-0">
            <p className={`font-extrabold text-sm truncate ${titleTone || "text-white"}`}>
              {title} <span className="text-gray-500 font-bold">({count})</span>
            </p>
            {subtitle && <p className="text-[11px] text-gray-500 truncate">{subtitle}</p>}
          </div>
          {chips && <div className="hidden md:flex flex-wrap items-center gap-1.5 ml-2">{chips}</div>}
        </button>
        {right}
      </div>
      <AnimatePresence initial={false}>
        {!collapsed && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden"
          >
            <div className="px-4 pb-4 space-y-2.5">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function HealthChip({ count, label, tone }: { count: number; label: string; tone: string }) {
  if (count === 0) return null;
  return <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${tone}`}>{count} {label}</span>;
}

// ---- Componente principal ----

export default function CreditRepairPipeline({
  onCompose,
  onComposeToBroker,
  onNewRound,
  onHistory,
  onMonitoring,
  refreshKey
}: CreditRepairPipelineProps) {
  const { user } = useAuth();
  const [cases, setCases] = useState<OverviewCase[] | null>(null);
  const [generatedAt, setGeneratedAt] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<FilterKey[]>([]);
  const [view, setView] = useState<ViewMode>("broker");
  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>({});

  // Solo la respuesta de la carga más reciente puede actualizar la pantalla:
  // si una carga vieja termina después de una nueva, se descarta.
  const requestIdRef = useRef(0);

  const load = useCallback(async () => {
    if (!user) return;
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setError("");
    try {
      const token = await user.getIdToken();
      if (requestId !== requestIdRef.current) return;
      const res = await fetch("/api/credit-repair/overview", { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
      // El cuerpo de un error puede no ser JSON (página de error del servidor, timeout...).
      const raw = await res.text();
      let data: Partial<OverviewResponse> & { error?: string } = {};
      try {
        data = raw ? JSON.parse(raw) : {};
      } catch {
        data = {};
      }
      if (requestId !== requestIdRef.current) return;
      if (!res.ok) {
        throw new Error(data.error || "No se pudo cargar el panorama de clientes. Intenta de nuevo en un momento.");
      }
      if (!Array.isArray(data.cases)) {
        throw new Error("La respuesta del servidor no es válida. Intenta de nuevo en un momento.");
      }
      setCases(data.cases);
      setGeneratedAt(data.generatedAt ? Date.parse(data.generatedAt) : Date.now());
      setNowMs(Date.now());
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      setError(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    // setTimeout evita el warning de "setState síncrono dentro de un efecto".
    const t = setTimeout(() => load(), 0);
    return () => clearTimeout(t);
  }, [load, refreshKey]);

  // La vista elegida se recuerda durante la sesión del navegador. Se lee tras
  // montar (no en el useState) para no desajustar el HTML del servidor.
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        const saved = window.sessionStorage.getItem(VIEW_STORAGE_KEY);
        if (saved && (VALID_VIEWS as string[]).includes(saved)) setView(saved as ViewMode);
      } catch {
        // sessionStorage no disponible (modo privado estricto) — se queda la vista por defecto.
      }
    }, 0);
    return () => clearTimeout(t);
  }, []);

  const changeView = (next: ViewMode) => {
    setView(next);
    try {
      window.sessionStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      // ignorar
    }
  };

  const enriched = useMemo(() => (cases ? enrichCases(cases, nowMs) : []), [cases, nowMs]);

  const kpis = useMemo(() => {
    const count = (key: FilterKey) => enriched.filter((e) => matchesFilter(e, key)).length;
    return {
      total: enriched.length,
      active: count("active"),
      overdue: count("overdue"),
      due7: count("due7"),
      fee: count("fee"),
      monitoring: count("monitoring")
    };
  }, [enriched]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enriched.filter((e) => {
      if (q) {
        const hay = `${e.c.name} ${e.c.email} ${e.c.brokerName || ""} ${e.c.brokerEmail || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return filters.every((f) => matchesFilter(e, f));
    });
  }, [enriched, search, filters]);

  const filtering = filters.length > 0 || search.trim().length > 0;

  const toggleFilter = (key: FilterKey) => {
    setFilters((prev) => {
      if (prev.includes(key)) return prev.filter((k) => k !== key);
      // "Vencidas" y "Próximos 7 días" no pueden cumplirse a la vez.
      const without = prev.filter((k) => !((key === "overdue" && k === "due7") || (key === "due7" && k === "overdue")));
      return [...without, key];
    });
  };

  const clearAll = () => {
    setFilters([]);
    setSearch("");
  };

  const isCollapsed = (id: string, defaultCollapsed: boolean) => collapsedMap[id] ?? defaultCollapsed;
  const toggleCollapsed = (id: string, defaultCollapsed: boolean) =>
    setCollapsedMap((prev) => ({ ...prev, [id]: !(prev[id] ?? defaultCollapsed) }));
  const setAllCollapsed = (ids: string[], value: boolean) =>
    setCollapsedMap((prev) => {
      const next = { ...prev };
      for (const id of ids) next[id] = value;
      return next;
    });

  const rowActions = { onCompose, onNewRound, onHistory, onMonitoring };

  // ---- Vista: por broker ----
  const brokerGroups = useMemo(() => {
    const map = new Map<string, EnrichedCase[]>();
    for (const e of filtered) {
      const key = e.brokerKey ?? "direct";
      const list = map.get(key);
      if (list) list.push(e);
      else map.set(key, [e]);
    }
    return Array.from(map.entries())
      .map(([key, list]) => {
        const sorted = [...list].sort(compareByUrgency);
        const withBroker = sorted.find((e) => e.c.brokerName || e.c.brokerEmail);
        return {
          key,
          isDirect: key === "direct",
          brokerId: sorted.find((e) => e.c.ownerBrokerId)?.c.ownerBrokerId,
          name: withBroker?.c.brokerName || withBroker?.c.brokerEmail || "Directos / sin broker",
          email: sorted.find((e) => e.c.brokerEmail)?.c.brokerEmail || "",
          list: sorted
        };
      })
      .sort((a, b) => {
        if (a.isDirect !== b.isDirect) return a.isDirect ? 1 : -1;
        return a.name.localeCompare(b.name);
      });
  }, [filtered]);

  // ---- Vista: por etapa ----
  const stageGroups = useMemo(() => {
    const known = VALID_CREDIT_REPAIR_STATUSES.map((s) => ({
      id: s as string,
      label: CREDIT_REPAIR_STATUS_META[s].label,
      tone: CREDIT_REPAIR_STATUS_META[s].color,
      list: filtered.filter((e) => e.c.status === s).sort(compareByUrgency)
    }));
    const others = filtered.filter((e) => !(VALID_CREDIT_REPAIR_STATUSES as string[]).includes(e.c.status));
    if (others.length > 0) known.push({ id: "other", label: "Otros", tone: "text-gray-400", list: others.sort(compareByUrgency) });
    return known.filter((g) => g.list.length > 0);
  }, [filtered]);

  // ---- Vista: próximas rondas ----
  const upcoming = useMemo(() => {
    const buckets = UPCOMING_BUCKETS.map((b) => ({ ...b, list: [] as EnrichedCase[] }));
    let excluded = 0;
    for (const e of filtered) {
      const id = upcomingBucketOf(e);
      if (!id) {
        excluded += 1;
        continue;
      }
      buckets.find((b) => b.id === id)!.list.push(e);
    }
    for (const b of buckets) b.list.sort(compareByUrgency);
    return { buckets: buckets.filter((b) => b.list.length > 0), excluded };
  }, [filtered]);

  // ---- Vista: atención ----
  const attention = useMemo(() => {
    return filtered
      .map((e) => ({ e, reasons: attentionReasons(e) }))
      .filter((x) => x.reasons.length > 0)
      .sort((a, b) => b.reasons.length - a.reasons.length || compareByUrgency(a.e, b.e));
  }, [filtered]);

  const brokerGroupIds = brokerGroups.map((g) => `broker:${g.key}`);
  const brokersDefaultCollapsed = brokerGroups.length > AUTO_COLLAPSE_AFTER && !filtering;

  return (
    <div className="space-y-5">
      {/* KPIs — clic para filtrar */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <KpiCard
          label="Clientes"
          value={kpis.total}
          icon={<Users size={13} />}
          tone="text-gray-400"
          active={filters.length === 0 && !search}
          onClick={clearAll}
        />
        <KpiCard label="Activos" value={kpis.active} icon={<UserCheck size={13} />} tone="text-emerald-400" active={filters.includes("active")} onClick={() => toggleFilter("active")} />
        <KpiCard label="Rondas vencidas" value={kpis.overdue} icon={<Clock size={13} />} tone="text-red-400" active={filters.includes("overdue")} onClick={() => toggleFilter("overdue")} />
        <KpiCard label="Próximos 7 días" value={kpis.due7} icon={<CalendarClock size={13} />} tone="text-amber-400" active={filters.includes("due7")} onClick={() => toggleFilter("due7")} />
        <KpiCard label="Fee pendiente" value={kpis.fee} icon={<AlertTriangle size={13} />} tone="text-amber-400" active={filters.includes("fee")} onClick={() => toggleFilter("fee")} />
        <KpiCard label="Monitoreo inactivo" value={kpis.monitoring} icon={<ShieldAlert size={13} />} tone="text-red-400" active={filters.includes("monitoring")} onClick={() => toggleFilter("monitoring")} />
      </div>

      {/* Búsqueda + filtros */}
      <div className="space-y-3">
        <div className="flex flex-col md:flex-row md:items-center gap-3">
          <div className="relative flex-1 max-w-md">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
            <input
              type="text"
              value={search}
              onChange={(ev) => setSearch(ev.target.value)}
              placeholder="Buscar por nombre, correo o broker..."
              className="w-full bg-[#05101F] border border-gray-800 rounded-xl pl-9 pr-3 py-2.5 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-rose-500/50"
            />
          </div>
          <div className="flex items-center gap-2 md:ml-auto text-[11px] text-gray-500">
            {generatedAt !== null && <span>Actualizado {formatDateTime(generatedAt)}</span>}
            <button
              type="button"
              onClick={() => load()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#05101F] hover:bg-gray-800 text-gray-300 border border-gray-800 rounded-xl text-[11px] font-bold transition-colors disabled:opacity-50"
            >
              <RefreshCw size={12} className={loading ? "animate-spin" : ""} /> Actualizar
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {FILTER_CHIPS.map((chip) => {
            const on = filters.includes(chip.key);
            return (
              <button
                key={chip.key}
                type="button"
                onClick={() => toggleFilter(chip.key)}
                aria-pressed={on}
                className={`px-3 py-1.5 rounded-full border text-[11px] font-bold transition-colors ${
                  on ? "bg-rose-500/20 text-rose-300 border-rose-500/50" : "bg-[#05101F] text-gray-400 border-gray-800 hover:border-gray-700"
                }`}
              >
                {chip.label}
              </button>
            );
          })}
          {filtering && (
            <button
              type="button"
              onClick={clearAll}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-[11px] font-bold text-gray-400 hover:text-white transition-colors"
            >
              <X size={12} /> Limpiar filtros
            </button>
          )}
        </div>
      </div>

      {/* Selector de vista */}
      <div className="flex flex-wrap items-center gap-2 border-b border-gray-800/80 pb-3">
        <LayoutGrid size={14} className="text-gray-600" />
        {VIEW_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => changeView(opt.id)}
            aria-pressed={view === opt.id}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-[11px] font-bold transition-colors ${
              view === opt.id
                ? "bg-rose-500/10 text-rose-400 border-rose-500/40"
                : "bg-[#05101F] text-gray-400 border-gray-800 hover:border-gray-700 hover:text-gray-200"
            }`}
          >
            {opt.icon} {opt.label}
          </button>
        ))}
        {view === "broker" && brokerGroups.length > 1 && (
          <div className="ml-auto flex items-center gap-3 text-[11px] font-bold text-gray-500">
            <button type="button" onClick={() => setAllCollapsed(brokerGroupIds, false)} className="hover:text-white transition-colors">Expandir todo</button>
            <button type="button" onClick={() => setAllCollapsed(brokerGroupIds, true)} className="hover:text-white transition-colors">Contraer todo</button>
          </div>
        )}
      </div>

      {error && (
        <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-xs text-red-300 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button type="button" onClick={() => load()} className="shrink-0 font-bold text-red-200 hover:text-white underline">Reintentar</button>
        </div>
      )}

      {cases === null ? (
        loading ? (
          <div className="py-16 text-center text-gray-400 text-sm flex items-center justify-center gap-3">
            <Loader2 size={18} className="animate-spin text-rose-400" />
            <span>Cargando el panorama de Reparación de Crédito...</span>
          </div>
        ) : null
      ) : enriched.length === 0 ? (
        <div className="py-16 text-center text-gray-500 bg-[#0A182D]/40 border border-gray-800 rounded-2xl">
          Ningún cliente todavía — admite uno desde Mis Clientes o agrégalo como cliente directo.
        </div>
      ) : filtered.length === 0 ? (
        <div className="py-12 text-center text-gray-500 bg-[#0A182D]/40 border border-gray-800 rounded-2xl space-y-3">
          <p>Ningún cliente coincide con la búsqueda o los filtros.</p>
          <button type="button" onClick={clearAll} className="text-rose-400 hover:text-rose-300 text-xs font-bold underline">
            Limpiar filtros
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-[11px] text-gray-500">
            Mostrando {filtered.length} de {enriched.length} clientes
          </p>

          {view === "broker" &&
            brokerGroups.map((g) => {
              const id = `broker:${g.key}`;
              return (
                <Section
                  key={id}
                  title={g.name}
                  subtitle={g.isDirect ? "Clientes sin broker detrás" : g.email}
                  count={g.list.length}
                  collapsed={isCollapsed(id, brokersDefaultCollapsed)}
                  onToggle={() => toggleCollapsed(id, brokersDefaultCollapsed)}
                  chips={
                    <>
                      <HealthChip count={g.list.filter((e) => e.dueDays !== null && e.dueDays < 0).length} label="vencidas" tone="bg-red-500/10 text-red-400 border-red-500/30" />
                      <HealthChip count={g.list.filter((e) => e.feePending).length} label="fee pendiente" tone="bg-amber-500/10 text-amber-400 border-amber-500/30" />
                      <HealthChip count={g.list.filter((e) => e.monitoringInactive).length} label="monitoreo inactivo" tone="bg-red-500/10 text-red-400 border-red-500/30" />
                    </>
                  }
                  right={
                    !g.isDirect ? (
                      <button
                        type="button"
                        disabled={!g.email}
                        title={g.email ? `Escribir a ${g.email}` : "Este broker no tiene correo registrado"}
                        onClick={() => onComposeToBroker({ brokerId: g.brokerId, brokerName: g.name, brokerEmail: g.email })}
                        className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 rounded-xl text-[11px] font-bold transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <Mail size={13} /> Escribir al broker
                      </button>
                    ) : null
                  }
                >
                  {g.list.map((e) => (
                    <ClientRow key={e.c.key} e={e} showBroker={false} actions={rowActions} />
                  ))}
                </Section>
              );
            })}

          {view === "stage" &&
            stageGroups.map((g) => {
              const id = `stage:${g.id}`;
              return (
                <Section
                  key={id}
                  title={g.label}
                  titleTone={g.tone}
                  count={g.list.length}
                  collapsed={isCollapsed(id, false)}
                  onToggle={() => toggleCollapsed(id, false)}
                >
                  {g.list.map((e) => (
                    <ClientRow key={e.c.key} e={e} showBroker actions={rowActions} />
                  ))}
                </Section>
              );
            })}

          {view === "upcoming" && (
            <>
              {upcoming.buckets.length === 0 ? (
                <div className="py-10 text-center text-gray-500 bg-[#0A182D]/40 border border-gray-800 rounded-2xl text-sm">
                  Ninguno de estos clientes tiene una próxima ronda pendiente.
                </div>
              ) : (
                upcoming.buckets.map((b) => {
                  const id = `upcoming:${b.id}`;
                  return (
                    <Section
                      key={id}
                      title={b.label}
                      subtitle={b.hint}
                      titleTone={b.tone}
                      count={b.list.length}
                      collapsed={isCollapsed(id, false)}
                      onToggle={() => toggleCollapsed(id, false)}
                    >
                      {b.list.map((e) => (
                        <ClientRow key={e.c.key} e={e} showBroker actions={rowActions} />
                      ))}
                    </Section>
                  );
                })
              )}
              {upcoming.excluded > 0 && (
                <p className="text-[11px] text-gray-600">
                  {upcoming.excluded} {upcoming.excluded === 1 ? "cliente no aparece" : "clientes no aparecen"} aquí porque su programa está completado, pausado, cancelado o declinado.
                </p>
              )}
            </>
          )}

          {view === "attention" &&
            (attention.length === 0 ? (
              <div className="py-10 text-center text-gray-500 bg-[#0A182D]/40 border border-gray-800 rounded-2xl text-sm">
                Todo en orden — ningún cliente necesita atención con estos filtros.
              </div>
            ) : (
              <Section
                title="Requieren atención"
                subtitle={`Fee pendiente, monitoreo inactivo o más de ${STALE_ROUND_DAYS} días sin ronda`}
                titleTone="text-red-400"
                count={attention.length}
                collapsed={isCollapsed("attention", false)}
                onToggle={() => toggleCollapsed("attention", false)}
              >
                {attention.map(({ e, reasons }) => (
                  <ClientRow key={e.c.key} e={e} showBroker reasons={reasons} actions={rowActions} />
                ))}
              </Section>
            ))}
        </div>
      )}
    </div>
  );
}
