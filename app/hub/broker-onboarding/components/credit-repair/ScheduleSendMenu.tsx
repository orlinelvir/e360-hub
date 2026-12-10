"use client";

// Menú "Programar envío" estilo Gmail. Reutilizable: en el Redactor sale como
// popover junto al botón Enviar; en la Bandeja de salida (Reprogramar) sale
// como diálogo centrado. Las opciones se calculan al abrir (en el navegador,
// con la hora local del usuario).
import { useEffect, useMemo, useRef, useState } from "react";
import { Clock, CalendarClock, ChevronRight, X, Loader2 } from "lucide-react";
import { MAX_SCHEDULE_DAYS } from "@/lib/credit-repair/email-types";
import {
  listQuickOptions,
  getScheduleWindow,
  validateScheduleDate,
  toDatetimeLocalValue,
  fromDatetimeLocalValue,
  formatScheduleLong,
  getTimeZoneLabel,
  type QuickScheduleOption,
} from "./schedule-options";

export interface ScheduleSendMenuProps {
  /** Se llama con la fecha elegida (ya validada dentro de la ventana permitida). */
  onPick: (date: Date) => void;
  onClose: () => void;
  /** ISO de la hora actualmente programada (al reprogramar). */
  current?: string | null;
  /** Mientras es true, los botones se deshabilitan (hay una solicitud en curso). */
  busy?: boolean;
  /** "popover" (junto al botón, abre hacia arriba o abajo) o "dialog" (centrado con fondo). */
  variant?: "popover" | "dialog";
  placement?: "up" | "down";
  title?: string;
  confirmLabel?: string;
}

/** Primer minuto completo que sí cumple la anticipación mínima (el input solo guarda minutos,
 *  y truncar hacia abajo dejaría la hora unos segundos por debajo del mínimo). */
function earliestPickable(now: Date): Date {
  const { min } = getScheduleWindow(now);
  return new Date(Math.ceil(min.getTime() / 60000) * 60000 + 60000);
}

