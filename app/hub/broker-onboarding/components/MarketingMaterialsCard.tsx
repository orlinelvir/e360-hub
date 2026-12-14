"use client";

import { useEffect, useState } from "react";
import { Download, ExternalLink, FileText, Link2, Loader2, Palette, RefreshCw } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import {
  MARKETING_CATEGORIES,
  formatFileSize,
  type MarketingMaterial,
} from "@/lib/marketing-materials";

// "Mi Material de Mercadeo": todo lo que el equipo de mercadeo le entregó al
// broker en su reunión de entrega (paquete, logo, manual de marca, etc.). Vive
// aquí para que nunca se pierda — antes se mandaba por WhatsApp/correo.
export default function MarketingMaterialsCard() {
  const { user } = useAuth();
  const [materials, setMaterials] = useState<MarketingMaterial[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchMaterials = async (): Promise<MarketingMaterial[]> => {
    const token = await user!.getIdToken();
    const res = await fetch("/api/broker/marketing-materials", { headers: { Authorization: `Bearer ${token}` } });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "No se pudo cargar tu material");
    return data.materials || [];
  };

  const applyLoad = (promise: Promise<MarketingMaterial[]>) =>
    promise
      .then((list) => setMaterials(list))
      .catch((err) => setError(err instanceof Error ? err.message : "No se pudo cargar tu material"))
      .finally(() => setLoading(false));

  const retry = () => {
    setLoading(true);
    setError(null);
    applyLoad(fetchMaterials());
  };

  useEffect(() => {
    if (!user) return;
    // La carga inicial arranca con loading=true (estado inicial), así que aquí
    // solo se pide el dato y se aplica en callbacks.
    applyLoad(fetchMaterials());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid]);

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-8 text-xs text-gray-400">
        <Loader2 size={16} className="animate-spin" /> Cargando tu material...
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-center justify-between gap-3 p-4 bg-red-500/10 border border-red-500/30 rounded-xl text-xs text-red-300">
        <span>{error}</span>
        <button type="button" onClick={retry} className="flex items-center gap-1.5 font-bold text-red-200 hover:text-white cursor-pointer">
          <RefreshCw size={12} /> Reintentar
        </button>
      </div>
    );
  }

  if (materials.length === 0) {
    return (
      <div className="flex flex-col items-center text-center gap-2 py-8 px-4 bg-[#05101F] border border-dashed border-gray-800 rounded-xl">
        <div className="w-11 h-11 rounded-full bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center text-cyan-400">
          <Palette size={20} />
        </div>
        <p className="text-sm font-bold text-white">Aún no tienes material de mercadeo</p>
        <p className="text-[11px] text-gray-400 max-w-md leading-relaxed">
          Cuando el equipo de mercadeo te entregue tu paquete en tu sesión, aparecerá aquí y lo podrás descargar cuando quieras.
        </p>
      </div>
    );
  }

  // Agrupa por categoría respetando el orden definido en MARKETING_CATEGORIES.
  const groups = MARKETING_CATEGORIES.map((cat) => ({
    ...cat,
    items: materials.filter((m) => m.category === cat.id),
  })).filter((g) => g.items.length > 0);

  return (
    <div className="space-y-5">
      {groups.map((group) => (
        <div key={group.id} className="space-y-2">
          <p className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">
            {group.label} <span className="text-gray-600">({group.items.length})</span>
          </p>
          {group.items.map((item) => {
            const Icon = item.kind === "link" ? Link2 : FileText;
            const meta = [item.kind === "file" ? item.fileName : null, formatFileSize(item.size)].filter(Boolean).join(" · ");
            const unavailable = !item.url;
            return (
              <div
                key={item.id}
                className="flex items-center justify-between gap-3 p-3.5 bg-[#05101F] border border-gray-800 hover:border-cyan-500/40 rounded-xl transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Icon size={18} className="text-cyan-400 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white truncate">{item.title}</p>
                    {item.description && <p className="text-[11px] text-gray-400 line-clamp-2">{item.description}</p>}
                    {meta && <p className="text-[10px] text-gray-600 truncate mt-0.5">{meta}</p>}
                  </div>
                </div>
                {unavailable ? (
                  <span className="text-[10px] font-bold text-gray-500 shrink-0">No disponible</span>
                ) : (
                  <a
                    href={item.url!}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1.5 px-3 py-2 bg-cyan-500/10 border border-cyan-500/30 hover:border-cyan-400 text-cyan-300 text-[11px] font-bold rounded-lg transition-colors shrink-0"
                  >
                    {item.kind === "link" ? <ExternalLink size={13} /> : <Download size={13} />}
                    {item.kind === "link" ? "Abrir" : "Descargar"}
                  </a>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
