"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Search, Loader2, Trash2, FileText, Link2, UploadCloud, Plus, CheckCircle2, AlertCircle, Palette } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import {
  MARKETING_CATEGORIES,
  formatFileSize,
  marketingCategoryLabel,
  type MarketingCategoryId,
  type MarketingMaterial,
} from "@/lib/marketing-materials";
import { uploadMarketingFile, validateMarketingFile } from "@/lib/storage/marketing-materials";

interface BrokerOption {
  uid: string;
  displayName: string;
  email: string;
  brokerId: string;
  materialCount: number;
}

// Tab de la Torre de Control para publicar el material de mercadeo de un broker
// (lo que Samantha entrega en la reunión de entrega). El broker lo ve en
// Recursos → "Mi Material de Mercadeo".
export default function AdminMarketingTab() {
  const { user } = useAuth();
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Broker actualmente elegido: una respuesta que llega tarde de OTRO broker se descarta.
  const selectedRef = useRef<string | null>(null);

  const [brokers, setBrokers] = useState<BrokerOption[]>([]);
  const [loadingBrokers, setLoadingBrokers] = useState(true);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<BrokerOption | null>(null);

  const [items, setItems] = useState<MarketingMaterial[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<MarketingCategoryId>("paquete");
  const [mode, setMode] = useState<"file" | "link">("file");
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [notify, setNotify] = useState(true);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState<{ type: "ok" | "error"; text: string } | null>(null);

  const authFetch = async (path: string, init?: RequestInit) => {
    const token = await user!.getIdToken();
    const res = await fetch(path, { ...init, headers: { ...(init?.headers || {}), Authorization: `Bearer ${token}` } });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Error del servidor");
    return data;
  };


  const loadItems = async (brokerId: string) => {
    setLoadingItems(true);
    try {
      const data = await authFetch(`/api/admin/marketing-materials?brokerId=${encodeURIComponent(brokerId)}`);
      if (selectedRef.current === brokerId) setItems(data.materials || []);
    } catch (err) {
      if (selectedRef.current === brokerId) {
        setMessage({ type: "error", text: err instanceof Error ? err.message : "No se pudo cargar el material" });
      }
    } finally {
      if (selectedRef.current === brokerId) setLoadingItems(false);
    }
  };

  // loadingBrokers arranca en true (estado inicial): aquí solo se pide el dato y
  // se aplica en callbacks.
  useEffect(() => {
    if (!user) return;
    authFetch("/api/admin/marketing-materials")
      .then((data) => setBrokers(data.brokers || []))
      .catch((err) =>
        setMessage({ type: "error", text: err instanceof Error ? err.message : "No se pudieron cargar los brokers" })
      )
      .finally(() => setLoadingBrokers(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return brokers.slice(0, 40);
    return brokers
      .filter((b) => b.displayName.toLowerCase().includes(q) || b.email.toLowerCase().includes(q) || b.brokerId.toLowerCase().includes(q))
      .slice(0, 40);
  }, [brokers, search]);

  const pickBroker = (b: BrokerOption) => {
    selectedRef.current = b.uid;
    setSelected(b);
    setItems([]);
    setMessage(null);
    loadItems(b.uid);
  };

  const resetForm = () => {
    setTitle("");
    setDescription("");
    setUrl("");
    setFile(null);
    setProgress(0);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || !user) return;
    setMessage(null);
    setProgress(0);

    if (!title.trim()) return setMessage({ type: "error", text: "Ponle un título al material." });
    if (mode === "file") {
      if (!file) return setMessage({ type: "error", text: "Elige un archivo para subir." });
      const problem = validateMarketingFile(file);
      if (problem) return setMessage({ type: "error", text: problem });
    } else if (!url.trim()) {
      return setMessage({ type: "error", text: "Pega el enlace del material." });
    }

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        brokerId: selected.uid,
        title: title.trim(),
        description: description.trim(),
        category,
        kind: mode,
        notify,
      };
      if (mode === "file") {
        payload.file = await uploadMarketingFile(user.uid, selected.uid, file!, setProgress);
      } else {
        payload.url = url.trim();
      }

      await authFetch("/api/admin/marketing-materials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      setMessage({ type: "ok", text: `"${title.trim()}" quedó publicado para ${selected.displayName}.` });
      resetForm();
      await loadItems(selected.uid);
      setBrokers((prev) => prev.map((b) => (b.uid === selected.uid ? { ...b, materialCount: b.materialCount + 1 } : b)));
    } catch (err) {
      setMessage({ type: "error", text: err instanceof Error ? err.message : "No se pudo publicar el material" });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (item: MarketingMaterial) => {
    if (!selected) return;
    if (!window.confirm(`¿Quitar "${item.title}" del material de ${selected.displayName}? El broker dejará de verlo.`)) return;
    try {
      await authFetch(`/api/admin/marketing-materials?brokerId=${encodeURIComponent(selected.uid)}&id=${encodeURIComponent(item.id)}`, {
        method: "DELETE",
      });
      setItems((prev) => prev.filter((i) => i.id !== item.id));
      setBrokers((prev) => prev.map((b) => (b.uid === selected.uid ? { ...b, materialCount: Math.max(0, b.materialCount - 1) } : b)));
    } catch (err) {
      setMessage({ type: "error", text: err instanceof Error ? err.message : "No se pudo quitar el material" });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-cyan-500/10 text-cyan-400 flex items-center justify-center border border-cyan-500/30 shrink-0">
          <Palette size={20} />
        </div>
        <div>
          <h3 className="text-lg font-extrabold text-white">Material de Mercadeo</h3>
          <p className="text-xs text-gray-400 leading-relaxed">
            Publica aquí el material que entregas en la sesión de mercadeo. El broker lo ve y lo descarga siempre desde Recursos → Mi Material de Mercadeo.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-6">
        {/* Selector de broker */}
        <div className="bg-[#0A182D]/50 border border-gray-800/80 rounded-2xl p-4 space-y-3 self-start">
          <p className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">1. Elige al broker</p>
          <div className="relative">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Nombre, correo o ID E360..."
              className="w-full bg-[#05101F] border border-gray-800 rounded-xl py-2.5 pl-9 pr-3 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-cyan-500/50"
            />
          </div>
          <div className="max-h-[420px] overflow-y-auto space-y-1.5 pr-1">
            {loadingBrokers ? (
              <div className="flex items-center justify-center gap-2 py-6 text-xs text-gray-400">
                <Loader2 size={14} className="animate-spin" /> Cargando brokers...
              </div>
            ) : filtered.length === 0 ? (
              <p className="text-xs text-gray-500 text-center py-6">Ningún broker coincide con tu búsqueda.</p>
            ) : (
              filtered.map((b) => (
                <button
                  key={b.uid}
                  type="button"
                  onClick={() => pickBroker(b)}
                  disabled={saving}
                  className={`w-full text-left p-3 rounded-xl border transition-colors cursor-pointer ${
                    selected?.uid === b.uid
                      ? "bg-cyan-500/10 border-cyan-500/50"
                      : "bg-[#05101F] border-gray-800 hover:border-gray-700"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-white truncate">{b.displayName}</p>
                    {b.materialCount > 0 && (
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 shrink-0">
                        {b.materialCount}
                      </span>
                    )}
                  </div>
                  <p className="text-[10px] text-gray-500 truncate">{[b.brokerId, b.email].filter(Boolean).join(" · ")}</p>
                </button>
              ))
            )}
          </div>
        </div>

        {/* Material del broker + formulario */}
        <div className="space-y-5">
          {!selected ? (
            <div className="flex flex-col items-center text-center gap-2 py-16 bg-[#0A182D]/30 border border-dashed border-gray-800 rounded-2xl">
              <Palette size={28} className="text-gray-600" />
              <p className="text-sm font-bold text-gray-300">Elige un broker para ver o publicar su material</p>
            </div>
          ) : (
            <>
              <form onSubmit={handleSubmit} className="bg-[#0A182D]/50 border border-gray-800/80 rounded-2xl p-5 space-y-4">
                <p className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">
                  2. Publicar para <span className="text-cyan-400">{selected.displayName}</span>
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="text-[11px] font-semibold text-gray-400">Título</span>
                    <input
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      maxLength={120}
                      placeholder="Ej. Paquete de mercadeo — Diciembre"
                      className="w-full bg-[#05101F] border border-gray-800 rounded-xl py-2.5 px-3 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-cyan-500/50"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] font-semibold text-gray-400">Categoría</span>
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value as MarketingCategoryId)}
                      className="w-full bg-[#05101F] border border-gray-800 rounded-xl py-2.5 px-3 text-xs text-white focus:outline-none focus:border-cyan-500/50"
                    >
                      {MARKETING_CATEGORIES.map((c) => (
                        <option key={c.id} value={c.id}>{c.label}</option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="space-y-1 block">
                  <span className="text-[11px] font-semibold text-gray-400">Descripción (opcional)</span>
                  <input
                    type="text"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    maxLength={500}
                    placeholder="Qué incluye o cómo usarlo"
                    className="w-full bg-[#05101F] border border-gray-800 rounded-xl py-2.5 px-3 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-cyan-500/50"
                  />
                </label>

                <div className="space-y-2">
                  <div className="flex gap-2">
                    {(["file", "link"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setMode(m)}
                        className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                          mode === m ? "bg-cyan-500/15 border-cyan-500/50 text-cyan-300" : "bg-[#05101F] border-gray-800 text-gray-400 hover:border-gray-700"
                        }`}
                      >
                        {m === "file" ? <UploadCloud size={13} /> : <Link2 size={13} />}
                        {m === "file" ? "Subir archivo" : "Enlace (Drive, Canva...)"}
                      </button>
                    ))}
                  </div>

                  {mode === "file" ? (
                    <div className="space-y-1">
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".pdf,.jpg,.jpeg,.png,.webp,.zip,.mp4,.docx,.pptx"
                        onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                        className="block w-full text-xs text-gray-300 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-cyan-500/15 file:text-cyan-300 file:font-bold file:text-[11px] file:cursor-pointer"
                      />
                      <p className="text-[10px] text-gray-500">PDF, imágenes, ZIP, MP4, Word o PowerPoint · máximo 50 MB. Para algo más grande usa un enlace.</p>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <input
                        type="url"
                        value={url}
                        onChange={(e) => setUrl(e.target.value)}
                        placeholder="https://..."
                        className="w-full bg-[#05101F] border border-gray-800 rounded-xl py-2.5 px-3 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-cyan-500/50"
                      />
                      <p className="text-[10px] text-gray-500">Comprueba que el enlace esté compartido con &quot;Cualquier persona con el enlace&quot; o el broker no podrá abrirlo.</p>
                    </div>
                  )}
                </div>

                <label className="flex items-center gap-2 text-[11px] text-gray-300 cursor-pointer">
                  <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} className="accent-cyan-500" />
                  Avisar al broker en el Hub (campanita)
                </label>

                {saving && mode === "file" && (
                  <div className="h-1.5 bg-gray-800 rounded-full overflow-hidden">
                    <div className="h-full bg-cyan-400 transition-all" style={{ width: `${Math.round(progress * 100)}%` }} />
                  </div>
                )}

                {message && (
                  <div
                    className={`flex items-start gap-2 p-3 rounded-xl text-xs border ${
                      message.type === "ok"
                        ? "bg-green-500/10 border-green-500/30 text-green-300"
                        : "bg-red-500/10 border-red-500/30 text-red-300"
                    }`}
                  >
                    {message.type === "ok" ? <CheckCircle2 size={14} className="shrink-0 mt-0.5" /> : <AlertCircle size={14} className="shrink-0 mt-0.5" />}
                    <span>{message.text}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={saving}
                  className="flex items-center gap-2 px-5 py-2.5 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-black font-black uppercase tracking-wider text-[11px] rounded-xl disabled:opacity-50 cursor-pointer"
                >
                  {saving ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
                  {saving ? "Publicando..." : "Publicar material"}
                </button>
              </form>

              <div className="space-y-2">
                <p className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">
                  Ya publicado para {selected.displayName} ({items.length})
                </p>
                {loadingItems ? (
                  <div className="flex items-center gap-2 py-4 text-xs text-gray-400">
                    <Loader2 size={14} className="animate-spin" /> Cargando...
                  </div>
                ) : items.length === 0 ? (
                  <p className="text-xs text-gray-500 py-2">Todavía no hay material publicado para este broker.</p>
                ) : (
                  items.map((item) => (
                    <div key={item.id} className="flex items-center justify-between gap-3 p-3.5 bg-[#05101F] border border-gray-800 rounded-xl">
                      <div className="flex items-center gap-3 min-w-0">
                        {item.kind === "link" ? <Link2 size={17} className="text-cyan-400 shrink-0" /> : <FileText size={17} className="text-cyan-400 shrink-0" />}
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-white truncate">{item.title}</p>
                          <p className="text-[10px] text-gray-500 truncate">
                            {[marketingCategoryLabel(item.category), item.kind === "file" ? item.fileName : "Enlace", formatFileSize(item.size), item.createdAt ? new Date(item.createdAt).toLocaleDateString("es") : ""]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDelete(item)}
                        title="Quitar del broker"
                        className="p-2 text-gray-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors cursor-pointer shrink-0"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
