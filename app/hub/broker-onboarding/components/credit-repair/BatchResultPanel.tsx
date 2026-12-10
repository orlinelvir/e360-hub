"use client";

// Resultado de un envío individual (un correo por destinatario): lista cada
// destinatario con ✓ / ✗, el resumen "N de M" y las acciones para reintentar a
// los fallidos o cerrar. Es solo presentación: el Redactor hace las llamadas.
import { useEffect, useRef } from "react";
import { AlertTriangle, CheckCircle2, Loader2, RotateCcw, XCircle } from "lucide-react";
import { formatScheduleLong } from "./schedule-options";

export interface BatchPanelItem {
  email: string;
  /** Primer nombre con el que se saluda ("" → "Hola,"). */
  firstName: string;
  ok: boolean;
  /** Mensaje en español (solo si !ok). */
  error?: string;
  /** ISO — hora programada (solo en envíos programados). */
  scheduledFor?: string | null;
}

export default function BatchResultPanel({
  kind,
  items,
  retrying,
  error,
  onRetry,
  onClose,
  onEdit,
}: {
  kind: "send" | "schedule";
  items: BatchPanelItem[];
  retrying: boolean;
  /** Error de la última tentativa de reintento (la solicitud completa falló). */
  error: string;
  onRetry: () => void;
  onClose: () => void;
  /** Solo cuando NADIE recibió el correo: volver al formulario para corregir y reintentar. */
  onEdit?: () => void;
}) {
  const retryRef = useRef<HTMLButtonElement>(null);
  const okCount = items.filter((i) => i.ok).length;
  const failed = items.length - okCount;
  const verb = kind === "schedule" ? "programados" : "enviados";

  useEffect(() => {
    retryRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div role="alertdialog" aria-label="Resultado del envío individual" className="absolute inset-0 z-50 bg-[#0A182D] flex flex-col">
      <div className="px-6 pt-6 pb-4 border-b border-gray-800 shrink-0 text-center">
        <div
          className={`mx-auto w-12 h-12 rounded-full border flex items-center justify-center ${
            okCount === 0 ? "bg-red-500/10 border-red-500/30 text-red-400" : "bg-amber-500/10 border-amber-500/30 text-amber-300"
          }`}
        >
          <AlertTriangle size={24} />
        </div>
        <h4 className="text-lg font-extrabold text-white mt-3">
          {okCount} de {items.length} {verb}
        </h4>
        <p className="text-xs text-gray-400 mt-1 max-w-md mx-auto">
          {okCount === 0
            ? "No pudimos enviar el correo a nadie. Puedes reintentar o volver a editarlo."
            : `${failed} ${failed === 1 ? "correo no salió" : "correos no salieron"}. Los demás ya ${kind === "schedule" ? "quedaron programados" : "se enviaron"} y no se duplican si reintentas. Los fallidos quedan en la Bandeja de salida.`}
        </p>
      </div>

      <ul className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-3 space-y-1.5" aria-label="Resultado por destinatario">
        {items.map((item) => (
          <li
            key={item.email}
            className={`flex items-start gap-3 px-3 py-2 rounded-xl border ${item.ok ? "bg-emerald-500/5 border-emerald-500/20" : "bg-red-500/5 border-red-500/30"}`}
          >
            {item.ok ? (
              <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-emerald-400" aria-label="Correcto" />
            ) : (
              <XCircle size={16} className="mt-0.5 shrink-0 text-red-400" aria-label="Con error" />
            )}
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-white truncate">
                {item.email}
                <span className="font-normal text-gray-500"> · {item.firstName ? `Hola ${item.firstName},` : "Hola,"}</span>
              </p>
              {item.ok ? (
                <p className="text-[11px] text-emerald-300">
                  {kind === "schedule" && item.scheduledFor ? `Programado para el ${formatScheduleLong(new Date(item.scheduledFor))}` : kind === "schedule" ? "Programado" : "Enviado"}
                </p>
              ) : (
                <p className="text-[11px] text-red-300 break-words">{item.error || "No se pudo enviar."}</p>
              )}
            </div>
          </li>
        ))}
      </ul>

      {error && (
        <div role="alert" className="mx-4 sm:mx-6 mb-2 p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-xs text-red-300 flex items-start gap-2 shrink-0">
          <AlertTriangle size={14} className="shrink-0 mt-0.5" />
          <span className="flex-1">{error}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2 px-4 sm:px-6 py-3.5 border-t border-gray-800 shrink-0">
        {onEdit && (
          <button
            type="button"
            onClick={onEdit}
            disabled={retrying}
            className="px-4 py-2.5 bg-[#05101F] hover:bg-gray-800 disabled:opacity-40 text-gray-300 border border-gray-800 font-bold rounded-xl text-xs"
          >
            Volver a editar
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          disabled={retrying}
          className="px-4 py-2.5 bg-[#05101F] hover:bg-gray-800 disabled:opacity-40 text-gray-300 border border-gray-800 font-bold rounded-xl text-xs"
        >
          Cerrar
        </button>
        {failed > 0 && (
          <button
            ref={retryRef}
            type="button"
            onClick={onRetry}
            disabled={retrying}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 bg-rose-500 hover:bg-rose-400 disabled:bg-gray-700 disabled:text-gray-500 text-black font-extrabold rounded-xl text-xs"
          >
            {retrying ? <Loader2 size={13} className="animate-spin" /> : <RotateCcw size={13} />} Reintentar fallidos ({failed})
          </button>
        )}
      </div>
    </div>
  );
}
