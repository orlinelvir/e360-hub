"use client";

import { useEffect, useRef, useState } from "react";
import { X, UserPlus, Loader2, Upload, ExternalLink, AlertTriangle } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { resolvePipelineCluster } from "@/lib/service-routing";
import { servicesData } from "@/app/hub/broker-onboarding/data/services";
import { validateFileType } from "@/lib/file-types";

// Mismo límite que applicationFile/workScopeFile en app/api/services/submit/route.ts.
const MAX_FILE_SIZE_BYTES = 2 * 1024 * 1024;

interface AdmisionFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  serviceId: string;
  serviceTitle: string;
  serviceCategory: string;
  // Enlace oficial ya resuelto por el padre (con overrides del admin
  // aplicados, si los hay). Si no se pasa, cae al catálogo estático.
  formLink?: string;
  onSuccess: () => void;
}

export default function AdmisionFormModal({
  isOpen,
  onClose,
  serviceId,
  serviceTitle,
  formLink,
  onSuccess
}: AdmisionFormModalProps) {
  const { user } = useAuth();
  const [formData, setFormData] = useState({
    firstName: "",
    lastName: "",
    email: "",
    phone: "",
    amount: "",
    notes: ""
  });
  const [applicationFile, setApplicationFile] = useState<File | null>(null);
  const [officialFormConfirmed, setOfficialFormConfirmed] = useState(false);
  const [isHardMoney, setIsHardMoney] = useState(false);
  const [workScopeFile, setWorkScopeFile] = useState<File | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  // El formulario es largo y vive dentro de un contenedor con scroll: sin esto,
  // un aviso de archivo inválido puede quedar fuera de pantalla y parece que el
  // clic no hizo nada.
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [error]);
  const [warning, setWarning] = useState("");
  const [success, setSuccess] = useState(false);

  if (!isOpen) return null;

  // Requisito de verificación de aplicaciones de Financiamiento: sin uno de estos
  // 2 pasos (formulario oficial de E360 confirmado, o PDF de la subcuenta propia del
  // broker adjunto) no hay ninguna prueba de que el cliente realmente llenó una
  // solicitud, así que se bloquea el envío hasta que se cumpla al menos uno.
  const cluster = resolvePipelineCluster(serviceId, serviceTitle);
  const isFinancingService = cluster === "fondeo_rapido" || cluster === "real_estate";
  const isMortgageService = serviceId === "mortgage-loan";
  const officialFormLink = formLink || servicesData.find((s) => s.id === serviceId)?.formLink;
  const financingGateSatisfied = !isFinancingService || officialFormConfirmed || Boolean(applicationFile);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setWarning("");

    if (!financingGateSatisfied) {
      setError("Confirma que el cliente llenó el formulario oficial de E360, o adjunta el PDF de la solicitud de tu subcuenta. Sin uno de los dos, la aplicación no puede completarse.");
      return;
    }

    setIsSubmitting(true);

    try {
      if (!user) {
        throw new Error("No hay sesión activa");
      }

      const token = await user.getIdToken();

      const body = new FormData();
      body.append("firstName", formData.firstName);
      body.append("lastName", formData.lastName);
      body.append("email", formData.email);
      body.append("phone", formData.phone);
      body.append("notes", formData.notes);
      body.append("amount", String(formData.amount ? parseFloat(formData.amount) : 0));
      body.append("serviceId", serviceId);
      body.append("service", serviceTitle);
      body.append("officialFormConfirmed", String(officialFormConfirmed));
      if (applicationFile) {
        body.append("applicationFile", applicationFile);
      }
      if (isMortgageService) {
        body.append("isHardMoney", String(isHardMoney));
        if (workScopeFile) {
          body.append("workScopeFile", workScopeFile);
        }
      }

      const response = await fetch("/api/services/submit", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${token}`
        },
        body
      });

      if (!response.ok) {
        // Un 413 "Request Entity Too Large" (archivo demasiado grande) lo
        // devuelve la plataforma como texto plano, no JSON — intentar
        // parsearlo igual tumbaba el modal con un error crudo e ilegible.
        let message = "Error al procesar la solicitud";
        try {
          const data = await response.json();
          message = data.error || message;
        } catch {
          message = response.status === 413
            ? "El archivo que adjuntaste es demasiado grande. Usa uno de máximo 2MB (puedes tomarle una foto a menor resolución o exportarlo de nuevo comprimido)."
            : message;
        }
        throw new Error(message);
      }

      const data = await response.json();
      if (data.warning) {
        setWarning(data.warning);
      }
      setSuccess(true);
      setTimeout(() => {
        onSuccess();
        onClose();
        setFormData({
          firstName: "",
          lastName: "",
          email: "",
          phone: "",
          amount: "",
          notes: ""
        });
        setApplicationFile(null);
        setOfficialFormConfirmed(false);
        setIsHardMoney(false);
        setWorkScopeFile(null);
        setSuccess(false);
        setWarning("");
      }, data.warning ? 5000 : 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <div className="bg-[#0A182D] border border-gray-800 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto">
        <div className="sticky top-0 bg-[#0A182D] border-b border-gray-800 p-6 flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold text-white">Admitir Cliente</h2>
            <p className="text-sm text-gray-400 mt-1">{serviceTitle}</p>
          </div>
          <button
            onClick={onClose}
            className="p-2 hover:bg-gray-800 rounded-lg transition-colors"
          >
            <X size={20} className="text-gray-400" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-300 mb-2">
                Nombre *
              </label>
              <input
                type="text"
                name="firstName"
                value={formData.firstName}
                onChange={handleChange}
                required
                className="w-full px-4 py-2 bg-[#05101F] border border-gray-700 rounded-lg text-white placeholder-gray-500 focus:border-cyan-500 focus:outline-none"
                placeholder="Juan"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-300 mb-2">
                Apellido
              </label>
              <input
                type="text"
                name="lastName"
                value={formData.lastName}
                onChange={handleChange}
                className="w-full px-4 py-2 bg-[#05101F] border border-gray-700 rounded-lg text-white placeholder-gray-500 focus:border-cyan-500 focus:outline-none"
                placeholder="Pérez"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-300 mb-2">
              Email *
            </label>
            <input
              type="email"
              name="email"
              value={formData.email}
              onChange={handleChange}
              required
              className="w-full px-4 py-2 bg-[#05101F] border border-gray-700 rounded-lg text-white placeholder-gray-500 focus:border-cyan-500 focus:outline-none"
              placeholder="juan@ejemplo.com"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-300 mb-2">
              Teléfono
            </label>
            <input
              type="tel"
              name="phone"
              value={formData.phone}
              onChange={handleChange}
              className="w-full px-4 py-2 bg-[#05101F] border border-gray-700 rounded-lg text-white placeholder-gray-500 focus:border-cyan-500 focus:outline-none"
              placeholder="+1 (555) 123-4567"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-300 mb-2">
              {serviceId === "adios-deudas" ? "Monto Total de Deuda (USD)" : "Monto Solicitado (USD)"}
            </label>
            <input
              type="number"
              name="amount"
              value={formData.amount}
              onChange={handleChange}
              className="w-full px-4 py-2 bg-[#05101F] border border-gray-700 rounded-lg text-white placeholder-gray-500 focus:border-cyan-500 focus:outline-none"
              placeholder={serviceId === "adios-deudas" ? "20000" : "50000"}
              min="0"
              step="1000"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-300 mb-2">
              Notas Adicionales
            </label>
            <textarea
              name="notes"
              value={formData.notes}
              onChange={handleChange}
              rows={3}
              className="w-full px-4 py-2 bg-[#05101F] border border-gray-700 rounded-lg text-white placeholder-gray-500 focus:border-cyan-500 focus:outline-none resize-none"
              placeholder="Información adicional sobre el cliente o caso..."
            />
          </div>

          {isFinancingService && (
            <div className="p-4 bg-[#05101F] border border-amber-500/20 rounded-lg space-y-4">
              <p className="text-sm font-medium text-gray-200">
                Verificación de la solicitud <span className="text-amber-400">*</span>
              </p>
              <p className="text-[11px] text-gray-500 -mt-2">
                Es obligatorio completar una de las 2 opciones. Sin esto, la aplicación no puede completarse.
              </p>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-gray-300">Opción 1: Formulario oficial de E360</p>
                {officialFormLink && (
                  <a
                    href={officialFormLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between px-4 py-2.5 bg-[#0A182D] border border-gray-800 rounded-lg text-xs text-cyan-400 hover:border-cyan-500/50 transition-colors"
                  >
                    <span>Abrir Formulario Oficial de E360</span>
                    <ExternalLink size={14} className="shrink-0" />
                  </a>
                )}
                <label className="flex items-start gap-3 p-3 bg-[#0A182D] border border-gray-800 rounded-lg cursor-pointer">
                  <input
                    type="checkbox"
                    checked={officialFormConfirmed}
                    onChange={(e) => setOfficialFormConfirmed(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span className="text-xs text-gray-300">El cliente ya llenó el formulario oficial de E360 (enlace de arriba).</span>
                </label>
              </div>

              <div className="flex items-center gap-2 text-[11px] text-gray-500">
                <div className="h-px flex-1 bg-gray-800" />
                <span>O</span>
                <div className="h-px flex-1 bg-gray-800" />
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-gray-300">Opción 2: PDF de tu propia subcuenta</p>
                <label className="flex items-center gap-3 px-4 py-3 bg-[#0A182D] border border-dashed border-gray-700 rounded-lg cursor-pointer hover:border-cyan-500 transition-colors">
                  <Upload size={18} className="text-gray-500 shrink-0" />
                  <span className="text-xs text-gray-400 truncate">
                    {applicationFile ? applicationFile.name : "Sube el PDF de la solicitud enviada desde tu subcuenta (máx. 2MB)"}
                  </span>
                  <input
                    type="file"
                    accept="application/pdf"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0] || null;
                      const typeError = file ? validateFileType(file, "pdf") : null;
                      if (typeError) {
                        setError(typeError);
                        e.target.value = "";
                        return;
                      }
                      if (file && file.size > MAX_FILE_SIZE_BYTES) {
                        setError(`"${file.name}" pesa demasiado — usa un PDF de máximo 2MB.`);
                        e.target.value = "";
                        return;
                      }
                      setError("");
                      setApplicationFile(file);
                    }}
                  />
                </label>
                <p className="text-[11px] text-gray-500">
                  El PDF del formulario que el cliente llenó en tu propia subcuenta (con tu logo).
                </p>
              </div>

              {!financingGateSatisfied && (
                <div className="flex items-start gap-2 p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg">
                  <AlertTriangle size={14} className="text-amber-400 shrink-0 mt-0.5" />
                  <p className="text-[11px] text-amber-300">
                    Selecciona la opción 1 o la opción 2 para poder admitir a este cliente.
                  </p>
                </div>
              )}
            </div>
          )}

          {isMortgageService && (
            <div className="p-4 bg-[#05101F] border border-gray-800 rounded-lg space-y-3">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isHardMoney}
                  onChange={(e) => setIsHardMoney(e.target.checked)}
                  className="mt-0.5"
                />
                <span className="text-sm font-medium text-gray-200">¿Es un préstamo Hard Money / Dinero Duro?</span>
              </label>

              {isHardMoney && (
                <div className="space-y-2 pl-7">
                  <p className="text-[11px] text-gray-500">
                    Adjunta el work scope (desglose o cotización del negocio) y se lo enviamos de una vez a info@emprende360.biz — así no se te olvida.
                  </p>
                  <label className="flex items-center gap-3 px-4 py-3 bg-[#0A182D] border border-dashed border-gray-700 rounded-lg cursor-pointer hover:border-cyan-500 transition-colors">
                    <Upload size={18} className="text-gray-500 shrink-0" />
                    <span className="text-xs text-gray-400 truncate">
                      {workScopeFile ? workScopeFile.name : "Sube el work scope (PDF o imagen, máx. 2MB)"}
                    </span>
                    <input
                      type="file"
                      accept="application/pdf,image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0] || null;
                        const typeError = file ? validateFileType(file, "image_or_pdf") : null;
                        if (typeError) {
                          setError(typeError);
                          e.target.value = "";
                          return;
                        }
                        if (file && file.size > MAX_FILE_SIZE_BYTES) {
                          setError(`"${file.name}" pesa demasiado — usa un archivo de máximo 2MB.`);
                          e.target.value = "";
                          return;
                        }
                        setError("");
                        setWorkScopeFile(file);
                      }}
                    />
                  </label>
                  {!workScopeFile && (
                    <p className="text-[11px] text-amber-400">
                      Si todavía no lo tienes, puedes admitir al cliente igual — solo recuerda enviarlo tú mismo a info@emprende360.biz en cuanto lo tengas.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {error && (
            <div ref={errorRef} className="p-4 bg-red-500/10 border border-red-500/30 rounded-lg">
              <p className="text-sm text-red-400">{error}</p>
            </div>
          )}

          {success && !warning && (
            <div className="p-4 bg-green-500/10 border border-green-500/30 rounded-lg">
              <p className="text-sm text-green-400">
                ✓ Cliente admitido y sincronizado con el CRM exitosamente.
              </p>
            </div>
          )}

          {success && warning && (
            <div className="p-4 bg-amber-500/10 border border-amber-500/30 rounded-lg">
              <p className="text-sm text-amber-400">⚠️ {warning}</p>
            </div>
          )}

          <div className="flex gap-3 pt-4">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="flex-1 px-6 py-3 bg-gray-800 hover:bg-gray-700 text-white rounded-lg font-medium transition-colors disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !financingGateSatisfied}
              className="flex-1 px-6 py-3 bg-cyan-500 hover:bg-cyan-600 text-white rounded-lg font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              {isSubmitting ? (
                <>
                  <Loader2 size={18} className="animate-spin" />
                  Procesando...
                </>
              ) : (
                <>
                  <UserPlus size={18} />
                  Admitir Cliente
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
