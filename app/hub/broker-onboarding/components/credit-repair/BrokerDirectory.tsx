"use client";

// Vista "Brokers" del Centro de Rondas: directorio con búsqueda, filtros,
// orden y selección múltiple para escribirles desde el Redactor de Correos.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  Download,
  Mail,
  Phone,
  PenSquare,
  RefreshCw,
  Search,
  X
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { MAX_BATCH_RECIPIENTS } from "@/lib/credit-repair/email-types";
import type { BrokerDirectoryEntry, CreditRepairFlag } from "@/lib/credit-repair/broker-directory-types";
import { CREDIT_STATE_LABEL, deriveBrokerCreditState, type BrokerCreditState } from "@/lib/credit-repair/broker-credit-state";
import { brokersCsvFilename, buildBrokersCsv } from "@/lib/credit-repair/broker-csv";
import { BROKER_SORT_OPTIONS, formatLastContact, searchAndSortBrokers, type BrokerSortKey } from "./broker-search";
import { patchCachedBrokerFlag, useBrokerDirectory } from "./use-broker-directory";
import type { OverviewCase, OverviewResponse } from "./overview-types";

const PAGE_SIZE = 40;
const SOON_DAYS = 7;
const DAY_MS = 86_400_000;

type SortKey = BrokerSortKey | "overdue";
type QuickFilter = "all" | "credit" | "never";
type RoleFilter = "all" | "broker" | "team";
type CreditFilter = "all" | BrokerCreditState;

// Por solicitud el servidor acepta hasta 200 brokers.
const FLAG_CHUNK = 200;

const CREDIT_FILTERS: [CreditFilter, string][] = [
  ["all", "Todos"],
  ["has", "Tiene clientes"],
  ["none", "Sin clientes"],
  ["undefined", "Sin definir"],
  ["contradiction", "Contradicción"]
];

const FLAG_SELECT_VALUE = (f: CreditRepairFlag | null) => f ?? "";

const STATE_BADGE_CLASS: Record<BrokerCreditState, string> = {
  has: "bg-emerald-500/10 border-emerald-500/30 text-emerald-300",
  none: "bg-gray-500/10 border-gray-500/30 text-gray-300",
  contradiction: "bg-amber-500/15 border-amber-500/40 text-amber-300",
  undefined: "bg-transparent border-gray-700 text-gray-500"
};

const OVERDUE_SORT = { key: "overdue" as const, label: "Más rondas atrasadas", hint: "Con más rondas atrasadas o por vencer primero (con búsqueda manda la relevancia)" };

interface RoundCounts {
  late: number;
  soon: number;
}

interface RoundStats {
  byOwner: Map<string, RoundCounts>;
  byEmail: Map<string, RoundCounts>;
}

const EMPTY_COUNTS: RoundCounts = { late: 0, soon: 0 };

function bump(map: Map<string, RoundCounts>, key: string, kind: "late" | "soon") {
  const cur = map.get(key) ?? { late: 0, soon: 0 };
  cur[kind] += 1;
  map.set(key, cur);
}

function countsFor(stats: RoundStats | null, b: BrokerDirectoryEntry): RoundCounts {
  if (!stats) return EMPTY_COUNTS;
  // Un broker puede tener casos con ownerBrokerId y otros (roster) solo con su correo: se suman.
  const o = stats.byOwner.get(b.uid);
  const e = b.email ? stats.byEmail.get(b.email.trim().toLowerCase()) : undefined;
  if (!o && !e) return EMPTY_COUNTS;
  return { late: (o?.late ?? 0) + (e?.late ?? 0), soon: (o?.soon ?? 0) + (e?.soon ?? 0) };
}

// Misma definición que el Panorama: días de calendario locales (no instantes exactos).
function toMs(value: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const ms = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12).getTime() : Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

function localDayNumber(ms: number): number {
  const d = new Date(ms);
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
}

