"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { confirmPasswordReset, verifyPasswordResetCode } from "firebase/auth";
import { CheckCircle2, Eye, EyeOff, Loader2, Lock, ShieldAlert } from "lucide-react";
import { auth } from "@/lib/firebase";

type Stage = "checking" | "invalid" | "ready" | "success";

const MIN_PASSWORD_LENGTH = 8;

// "juan.perez@gmail.com" -> "j***@gmail.com": confirma la cuenta sin exponerla entera.
function maskEmail(email: string): string {
  const [user, domain] = email.split("@");
  if (!user || !domain) return email;
  return `${user.charAt(0)}***@${domain}`;
}

export default function ResetPasswordClient({ oobCode }: { oobCode: string }) {
  const [stage, setStage] = useState<Stage>(oobCode ? "checking" : "invalid");
  const [accountEmail, setAccountEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  // Canjea el código al cargar: confirma que sigue vigente y de qué cuenta es.
  useEffect(() => {
    if (!oobCode) return;
    let cancelled = false;
    verifyPasswordResetCode(auth, oobCode)
      .then((email) => {
        if (cancelled) return;
        setAccountEmail(email);
        setStage("ready");
      })
      .catch(() => {
        if (!cancelled) setStage("invalid");
      });
    return () => {
      cancelled = true;
    };
  }, [oobCode]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`);
      return;
    }
    if (password !== confirm) {
      setError("Las contraseñas no coinciden.");
      return;
    }

    setIsSaving(true);
    try {
      await confirmPasswordReset(auth, oobCode, password);
      setStage("success");
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === "auth/weak-password") {
        setError("Esa contraseña es demasiado débil. Usa al menos 8 caracteres, combinando letras y números.");
      } else if (code === "auth/expired-action-code" || code === "auth/invalid-action-code") {
        setStage("invalid");
      } else {
        console.error("Error al restablecer la contraseña:", err);
        setError("No pudimos guardar tu contraseña. Intenta de nuevo en un momento.");
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#030812] text-white flex items-center justify-center p-6">
      <div className="w-full max-w-md bg-[#0A182D]/70 backdrop-blur-xl border border-gray-800/80 rounded-3xl p-8 shadow-2xl relative overflow-hidden">
        <div className="absolute top-0 left-0 w-full h-[3px] bg-gradient-to-r from-cyan-500 via-blue-500 to-cyan-500" />

        <div className="flex flex-col items-center mb-7">
          <div className="relative h-12 w-44 mb-5">
            <Image src="/logo.png" alt="E360 Logo" fill priority className="object-contain" />
          </div>
        </div>

        {stage === "checking" && (
          <div className="flex flex-col items-center gap-3 py-8 text-sm text-gray-400">
            <Loader2 className="animate-spin text-cyan-400" size={28} />
            Verificando tu enlace…
          </div>
        )}

        {stage === "invalid" && (
          <div className="text-center space-y-4">
            <div className="mx-auto w-14 h-14 rounded-full bg-amber-500/10 text-amber-400 flex items-center justify-center">
              <ShieldAlert size={28} />
            </div>
            <h1 className="text-xl font-bold tracking-tight">Este enlace ya no es válido</h1>
            <p className="text-xs text-gray-400 leading-relaxed">
              Los enlaces para restablecer la contraseña son de un solo uso y expiran en 1 hora. Ya se usó, expiró o está
              incompleto. Pide uno nuevo desde la pantalla de acceso con «¿Olvidaste tu contraseña?».
            </p>
            <Link
              href="/hub/broker-onboarding"
              className="inline-block w-full bg-gradient-to-r from-cyan-400 via-cyan-500 to-blue-600 text-black py-3.5 rounded-xl font-bold text-xs tracking-wide uppercase hover:opacity-90 transition-opacity"
            >
              Ir al acceso
            </Link>
          </div>
        )}

        {stage === "ready" && (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="text-center mb-2">
              <h1 className="text-xl font-bold tracking-tight">Crea tu nueva contraseña</h1>
              <p className="text-xs text-gray-400 mt-2 leading-relaxed">
                Cuenta: <strong className="text-gray-200">{maskEmail(accountEmail)}</strong>
              </p>
            </div>

            <div>
              <label htmlFor="new-password" className="block text-[10px] font-semibold text-gray-400 uppercase tracking-widest mb-1.5">
                Nueva contraseña
              </label>
              <div className="relative">
                <Lock size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500" />
                <input
                  id="new-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={`Mínimo ${MIN_PASSWORD_LENGTH} caracteres`}
                  className="w-full bg-[#05101F] border border-gray-800 rounded-xl py-3 pl-10 pr-11 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-cyan-500 transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-300"
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="confirm-password" className="block text-[10px] font-semibold text-gray-400 uppercase tracking-widest mb-1.5">
                Confirma la contraseña
              </label>
              <div className="relative">
                <Lock size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500" />
                <input
                  id="confirm-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder="Repite la contraseña"
                  className="w-full bg-[#05101F] border border-gray-800 rounded-xl py-3 pl-10 pr-4 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-cyan-500 transition-colors"
                />
              </div>
            </div>

            {error && (
              <p className="text-[11px] font-semibold text-red-400 bg-red-950/40 p-2.5 rounded-xl border border-red-500/20">
                ⚠️ {error}
              </p>
            )}

            <button
              type="submit"
              disabled={isSaving}
              className="w-full bg-gradient-to-r from-cyan-400 via-cyan-500 to-blue-600 text-black py-3.5 rounded-xl font-bold text-xs tracking-wide uppercase hover:opacity-90 transition-opacity disabled:opacity-60 flex items-center justify-center gap-2"
            >
              {isSaving ? <Loader2 size={14} className="animate-spin" /> : <Lock size={14} />}
              {isSaving ? "Guardando…" : "Guardar contraseña"}
            </button>
          </form>
        )}

        {stage === "success" && (
          <div className="text-center space-y-4">
            <div className="mx-auto w-14 h-14 rounded-full bg-emerald-500/10 text-emerald-400 flex items-center justify-center">
              <CheckCircle2 size={28} />
            </div>
            <h1 className="text-xl font-bold tracking-tight">¡Contraseña actualizada!</h1>
            <p className="text-xs text-gray-400 leading-relaxed">
              Ya puedes entrar al Hub con tu correo y tu nueva contraseña.
            </p>
            <Link
              href="/hub/broker-onboarding"
              className="inline-block w-full bg-gradient-to-r from-cyan-400 via-cyan-500 to-blue-600 text-black py-3.5 rounded-xl font-bold text-xs tracking-wide uppercase hover:opacity-90 transition-opacity"
            >
              Ir a iniciar sesión
            </Link>
          </div>
        )}

        <p className="mt-8 text-center text-[10px] text-gray-500 uppercase tracking-widest font-mono">
          E360 Hub · Acceso Exclusivo de Brokers
        </p>
      </div>
    </main>
  );
}
