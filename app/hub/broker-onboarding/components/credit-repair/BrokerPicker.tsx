"use client";

// Selector de brokers del Redactor de Correos: botón "Buscar brokers" que abre una
// hoja (dentro del Redactor, también en móvil) con búsqueda, orden, selección
// múltiple y tres acciones: agregar a Para / Cc / Cco. No envía nada por sí mismo:
// devuelve los brokers elegidos con onAdd y el Redactor los mezcla en el campo.

import { useDeferredValue, useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Check, Loader2, RotateCcw, Search, Users, X } from "lucide-react";
import { MAX_BATCH_RECIPIENTS, MAX_RECIPIENTS } from "@/lib/credit-repair/email-types";
import type { BrokerDirectoryEntry } from "@/lib/credit-repair/broker-directory-types";
import { BROKER_SORT_OPTIONS, formatLastContact, searchAndSortBrokers, type BrokerSortKey } from "./broker-search";

export type BrokerTarget = "to" | "cc" | "bcc";

export interface BrokerDirectoryState {
  brokers: BrokerDirectoryEntry[];
  loading: boolean;
  error: string | null;
  reload: () => void | Promise<void>;
}

/** Cuántos destinatarios más caben en cada campo del Redactor.
 *  · Envío por separado (individualAllowed): Para hasta MAX_BATCH_RECIPIENTS; Cc + Cco comparten MAX_RECIPIENTS.
 *  · Un solo correo compartido: MAX_RECIPIENTS en total (los tres campos suman lo mismo). */
export interface BrokerPickerCapacity {
  to: number;
  cc: number;
  bcc: number;
  /** true = al poner 2 o más en Para, cada uno recibe su propio correo (tope de Para = MAX_BATCH_RECIPIENTS). */
  individualAllowed: boolean;
  /** Cuántos caben en Para si la selección es de UNO solo (no se envía por separado, así que aplica el tope
   *  compartido con Cc/Cco). Solo se define cuando Para está vacío; sin definir = no aplica. */
  toSingle?: number;
}

const PAGE_SIZE = 50;

const TARGET_LABEL: Record<BrokerTarget, string> = { to: "Para", cc: "Cc", bcc: "Cco" };

export function clientsLabel(count: number): string {
  return `${count} ${count === 1 ? "cliente" : "clientes"} de crédito`;
}

export function TierBadge({ tier }: { tier: string }) {
  if (!tier.trim()) return null;
  return (
    <span className="shrink-0 px-1.5 py-0.5 rounded-md bg-cyan-500/10 border border-cyan-500/30 text-[9px] font-bold uppercase tracking-wide text-cyan-300">
      {tier}
    </span>
  );
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function trapTab(e: { shiftKey: boolean; preventDefault: () => void }, container: HTMLElement | null) {
  if (!container) return;
  const items = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.getClientRects().length > 0);
  if (items.length === 0) {
    e.preventDefault();
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  if (e.shiftKey && (active === first || active === container || !container.contains(active))) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (active === last || !container.contains(active))) {
    e.preventDefault();
    first.focus();
  }
}

// ── Hoja con la lista ──────────────────────────────────────────────────────