function buildRoundStats(cases: OverviewCase[], nowMs: number): RoundStats {
  const today = localDayNumber(nowMs);
  const idByEmail = new Map<string, string>();
  for (const c of cases) {
    const email = (c.brokerEmail || "").trim().toLowerCase();
    if (c.ownerBrokerId && email) idByEmail.set(email, c.ownerBrokerId);
  }
  const byOwner = new Map<string, RoundCounts>();
  const byEmail = new Map<string, RoundCounts>();
  for (const c of cases) {
    if (!c.nextRoundDueAt) continue;
    const dueMs = toMs(c.nextRoundDueAt);
    if (dueMs === null) continue;
    const dueDays = localDayNumber(dueMs) - today;
    const kind = dueDays < 0 ? "late" : dueDays <= SOON_DAYS ? "soon" : null;
    if (!kind) continue;
    const email = (c.brokerEmail || "").trim().toLowerCase();
    const owner = c.ownerBrokerId || (email ? idByEmail.get(email) : undefined);
    if (owner) bump(byOwner, owner, kind);
    else if (email) bump(byEmail, email, kind);
  }
  return { byOwner, byEmail };
}

// Caché corta del resumen de rondas: cambiar entre pestañas no vuelve a pegarle al overview.
const STATS_TTL_MS = 2 * 60 * 1000;
let statsCache: { uid: string; refreshKey: number; at: number; stats: RoundStats } | null = null;

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

const CHIP_BASE =
  "px-3 py-1.5 rounded-full text-[11px] font-bold border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/60";
const chipClass = (active: boolean) =>
  `${CHIP_BASE} ${active ? "bg-rose-500/15 text-rose-300 border-rose-500/40" : "text-gray-400 hover:text-white border-gray-800 bg-[#0A182D]"}`;

interface BrokerDirectoryProps {
  /** Cambia cuando se envía/programa un correo: recarga "Último contacto". */
  refreshKey?: number;
  onCompose: (brokers: BrokerDirectoryEntry[]) => void;
}