export default function ScheduleSendMenu({
  onPick,
  onClose,
  current,
  busy = false,
  variant = "popover",
  placement = "up",
  title = "Programar envío",
  confirmLabel = "Programar",
}: ScheduleSendMenuProps) {
  // Se toma la hora al montar (el menú solo existe tras un clic, nunca en el render del servidor)
  // y se refresca cada 15 s: el menú puede quedar abierto varios minutos.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(interval);
  }, []);
  const options = useMemo<QuickScheduleOption[]>(() => listQuickOptions(now), [now]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const { max } = getScheduleWindow(now);
  const [pickerValue, setPickerValue] = useState(() => toDatetimeLocalValue(options[0]?.date ?? earliestPickable(now)));
  const [pickerError, setPickerError] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);

  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  // Cerrar con Esc o clic fuera.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    const onDown = (e: MouseEvent) => {
      // El botón que abre el menú (data-schedule-trigger) se encarga de alternarlo él mismo.
      if ((e.target as Element | null)?.closest?.("[data-schedule-trigger]")) return;
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    // Un tick de espera para que el mismo clic que abrió el menú no lo cierre.
    const timer = setTimeout(() => document.addEventListener("mousedown", onDown), 0);
    return () => {
      window.removeEventListener("keydown", onKey);
      clearTimeout(timer);
      document.removeEventListener("mousedown", onDown);
    };
  }, []);

  const pickedDate = fromDatetimeLocalValue(pickerValue);
  const pickedProblem = pickedDate ? validateScheduleDate(pickedDate, now) : "Elige una fecha y hora válidas.";
  const currentDate = current ? new Date(current) : null;

  const confirmPicker = () => {
    // Se vuelve a leer el reloj al confirmar: el usuario pudo tardar en elegir.
    const fresh = new Date();
    const problem = validateScheduleDate(pickedDate, fresh);
    if (problem || !pickedDate) {
      setPickerError(problem || "Elige una fecha y hora válidas.");
      return;
    }
    setPickerError("");
    onPick(pickedDate);
  };

  const toggleSchedulePicker = () => {
    if (!pickerOpen) setNow(new Date());
    setPickerOpen((v) => !v);
  };

  const pickQuick = (option: QuickScheduleOption) => {
    // Las opciones rápidas se calcularon al abrir; si ya se quedaron cortas, se avisa en vez de enviar mal.
    const problem = validateScheduleDate(option.date, new Date());
    if (problem) {
      setPickerOpen(true);
      setPickerValue(toDatetimeLocalValue(earliestPickable(new Date())));
      setPickerError("Esa opción ya pasó. Elige otra hora.");
      return;
    }
    onPick(option.date);
  };

  const panel = (
    <div
      ref={rootRef}
      role="dialog"
      aria-label={title}
      className={
        variant === "dialog"
          ? "bg-[#0A182D] border border-rose-500/30 rounded-2xl w-full max-w-sm p-2 shadow-2xl"
          : `absolute right-0 z-40 w-80 max-w-[calc(100vw-2rem)] bg-[#0A182D] border border-gray-700 rounded-2xl p-2 shadow-2xl ${
              placement === "up" ? "bottom-full mb-2" : "top-full mt-2"
            }`
      }
    >
      <div className="flex items-center justify-between px-3 pt-2 pb-2">
        <p className="text-[11px] uppercase font-bold tracking-wider text-gray-400 flex items-center gap-1.5">
          <Clock size={12} className="text-rose-400" /> {title}
        </p>
        <button type="button" onClick={onClose} aria-label="Cerrar" className="p-1 rounded-lg text-gray-500 hover:text-white hover:bg-gray-800">
          <X size={14} />
        </button>
      </div>

      {currentDate && !Number.isNaN(currentDate.getTime()) && (
        <p className="mx-3 mb-2 text-[11px] text-gray-400 bg-[#05101F] border border-gray-800 rounded-lg px-2.5 py-1.5">
          Programado actualmente para <strong className="text-white">{formatScheduleLong(currentDate, now)}</strong>
        </p>
      )}

      <div className="space-y-0.5">
        {options.map((option) => (
          <button
            key={option.key}
            type="button"
            disabled={busy}
            onClick={() => pickQuick(option)}
            className="w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-left hover:bg-rose-500/10 disabled:opacity-50 disabled:cursor-not-allowed transition-colors group"
          >
            <span className="text-xs font-bold text-white">{option.label}</span>
            <span className="text-[11px] text-gray-500 group-hover:text-rose-300 shrink-0">{option.sublabel}</span>
          </button>
        ))}

        <button
          type="button"
          disabled={busy}
          onClick={toggleSchedulePicker}
          aria-expanded={pickerOpen}
          className="w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-left hover:bg-rose-500/10 disabled:opacity-50 transition-colors border-t border-gray-800/70 mt-1"
        >
          <span className="text-xs font-bold text-white flex items-center gap-2">
            <CalendarClock size={14} className="text-rose-400" /> Elegir fecha y hora…
          </span>
          <ChevronRight size={14} className={`text-gray-500 transition-transform ${pickerOpen ? "rotate-90" : ""}`} />
        </button>
      </div>

      {pickerOpen && (
        <div className="mx-1 mt-1 mb-1 p-3 bg-[#05101F] border border-gray-800 rounded-xl space-y-2.5">
          <input
            type="datetime-local"
            value={pickerValue}
            min={toDatetimeLocalValue(earliestPickable(now))}
            max={toDatetimeLocalValue(max)}
            onChange={(e) => {
              setPickerValue(e.target.value);
              setPickerError("");
            }}
            className="w-full bg-[#0A182D] border border-gray-800 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-rose-500/50 [color-scheme:dark]"
          />
          {pickedDate && !pickedProblem ? (
            <p className="text-[11px] text-emerald-300 leading-relaxed">
              Se enviará el <strong>{formatScheduleLong(pickedDate, now)}</strong>
              <span className="block text-gray-500">Zona horaria: {getTimeZoneLabel(pickedDate)}</span>
            </p>
          ) : (
            <p className="text-[11px] text-amber-300">{pickedProblem}</p>
          )}
          {pickerError && <p className="text-[11px] text-red-300">{pickerError}</p>}
          <button
            type="button"
            disabled={busy || !!pickedProblem}
            onClick={confirmPicker}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 bg-rose-500 hover:bg-rose-400 disabled:bg-gray-700 disabled:text-gray-500 text-black font-extrabold rounded-lg text-xs transition-colors"
          >
            {busy && <Loader2 size={13} className="animate-spin" />} {confirmLabel}
          </button>
        </div>
      )}

      <p className="px-3 pt-2 pb-1.5 text-[10px] text-gray-500 leading-relaxed">
        Tu zona horaria: {getTimeZoneLabel(now)}. Se puede programar hasta {MAX_SCHEDULE_DAYS} días adelante.
      </p>
    </div>
  );

  if (variant === "dialog") {
    return <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">{panel}</div>;
  }
  return panel;
}
