"use client";

import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import { ScrollText, Phone, Megaphone, Copy, Check, AlertTriangle } from "lucide-react";
import {
  SCRIPT_SERVICES,
  ScriptServiceKey,
  ScriptSection as ScriptSectionData,
  ScriptLineType,
  buildCallScript,
  buildMarketingPack,
  sectionsToPlainText
} from "../data/broker-scripts";

type GeneratorTab = "call" | "marketing";

const LINE_STYLES: Record<ScriptLineType, { label: string; className: string }> = {
  D: { label: "DECIR", className: "bg-blue-500/10 border border-blue-500/20 text-gray-200" },
  P: { label: "PREGUNTAR", className: "bg-amber-500/10 border border-amber-500/20 text-gray-200" },
  N: { label: "NOTA", className: "bg-emerald-500/10 border border-emerald-500/20 text-gray-200" },
  W: { label: "CUIDADO", className: "bg-red-500/10 border border-red-500/20 text-gray-200" },
  T: { label: "", className: "bg-[#05101F] border border-gray-800 text-gray-300" }
};

const FIELD_CLASS =
  "w-full bg-[#05101F] border border-gray-800 rounded-xl py-2.5 px-3 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-cyan-500";

function CopyButton({ getText }: { getText: () => string }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(getText());
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Silencioso — si el navegador bloquea el portapapeles, el texto sigue
      // visible en pantalla para seleccionar a mano.
    }
  };
  return (
    <button
      type="button"
      onClick={handleCopy}
      className="shrink-0 px-2.5 py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-200 rounded-lg text-[11px] font-bold transition-colors flex items-center gap-1.5"
    >
      {copied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
      {copied ? "Copiado" : "Copiar"}
    </button>
  );
}

function OutputSections({ sections }: { sections: ScriptSectionData[] }) {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-end">
        <CopyButton getText={() => sectionsToPlainText(sections)} />
      </div>
      {sections.map((sec, i) => (
        <motion.div
          key={i}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-[#0A182D]/60 border border-gray-800 rounded-2xl p-5 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-3">
            <h4 className="text-sm font-bold text-white">{sec.title}</h4>
            <CopyButton getText={() => sec.lines.map((l) => l.text).join("\n")} />
          </div>
          <div className="space-y-2">
            {sec.lines.map((line, j) => {
              const style = LINE_STYLES[line.type];
              return (
                <div key={j} className={`px-3 py-2 rounded-xl text-xs leading-relaxed whitespace-pre-wrap break-words ${style.className}`}>
                  {style.label && <span className="text-[10px] font-extrabold tracking-wider opacity-75 mr-1.5">{style.label}</span>}
                  {line.text}
                </div>
              );
            })}
          </div>
        </motion.div>
      ))}
    </div>
  );
}