export default function BrokerDirectory({ refreshKey = 0, onCompose }: BrokerDirectoryProps) {
  const { user } = useAuth();
  const { brokers: loadedBrokers, loading, error, reload } = useBrokerDirectory(user);

  // Cambios de marca ya guardados: se muestran al instante sobre la lista cargada. Ligados a
  // ESA lista (si se recarga, manda lo que diga el servidor).
  const [flagState, setFlagState] = useState<{ source: BrokerDirectoryEntry[]; map: Map<string, CreditRepairFlag | null> }>(() => ({
    source: loadedBrokers,
    map: new Map()
  }));
  const brokers = useMemo(() => {
    if (flagState.source !== loadedBrokers || flagState.map.size === 0) return loadedBrokers;
    return loadedBrokers.map((b) => (flagState.map.has(b.uid) ? { ...b, creditRepairFlag: flagState.map.get(b.uid) ?? null } : b));
  }, [loadedBrokers, flagState]);
  const loadedRef = useRef(loadedBrokers);
  useEffect(() => {
    loadedRef.current = loadedBrokers;
  });
  const [savingFlag, setSavingFlag] = useState<string | "bulk" | null>(null);
  const [flagNotice, setFlagNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("name");
  const [quick, setQuick] = useState<QuickFilter>("all");
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("all");
  const [creditFilter, setCreditFilter] = useState<CreditFilter>("all");
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [limitState, setLimitState] = useState<{ sig: string; n: number }>({ sig: "", n: PAGE_SIZE });
  const [copiedUid, setCopiedUid] = useState<string | null>(null);
  const [capNotice, setCapNotice] = useState(false);
  const [fetchedStats, setStats] = useState<RoundStats | null>(null);
  // Si hay un resumen reciente en caché (visita anterior a esta vista), se usa de inmediato.
  const stats = fetchedStats ?? (statsCache && user && statsCache.uid === user.uid ? statsCache.stats : null);
  // "Aún no se ha cargado" cuenta como cargando (evita el falso "no hay brokers").
  const [sawLoading, setSawLoading] = useState(false);
  if (loading && !sawLoading) setSawLoading(true);

  const searchRef = useRef<HTMLInputElement>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevRefreshKey = useRef(refreshKey);

  // Recarga cuando el Centro de Rondas avisa de un envío (cambia "Último contacto").
  useEffect(() => {
    if (prevRefreshKey.current === refreshKey) return;
    prevRefreshKey.current = refreshKey;
    void reload();
  }, [refreshKey, reload]);

  // Rondas atrasadas / por vencer por broker. Un fallo aquí solo omite las insignias
  // (se conservan las últimas buenas si ya había).
  useEffect(() => {
    if (!user) return;
    if (statsCache && statsCache.uid === user.uid && statsCache.refreshKey === refreshKey && Date.now() - statsCache.at < STATS_TTL_MS) {
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const token = await user.getIdToken();
        const res = await fetch("/api/credit-repair/overview", { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as Partial<OverviewResponse>;
        const next = buildRoundStats(Array.isArray(data.cases) ? data.cases : [], Date.now());
        statsCache = { uid: user.uid, refreshKey, at: Date.now(), stats: next };
        if (!cancelled) setStats(next);
      } catch {
        /* se conservan las insignias anteriores */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, refreshKey]);

  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  // Atajo "/" para ir al buscador.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return;
      // No robar el foco si hay un diálogo abierto (p. ej. el Redactor de Correos).
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const results = useMemo(() => {
    const pool = brokers.filter((b) => {
      if (roleFilter === "broker" && b.role !== "broker") return false;
      if (roleFilter === "team" && b.role === "broker") return false;
      if (quick === "credit" && b.creditRepairClients <= 0) return false;
      if (quick === "never" && b.lastEmailedAt) return false;
      if (creditFilter !== "all" && deriveBrokerCreditState(b) !== creditFilter) return false;
      return true;
    });
    if (sort !== "overdue") return searchAndSortBrokers(pool, query, sort);
    const sorted = searchAndSortBrokers(pool, query, "name");
    if (query.trim()) return sorted; // con texto manda la relevancia
    return sorted
      .map((b, i) => ({ b, i, c: countsFor(stats, b) }))
      .sort((x, y) => y.c.late - x.c.late || y.c.soon - x.c.soon || x.i - y.i)
      .map((x) => x.b);
  }, [brokers, query, sort, quick, roleFilter, creditFilter, stats]);

  const sig = `${query}|${sort}|${quick}|${roleFilter}|${creditFilter}`;
  const limit = limitState.sig === sig ? limitState.n : PAGE_SIZE;
  const visible = results.slice(0, limit);

  const selectedBrokers = useMemo(() => brokers.filter((b) => selected.has(b.uid)), [brokers, selected]);
  const atCap = selectedBrokers.length >= MAX_BATCH_RECIPIENTS;

  const toggle = useCallback(
    (b: BrokerDirectoryEntry) => {
      if (!b.email) return;
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(b.uid)) {
          next.delete(b.uid);
          setCapNotice(false);
        } else if (next.size >= MAX_BATCH_RECIPIENTS) {
          setCapNotice(true);
        } else {
          next.add(b.uid);
        }
        return next;
      });
    },
    []
  );

  const clearSelection = () => {
    setSelected(new Set());
    setCapNotice(false);
  };

  const handleCopy = async (b: BrokerDirectoryEntry) => {
    const ok = await copyText(b.email);
    if (!ok) return;
    setCopiedUid(b.uid);
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopiedUid(null), 1800);
  };

  /** Guarda la marca en el servidor (por tandas) y la refleja en pantalla y en la caché. */
  const applyFlag = async (targets: BrokerDirectoryEntry[], flag: CreditRepairFlag | null, savingKey: string | "bulk") => {
    if (!user || targets.length === 0) return;
    setSavingFlag(savingKey);
    setFlagNotice(null);
    const done: string[] = [];
    try {
      const token = await user.getIdToken();
      for (let i = 0; i < targets.length; i += FLAG_CHUNK) {
        const chunk = targets.slice(i, i + FLAG_CHUNK).map((b) => b.uid);
        const res = await fetch("/api/credit-repair/brokers", {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ uids: chunk, flag })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `No se pudo guardar la marca (${res.status}).`);
        done.push(...chunk);
      }
      setFlagNotice({ tone: "ok", text: `Marca guardada en ${done.length} broker${done.length === 1 ? "" : "s"}.` });
    } catch (err) {
      const text = err instanceof Error ? err.message : "No se pudo guardar la marca.";
      setFlagNotice({
        tone: "error",
        text: done.length > 0 ? `${text} Se alcanzaron a guardar ${done.length} de ${targets.length}.` : text
      });
    } finally {
      if (done.length > 0) {
        patchCachedBrokerFlag(done, flag);
        setFlagState((prev) => {
          // La lista vigente AHORA (no la de cuando empezó el guardado): si llegó una recarga
          // mientras tanto, el cambio se aplica sobre ella.
          const current = loadedRef.current;
          const map = new Map(prev.source === current ? prev.map : []);
          for (const uid of done) map.set(uid, flag);
          return { source: current, map };
        });
      }
      setSavingFlag(null);
    }
  };

  const handleBulkFlag = (value: string) => {
    if (!value) return;
    const flag: CreditRepairFlag | null = value === "clear" ? null : (value as CreditRepairFlag);
    // "Sin clientes" no se aplica a quien ya tiene clientes admitidos: la marca sería falsa.
    const eligible = flag === "no_clients" ? results.filter((b) => b.creditRepairClients <= 0) : results;
    const skipped = results.length - eligible.length;
    if (eligible.length === 0) {
      setFlagNotice({ tone: "error", text: "Ningún broker de la lista puede recibir esa marca." });
      return;
    }
    const label = flag === "has_clients" ? "«Tiene clientes (fuera del Hub)»" : flag === "no_clients" ? "«Sin clientes de crédito»" : "«Sin definir»";
    const ok = window.confirm(
      `¿Marcar a ${eligible.length} broker${eligible.length === 1 ? "" : "s"} como ${label}?` +
        (filtersActive ? "\n\n(Son los de la lista filtrada, no solo los 40 que se muestran.)" : "\n\n(Son TODOS los brokers de la lista, no solo los 40 que se muestran.)") +
        (flag === null ? "\n\nEsto borra la marca que tengan ahora." : "\n\nSi alguno ya tenía otra marca, se reemplaza.") +
        (skipped > 0 ? `\n\n${skipped} se omiten porque ya tienen clientes de crédito admitidos en el Hub.` : "") +
        "\n\nPuedes cambiarlo después, uno por uno o en bloque."
    );
    if (ok) void applyFlag(eligible, flag, "bulk");
  };

  const handleExport = () => {
    const blob = new Blob([buildBrokersCsv(results)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = brokersCsvFilename();
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const filtersActive = quick !== "all" || roleFilter !== "all" || creditFilter !== "all" || query.trim() !== "";
  const firstLoad = brokers.length === 0 && !error && (loading || !sawLoading);

  return (
    <section aria-label="Directorio de brokers" className="space-y-4 pb-2">
      {/* Encabezado */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-extrabold text-white">Brokers registrados</h3>
          <p className="text-xs text-gray-400 mt-0.5" aria-live="polite">
            {firstLoad
              ? "Cargando…"
              : filtersActive
                ? `${results.length} de ${brokers.length} brokers`
                : `${brokers.length} broker${brokers.length === 1 ? "" : "s"}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExport}
            disabled={results.length === 0}
            title={filtersActive ? "Descarga solo los brokers que coinciden con la búsqueda y los filtros" : "Descarga todos los brokers"}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-gray-800 bg-[#0A182D] text-gray-300 hover:text-white text-xs font-bold transition-colors disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/60"
          >
            <Download size={13} /> Exportar CSV ({results.length})
          </button>
          <button
            type="button"
            onClick={() => void reload()}
            disabled={loading}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-gray-800 bg-[#0A182D] text-gray-300 hover:text-white text-xs font-bold transition-colors disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/60"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} /> Recargar
          </button>
        </div>
      </div>

      {/* Búsqueda + orden */}
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <label htmlFor="broker-dir-search" className="sr-only">
            Buscar brokers
          </label>
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" />
          <input
            ref={searchRef}
            id="broker-dir-search"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) setQuery("");
            }}
            placeholder="Buscar por nombre, correo, teléfono o nivel…"
            autoComplete="off"
            className="w-full bg-[#0A182D] border border-gray-800 rounded-xl pl-9 pr-9 py-2.5 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-rose-500/50"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                searchRef.current?.focus();
              }}
              aria-label="Borrar búsqueda"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-md text-gray-500 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/60"
            >
              <X size={14} />
            </button>
          )}
        </div>
        <div className="sm:w-60">
          <label htmlFor="broker-dir-sort" className="sr-only">
            Ordenar por
          </label>
          <select
            id="broker-dir-sort"
            value={sort}
            onChange={(e) => setSort(e.target.value as SortKey)}
            title={[...BROKER_SORT_OPTIONS, OVERDUE_SORT].find((o) => o.key === sort)?.hint}
            className="w-full bg-[#0A182D] border border-gray-800 rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-rose-500/50"
          >
            {BROKER_SORT_OPTIONS.map((o) => (
              <option key={o.key} value={o.key}>
                Ordenar: {o.label}
              </option>
            ))}
            <option value={OVERDUE_SORT.key}>Ordenar: {OVERDUE_SORT.label}</option>
          </select>
        </div>
      </div>

      {/* Filtros */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <div role="group" aria-label="Filtrar por actividad" className="flex flex-wrap gap-1.5">
          {([
            ["all", "Todos"],
            ["credit", "Con clientes en el Hub"],
            ["never", "Sin contactar nunca"]
          ] as [QuickFilter, string][]).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={quick === id} onClick={() => setQuick(id)} className={chipClass(quick === id)}>
              {label}
            </button>
          ))}
        </div>
        <div role="group" aria-label="Filtrar por Reparación de Crédito" className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-extrabold uppercase tracking-wide text-gray-500">Crédito</span>
          {CREDIT_FILTERS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={creditFilter === id} onClick={() => setCreditFilter(id)} className={chipClass(creditFilter === id)}>
              {label}
            </button>
          ))}
        </div>
        <div role="group" aria-label="Filtrar por tipo" className="flex flex-wrap gap-1.5">
          {([
            ["all", "Todos"],
            ["broker", "Brokers"],
            ["team", "Equipo"]
          ] as [RoleFilter, string][]).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={roleFilter === id} onClick={() => setRoleFilter(id)} className={chipClass(roleFilter === id)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Marcar en bloque lo que se ve filtrado */}
      <div className="flex flex-wrap items-center gap-2 text-xs text-gray-400">
        <label htmlFor="broker-dir-bulk-flag" className="font-bold">
          Marcar los {results.length} de la lista filtrada como:
        </label>
        <select
          id="broker-dir-bulk-flag"
          value=""
          disabled={results.length === 0}
          aria-disabled={savingFlag !== null}
          onChange={(e) => {
            if (savingFlag === null) handleBulkFlag(e.target.value);
          }}
          className="bg-[#0A182D] border border-gray-800 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-rose-500/50 disabled:opacity-50"
        >
          <option value="">Elegir marca…</option>
          <option value="has_clients">Tiene clientes (fuera del Hub)</option>
          <option value="no_clients">Sin clientes de crédito</option>
          <option value="clear">Sin definir (quitar marca)</option>
        </select>
        {savingFlag === "bulk" && <span className="text-gray-500">Guardando…</span>}
      </div>
      <div role={flagNotice?.tone === "error" ? "alert" : "status"} aria-live="polite">
        {flagNotice && (
          <div
            className={`p-3 rounded-xl border text-xs ${
              flagNotice.tone === "error" ? "border-red-500/40 bg-red-500/10 text-red-300" : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
            }`}
          >
            {flagNotice.text}
          </div>
        )}
      </div>

      {/* Error */}
      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-3 p-3 rounded-xl border border-red-500/40 bg-red-500/10 text-xs text-red-300">
          <AlertTriangle size={14} className="shrink-0" />
          <span className="flex-1 min-w-[200px]">{error}</span>
          <button
            type="button"
            onClick={() => void reload()}
            className="px-3 py-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-red-200 font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400/60"
          >
            Reintentar
          </button>
        </div>
      )}

      {/* Lista */}
      {firstLoad ? (
        <div className="space-y-2" aria-busy="true" aria-label="Cargando brokers">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-[76px] rounded-xl border border-gray-800 bg-[#0A182D] animate-pulse" />
          ))}
        </div>
      ) : results.length === 0 ? (
        !error && (
          <div className="p-8 text-center rounded-xl border border-dashed border-gray-800 bg-[#0A182D]/60 text-xs text-gray-400">
            {brokers.length === 0
              ? "Todavía no hay brokers registrados."
              : query.trim()
                ? `Ningún broker coincide con "${query.trim()}".`
                : "Ningún broker coincide con los filtros."}
            {filtersActive && brokers.length > 0 && (
              <div className="mt-3">
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setQuick("all");
                    setRoleFilter("all");
                    setCreditFilter("all");
                  }}
                  className="px-3 py-1.5 rounded-lg border border-rose-500/40 text-rose-300 hover:bg-rose-500/10 font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/60"
                >
                  Quitar filtros
                </button>
              </div>
            )}
          </div>
        )
      ) : (
        <ul className="space-y-2">
          {visible.map((b) => {
            const isSel = selected.has(b.uid);
            const counts = countsFor(stats, b);
            const noEmail = !b.email;
            const blocked = !isSel && atCap;
            const creditState = deriveBrokerCreditState(b);
            return (
              <li
                key={b.uid}
                className={`flex flex-wrap items-center gap-3 p-3 rounded-xl border bg-[#0A182D] transition-colors ${
                  isSel ? "border-rose-500/50" : "border-gray-800 hover:border-gray-700"
                }`}
              >
                <input
                  type="checkbox"
                  checked={isSel}
                  disabled={noEmail || blocked}
                  onChange={() => toggle(b)}
                  aria-label={`Seleccionar a ${b.name}`}
                  title={noEmail ? "Este broker no tiene correo registrado" : blocked ? `Máximo ${MAX_BATCH_RECIPIENTS} destinatarios` : undefined}
                  className="h-4 w-4 shrink-0 accent-rose-500 disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/60"
                />

                <div className="flex-1 min-w-[220px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-white truncate max-w-full">{b.name}</span>
                    {b.tier && (
                      <span className="px-2 py-0.5 rounded-full bg-rose-500/10 border border-rose-500/30 text-rose-300 text-[10px] font-extrabold uppercase">
                        {b.tier}
                      </span>
                    )}
                    {b.role !== "broker" && (
                      <span className="px-2 py-0.5 rounded-full bg-sky-500/10 border border-sky-500/30 text-sky-300 text-[10px] font-extrabold uppercase">
                        Equipo
                      </span>
                    )}
                    {counts.late > 0 && (
                      <span
                        title="Clientes con la próxima ronda ya vencida"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-500/15 border border-red-500/40 text-red-300 text-[10px] font-extrabold"
                      >
                        <AlertTriangle size={10} /> {counts.late} atrasada{counts.late === 1 ? "" : "s"}
                      </span>
                    )}
                    {counts.soon > 0 && (
                      <span
                        title={`Clientes con la próxima ronda en los próximos ${SOON_DAYS} días`}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/40 text-amber-300 text-[10px] font-extrabold"
                      >
                        <Clock size={10} /> {counts.soon} por vencer
                      </span>
                    )}
                  </div>

                  <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-400">
                    {noEmail ? (
                      <span className="text-amber-400">Sin correo registrado</span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <span className="truncate text-gray-300">{b.email}</span>
                        <button
                          type="button"
                          onClick={() => void handleCopy(b)}
                          aria-label={`Copiar correo de ${b.name}`}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-gray-500 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/60"
                        >
                          {copiedUid === b.uid ? (
                            <>
                              <Check size={12} className="text-emerald-400" />
                              <span className="text-[10px] font-bold text-emerald-400" role="status">
                                Copiado
                              </span>
                            </>
                          ) : (
                            <Copy size={12} />
                          )}
                        </button>
                      </span>
                    )}
                    {b.phone && (
                      <a
                        href={`tel:${b.phone.replace(/[^\d+]/g, "")}`}
                        className="inline-flex items-center gap-1 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/60 rounded"
                      >
                        <Phone size={11} /> {b.phone}
                      </a>
                    )}
                  </div>

                  <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-0.5 text-[11px] text-gray-500">
                    <span>
                      {b.creditRepairClients} cliente{b.creditRepairClients === 1 ? "" : "s"} de crédito
                    </span>
                    <span
                      title={
                        creditState === "contradiction"
                          ? "Está marcado «Sin clientes de crédito» pero tiene clientes admitidos en el Hub. Corrige la marca."
                          : undefined
                      }
                      className={`px-2 py-0.5 rounded-full border text-[10px] font-extrabold uppercase ${STATE_BADGE_CLASS[creditState]}`}
                    >
                      {CREDIT_STATE_LABEL[creditState]}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <label htmlFor={`flag-${b.uid}`} className="sr-only">
                        Marca de Reparación de Crédito para {b.name}
                      </label>
                      <select
                        id={`flag-${b.uid}`}
                        value={FLAG_SELECT_VALUE(b.creditRepairFlag)}
                        aria-disabled={savingFlag !== null}
                        onChange={(e) => {
                          if (savingFlag === null) void applyFlag([b], (e.target.value || null) as CreditRepairFlag | null, b.uid);
                        }}
                        className="bg-[#05101F] border border-gray-800 rounded-md px-1.5 py-0.5 text-[11px] text-gray-300 focus:outline-none focus:border-rose-500/50 disabled:opacity-50"
                      >
                        <option value="">Marca: sin definir</option>
                        <option value="has_clients">Marca: tiene clientes (fuera del Hub)</option>
                        <option value="no_clients">Marca: sin clientes de crédito</option>
                      </select>
                      {savingFlag === b.uid && <span className="text-gray-500">Guardando…</span>}
                    </span>
                    <span>
                      Último contacto: {formatLastContact(b.lastEmailedAt)}
                      {b.emailsSent > 0 ? ` · ${b.emailsSent} correo${b.emailsSent === 1 ? "" : "s"}` : ""}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={noEmail}
                  onClick={() => onCompose([b])}
                  title={noEmail ? "Este broker no tiene correo registrado" : `Escribir a ${b.name}`}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-rose-500 hover:bg-rose-400 text-black font-extrabold text-xs transition-colors disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
                >
                  <Mail size={13} /> Escribir
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {results.length > visible.length && (
        <div className="text-center">
          <button
            type="button"
            onClick={() => setLimitState({ sig, n: limit + PAGE_SIZE })}
            className="px-4 py-2 rounded-xl border border-gray-800 bg-[#0A182D] text-gray-300 hover:text-white text-xs font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/60"
          >
            Mostrar más ({results.length - visible.length} restantes)
          </button>
        </div>
      )}

      {/* Barra de acción pegajosa */}
      {selectedBrokers.length > 0 && (
        <div className="sticky bottom-3 z-20">
          <div className="flex flex-wrap items-center gap-3 p-3 rounded-2xl border border-rose-500/40 bg-[#0A182D]/95 backdrop-blur shadow-xl shadow-black/40">
            <div className="flex-1 min-w-[200px] text-xs" aria-live="polite">
              <span className="font-bold text-white">
                {selectedBrokers.length} seleccionado{selectedBrokers.length === 1 ? "" : "s"}
              </span>
              {(atCap || capNotice) && (
                <span className="block text-amber-300 mt-0.5">Máximo {MAX_BATCH_RECIPIENTS} destinatarios por envío.</span>
              )}
              {selectedBrokers.length > 1 && !atCap && !capNotice && (
                <span className="block text-gray-400 mt-0.5">
                  Se enviará un correo individual a cada uno; nadie verá las direcciones de los demás.
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={clearSelection}
              className="px-3 py-2 rounded-lg border border-gray-700 text-gray-300 hover:text-white text-xs font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/60"
            >
              Limpiar selección
            </button>
            <button
              type="button"
              onClick={() => onCompose(selectedBrokers)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-rose-500 hover:bg-rose-400 text-black font-extrabold text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
            >
              <PenSquare size={14} /> Escribir a {selectedBrokers.length} seleccionado{selectedBrokers.length === 1 ? "" : "s"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
