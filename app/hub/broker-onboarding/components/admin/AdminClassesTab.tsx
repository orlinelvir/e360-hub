"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Loader2, Trash2, Pencil, Plus, Check, X, FileUp, CheckCircle2, AlertCircle } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import {
  STATUS_LABEL,
  dayName,
  formatTime12,
  monthLabel,
  parseClassCalendarText,
  shiftMonth,
  shortDate,
  todayET,
  type ClassSession,
  type ClassSessionInput,
  type ClassSessionStatus,
} from "@/lib/class-schedule";

const EMPTY_DRAFT: ClassSessionInput = {
  date: "",
  time: "19:00",
  timeLabel: "",
  title: "",
  weekLabel: "",
  status: "scheduled",
};

// Calendario de clases en vivo: el staff carga cada mes el documento de JP
// (pegando el texto) o edita clase por clase. Lo ven los brokers en Recursos y
// el público en la página de Live Training.
export default function AdminClassesTab() {
  const { user } = useAuth();
  const [month, setMonth] = useState<string>(() => todayET().slice(0, 7));
  const monthRef = useRef(month);
  const [sessions, setSessions] = useState<ClassSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ type: "ok" | "error"; text: string } | null>(null);

  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [draft, setDraft] = useState<ClassSessionInput>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");

  const authFetch = async (path: string, init?: RequestInit) => {
    const token = await user!.getIdToken();
    const res = await fetch(path, {
      ...init,
      headers: { ...(init?.headers || {}), Authorization: `Bearer ${token}`, ...(init?.body ? { "Content-Type": "application/json" } : {}) },
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Error del servidor");
    return data;
  };

  // Carga del mes: loading arranca en true y solo se vuelve a poner en true desde
  // los manejadores (cambiar de mes), nunca síncrono dentro del efecto.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    authFetch(`/api/admin/class-schedule?month=${month}`)
      .then((data) => {
        if (!cancelled) setSessions(data.sessions || []);
      })
      .catch((err) => {
        if (!cancelled) setMessage({ type: "error", text: err instanceof Error ? err.message : "No se pudo cargar el calendario" });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid, month]);

  // Recarga el mes que está en pantalla AHORA (monthRef), no el de cuando se creó
  // el manejador; y nunca lanza: si el guardado ya salió bien, un fallo de recarga
  // no debe mostrarse como "no se pudo guardar".
  const refresh = async () => {
    const requested = monthRef.current;
    try {
      const data = await authFetch(`/api/admin/class-schedule?month=${requested}`);
      if (monthRef.current === requested) setSessions(data.sessions || []);
    } catch {
      setMessage({ type: "error", text: "Se guardó, pero no se pudo actualizar la lista. Recarga la pestaña." });
    }
  };

  const changeMonth = (delta: number) => {
    setLoading(true);
    setMessage(null);
    setEditingId(null);
    setSessions([]);
    setMonth((m) => {
      const next = shiftMonth(m, delta);
      monthRef.current = next;
      return next;
    });
  };

  const year = Number(month.slice(0, 4));
  const parsed = useMemo(() => (importText.trim() ? parseClassCalendarText(importText, year) : null), [importText, year]);

  const handleImport = async () => {
    if (!parsed || parsed.sessions.length === 0) return;
    const dates = parsed.sessions.map((s) => s.date).sort();
    const from = dates[0];
    const to = dates[dates.length - 1];
    if (!window.confirm(`Se guardarán ${parsed.sessions.length} clases y se reemplazará cualquier clase ya cargada entre ${from} y ${to}. ¿Continuar?`)) return;

    setSaving(true);
    setMessage(null);
    try {
      const result = await authFetch("/api/admin/class-schedule", {
        method: "POST",
        body: JSON.stringify({ sessions: parsed.sessions, replaceRange: { from, to } }),
      });
      setMessage({ type: "ok", text: `Calendario importado: ${result.created} clases guardadas${result.removed ? `, ${result.removed} anteriores reemplazadas` : ""}.` });
      setImportText("");
      setImportOpen(false);
      await refresh();
    } catch (err) {
      setMessage({ type: "error", text: err instanceof Error ? err.message : "No se pudo importar" });
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (s: ClassSession) => {
    setEditingId(s.id);
    setDraft({ date: s.date, time: s.time, timeLabel: s.timeLabel, title: s.title, weekLabel: s.weekLabel, status: s.status });
  };

  const startNew = () => {
    setEditingId("new");
    setDraft({ ...EMPTY_DRAFT, date: `${month}-01` });
  };

  const handleSave = async () => {
    setSaving(true);
    setMessage(null);
    const payload = { ...draft, timeLabel: draft.timeLabel.trim() || formatTime12(draft.time) };
    try {
      if (editingId === "new") {
        await authFetch("/api/admin/class-schedule", { method: "POST", body: JSON.stringify({ sessions: [payload] }) });
      } else {
        await authFetch("/api/admin/class-schedule", { method: "PATCH", body: JSON.stringify({ id: editingId, ...payload }) });
      }
      setEditingId(null);
      await refresh();
    } catch (err) {
      setMessage({ type: "error", text: err instanceof Error ? err.message : "No se pudo guardar" });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (s: ClassSession) => {
    if (!window.confirm(`¿Quitar la clase del ${shortDate(s.date)} ("${s.title}")?`)) return;
    try {
      await authFetch(`/api/admin/class-schedule?id=${encodeURIComponent(s.id)}`, { method: "DELETE" });
      setSessions((prev) => prev.filter((x) => x.id !== s.id));
    } catch (err) {
      setMessage({ type: "error", text: err instanceof Error ? err.message : "No se pudo quitar" });
    }
  };

  const inputCls = "w-full bg-[#05101F] border border-gray-800 rounded-lg py-2 px-2.5 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-cyan-500/50";

  const editor = (
    <div className="p-4 bg-[#0A182D] border border-cyan-500/30 rounded-xl space-y-3">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <label className="space-y-1">
          <span className="text-[10px] text-gray-500 font-semibold">Fecha</span>
          <input type="date" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} className={inputCls} />
        </label>
        <label className="space-y-1">
          <span className="text-[10px] text-gray-500 font-semibold">Hora (ET)</span>
          <input type="time" value={draft.time} onChange={(e) => setDraft({ ...draft, time: e.target.value })} className={inputCls} />
        </label>
        <label className="space-y-1">
          <span className="text-[10px] text-gray-500 font-semibold">Hora mostrada (opcional)</span>
          <input type="text" value={draft.timeLabel} onChange={(e) => setDraft({ ...draft, timeLabel: e.target.value })} placeholder="Igual que la hora" className={inputCls} />
        </label>
        <label className="space-y-1">
          <span className="text-[10px] text-gray-500 font-semibold">Estado</span>
          <select value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value as ClassSessionStatus })} className={inputCls}>
            {(Object.keys(STATUS_LABEL) as ClassSessionStatus[]).map((k) => (
              <option key={k} value={k}>{STATUS_LABEL[k]}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-[2fr_1fr] gap-2">
        <label className="space-y-1">
          <span className="text-[10px] text-gray-500 font-semibold">Tema de la clase</span>
          <input type="text" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} maxLength={200} className={inputCls} />
        </label>
        <label className="space-y-1">
          <span className="text-[10px] text-gray-500 font-semibold">Tema de la semana</span>
          <input type="text" value={draft.weekLabel} onChange={(e) => setDraft({ ...draft, weekLabel: e.target.value })} maxLength={120} placeholder="Ej. Reparación de Crédito" className={inputCls} />
        </label>
      </div>
      <div className="flex gap-2">
        <button type="button" onClick={handleSave} disabled={saving} className="flex items-center gap-1.5 px-4 py-2 bg-cyan-500 hover:bg-cyan-400 text-black font-black text-[11px] rounded-lg disabled:opacity-50 cursor-pointer">
          {saving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Guardar
        </button>
        <button type="button" onClick={() => setEditingId(null)} className="flex items-center gap-1.5 px-4 py-2 bg-[#05101F] border border-gray-800 text-gray-300 font-bold text-[11px] rounded-lg cursor-pointer">
          <X size={13} /> Cancelar
        </button>
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-cyan-500/10 text-cyan-400 flex items-center justify-center border border-cyan-500/30 shrink-0">
            <CalendarDays size={20} />
          </div>
          <div>
            <h3 className="text-lg font-extrabold text-white">Calendario de Clases</h3>
            <p className="text-xs text-gray-400 leading-relaxed max-w-xl">
              Los temas cambian cada mes. Importa el documento de JP y los brokers ven las clases reales en Recursos; el público las ve en la página de Live Training.
            </p>
          </div>
        </div>
        <div className="flex gap-2 shrink-0">
          <button type="button" onClick={() => setImportOpen((v) => !v)} className="flex items-center gap-1.5 px-4 py-2.5 bg-cyan-500/10 border border-cyan-500/30 hover:border-cyan-400 text-cyan-300 font-bold text-[11px] rounded-xl cursor-pointer">
            <FileUp size={14} /> Importar calendario
          </button>
          <button type="button" onClick={startNew} className="flex items-center gap-1.5 px-4 py-2.5 bg-[#05101F] border border-gray-800 hover:border-gray-700 text-gray-200 font-bold text-[11px] rounded-xl cursor-pointer">
            <Plus size={14} /> Agregar clase
          </button>
        </div>
      </div>

      {message && (
        <div className={`flex items-start gap-2 p-3 rounded-xl text-xs border ${message.type === "ok" ? "bg-green-500/10 border-green-500/30 text-green-300" : "bg-red-500/10 border-red-500/30 text-red-300"}`}>
          {message.type === "ok" ? <CheckCircle2 size={14} className="shrink-0 mt-0.5" /> : <AlertCircle size={14} className="shrink-0 mt-0.5" />}
          <span>{message.text}</span>
        </div>
      )}

      {importOpen && (
        <div className="bg-[#0A182D]/50 border border-gray-800/80 rounded-2xl p-5 space-y-3">
          <p className="text-[11px] text-gray-300 leading-relaxed">
            Abre el PDF de JP, copia todo el texto y pégalo aquí. Se lee cada fila (&quot;Lunes 7 dic 7:00 PM …&quot;) y los títulos de semana. El domingo siempre queda en 9:00 – 10:00 AM (puede variar). Año del calendario: <strong className="text-white">{year}</strong>.
          </p>
          <textarea
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            rows={8}
            placeholder="Pega aquí el texto del calendario..."
            className={`${inputCls} font-mono`}
          />
          {parsed && (
            <div className="space-y-2">
              <p className={`text-xs font-bold ${parsed.sessions.length ? "text-green-400" : "text-red-400"}`}>
                {parsed.sessions.length
                  ? `Se leyeron ${parsed.sessions.length} clases (${parsed.sessions[0].date} a ${parsed.sessions[parsed.sessions.length - 1].date}). Revisa y guarda.`
                  : "No se encontró ninguna clase. Revisa que el texto incluya filas como «Lunes 7 dic 7:00 PM Tema»."}
              </p>
              {parsed.skipped.length > 0 && (
                <p className="text-[11px] text-amber-400">No se pudieron leer {parsed.skipped.length} fila(s): {parsed.skipped.join(" | ")}</p>
              )}
              {parsed.sessions.length > 0 && (
                <div className="max-h-56 overflow-y-auto space-y-1 pr-1">
                  {parsed.sessions.map((s, i) => (
                    <p key={i} className="text-[11px] text-gray-400">
                      <span className="text-gray-300 font-semibold">{dayName(s.date)} {shortDate(s.date)}</span> · {s.timeLabel} ·{" "}
                      {s.status !== "scheduled" && <span className="text-amber-400">[{STATUS_LABEL[s.status]}] </span>}
                      {s.title}
                    </p>
                  ))}
                </div>
              )}
              <button type="button" onClick={handleImport} disabled={saving || parsed.sessions.length === 0} className="flex items-center gap-2 px-5 py-2.5 bg-gradient-to-r from-cyan-500 to-blue-600 text-black font-black uppercase tracking-wider text-[11px] rounded-xl disabled:opacity-50 cursor-pointer">
                {saving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Guardar calendario
              </button>
            </div>
          )}
        </div>
      )}

      <div className="flex items-center justify-between">
        <button type="button" onClick={() => changeMonth(-1)} disabled={saving} className="p-2 rounded-lg bg-[#05101F] border border-gray-800 text-gray-300 hover:border-gray-700 cursor-pointer"><ChevronLeft size={16} /></button>
        <p className="text-sm font-extrabold text-white">{monthLabel(month)}</p>
        <button type="button" onClick={() => changeMonth(1)} disabled={saving} className="p-2 rounded-lg bg-[#05101F] border border-gray-800 text-gray-300 hover:border-gray-700 cursor-pointer"><ChevronRight size={16} /></button>
      </div>

      {editingId === "new" && editor}

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-10 text-xs text-gray-400"><Loader2 size={14} className="animate-spin" /> Cargando...</div>
      ) : sessions.length === 0 ? (
        <p className="text-xs text-gray-500 text-center py-10">No hay clases cargadas para {monthLabel(month)}. Importa el calendario de JP o agrega una clase.</p>
      ) : (
        <div className="space-y-2">
          {sessions.map((s) =>
            editingId === s.id ? (
              <div key={s.id}>{editor}</div>
            ) : (
              <div key={s.id} className={`flex items-center justify-between gap-3 p-3.5 bg-[#05101F] border border-gray-800 rounded-xl ${s.status === "no_class" ? "opacity-60" : ""}`}>
                <div className="flex items-start gap-4 min-w-0">
                  <div className="w-24 shrink-0">
                    <p className="text-xs font-bold text-white">{dayName(s.date)} {shortDate(s.date)}</p>
                    <p className="text-[10px] text-cyan-400/80">{s.timeLabel}</p>
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white">
                      {s.status !== "scheduled" && <span className="text-amber-400 text-[10px] font-bold uppercase mr-1.5">{STATUS_LABEL[s.status]}</span>}
                      {s.title}
                    </p>
                    {s.weekLabel && <p className="text-[10px] text-gray-500">{s.weekLabel}</p>}
                  </div>
                </div>
                <div className="flex gap-1 shrink-0">
                  <button type="button" onClick={() => startEdit(s)} title="Editar" className="p-2 text-gray-500 hover:text-cyan-400 hover:bg-cyan-500/10 rounded-lg cursor-pointer"><Pencil size={14} /></button>
                  <button type="button" onClick={() => handleDelete(s)} title="Quitar" className="p-2 text-gray-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg cursor-pointer"><Trash2 size={14} /></button>
                </div>
              </div>
            )
          )}
        </div>
      )}
    </div>
  );
}