export default function ScriptsSection() {
  const [tab, setTab] = useState<GeneratorTab>("call");

  // --- Guion de llamada ---
  const [callService, setCallService] = useState<ScriptServiceKey>("credito");
  const [clientName, setClientName] = useState("");
  const [brokerName, setBrokerName] = useState("");
  const [city, setCity] = useState("");
  const [businessType, setBusinessType] = useState("");
  const [timeInBusiness, setTimeInBusiness] = useState<"" | "n" | "a" | "b" | "c" | "d">("");
  const [amountSought, setAmountSought] = useState<"" | "1" | "2" | "3" | "4">("");
  const [useOfFunds, setUseOfFunds] = useState("");
  const [creditRange, setCreditRange] = useState<"" | "1" | "2" | "3" | "4">("");
  const [monthlyIncome, setMonthlyIncome] = useState<"" | "1" | "2" | "3">("");
  const [callOutput, setCallOutput] = useState<ScriptSectionData[] | null>(null);

  // --- Marketing y funnels ---
  const [mktService, setMktService] = useState<ScriptServiceKey>("credito");
  const [mktBrokerName, setMktBrokerName] = useState("");
  const [idealClientPreset, setIdealClientPreset] = useState(SCRIPT_SERVICES.credito.who[0]);
  const [idealClientCustom, setIdealClientCustom] = useState("");
  const [mktCity, setMktCity] = useState("");
  const [painOverride, setPainOverride] = useState("");
  const [mktOutput, setMktOutput] = useState<ScriptSectionData[] | null>(null);

  const whoOptions = useMemo(() => SCRIPT_SERVICES[mktService].who, [mktService]);
  // Al cambiar de servicio se resetea el preset en el propio onChange (no en
  // un efecto) — el "cliente ideal" de un servicio no tiene sentido para
  // otro, así que debe ir siempre ligado al cambio de servicio.
  const handleMktServiceChange = (key: ScriptServiceKey) => {
    setMktService(key);
    setIdealClientPreset(SCRIPT_SERVICES[key].who[0] || "");
  };

  const handleGenerateCall = () => {
    setCallOutput(
      buildCallScript({
        serviceKey: callService,
        clientName,
        brokerName,
        city,
        businessType,
        timeInBusiness,
        amountSought,
        useOfFunds,
        creditRange,
        monthlyIncome
      })
    );
  };

  const handleGenerateMarketing = () => {
    setMktOutput(
      buildMarketingPack({
        serviceKey: mktService,
        brokerName: mktBrokerName,
        idealClient: idealClientCustom.trim() || idealClientPreset,
        city: mktCity,
        painOverride
      })
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <div className="w-12 h-12 bg-cyan-500/10 rounded-xl flex items-center justify-center text-cyan-400 border border-cyan-500/20 shrink-0">
          <ScrollText size={22} />
        </div>
        <div>
          <h2 className="text-xl font-extrabold text-white">Generador de Guiones</h2>
          <p className="text-xs text-gray-400">Guiones de llamada y de marketing, según tu servicio y tu cliente ideal.</p>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setTab("call")}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-2 ${
            tab === "call" ? "bg-cyan-500 text-black" : "bg-[#0A182D] text-gray-400 hover:text-white border border-gray-800"
          }`}
        >
          <Phone size={14} />
          <span>Guion de llamada</span>
        </button>
        <button
          type="button"
          onClick={() => setTab("marketing")}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-2 ${
            tab === "marketing" ? "bg-cyan-500 text-black" : "bg-[#0A182D] text-gray-400 hover:text-white border border-gray-800"
          }`}
        >
          <Megaphone size={14} />
          <span>Marketing y funnels</span>
        </button>
      </div>

      {tab === "call" && (
        <div className="space-y-5">
          <div className="bg-[#0A182D]/60 border border-gray-800 rounded-2xl p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] uppercase font-bold text-gray-400 mb-1">Servicio *</label>
                <select value={callService} onChange={(e) => setCallService(e.target.value as ScriptServiceKey)} className={FIELD_CLASS}>
                  {Object.entries(SCRIPT_SERVICES).map(([key, def]) => (
                    <option key={key} value={key}>{def.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] uppercase font-bold text-gray-400 mb-1">Nombre del cliente</label>
                <input value={clientName} onChange={(e) => setClientName(e.target.value)} maxLength={60} className={FIELD_CLASS} />
              </div>
              <div>
                <label className="block text-[10px] uppercase font-bold text-gray-400 mb-1">Tu nombre (broker)</label>
                <input value={brokerName} onChange={(e) => setBrokerName(e.target.value)} maxLength={60} className={FIELD_CLASS} />
              </div>
              <div>
                <label className="block text-[10px] uppercase font-bold text-gray-400 mb-1">Ciudad / estado del cliente</label>
                <input value={city} onChange={(e) => setCity(e.target.value)} maxLength={60} placeholder="Newark, NJ" className={FIELD_CLASS} />
              </div>
              <div>
                <label className="block text-[10px] uppercase font-bold text-gray-400 mb-1">Tipo de negocio (si tiene)</label>
                <input value={businessType} onChange={(e) => setBusinessType(e.target.value)} maxLength={80} placeholder="salón de belleza, restaurante, construcción…" className={FIELD_CLASS} />
              </div>
              <div>
                <label className="block text-[10px] uppercase font-bold text-gray-400 mb-1">Tiempo en el negocio</label>
                <select value={timeInBusiness} onChange={(e) => setTimeInBusiness(e.target.value as typeof timeInBusiness)} className={FIELD_CLASS}>
                  <option value="">No sé / no aplica</option>
                  <option value="n">Aún no tiene negocio</option>
                  <option value="a">Menos de 6 meses</option>
                  <option value="b">6 a 12 meses</option>
                  <option value="c">1 a 2 años</option>
                  <option value="d">Más de 2 años</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] uppercase font-bold text-gray-400 mb-1">Monto que busca</label>
                <select value={amountSought} onChange={(e) => setAmountSought(e.target.value as typeof amountSought)} className={FIELD_CLASS}>
                  <option value="">No sé / no dijo</option>
                  <option value="1">Menos de $10,000</option>
                  <option value="2">$10,000 a $50,000</option>
                  <option value="3">$50,000 a $150,000</option>
                  <option value="4">Más de $150,000</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] uppercase font-bold text-gray-400 mb-1">Para qué lo usaría</label>
                <select value={useOfFunds} onChange={(e) => setUseOfFunds(e.target.value)} className={FIELD_CLASS}>
                  <option value="">No sé / no dijo</option>
                  <option>capital de trabajo</option>
                  <option>comprar equipo</option>
                  <option>inventario</option>
                  <option>expandir o abrir un local</option>
                  <option>comprar una propiedad</option>
                  <option>remodelar una propiedad</option>
                  <option>consolidar deudas</option>
                  <option>una emergencia o gasto importante</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] uppercase font-bold text-gray-400 mb-1">Crédito aproximado</label>
                <select value={creditRange} onChange={(e) => setCreditRange(e.target.value as typeof creditRange)} className={FIELD_CLASS}>
                  <option value="">No sabe</option>
                  <option value="1">Menos de 580</option>
                  <option value="2">580 a 639</option>
                  <option value="3">640 a 699</option>
                  <option value="4">700 o más</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] uppercase font-bold text-gray-400 mb-1">Ingreso o ventas mensuales</label>
                <select value={monthlyIncome} onChange={(e) => setMonthlyIncome(e.target.value as typeof monthlyIncome)} className={FIELD_CLASS}>
                  <option value="">No quiso decir</option>
                  <option value="1">Menos de $5,000</option>
                  <option value="2">$5,000 a $15,000</option>
                  <option value="3">Más de $15,000</option>
                </select>
              </div>
            </div>
            <p className="text-[11px] text-gray-500">Llena solo lo que el cliente ya te dijo. Lo que falte se convierte en preguntas para la llamada.</p>
            <button
              type="button"
              onClick={handleGenerateCall}
              className="px-5 py-2.5 bg-cyan-500 hover:bg-cyan-400 text-black rounded-xl text-xs font-extrabold transition-colors"
            >
              Generar guion
            </button>
          </div>

          {callOutput && <OutputSections sections={callOutput} />}
        </div>
      )}

      {tab === "marketing" && (
        <div className="space-y-5">
          <div className="bg-[#0A182D]/60 border border-gray-800 rounded-2xl p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] uppercase font-bold text-gray-400 mb-1">Servicio *</label>
                <select value={mktService} onChange={(e) => handleMktServiceChange(e.target.value as ScriptServiceKey)} className={FIELD_CLASS}>
                  {Object.entries(SCRIPT_SERVICES).map(([key, def]) => (
                    <option key={key} value={key}>{def.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] uppercase font-bold text-gray-400 mb-1">Tu nombre o marca</label>
                <input value={mktBrokerName} onChange={(e) => setMktBrokerName(e.target.value)} maxLength={60} className={FIELD_CLASS} />
              </div>
              <div>
                <label className="block text-[10px] uppercase font-bold text-gray-400 mb-1">Tu cliente ideal</label>
                <select value={idealClientPreset} onChange={(e) => setIdealClientPreset(e.target.value)} className={FIELD_CLASS}>
                  {whoOptions.map((w) => (
                    <option key={w} value={w}>{w}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] uppercase font-bold text-gray-400 mb-1">Ciudad / zona (opcional)</label>
                <input value={mktCity} onChange={(e) => setMktCity(e.target.value)} maxLength={60} placeholder="Newark, NJ" className={FIELD_CLASS} />
              </div>
            </div>
            <div>
              <label className="block text-[10px] uppercase font-bold text-gray-400 mb-1">O escribe tu cliente ideal con tus palabras (opcional)</label>
              <input value={idealClientCustom} onChange={(e) => setIdealClientCustom(e.target.value)} maxLength={120} placeholder="ej. dueñas de salones de belleza que necesitan capital" className={FIELD_CLASS} />
            </div>
            <div>
              <label className="block text-[10px] uppercase font-bold text-gray-400 mb-1">Su problema, en sus palabras (opcional)</label>
              <textarea
                value={painOverride}
                onChange={(e) => setPainOverride(e.target.value)}
                maxLength={200}
                rows={2}
                placeholder="Si lo dejas vacío usamos el problema típico del servicio."
                className={FIELD_CLASS + " resize-none"}
              />
            </div>
            <button
              type="button"
              onClick={handleGenerateMarketing}
              className="px-5 py-2.5 bg-cyan-500 hover:bg-cyan-400 text-black rounded-xl text-xs font-extrabold transition-colors"
            >
              Generar paquete de marketing
            </button>
          </div>

          {mktOutput && <OutputSections sections={mktOutput} />}
        </div>
      )}

      <div className="bg-red-500/10 border border-red-500/20 rounded-2xl p-4 flex items-start gap-3">
        <AlertTriangle size={16} className="text-red-400 shrink-0 mt-0.5" />
        <p className="text-xs text-red-200/90 leading-relaxed">
          <strong>Recuerda:</strong> no prometas aprobaciones, montos, tasas, ingresos ni aumentos de puntaje. Los anuncios de crédito y
          financiamiento en Meta requieren la categoría especial de anuncios. Los resultados dependen de cada caso y de cada prestamista.
        </p>
      </div>
    </div>
  );
}
