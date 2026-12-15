"use client";

import { useEffect, useRef, useState } from "react";
import { X, UserPlus, Loader2, CreditCard, ExternalLink, Upload, CheckCircle2, ChevronRight, ChevronLeft, Lock, FileCheck } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { CREDIT_REPAIR_PAYMENT_LINK } from "@/lib/credit-repair-cloud";
import { validateFileType } from "@/lib/file-types";

interface CreditRepairIntakeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

const OFFICIAL_FORM_LINK = "https://api.leadconnectorhq.com/widget/form/hXr9MAZMR8AHID3LC5cg";

// Mismo límite que MAX_PROOF_SIZE/MAX_APPLICATION_FILE_SIZE en
// app/api/services/credit-repair-intake/route.ts.
const MAX_FILE_SIZE_BYTES = 2 * 1024 * 1024;

const CRC_PLATFORMS = ["Credit Hero Score", "IdentityIQ", "SmartCredit", "MyFreeScoreNow", "MyScoreIQ", "PrivacyGuard", "Otro"];
// MyFreeScoreNow es la única plataforma de las de arriba que soporta
// verificación con ITIN (el resto exige SSN) — si el cliente tiene ITIN no
// tiene caso ofrecerle las demás.
const ITIN_COMPATIBLE_PLATFORMS = ["MyFreeScoreNow"];

