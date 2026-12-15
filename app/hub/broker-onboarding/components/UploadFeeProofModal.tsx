"use client";

import { useState } from "react";
import { X, Upload, CheckCircle2, Loader2, CreditCard } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { ClientLead } from "../types";
import { validateFileType } from "@/lib/file-types";

interface UploadFeeProofModalProps {
  client: ClientLead | null;
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

const MAX_SIZE = 4 * 1024 * 1024;

/**
 * Antes, el comprobante del fee de $10 SOLO se podía subir en la Ronda 1 (al
 * admitir al cliente) — las rondas 2+ (creadas por el cron mensual) no tenían
 * ningún punto de entrada para adjuntarlo, así que un broker que sí pagó no
 * tenía forma de demostrarlo salvo esperar al webhook automático de GHL. Este
 * modal cubre ese hueco para la ronda que esté pendiente en ese momento.
 */
export default function UploadFeeProofModal({ client, isOpen, onClose, onSuccess }: UploadFeeProofModalProps) {
  const { user } = useAuth();
  const [file, setFile] = useState<File | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);

  if (!isOpen || !client) return null;

  const resetAndClose = () => {
    setFile(null);
    setError("");
    setSuccess(false);
    onClose();
  };

  const handleFileChange = (f: File | null) => {
    setError("");
    if (!f) {
      setFile(null);
      return;
    }
    const typeError = validateFileType(f, "image_or_pdf");
    if (typeError) {
      setError(typeError);
      return;
    }
    if (f.size > MAX_SIZE) {
      setError("El comprobante no puede superar 4MB");
      return;
    }
    setFile(f);
  };

  const handleSubmit = async () => {
    if (!file || !user) return;
    setIsSubmitting(true);
    setError("");
    try {
      const token = await user.getIdToken();
      const body = new FormData();
      body.append("clientId", client.id);
      body.append("file", file);

      const res = await fetch("/api/broker/clients/fee-proof", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo subir el comprobante");

      setSuccess(true);
      setTimeout(() => {
        onSuccess();
        resetAndClose();
      }, 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <div className="bg-[#0A182D] border border-gray-800 rounded-2xl max-w-md w-full">
        <div className="p-6 flex items-center justify-between border-b border-gray-800">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-cyan-500/10 border border-cyan-500/30 rounded-xl flex items-center justify-center text-cyan-400 shrink-0">
              <CreditCard size={18} />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">Subir Comprobante de Pago</h2>
              <p className="text-xs text-gray-400 mt-0.5">{client.name} · Fee de $10 a E360</p>
            </div>
          </div>
          <button onClick={resetAndClose} className="p-2 hover:bg-gray-800 rounded-lg transition-colors">
            <X size={18} className="text-gray-400" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {success ? (
            <div className="py-8 text-center space-y-2">
              <CheckCircle2 size={36} className="text-emerald-400 mx-auto" />
              <p className="text-sm font-bold text-white">Comprobante recibido</p>
              <p className="text-xs text-gray-400">Nuestro equipo lo confirmará pronto.</p>
            </div>
          ) : (
            <>
              <p className="text-xs text-gray-400">
                Sube la captura o el PDF del pago del fee de $10 que le corresponde a E360 por esta ronda de seguimiento mensual.
              </p>

              <label className="flex flex-col items-center justify-center gap-2 border-2 border-dashed border-gray-700 hover:border-cyan-500/40 rounded-xl p-6 cursor-pointer transition-colors">
                <Upload size={20} className="text-gray-500" />
                <span className="text-xs text-gray-400 text-center">
                  {file ? file.name : "Haz clic para elegir un archivo (JPG, PNG, WEBP o PDF, máx. 4MB)"}
                </span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  className="hidden"
                  onChange={(e) => {
                    handleFileChange(e.target.files?.[0] || null);
                    // Soltar el input para que elegir de nuevo el mismo archivo (ya corregido) dispare onChange.
                    e.target.value = "";
                  }}
                />
              </label>

              {error && (
                <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-xs text-red-300">{error}</div>
              )}

              <button
                type="button"
                onClick={handleSubmit}
                disabled={!file || isSubmitting}
                className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-cyan-500 hover:bg-cyan-400 disabled:bg-gray-700 disabled:text-gray-500 text-black font-bold rounded-xl text-sm transition-colors"
              >
                {isSubmitting ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}
                {isSubmitting ? "Subiendo..." : "Enviar Comprobante"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