function PickerSheet({
  directory,
  used,
  capacity,
  onClose,
  onAdd,
}: {
  directory: BrokerDirectoryState;
  /** correo en minúsculas → "Para" | "Cc" | "Cco" (ya está en el correo). */
  used: Map<string, string>;
  /** Cuántos destinatarios más caben en cada campo. */
  capacity: BrokerPickerCapacity;
  onClose: () => void;
  onAdd: (target: BrokerTarget, brokers: BrokerDirectoryEntry[]) => void;
}) {
  const titleId = useId();
  const cardRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const downOnBackdrop = useRef(false);
  const { brokers, loading, error, reload } = directory;

  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [sort, setSort] = useState<BrokerSortKey>("name");
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    searchRef.current?.focus({ preventScroll: true });
  }, []);

  // Esc y Tab se atienden con un listener en fase de captura de la ventana mientras la hoja
  // está abierta: así funcionan aunque el foco se pierda (clic en un texto, botón que se
  // desmonta) y no llegan al Esc del Redactor ni a su trampa de Tab.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      } else if (e.key === "Tab") {
        e.stopPropagation();
        trapTab(e, cardRef.current);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const results = useMemo(() => searchAndSortBrokers(brokers, deferredQuery, sort), [brokers, deferredQuery, sort]);
  const usedIn = (b: BrokerDirectoryEntry) => (b.email ? used.get(b.email.toLowerCase()) : undefined);
  const selectableResults = results.filter((b) => b.email && !usedIn(b));
  // Se puede seleccionar hasta lo que quepa en el campo más grande; cada botón "Agregar a …" se
  // habilita solo si la selección cabe en ese campo.
  const maxRoom = Math.max(capacity.to, capacity.cc, capacity.bcc);
  const room = Math.max(0, maxRoom - selected.size);
  const sharedRoom = Math.max(capacity.cc, capacity.bcc);

  const selectedBrokers = useMemo(() => {
    const seen = new Set<string>();
    const out: BrokerDirectoryEntry[] = [];
    for (const b of brokers) {
      const email = b.email.toLowerCase();
      if (email && selected.has(email) && !seen.has(email)) {
        seen.add(email);
        out.push(b);
      }
    }
    return out;
  }, [brokers, selected]);

  const tooSmall = selectedBrokers.length > 0 ? (["to", "cc", "bcc"] as const).filter((t) => selectedBrokers.length > capacity[t]) : [];
  const limitText = capacity.individualAllowed
    ? `Para admite hasta ${MAX_BATCH_RECIPIENTS} (cada uno recibe su propio correo) y Cc + Cco hasta ${MAX_RECIPIENTS} en total.`
    : `el máximo es ${MAX_RECIPIENTS} en total (Para, Cc y Cco).`;
  const capMessage = (n: number) =>
    n <= 0
      ? `Ya no caben más destinatarios: ${limitText}`
      : `Solo caben ${n} destinatario${n === 1 ? "" : "s"} más: ${limitText}`;

  const toggle = (b: BrokerDirectoryEntry) => {
    const email = b.email.toLowerCase();
    if (!email || usedIn(b)) return;
    if (selected.has(email)) {
      const next = new Set(selected);
      next.delete(email);
      setSelected(next);
      setNotice("");
      return;
    }
    if (room <= 0) {
      setNotice(capMessage(0));
      return;
    }
    setSelected(new Set(selected).add(email));
    setNotice("");
  };

  const selectAll = () => {
    const next = new Set(selected);
    let added = 0;
    for (const b of selectableResults) {
      const email = b.email.toLowerCase();
      if (next.has(email)) continue;
      if (added >= room) break;
      next.add(email);
      added += 1;
    }
    const pending = selectableResults.filter((b) => !selected.has(b.email.toLowerCase())).length;
    setSelected(next);
    setNotice(pending > added ? `Se seleccionaron ${added} de ${pending}: ${limitText}` : "");
  };

  const clear = () => {
    setSelected(new Set());
    setNotice("");
  };

  const visible = results.slice(0, limit);
  const hasMore = results.length > visible.length;
  const allSelected = selectableResults.length > 0 && selectableResults.every((b) => selected.has(b.email.toLowerCase()));

  return (
    <div
      className="absolute inset-0 z-[45] flex items-center justify-center p-2 sm:p-4 bg-black/70"
      onMouseDown={(e) => {
        e.stopPropagation();
        downOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (downOnBackdrop.current && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="outline-none w-full max-w-2xl max-h-full flex flex-col bg-[#0A182D] border border-gray-700 rounded-2xl shadow-2xl overflow-hidden"
      >
        {/* Encabezado */}
        <div className="flex items-start justify-between gap-3 px-4 pt-4 pb-3 border-b border-gray-800 shrink-0">
          <div className="min-w-0">
            <h4 id={titleId} className="text-sm font-extrabold text-white flex items-center gap-2">
              <Users size={15} className="text-rose-400" /> Buscar brokers
            </h4>
            <p className="text-[11px] text-gray-500 mt-0.5">Marca a quienes quieres que reciban el correo y elige dónde agregarlos.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar selector de brokers" className="p-1.5 rounded-lg bg-gray-800 hover:bg-gray-700 text-gray-400 hover:text-white shrink-0">
            <X size={15} />
          </button>
        </div>

        {/* Búsqueda y orden */}
        <div className="px-4 py-3 border-b border-gray-800 shrink-0 space-y-2.5">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" />
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setLimit(PAGE_SIZE);
                }}
                placeholder="Buscar por nombre, correo, teléfono o nivel…"
                aria-label="Buscar brokers"
                autoComplete="off"
                className="w-full bg-[#05101F] border border-gray-800 rounded-lg pl-8 pr-3 py-2 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-rose-500/50"
              />
            </div>
            <select
              value={sort}
              onChange={(e) => {
                setSort(e.target.value as BrokerSortKey);
                setLimit(PAGE_SIZE);
              }}
              aria-label="Ordenar brokers"
              title={BROKER_SORT_OPTIONS.find((o) => o.key === sort)?.hint}
              className="sm:w-56 bg-[#05101F] border border-gray-800 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-rose-500/50"
            >
              {BROKER_SORT_OPTIONS.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <button
              type="button"
              onClick={selectAll}
              disabled={selectableResults.length === 0 || allSelected}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-[#05101F] border border-gray-800 hover:border-rose-500/40 disabled:opacity-40 disabled:hover:border-gray-800 rounded-lg text-[11px] font-bold text-gray-300 hover:text-white transition-colors"
            >
              <Check size={12} className="text-rose-400" /> Seleccionar todos los resultados
              {selectableResults.length > 0 && <span className="text-gray-500">({selectableResults.length})</span>}
            </button>
            {selected.size > 0 && (
              <button type="button" onClick={clear} className="text-[11px] text-gray-400 hover:text-white underline underline-offset-2">
                Limpiar selección
              </button>
            )}
            <span role="status" aria-live="polite" className="text-[11px] text-gray-500 ml-auto">
              {loading && brokers.length === 0 ? "Cargando…" : `${results.length} ${results.length === 1 ? "broker" : "brokers"}`}
            </span>
          </div>
          {notice && (
            <p role="status" className="flex items-start gap-1.5 text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2.5 py-1.5">
              <AlertTriangle size={12} className="mt-0.5 shrink-0" /> {notice}
            </p>
          )}
        </div>

        {/* Lista */}
        <div className="flex-1 min-h-[160px] overflow-y-auto px-2 py-2">
          {loading && brokers.length === 0 ? (
            <div className="h-full min-h-[140px] flex items-center justify-center gap-2 text-xs text-gray-400">
              <Loader2 size={14} className="animate-spin text-rose-400" /> Cargando brokers…
            </div>
          ) : error && brokers.length === 0 ? (
            <div className="h-full min-h-[140px] flex flex-col items-center justify-center gap-3 text-center px-6">
              <p className="text-xs text-red-300">{error}</p>
              <button
                type="button"
                onClick={() => void reload()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#05101F] border border-gray-700 hover:border-rose-500/40 rounded-lg text-[11px] font-bold text-gray-200"
              >
                <RotateCcw size={12} /> Reintentar
              </button>
            </div>
          ) : brokers.length === 0 ? (
            <div className="h-full min-h-[140px] flex items-center justify-center text-xs text-gray-500 text-center px-6">Todavía no hay brokers registrados.</div>
          ) : results.length === 0 ? (
            <div className="h-full min-h-[140px] flex items-center justify-center text-xs text-gray-500 text-center px-6">Ningún broker coincide con “{query.trim()}”.</div>
          ) : (
            <>
              {error && (
                <p className="mx-1 mb-2 text-[11px] text-amber-300">
                  No se pudo actualizar la lista de brokers; se muestra la última carga.{" "}
                  <button type="button" onClick={() => void reload()} className="underline underline-offset-2 font-bold">
                    Reintentar
                  </button>
                </p>
              )}
              <ul className="space-y-1">
                {visible.map((b) => {
                  const email = b.email.toLowerCase();
                  const where = usedIn(b);
                  const checked = !!email && selected.has(email);
                  const disabled = !email || !!where;
                  return (
                    <li key={b.uid}>
                      <label
                        className={`flex items-start gap-3 px-3 py-2 rounded-xl border transition-colors ${
                          disabled ? "opacity-50 cursor-not-allowed border-transparent" : checked ? "cursor-pointer border-rose-500/40 bg-rose-500/10" : "cursor-pointer border-transparent hover:bg-white/5"
                        }`}
                      >
                        <input type="checkbox" checked={checked} disabled={disabled} onChange={() => toggle(b)} className="accent-rose-500 mt-1 shrink-0" />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-bold text-white truncate max-w-full">{b.name}</span>
                            <TierBadge tier={b.tier} />
                            {where && <span className="text-[10px] font-bold text-emerald-300">Ya está en {where}</span>}
                          </span>
                          <span className={`block text-[11px] truncate ${email ? "text-gray-400" : "text-amber-300"}`}>{email || "Sin correo registrado"}</span>
                          <span className="block text-[10px] text-gray-500">
                            {b.phone ? `${b.phone} · ` : ""}
                            {clientsLabel(b.creditRepairClients)} · Último contacto: {formatLastContact(b.lastEmailedAt)}
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
              {hasMore && (
                <div className="flex justify-center pt-2 pb-1">
                  <button
                    type="button"
                    onClick={() => setLimit((l) => l + PAGE_SIZE)}
                    className="px-3 py-1.5 bg-[#05101F] border border-gray-800 hover:border-rose-500/40 rounded-lg text-[11px] font-bold text-gray-300 hover:text-white"
                  >
                    Ver más ({results.length - visible.length} restantes)
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {/* Pie: contador y acciones */}
        <div className="px-4 py-3 border-t border-gray-800 shrink-0 space-y-2">
          <p className="text-[11px] text-gray-400">
            <span className="font-bold text-white">{selected.size}</span> {selected.size === 1 ? "seleccionado" : "seleccionados"}
            {capacity.individualAllowed ? (
              <span className="text-gray-500">
                {" "}
                · caben {Math.max(0, capacity.to - selected.size)} más en Para (máx. {MAX_BATCH_RECIPIENTS}) y {Math.max(0, sharedRoom - selected.size)} en Cc/Cco (máx. {MAX_RECIPIENTS} entre los dos)
              </span>
            ) : (
              <span className="text-gray-500"> · caben {room} más (máx. {MAX_RECIPIENTS} entre Para, Cc y Cco)</span>
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            {(["to", "cc", "bcc"] as const).map((target) => {
              const fits =
                selectedBrokers.length <= capacity[target] &&
                !(target === "to" && selectedBrokers.length === 1 && capacity.toSingle !== undefined && capacity.toSingle < 1);
              return (
                <button
                  key={target}
                  type="button"
                  disabled={selectedBrokers.length === 0 || !fits}
                  title={
                    selectedBrokers.length > 0 && !fits
                      ? target === "to" && selectedBrokers.length === 1 && capacity.toSingle !== undefined && capacity.toSingle < 1
                        ? `Para un solo correo el máximo es ${MAX_RECIPIENTS} entre Para, Cc y Cco, y ya está lleno. Quita algún copiado.`
                        : `En ${TARGET_LABEL[target]} solo caben ${capacity[target]} más. Quita algunos de la selección.`
                      : undefined
                  }
                  onClick={() => onAdd(target, selectedBrokers)}
                  className={`flex-1 min-w-[110px] px-3 py-2 rounded-xl text-xs font-extrabold transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                    target === "to"
                      ? "bg-rose-500 hover:bg-rose-400 text-black disabled:hover:bg-rose-500"
                      : "bg-[#05101F] hover:bg-gray-800 text-gray-200 border border-gray-700"
                  }`}
                >
                  Agregar a {TARGET_LABEL[target]}
                </button>
              );
            })}
          </div>
          {tooSmall.length > 0 && (
            <p className="text-[10px] text-amber-300">
              {selectedBrokers.length} seleccionados no caben en {tooSmall.map((t) => `${TARGET_LABEL[t]} (caben ${capacity[t]})`).join(" ni en ")}. Quita algunos o elige otro campo.
            </p>
          )}
          <p className="text-[10px] text-gray-500">
            {capacity.individualAllowed
              ? "Con varios brokers en Para, cada uno recibe su propio correo con su saludo: nadie ve los correos de los demás."
              : "Con varios brokers, Cco evita que vean los correos de los demás."}
          </p>
        </div>
      </div>
    </div>
  );
}

// ── Botón + hoja ───────────────────────────────────────────────────────────

export default function BrokerPicker({
  directory,
  used,
  capacity,
  disabled,
  portalRef,
  onAdd,
}: {
  directory: BrokerDirectoryState;
  used: Map<string, string>;
  capacity: BrokerPickerCapacity;
  disabled?: boolean;
  /** Contenedor (el panel del Redactor) donde se dibuja la hoja para que quepa dentro de él. */
  portalRef: RefObject<HTMLElement | null>;
  /** Recibe los brokers elegidos y el campo de destino. */
  onAdd: (target: BrokerTarget, brokers: BrokerDirectoryEntry[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [portalEl, setPortalEl] = useState<HTMLElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  // Al cerrar la hoja el foco vuelve al botón que la abrió.
  useEffect(() => {
    if (!open && wasOpen.current) triggerRef.current?.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setPortalEl(portalRef.current);
          setOpen(true);
        }}
        className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-[#05101F] border border-gray-800 hover:border-rose-500/40 disabled:opacity-50 rounded-lg text-[11px] font-bold text-gray-300 hover:text-white transition-colors"
      >
        <Users size={12} className="text-rose-400" /> Buscar brokers
      </button>
      {open &&
        portalEl &&
        createPortal(
          <PickerSheet
            directory={directory}
            used={used}
            capacity={capacity}
            onClose={() => setOpen(false)}
            onAdd={(target, brokers) => {
              onAdd(target, brokers);
              setOpen(false);
            }}
          />,
          portalEl
        )}
    </>
  );
}