export default function CreditRepairIntakeModal({ isOpen, onClose, onSuccess }: CreditRepairIntakeModalProps) {
  const { user } = useAuth();
  const [step, setStep] = useState<1 | 2>(1);

  const [proofFile, setProofFile] = useState<File | null>(null);
  const [hasPaidConfirmed, setHasPaidConfirmed] = useState(false);

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");

  const [officialFormConfirmed, setOfficialFormConfirmed] = useState(false);
  const [applicationFile, setApplicationFile] = useState<File | null>(null);

  const [hasExistingSubscription, setHasExistingSubscription] = useState<boolean | null>(null);
  const [existingPlatform, setExistingPlatform] = useState(CRC_PLATFORMS[0]);
  const [idType, setIdType] = useState<"ssn" | "itin">("ssn");
  const [credentialEmail, setCredentialEmail] = useState("");
  const [credentialPassword, setCredentialPassword] = useState("");
  const [credentialToken, setCredentialToken] = useState("");
  const [last4Ssn, setLast4Ssn] = useState("");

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

  const resetAndClose = () => {
    setStep(1);
    setProofFile(null);
    setHasPaidConfirmed(false);
    setFirstName("");
    setLastName("");
    setEmail("");
    setPhone("");
    setNotes("");
    setOfficialFormConfirmed(false);
    setApplicationFile(null);
    setHasExistingSubscription(null);
    setExistingPlatform(CRC_PLATFORMS[0]);
    setIdType("ssn");
    setCredentialEmail("");
    setCredentialPassword("");
    setCredentialToken("");
    setLast4Ssn("");
    setError("");
    setWarning("");
    setSuccess(false);
    onClose();
  };

  const canAdvanceToStep2 = hasPaidConfirmed && Boolean(proofFile);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setWarning("");

    if (hasExistingSubscription === null) {
      setError("Indica si el cliente ya tiene una suscripción activa compatible con Credit Repair Cloud.");
      return;
    }
    if (!proofFile) {
      setError("Falta el comprobante de pago del fee.");
      return;
    }

    setIsSubmitting(true);
    try {
      if (!user) {
        throw new Error("No hay sesión activa");
      }

      const token = await user.getIdToken();

      const body = new FormData();
      body.append("firstName", firstName);
      body.append("lastName", lastName);
      body.append("email", email);
      body.append("phone", phone);
      body.append("notes", notes);
      body.append("hasExistingSubscription", String(hasExistingSubscription));
      body.append("existingPlatform", hasExistingSubscription ? existingPlatform : "");
      body.append("idType", idType);
      body.append("credentialEmail", credentialEmail);
      body.append("credentialPassword", idType === "ssn" ? credentialPassword : "");
      body.append("credentialToken", idType === "itin" ? credentialToken : "");
      body.append("last4Ssn", idType === "ssn" ? last4Ssn : "");
      body.append("proof", proofFile);
      body.append("officialFormConfirmed", String(officialFormConfirmed));
      if (applicationFile) {
        body.append("applicationFile", applicationFile);
      }

      const response = await fetch("/api/services/credit-repair-intake", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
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
            ? "Alguno de los archivos adjuntos es demasiado grande. Usa uno de máximo 2MB (puedes tomarle una foto a menor resolución o exportarlo de nuevo comprimido)."
            : message;
        }
        throw new Error(message);
      }

      const data = await response.json();

      if (data.warning) setWarning(data.warning);
      setSuccess(true);
      setTimeout(() => {
        onSuccess();
        resetAndClose();
      }, data.warning ? 5000 : 2000);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Error desconocido";
      // El comprobante se elige en el paso 1: si el servidor lo rechaza hay que
      // regresar ahí (y soltar el archivo malo), no dejar el error en el paso 2
      // donde no hay nada que cambiar.
      if (/^(el )?comprobante de pago/i.test(message)) {
        setProofFile(null);
        setStep(1);
      }
      setError(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <div className="bg-[#0A182D] border border-gray-800 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto">
        <div className="sticky top-0 bg-[#0A182D] border-b border-gray-800 p-6 flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold text-white">Admitir Cliente — Reparación de Crédito</h2>
            <p className="text-sm text-gray-400 mt-1">Paso {step} de 2 · {step === 1 ? "Pago del fee" : "Datos y acceso a historial crediticio"}</p>
          </div>
          <button onClick={resetAndClose} className="p-2 hover:bg-gray-800 rounded-lg transition-colors">
            <X size={20} className="text-gray-400" />
          </button>
        </div>

        {step === 1 && (
          <div className="p-6 space-y-5">
            <div className="p-4 bg-cyan-500/10 border border-cyan-500/30 rounded-lg space-y-3">
              <div className="flex items-center gap-2 text-cyan-300 font-semibold text-sm">
                <CreditCard size={18} />
                <span>Fee de $10 requerido antes de continuar</span>
              </div>
              <p className="text-xs text-gray-300 leading-relaxed">
                El cliente debe pagar el fee de $10 usando el enlace oficial de E360 antes de llenar el formulario.
                Este mismo fee se repite en cada ronda mensual de seguimiento.
              </p>
              <a
                href={CREDIT_REPAIR_PAYMENT_LINK}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-cyan-500 hover:bg-cyan-400 text-black font-bold rounded-lg text-xs transition-colors"
              >
                <span>Abrir Enlace de Pago ($10)</span>
                <ExternalLink size={14} />
              </a>
            </div>

            <label className="flex items-start gap-3 p-3 bg-[#05101F] border border-gray-800 rounded-lg cursor-pointer">
              <input
                type="checkbox"
                checked={hasPaidConfirmed}
                onChange={(e) => setHasPaidConfirmed(e.target.checked)}
                className="mt-0.5"
              />
              <span className="text-xs text-gray-300">El cliente ya pagó el fee de $10 usando el enlace de arriba.</span>
            </label>

            <div>
              <label className="block text-sm font-medium text-gray-300 mb-2">
                Comprobante de pago *
              </label>
              <label className="flex items-center gap-3 px-4 py-3 bg-[#05101F] border border-dashed border-gray-700 rounded-lg cursor-pointer hover:border-cyan-500 transition-colors">
                <Upload size={18} className="text-gray-500 shrink-0" />
                <span className="text-xs text-gray-400 truncate">
                  {proofFile ? proofFile.name : "Sube una captura o PDF del pago (máx. 2MB)"}
                </span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,application/pdf"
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
                    setProofFile(file);
                  }}
                />
              </label>
            </div>

            {error && (
              <div ref={errorRef} className="p-4 bg-red-500/10 border border-red-500/30 rounded-lg">
                <p className="text-sm text-red-400">{error}</p>
              </div>
            )}

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={resetAndClose}
                className="flex-1 px-6 py-3 bg-gray-800 hover:bg-gray-700 text-white rounded-lg font-medium transition-colors"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!canAdvanceToStep2}
                onClick={() => { setError(""); setStep(2); }}
                className="flex-1 px-6 py-3 bg-cyan-500 hover:bg-cyan-600 text-white rounded-lg font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                <span>Continuar al Formulario</span>
                <ChevronRight size={18} />
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <form onSubmit={handleSubmit} className="p-6 space-y-5">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-300 mb-2">Nombre *</label>
                <input
                  type="text" required value={firstName} onChange={(e) => setFirstName(e.target.value)}
                  className="w-full px-4 py-2 bg-[#05101F] border border-gray-700 rounded-lg text-white placeholder-gray-500 focus:border-cyan-500 focus:outline-none"
                  placeholder="Juan"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-300 mb-2">Apellido</label>
                <input
                  type="text" value={lastName} onChange={(e) => setLastName(e.target.value)}
                  className="w-full px-4 py-2 bg-[#05101F] border border-gray-700 rounded-lg text-white placeholder-gray-500 focus:border-cyan-500 focus:outline-none"
                  placeholder="Pérez"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-300 mb-2">Email *</label>
                <input
                  type="email" required value={email} onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-4 py-2 bg-[#05101F] border border-gray-700 rounded-lg text-white placeholder-gray-500 focus:border-cyan-500 focus:outline-none"
                  placeholder="juan@ejemplo.com"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-300 mb-2">Teléfono</label>
                <input
                  type="tel" value={phone} onChange={(e) => setPhone(e.target.value)}
                  className="w-full px-4 py-2 bg-[#05101F] border border-gray-700 rounded-lg text-white placeholder-gray-500 focus:border-cyan-500 focus:outline-none"
                  placeholder="+1 (555) 123-4567"
                />
              </div>
            </div>

            <div className="p-4 bg-[#05101F] border border-gray-800 rounded-lg space-y-3">
              <a
                href={OFFICIAL_FORM_LINK}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between px-4 py-3 bg-[#0A182D] border border-gray-800 rounded-lg text-xs text-cyan-400 hover:border-cyan-500/50 transition-colors"
              >
                <span>Abrir Formulario Oficial de E360 (GHL)</span>
                <ExternalLink size={14} className="shrink-0" />
              </a>

              <label className="flex items-start gap-3 p-3 bg-[#0A182D] border border-gray-800 rounded-lg cursor-pointer">
                <input
                  type="checkbox"
                  checked={officialFormConfirmed}
                  onChange={(e) => setOfficialFormConfirmed(e.target.checked)}
                  className="mt-0.5"
                />
                <span className="text-xs text-gray-300">El cliente ya llenó el formulario oficial de E360 (enlace de arriba).</span>
              </label>

              <label className="flex items-center gap-3 px-4 py-3 bg-[#0A182D] border border-dashed border-gray-700 rounded-lg cursor-pointer hover:border-cyan-500 transition-colors">
                <Upload size={18} className="text-gray-500 shrink-0" />
                <span className="text-xs text-gray-400 truncate">
                  {applicationFile ? applicationFile.name : "O sube el PDF firmado de tu propia subcuenta (con tu logo), máx. 2MB"}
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

              <p className="text-[11px] text-gray-500 flex items-start gap-1.5">
                <FileCheck size={13} className="shrink-0 mt-0.5" />
                <span>Ninguno de los dos es obligatorio para admitir al cliente — pero el equipo de Reparación de Crédito los va a ver como pendientes en el expediente hasta que uno de los dos quede marcado.</span>
              </p>
            </div>

            <div className="p-4 bg-[#05101F] border border-gray-800 rounded-lg space-y-3">
              <p className="text-sm font-medium text-gray-300">
                ¿El cliente ya tiene una suscripción activa compatible con la plataforma de monitoreo?
              </p>
              <p className="text-[11px] text-gray-500">Plataformas compatibles: Credit Hero Score, IdentityIQ, SmartCredit, MyFreeScoreNow, MyScoreIQ, PrivacyGuard.</p>
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setHasExistingSubscription(true)}
                  className={`flex-1 py-2.5 rounded-lg text-xs font-bold border transition-colors ${
                    hasExistingSubscription === true ? "bg-cyan-500 text-black border-cyan-400" : "bg-transparent text-gray-400 border-gray-700"
                  }`}
                >
                  Sí, ya tiene
                </button>
                <button
                  type="button"
                  onClick={() => setHasExistingSubscription(false)}
                  className={`flex-1 py-2.5 rounded-lg text-xs font-bold border transition-colors ${
                    hasExistingSubscription === false ? "bg-cyan-500 text-black border-cyan-400" : "bg-transparent text-gray-400 border-gray-700"
                  }`}
                >
                  No, hay que crearla
                </button>
              </div>

              {hasExistingSubscription === true && (
                <div>
                  <label className="block text-xs font-medium text-gray-300 mb-1.5">Plataforma</label>
                  <select
                    value={existingPlatform}
                    onChange={(e) => setExistingPlatform(e.target.value)}
                    className="w-full px-4 py-2 bg-[#0A182D] border border-gray-700 rounded-lg text-white text-sm focus:border-cyan-500 focus:outline-none"
                  >
                    {(idType === "itin" ? ITIN_COMPATIBLE_PLATFORMS : CRC_PLATFORMS).map((p) => <option key={p} value={p}>{p}</option>)}
                  </select>
                  {idType === "itin" && (
                    <p className="text-[11px] text-gray-500 mt-1.5">Con ITIN solo MyFreeScoreNow permite verificar la identidad del cliente.</p>
                  )}
                </div>
              )}
            </div>

            {hasExistingSubscription !== null && (
              <div className="p-4 bg-[#05101F] border border-amber-500/20 rounded-lg space-y-3">
                <div className="flex items-center gap-2 text-amber-300 text-xs font-semibold">
                  <Lock size={14} />
                  <span>Acceso al historial crediticio (se guarda cifrado)</span>
                </div>

                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => setIdType("ssn")}
                    className={`flex-1 py-2 rounded-lg text-xs font-bold border transition-colors ${
                      idType === "ssn" ? "bg-cyan-500 text-black border-cyan-400" : "bg-transparent text-gray-400 border-gray-700"
                    }`}
                  >
                    Tiene SSN
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIdType("itin");
                      // Solo MyFreeScoreNow soporta ITIN — si el broker ya había
                      // elegido otra plataforma arriba, forzamos la única válida.
                      setExistingPlatform("MyFreeScoreNow");
                    }}
                    className={`flex-1 py-2 rounded-lg text-xs font-bold border transition-colors ${
                      idType === "itin" ? "bg-cyan-500 text-black border-cyan-400" : "bg-transparent text-gray-400 border-gray-700"
                    }`}
                  >
                    Tiene ITIN
                  </button>
                </div>

                <div>
                  <label className="block text-xs font-medium text-gray-300 mb-1.5">
                    Correo {idType === "itin" ? "de MyFreeScoreNow" : "de la plataforma"} *
                  </label>
                  <input
                    type="email" required value={credentialEmail} onChange={(e) => setCredentialEmail(e.target.value)}
                    className="w-full px-4 py-2 bg-[#0A182D] border border-gray-700 rounded-lg text-white text-sm placeholder-gray-500 focus:border-cyan-500 focus:outline-none"
                    placeholder="correo@ejemplo.com"
                  />
                </div>

                {idType === "ssn" ? (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-gray-300 mb-1.5">Contraseña *</label>
                      <input
                        type="password" required value={credentialPassword} onChange={(e) => setCredentialPassword(e.target.value)}
                        className="w-full px-4 py-2 bg-[#0A182D] border border-gray-700 rounded-lg text-white text-sm focus:border-cyan-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-300 mb-1.5">Últimos 4 del SSN *</label>
                      <input
                        type="text" required maxLength={4} pattern="[0-9]{4}" value={last4Ssn}
                        onChange={(e) => setLast4Ssn(e.target.value.replace(/\D/g, "").slice(0, 4))}
                        className="w-full px-4 py-2 bg-[#0A182D] border border-gray-700 rounded-lg text-white text-sm focus:border-cyan-500 focus:outline-none"
                        placeholder="1234"
                      />
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-medium text-gray-300 mb-1.5">Token de MyFreeScoreNow *</label>
                    <input
                      type="text" required value={credentialToken} onChange={(e) => setCredentialToken(e.target.value)}
                      className="w-full px-4 py-2 bg-[#0A182D] border border-gray-700 rounded-lg text-white text-sm focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                )}
              </div>
            )}

            <div>
              <label className="block text-sm font-medium text-gray-300 mb-2">Notas Adicionales</label>
              <textarea
                value={notes} onChange={(e) => setNotes(e.target.value)} rows={2}
                className="w-full px-4 py-2 bg-[#05101F] border border-gray-700 rounded-lg text-white placeholder-gray-500 focus:border-cyan-500 focus:outline-none resize-none"
                placeholder="Información adicional sobre el caso..."
              />
            </div>

            {error && (
              <div ref={errorRef} className="p-4 bg-red-500/10 border border-red-500/30 rounded-lg">
                <p className="text-sm text-red-400">{error}</p>
              </div>
            )}
            {success && !warning && (
              <div className="p-4 bg-green-500/10 border border-green-500/30 rounded-lg">
                <p className="text-sm text-green-400">✓ Cliente admitido, comprobante guardado y sincronizado con el CRM.</p>
              </div>
            )}
            {success && warning && (
              <div className="p-4 bg-amber-500/10 border border-amber-500/30 rounded-lg">
                <p className="text-sm text-amber-400">⚠️ {warning}</p>
              </div>
            )}

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => { setError(""); setStep(1); }}
                disabled={isSubmitting}
                className="px-4 py-3 bg-gray-800 hover:bg-gray-700 text-white rounded-lg font-medium transition-colors disabled:opacity-50 flex items-center gap-1.5"
              >
                <ChevronLeft size={16} />
                <span>Atrás</span>
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="flex-1 px-6 py-3 bg-cyan-500 hover:bg-cyan-600 text-white rounded-lg font-medium transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 size={18} className="animate-spin" />
                    <span>Procesando...</span>
                  </>
                ) : (
                  <>
                    <UserPlus size={18} />
                    <span>Admitir Cliente</span>
                  </>
                )}
              </button>
            </div>
          </form>
        )}

        {success && (
          <div className="px-6 pb-6 flex items-center gap-2 text-emerald-400 text-xs">
            <CheckCircle2 size={14} />
            <span>Comprobante guardado para verificación de la ronda 1 del fee.</span>
          </div>
        )}
      </div>
    </div>
  );
}
