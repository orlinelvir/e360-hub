"use client";

import { useState } from "react";
import { BadgeCheck, Check, Copy } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { isValidBrokerId } from "@/lib/broker-id";

// Popup de una sola vez: "Tu ID de Broker E360". Sale cuando el broker acaba de
// crear su cuenta, y la primera vez que entra un broker con cuenta anterior al
// sistema (su código se le asigna solo al entrar). Al darle "Entendido" se guarda
// brokerIdSeenAt y no vuelve a salir; el código siempre queda en Mi Perfil.
export default function BrokerIdWelcomeModal() {
  const { profile, markBrokerIdSeen } = useAuth();
  const [copied, setCopied] = useState(false);

  if (!isValidBrokerId(profile?.brokerId)) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(profile.brokerId!);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* sin permiso de portapapeles: el código sigue visible para copiarlo a mano */
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <div className="w-full max-w-md bg-[#0A182D] border border-cyan-500/30 rounded-3xl shadow-2xl p-8 text-center space-y-5">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400">
          <BadgeCheck size={28} />
        </div>
        <div className="space-y-1">
          <h2 className="text-xl font-extrabold text-white">Tu ID de Broker E360</h2>
          <p className="text-xs text-gray-400 leading-relaxed">
            Es tu identificación única en E360. Úsala cuando hables con soporte o con tu equipo para que podamos identificarte más rápido.
          </p>
        </div>

        <button
          type="button"
          onClick={copy}
          className="w-full flex items-center justify-center gap-3 px-5 py-4 bg-[#05101F] border border-cyan-500/40 hover:border-cyan-400 rounded-2xl transition-colors cursor-pointer"
          title="Copiar ID"
        >
          <span className="text-2xl font-black font-mono tracking-wider text-cyan-300">{profile.brokerId}</span>
          {copied ? <Check size={18} className="text-green-400" /> : <Copy size={18} className="text-gray-500" />}
        </button>
        <p className="text-[11px] text-gray-500">{copied ? "¡Copiado!" : "Toca el código para copiarlo."} Siempre lo encuentras en Mi Perfil.</p>

        <button
          type="button"
          onClick={markBrokerIdSeen}
          className="w-full px-5 py-3 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-black font-black uppercase tracking-wider text-xs rounded-xl shadow-[0_0_20px_rgba(0,224,240,0.3)] transition-all cursor-pointer"
        >
          Entendido
        </button>
      </div>
    </div>
  );
}
