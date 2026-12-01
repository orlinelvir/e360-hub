"use client";

import { useState, useMemo, useEffect, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  ShieldCheck,
  UserPlus,
  Search,
  Mail,
  CheckCircle2,
  Loader2,
  X,
  Key,
  BellRing
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";

export interface RoleDefinition {
  id: string;
  name: string;
  description: string;
  allowedClusters: string[];
  permissions: string[];
  color: string;
}

export type ContractType = "hourly" | "salary" | "commission";

export interface TeamMember {
  uid: string;
  displayName: string;
  email: string;
  phone: string;
  role: string;
  roleDetails?: RoleDefinition;
  updatedAt?: string;
  contractType?: ContractType;
  hourlyRateUSD?: number;
  weeklyHoursExpected?: number;
  contractNotes?: string;
}

export interface CandidateUser {
  uid: string;
  displayName: string;
  email: string;
  phone: string;
  tier: string;
  role: string;
}

interface AdminRolesTabProps {
  teamMembers: TeamMember[];
  roleDefinitions: RoleDefinition[];
  allBrokers: CandidateUser[];
  loading: boolean;
  onRefresh: () => void;
}

export default function AdminRolesTab({
  teamMembers,
  roleDefinitions,
  allBrokers,
  loading,
  onRefresh,
}: AdminRolesTabProps) {
  const { user } = useAuth();
  const [search, setSearch] = useState<string>("");
  const [modalOpen, setModalOpen] = useState<boolean>(false);
  const [selectedUser, setSelectedUser] = useState<CandidateUser | null>(null);
  const [selectedRole, setSelectedRole] = useState<string>("underwriter_mca");
  const [contractType, setContractType] = useState<ContractType>("salary");
  const [hourlyRateUSD, setHourlyRateUSD] = useState<string>("");
  const [weeklyHoursExpected, setWeeklyHoursExpected] = useState<string>("");
  const [contractNotes, setContractNotes] = useState<string>("");
  const [userSearch, setUserSearch] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [successMsg, setSuccessMsg] = useState<string>("");

  // Checkbox "Notificar casos nuevos por correo" — a diferencia del resto de
  // este tab (roles), esto no viene de AdminPanelSection sino que se carga y
  // guarda aquí mismo, mismo patrón que AdminServicesTab.
  const [notifyNewCasesByEmail, setNotifyNewCasesByEmail] = useState<boolean>(false);
  const [loadingNotifySetting, setLoadingNotifySetting] = useState<boolean>(true);
  const [savingNotifySetting, setSavingNotifySetting] = useState<boolean>(false);

  const fetchNotifySetting = useCallback(async () => {
    if (!user) return;
    setLoadingNotifySetting(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch("/api/admin/notification-settings", { headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json();
      if (res.ok) setNotifyNewCasesByEmail(!!data.newCaseEmailEnabled);
    } catch (err) {
      console.error("Error cargando preferencia de notificación por correo:", err);
    } finally {
      setLoadingNotifySetting(false);
    }
  }, [user]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchNotifySetting();
    }, 0);
    return () => clearTimeout(timer);
  }, [fetchNotifySetting]);

  const handleToggleNotifySetting = async () => {
    if (!user || savingNotifySetting) return;
    const next = !notifyNewCasesByEmail;
    setSavingNotifySetting(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch("/api/admin/notification-settings", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ newCaseEmailEnabled: next })
      });
      const data = await res.json();
      if (res.ok) setNotifyNewCasesByEmail(!!data.newCaseEmailEnabled);
    } catch (err) {
      console.error("Error guardando preferencia de notificación por correo:", err);
    } finally {
      setSavingNotifySetting(false);
    }
  };

  const filteredTeam = useMemo(() => {
    if (!search.trim()) return teamMembers;
    const q = search.toLowerCase();
    return teamMembers.filter(
      (m) =>
        m.displayName.toLowerCase().includes(q) ||
        m.email.toLowerCase().includes(q) ||
        (m.roleDetails?.name || "").toLowerCase().includes(q)
    );
  }, [teamMembers, search]);

  const candidateList = useMemo(() => {
    if (!userSearch.trim()) return allBrokers.slice(0, 10);
    const q = userSearch.toLowerCase();
    return allBrokers.filter(
      (b) =>
        b.displayName.toLowerCase().includes(q) ||
        b.email.toLowerCase().includes(q)
    ).slice(0, 15);
  }, [allBrokers, userSearch]);

  const handleAssignRole = async () => {
    if (!selectedUser) {
      setErrorMsg("Selecciona un usuario de la lista.");
      return;
    }
    setSubmitting(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const res = await fetch("/api/admin/roles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetUid: selectedUser.uid,
          role: selectedRole,
          contractType,
          hourlyRateUSD: contractType === "hourly" && hourlyRateUSD ? Number(hourlyRateUSD) : null,
          weeklyHoursExpected: weeklyHoursExpected ? Number(weeklyHoursExpected) : null,
          contractNotes: contractNotes.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Error al asignar rol");

      setSuccessMsg(`Rol asignado correctamente a ${selectedUser.displayName}.`);
      setModalOpen(false);
      setSelectedUser(null);
      setContractType("salary");
      setHourlyRateUSD("");
      setWeeklyHoursExpected("");
      setContractNotes("");
      onRefresh();
      setTimeout(() => setSuccessMsg(""), 4000);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Error desconocido";
      setErrorMsg(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const getRoleBadge = (roleId: string, roleDef?: RoleDefinition) => {
    const color = roleDef?.color || "gray";
    switch (color) {
      case "purple":
        return <span className="px-2.5 py-1 bg-purple-500/20 text-purple-300 border border-purple-500/40 rounded-lg text-xs font-bold font-mono">👑 SuperAdmin</span>;
      case "blue":
        return <span className="px-2.5 py-1 bg-blue-500/20 text-blue-300 border border-blue-500/40 rounded-lg text-xs font-bold font-mono">💳 Underwriter MCA</span>;
      case "emerald":
        return <span className="px-2.5 py-1 bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 rounded-lg text-xs font-bold font-mono">🏠 Real Estate Specialist</span>;
      case "cyan":
        return <span className="px-2.5 py-1 bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 rounded-lg text-xs font-bold font-mono">🛡️ Seguros Specialist</span>;
      case "amber":
        return <span className="px-2.5 py-1 bg-amber-500/20 text-amber-300 border border-amber-500/40 rounded-lg text-xs font-bold font-mono">🏢 Taxes & Corp Specialist</span>;
      case "indigo":
        return <span className="px-2.5 py-1 bg-indigo-500/20 text-indigo-300 border border-indigo-500/40 rounded-lg text-xs font-bold font-mono">🎧 Soporte & Ops</span>;
      case "rose":
        return <span className="px-2.5 py-1 bg-rose-500/20 text-rose-300 border border-rose-500/40 rounded-lg text-xs font-bold font-mono">⚖️ Reparación de Crédito Specialist</span>;
      default:
        return <span className="px-2.5 py-1 bg-gray-800 text-gray-300 border border-gray-700 rounded-lg text-xs font-bold font-mono">{roleId}</span>;
    }
  };

  return (
    <div className="space-y-6">
      {/* Header con botón para asignar nuevo rol */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-extrabold text-white flex items-center gap-2">
            <ShieldCheck size={18} className="text-cyan-400" />
            <span>Matriz de Roles & Equipo E360</span>
          </h3>
          <p className="text-xs text-gray-400 mt-0.5">
            Control de permisos y asignación de empleados por vertical de negocio.
          </p>
        </div>

        <button
          onClick={() => {
            setModalOpen(true);
            setErrorMsg("");
            setSelectedUser(null);
            setSelectedRole("underwriter_mca");
            setContractType("salary");
            setHourlyRateUSD("");
            setWeeklyHoursExpected("");
            setContractNotes("");
          }}
          className="flex items-center justify-center gap-2 px-4 py-2.5 bg-cyan-500 hover:bg-cyan-400 text-black font-extrabold rounded-xl text-xs transition-colors shadow-[0_0_15px_rgba(0,224,240,0.2)]"
        >
          <UserPlus size={15} />
          <span>Asignar Rol a Empleado</span>
        </button>
      </div>

      {successMsg && (
        <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-2xl p-4 flex items-center gap-3">
          <CheckCircle2 size={18} className="text-emerald-400 shrink-0" />
          <p className="text-xs text-emerald-300">{successMsg}</p>
        </div>
      )}

      {/* Notificaciones por correo — bandeja compartida de soporte */}
      <div className="bg-[#0A182D]/60 border border-gray-800 rounded-2xl p-4 flex items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <BellRing size={18} className="text-cyan-400 shrink-0 mt-0.5" />
          <div>
            <p className="text-xs font-bold text-white">Notificar casos nuevos por correo</p>
            <p className="text-[11px] text-gray-400 mt-0.5">
              Cuando entra una solicitud nueva de cualquier vertical, se manda un aviso a{" "}
              <span className="text-gray-300 font-mono">soporte@emprende360.info</span>, además de la
              notificación de siempre dentro del Hub.
            </p>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={notifyNewCasesByEmail}
          disabled={loadingNotifySetting || savingNotifySetting}
          onClick={handleToggleNotifySetting}
          className={`relative shrink-0 w-11 h-6 rounded-full transition-colors disabled:opacity-50 ${
            notifyNewCasesByEmail ? "bg-cyan-500" : "bg-gray-700"
          }`}
        >
          <span
            className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${
              notifyNewCasesByEmail ? "translate-x-5" : "translate-x-0"
            }`}
          />
        </button>
      </div>

      {/* Catálogo de Roles Disponibles */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {roleDefinitions.filter((r) => r.id !== "broker").map((r) => (
          <div
            key={r.id}
            className="bg-[#0A182D]/60 border border-gray-800 rounded-2xl p-4 flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center justify-between mb-2">
                <h4 className="font-bold text-white text-xs">{r.name}</h4>
                <Key size={14} className="text-cyan-400" />
              </div>
              <p className="text-[11px] text-gray-400 leading-relaxed">{r.description}</p>
            </div>
            <div className="mt-3 pt-2 border-t border-gray-800 text-[10px] text-gray-500 font-mono">
              Vertical: <span className="text-gray-300">{r.allowedClusters.join(", ") || "Todas"}</span>
            </div>
          </div>
        ))}
      </div>

      {/* Tabla de Miembros del Equipo Activos */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-bold text-gray-300 uppercase tracking-wider">
            Personal con Permisos Especiales ({filteredTeam.length})
          </h4>
          <div className="relative w-64">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filtrar por nombre o email..."
              className="w-full bg-[#05101F] border border-gray-800 rounded-xl py-1.5 pl-8 pr-3 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-cyan-500"
            />
          </div>
        </div>

        {loading ? (
          <div className="py-12 text-center text-gray-400 text-sm flex items-center justify-center gap-3">
            <Loader2 size={18} className="animate-spin text-cyan-400" />
            <span>Cargando roles de equipo...</span>
          </div>
        ) : filteredTeam.length === 0 ? (
          <div className="py-12 text-center text-gray-500 bg-[#0A182D]/40 border border-gray-800 rounded-2xl">
            No hay empleados asignados con roles especiales aún.
          </div>
        ) : (
          <div className="bg-[#0A182D]/50 border border-gray-800 rounded-2xl overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-gray-300">
                <thead className="bg-[#05101F] text-gray-400 uppercase font-mono text-[10px] tracking-wider border-b border-gray-800">
                  <tr>
                    <th className="p-4">Miembro del Equipo</th>
                    <th className="p-4">Rol Asignado</th>
                    <th className="p-4">Contrato</th>
                    <th className="p-4">Verticales Permitidas</th>
                    <th className="p-4 text-center">Fecha Actualización</th>
                    <th className="p-4 text-center">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-800/60">
                  {filteredTeam.map((m) => (
                    <tr key={m.uid} className="hover:bg-[#05101F]/80 transition-colors">
                      <td className="p-4">
                        <p className="font-bold text-white text-sm">{m.displayName}</p>
                        <p className="text-[11px] text-gray-400 flex items-center gap-1 mt-0.5">
                          <Mail size={12} /> {m.email || "(sin email)"}
                        </p>
                      </td>
                      <td className="p-4">
                        {getRoleBadge(m.role, m.roleDetails)}
                      </td>
                      <td className="p-4 text-[11px]">
                        {m.contractType === "hourly" ? (
                          <span className="text-emerald-400 font-bold font-mono">
                            ${m.hourlyRateUSD?.toFixed(2) || "—"}/hr
                          </span>
                        ) : (
                          <span className="text-gray-500 capitalize">{m.contractType === "commission" ? "Comisión" : "Salario"}</span>
                        )}
                      </td>
                      <td className="p-4 font-mono text-[11px] text-gray-400">
                        {m.roleDetails?.allowedClusters.join(", ") || "Acceso Total"}
                      </td>
                      <td className="p-4 text-center font-mono text-gray-500 text-[11px]">
                        {m.updatedAt ? new Date(m.updatedAt).toLocaleDateString() : "—"}
                      </td>
                      <td className="p-4 text-center">
                        <button
                          onClick={() => {
                            setSelectedUser({
                              uid: m.uid,
                              displayName: m.displayName,
                              email: m.email,
                              phone: m.phone,
                              tier: "Team",
                              role: m.role,
                            });
                            setSelectedRole(m.role);
                            setContractType(m.contractType || "salary");
                            setHourlyRateUSD(m.hourlyRateUSD != null ? String(m.hourlyRateUSD) : "");
                            setWeeklyHoursExpected(m.weeklyHoursExpected != null ? String(m.weeklyHoursExpected) : "");
                            setContractNotes(m.contractNotes || "");
                            setModalOpen(true);
                          }}
                          className="px-3 py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-200 rounded-lg text-xs font-bold transition-colors"
                        >
                          Cambiar Rol
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Modal para Asignar Rol */}
      <AnimatePresence>
        {modalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              className="bg-[#0A182D] border border-cyan-500/40 rounded-3xl p-6 md:p-8 max-w-xl w-full shadow-2xl space-y-6 relative overflow-hidden"
            >
              <div className="flex items-start justify-between border-b border-gray-800 pb-4">
                <div>
                  <span className="text-[10px] font-mono font-bold text-cyan-400 uppercase tracking-widest">
                    Asignación de Permisos
                  </span>
                  <h3 className="text-xl font-extrabold text-white mt-1">Configurar Rol de Empleado</h3>
                </div>
                <button
                  onClick={() => setModalOpen(false)}
                  className="p-2 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-400 hover:text-white transition-colors"
                >
                  <X size={18} />
                </button>
              </div>

              {errorMsg && (
                <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-xs text-red-300">
                  {errorMsg}
                </div>
              )}

              {/* Paso 1: Seleccionar Usuario */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-gray-300 uppercase">
                  1. Buscar Usuario / Broker
                </label>
                {selectedUser ? (
                  <div className="p-3 bg-[#05101F] border border-cyan-500/40 rounded-xl flex items-center justify-between">
                    <div>
                      <p className="font-bold text-white text-xs">{selectedUser.displayName}</p>
                      <p className="text-[11px] text-gray-400">{selectedUser.email}</p>
                    </div>
                    <button
                      onClick={() => setSelectedUser(null)}
                      className="text-xs text-red-400 hover:underline font-bold"
                    >
                      Cambiar
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <input
                      type="text"
                      value={userSearch}
                      onChange={(e) => setUserSearch(e.target.value)}
                      placeholder="Buscar por nombre o correo..."
                      className="w-full bg-[#05101F] border border-gray-800 rounded-xl p-2.5 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-cyan-500"
                    />
                    <div className="max-h-36 overflow-y-auto space-y-1 bg-[#05101F] p-2 rounded-xl border border-gray-800 divide-y divide-gray-900">
                      {candidateList.map((b) => (
                        <div
                          key={b.uid}
                          onClick={() => setSelectedUser(b)}
                          className="p-2 hover:bg-[#0A182D] rounded-lg cursor-pointer flex items-center justify-between text-xs transition-colors"
                        >
                          <div>
                            <p className="font-bold text-white">{b.displayName}</p>
                            <p className="text-[11px] text-gray-400">{b.email}</p>
                          </div>
                          <span className="text-[10px] text-cyan-400 font-mono">{b.role || "broker"}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Paso 2: Seleccionar Rol */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-gray-300 uppercase">
                  2. Asignar Nivel de Rol
                </label>
                <select
                  value={selectedRole}
                  onChange={(e) => setSelectedRole(e.target.value)}
                  className="w-full bg-[#05101F] border border-gray-800 rounded-xl p-3 text-xs text-white focus:outline-none focus:border-cyan-500"
                >
                  <option value="admin">👑 SuperAdmin / Director (Acceso Total)</option>
                  <option value="underwriter_mca">💳 Underwriter Fondeo MCA (James / Cliq)</option>
                  <option value="specialist_real_estate">🏠 Especialista Real Estate & Hipotecas</option>
                  <option value="specialist_insurance">🛡️ Especialista de Seguros</option>
                  <option value="specialist_corporate">🏢 Especialista Corporativo & Taxes (RL)</option>
                  <option value="specialist_credit_repair">⚖️ Especialista de Reparación de Crédito</option>
                  <option value="support_agent">🎧 Agente de Soporte & Operaciones</option>
                  <option value="broker">👤 Broker Estándar (Revocar permisos especiales)</option>
                </select>
              </div>

              {/* Paso 3: Condiciones de Contrato */}
              <div className="space-y-3">
                <label className="block text-xs font-bold text-gray-300 uppercase">
                  3. Condiciones de Contrato
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(["hourly", "salary", "commission"] as ContractType[]).map((ct) => (
                    <button
                      type="button"
                      key={ct}
                      onClick={() => setContractType(ct)}
                      className={`py-2 rounded-xl text-[11px] font-bold border transition-colors ${
                        contractType === ct
                          ? "bg-cyan-500/20 text-cyan-300 border-cyan-400"
                          : "bg-[#05101F] text-gray-400 border-gray-800 hover:text-white"
                      }`}
                    >
                      {ct === "hourly" ? "Por Hora" : ct === "salary" ? "Salario" : "Comisión"}
                    </button>
                  ))}
                </div>

                {contractType === "hourly" && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] uppercase font-bold text-gray-500 mb-1">Tarifa por hora (USD)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.5"
                        value={hourlyRateUSD}
                        onChange={(e) => setHourlyRateUSD(e.target.value)}
                        placeholder="15.00"
                        className="w-full bg-[#05101F] border border-gray-800 rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-cyan-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] uppercase font-bold text-gray-500 mb-1">Horas semanales esperadas</label>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={weeklyHoursExpected}
                        onChange={(e) => setWeeklyHoursExpected(e.target.value)}
                        placeholder="40"
                        className="w-full bg-[#05101F] border border-gray-800 rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-cyan-500"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-[10px] uppercase font-bold text-gray-500 mb-1">Notas del contrato (opcional)</label>
                  <textarea
                    value={contractNotes}
                    onChange={(e) => setContractNotes(e.target.value)}
                    rows={2}
                    placeholder="Ej. revisión salarial cada 6 meses, bono por desempeño, etc."
                    className="w-full bg-[#05101F] border border-gray-800 rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-cyan-500 resize-none"
                  />
                </div>
              </div>

              {/* Botones de Acción */}
              <div className="flex items-center justify-end gap-3 pt-4 border-t border-gray-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-5 py-2.5 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded-xl text-xs font-bold transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleAssignRole}
                  disabled={submitting || !selectedUser}
                  className="px-6 py-2.5 bg-cyan-500 hover:bg-cyan-400 text-black rounded-xl text-xs font-extrabold transition-colors flex items-center gap-2 shadow-[0_0_15px_rgba(0,224,240,0.3)] disabled:opacity-50"
                >
                  {submitting ? <Loader2 size={15} className="animate-spin" /> : <ShieldCheck size={15} />}
                  <span>{submitting ? "Guardando..." : "Confirmar Rol"}</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
