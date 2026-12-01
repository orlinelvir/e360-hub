"use client";

import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Users,
  Search,
  Plus,
  ExternalLink,
  RefreshCw,
  DollarSign,
  TrendingUp,
  Clock,
  CheckCircle2,
  AlertCircle,
  Phone,
  Mail,
  MessageSquare,
  ChevronRight,
  X,
  Building,
  Copy,
  Check,
  User,
  FileText,
  Upload,
  Edit3,
  Save,
  Loader2,
  LayoutGrid,
  Columns3,
  CheckSquare,
  Building2,
  CreditCard,
  ShieldAlert
} from "lucide-react";
import KanbanBoard from "./KanbanBoard";
import BusinessCreditIntakeModal from "./BusinessCreditIntakeModal";
import { ClientLead, PipelineStage, CaseNote, CaseDocument } from "../types";
import { useAuth } from "@/components/AuthProvider";
import { getBrokerClients, saveBrokerClient, ClientLeadData } from "@/lib/services/broker-service";
import { useGHLContacts, CRMCredentials } from "@/lib/hooks/useGHLContacts";
import { resolvePipelineCluster } from "@/lib/service-routing";
import { deriveCaseStatus, REVIEW_STATUS_META, CREDIT_REPAIR_STATUS_META, FUNDING_STAGE_META, isValidFundingStage } from "@/lib/services/case-status";
import { servicesData } from "@/app/hub/broker-onboarding/data/services";
import CrmDocumentPortalCard from "./crm-tools/CrmDocumentPortalCard";
import CaseTasksSection, { getStoredTasksForClient } from "./crm-tools/CaseTasksSection";
import WhatsAppQuickScriptsModal from "./crm-tools/WhatsAppQuickScriptsModal";
import UploadFeeProofModal from "./UploadFeeProofModal";

interface MisClientesSectionProps {
  brokerName: string;
  crmLocationId: string;
  crmApiKey: string;
}

interface GHLRawContact {
  id?: string;
  firstName?: string;
  lastName?: string;
  name?: string;
  email?: string;
  phone?: string;
  customFields?: { key?: string; value?: unknown }[];
  tags?: string[];
  dateAdded?: string;
  source?: string;
}

const CREDIT_REPAIR_FEE_AMOUNT = 10;

const stageLabels: Record<PipelineStage, { label: string; color: string; bg: string }> = {
  lead: { label: "Nuevo Lead", color: "text-blue-400", bg: "bg-blue-500/10 border-blue-500/30" },
  qualification: { label: "En Calificación", color: "text-purple-400", bg: "bg-purple-500/10 border-purple-500/30" },
  docs_pending: { label: "Docs Pendientes", color: "text-amber-400", bg: "bg-amber-500/10 border-amber-500/30" },
  submitted: { label: "Sometido a Banco", color: "text-cyan-400", bg: "bg-cyan-500/10 border-cyan-500/30" },
  approved: { label: "Aprobado", color: "text-emerald-400", bg: "bg-emerald-500/10 border-emerald-500/30" },
  paid: { label: "Comisión Pagada", color: "text-green-400", bg: "bg-green-500/10 border-green-500/30" },
  rejected: { label: "No Aprobado", color: "text-gray-400", bg: "bg-gray-500/10 border-gray-500/30" }
};

// Clusters donde E360 (underwriting/aseguradora) da seguimiento manual del status real
// de la solicitud, distinto del `stage` que el broker gestiona por su cuenta.
const APPLICATION_STATUS_CLUSTERS = ["fondeo_rapido", "real_estate", "seguros", "credit_repair"];

export default function MisClientesSection({ brokerName, crmLocationId, crmApiKey }: MisClientesSectionProps) {
  const { user } = useAuth();
  const { fetchContacts } = useGHLContacts();

  const [clients, setClients] = useState<ClientLead[]>([]);
  const clientsRef = useRef<ClientLead[]>([]);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [selectedStage, setSelectedStage] = useState<string>("all");
  const [viewMode, setViewMode] = useState<"grid" | "kanban">("grid");
  const [selectedClient, setSelectedClient] = useState<ClientLead | null>(null);
  const [whatsAppModalClient, setWhatsAppModalClient] = useState<ClientLead | null>(null);
  const [uploadProofClient, setUploadProofClient] = useState<ClientLead | null>(null);
  const [brokerNotes, setBrokerNotes] = useState<CaseNote[]>([]);
  const [loadingBrokerNotes, setLoadingBrokerNotes] = useState<boolean>(false);
  const [caseDocuments, setCaseDocuments] = useState<(CaseDocument & { downloadUrl: string | null })[]>([]);
  const [loadingCaseDocuments, setLoadingCaseDocuments] = useState<boolean>(false);
  const [uploadingDocument, setUploadingDocument] = useState<boolean>(false);
  const [documentUploadError, setDocumentUploadError] = useState<string>("");
  const [isSyncingGHL, setIsSyncingGHL] = useState<boolean>(false);
  const [isNotifyingPending, setIsNotifyingPending] = useState<boolean>(false);
  const [notifyPendingMsg, setNotifyPendingMsg] = useState<string>("");

  // Corrección de aplicación por el broker — solo mientras el caso siga
  // pending_docs/in_review (ver /api/broker/clients/edit). Se repuebla cada
  // vez que se abre un cliente distinto, igual que brokerNotes/caseDocuments.
  const [isEditingApplication, setIsEditingApplication] = useState<boolean>(false);
  const [editForm, setEditForm] = useState({ name: "", email: "", phone: "", amount: "", notes: "" });
  const [editSaving, setEditSaving] = useState<boolean>(false);
  const [editError, setEditError] = useState<string>("");

  const [isAddModalOpen, setIsAddModalOpen] = useState<boolean>(false);
  const [isBusinessCreditModalOpen, setIsBusinessCreditModalOpen] = useState<boolean>(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Estado para capturar y mostrar errores de sincronización con el CRM
  const [syncError, setSyncError] = useState<string | null>(null);

  // Formulario nuevo cliente
  const [newClientName, setNewClientName] = useState("");
  const [newClientEmail, setNewClientEmail] = useState("");
  const [newClientPhone, setNewClientPhone] = useState("");
  const [newClientService, setNewClientService] = useState("business-loan");
  const [newClientAmount, setNewClientAmount] = useState("");
  const [newClientNotes, setNewClientNotes] = useState("");


  const saveClients = useCallback(async (updated: ClientLead[]) => {
    clientsRef.current = updated;
    setClients(updated);
    if (!user) return;
    for (const c of updated) {
      try {
        await saveBrokerClient(user.uid, c as ClientLeadData);
      } catch (err) {
        console.error("Error guardando cliente en Firestore:", err);
      }
    }
  }, [user]);

  const handleSyncGHLWithCredentials = useCallback(async (creds: CRMCredentials) => {
    setIsSyncingGHL(true);
    setSyncError(null);
    try {
      const contacts = await fetchContacts(undefined, creds);
      if (contacts && Array.isArray(contacts)) {
        const ghlMappedLeads: ClientLead[] = contacts.map((cnt: GHLRawContact, idx: number) => ({
          id: cnt.id || `CLI-${idx}`,
          name: `${cnt.firstName || ""} ${cnt.lastName || ""}`.trim() || cnt.name || "Cliente CRM",
          email: cnt.email || "sin_correo@crm.com",
          phone: cnt.phone || "+1 (917) 284-5636",
          serviceId: "business-loan",
          serviceName: "Cliente StartPoint CRM",
          // Antes caía en $25,000/$1,250 fijos sin importar el contacto — un
          // contacto crudo de GHL nunca sometió ninguna solicitud real a E360,
          // así que no existe ningún monto ni comisión que mostrar todavía
          // (ver guards de "isGhlSyncOnly" más abajo, que ocultan la caja de
          // Monto/Comisión para estos contactos en vez de enseñar un número
          // inventado).
          amount: Number(cnt.customFields?.find((f) => f.key === "monto_estimado")?.value) || 0,
          estimatedCommission: 0,
          stage: cnt.tags?.includes("Aprobado") ? "approved" : cnt.tags?.includes("Sometido") ? "submitted" : "lead",
          createdAt: cnt.dateAdded ? cnt.dateAdded.split("T")[0] : new Date().toISOString().split("T")[0],
          lastActivity: "Sincronizado en vivo desde el CRM",
          ghlContactId: cnt.id || `cnt_${cnt.phone}`,
          notes: cnt.source || "Contacto importado en tiempo real desde subcuenta CRM.",
          // Marca explícita: esto es un contacto crudo de GHL, no una
          // solicitud de servicio — el Master Feed de Casos (admin) lo excluye.
          source: "ghl_sync"
        }));

        if (ghlMappedLeads.length > 0) {
          const ghlIds = new Set(ghlMappedLeads.map(l => l.ghlContactId).filter(Boolean));
          const ghlEmails = new Set(
            ghlMappedLeads.map(l => (l.email || "").toLowerCase()).filter(e => e && e !== "sin_correo@crm.com")
          );

          const localOnly = clientsRef.current.filter(c => {
            if (c.ghlContactId && ghlIds.has(c.ghlContactId)) return false;
            if (c.email && ghlEmails.has(c.email.toLowerCase())) return false;
            return true;
          });

          saveClients([...ghlMappedLeads, ...localOnly]);
        }
      }
    } catch (e) {
      console.error("Error al sincronizar con el CRM:", e);
      setSyncError(e instanceof Error ? e.message : "Error al consultar contactos de tu subcuenta CRM.");
    } finally {
      setIsSyncingGHL(false);
    }
  }, [fetchContacts, saveClients]);

  // Sincronización manual desde el botón (usa credenciales pasadas por props)
  const handleSyncGHL = async () => {
    handleSyncGHLWithCredentials({ locationId: crmLocationId });
  };

  useEffect(() => {
    if (!user) return;

    // Cargar clientes guardados en Firestore
    getBrokerClients(user.uid).then((storedClients) => {
      clientsRef.current = storedClients as ClientLead[];
      setClients(storedClients as ClientLead[]);
    }).catch((err) => {
      console.error("Error cargando clientes de Firestore:", err);
    });

    // Solo sincronizar si el broker ya tiene credenciales configuradas (diferido para no
    // disparar la sincronización de forma síncrona durante el efecto)
    if (crmLocationId && crmApiKey) {
      const timer = setTimeout(() => {
        handleSyncGHLWithCredentials({ locationId: crmLocationId });
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [user, crmLocationId, crmApiKey, handleSyncGHLWithCredentials]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (!user || !selectedClient) {
        setBrokerNotes([]);
        return;
      }
      setLoadingBrokerNotes(true);
      user.getIdToken().then((token) =>
        fetch(`/api/broker/clients/notes?clientId=${selectedClient.id}`, {
          headers: { Authorization: `Bearer ${token}` },
        })
      ).then((res) => res.json())
        .then((data) => setBrokerNotes(data.notes || []))
        .catch((err) => console.error("Error cargando notas del broker:", err))
        .finally(() => setLoadingBrokerNotes(false));
    }, 0);
    return () => clearTimeout(timer);
  }, [user, selectedClient]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setIsEditingApplication(false);
      setEditError("");
      if (selectedClient) {
        setEditForm({
          name: selectedClient.name || "",
          email: selectedClient.email || "",
          phone: selectedClient.phone || "",
          amount: selectedClient.amount ? String(selectedClient.amount) : "",
          notes: selectedClient.notes || ""
        });
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [selectedClient]);

  const fetchCaseDocuments = useCallback(async (clientId: string) => {
    if (!user) return;
    setLoadingCaseDocuments(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch(`/api/broker/clients/documents?clientId=${clientId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      setCaseDocuments(data.documents || []);
    } catch (err) {
      console.error("Error cargando documentos del caso:", err);
    } finally {
      setLoadingCaseDocuments(false);
    }
  }, [user]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (!selectedClient) {
        setCaseDocuments([]);
        return;
      }
      fetchCaseDocuments(selectedClient.id);
    }, 0);
    return () => clearTimeout(timer);
  }, [selectedClient, fetchCaseDocuments]);

  const handleUploadDocument = async (file: File) => {
    if (!user || !selectedClient) return;
    setUploadingDocument(true);
    setDocumentUploadError("");
    try {
      const token = await user.getIdToken();
      const body = new FormData();
      body.append("clientId", selectedClient.id);
      body.append("file", file);
      const res = await fetch("/api/broker/clients/documents", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Error al subir el documento");
      await fetchCaseDocuments(selectedClient.id);
    } catch (err) {
      setDocumentUploadError(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setUploadingDocument(false);
    }
  };

  const handleNotifyPending = async () => {
    if (!user || !selectedClient) return;
    setIsNotifyingPending(true);
    setNotifyPendingMsg("");
    try {
      const token = await user.getIdToken();
      const res = await fetch("/api/broker/clients/notify-pending", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ clientId: selectedClient.id })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Error al notificar al cliente");
      setNotifyPendingMsg("Te enviamos el enlace del formulario por correo para que se lo compartas a tu cliente.");
    } catch (err) {
      setNotifyPendingMsg(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setIsNotifyingPending(false);
    }
  };

  const handleSaveCorrection = async () => {
    if (!user || !selectedClient) return;
    setEditSaving(true);
    setEditError("");
    try {
      const token = await user.getIdToken();
      const payload: Record<string, unknown> = {
        clientId: selectedClient.id,
        name: editForm.name.trim(),
        email: editForm.email.trim(),
        phone: editForm.phone.trim(),
        notes: editForm.notes.trim()
      };
      // Reparación de Crédito no maneja monto en el Hub — ver isCreditRepair
      // más abajo en este mismo archivo (vista de solo lectura análoga).
      if (selectedClient.serviceId !== "credit-repair") {
        payload.amount = editForm.amount ? parseFloat(editForm.amount) || 0 : 0;
      }

      const res = await fetch("/api/broker/clients/edit", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Error al guardar la corrección");

      const updatedFields: Partial<ClientLead> = {
        name: payload.name as string,
        email: payload.email as string,
        phone: payload.phone as string,
        notes: payload.notes as string,
        ...(payload.amount !== undefined ? { amount: payload.amount as number } : {})
      };
      const updatedClients = clients.map((c) => (c.id === selectedClient.id ? { ...c, ...updatedFields } : c));
      setClients(updatedClients);
      clientsRef.current = updatedClients;
      setSelectedClient({ ...selectedClient, ...updatedFields });
      setIsEditingApplication(false);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setEditSaving(false);
    }
  };

  const handleAddClient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newClientName.trim() || !newClientPhone.trim()) return;

    // Reparación de Crédito no maneja comisión ni monto de préstamo en el
    // Hub — Fernando fue explícito: eso lo decide el broker directamente,
    // nunca se inventa un estimado. La tasa real por servicio viene del
    // catálogo (ver ServiceDetail.commissionRate en data/services.ts) — así
    // "AdiosDeudas" (2%) o cualquier otro servicio con tasa propia calculan
    // bien en vez de caer siempre al 5% genérico.
    const isCreditRepairReferral = newClientService === "credit-repair";
    const matchedService = servicesData.find((s) => s.id === newClientService);
    const hasCustomRate = matchedService?.commissionRate !== undefined;
    const commissionRate = matchedService?.commissionRate ?? 0.05;
    const amountNum = isCreditRepairReferral ? 0 : parseFloat(newClientAmount) || 0;
    const estCommission = isCreditRepairReferral
      ? 0
      : amountNum > 0
        ? amountNum * commissionRate
        : (hasCustomRate ? 0 : 250);
    const nameParts = newClientName.trim().split(" ");
    const firstName = nameParts[0];
    const lastName = nameParts.slice(1).join(" ");

    // Enviar al CRM backend incluyendo las credenciales del broker en los headers
    let ghlId = `ghl_cnt_${crypto.randomUUID()}`;
    try {
      const crmHeaders: HeadersInit = { "Content-Type": "application/json" };
      if (crmLocationId) crmHeaders["x-crm-location-id"] = crmLocationId;

      const ghlRes = await fetch("/api/ghl/contacts", {
        method: "POST",
        headers: crmHeaders,
        body: JSON.stringify({
          firstName,
          lastName,
          email: newClientEmail.trim() || `${firstName.toLowerCase()}@referral.com`,
          phone: newClientPhone.trim(),
          service: getServiceName(newClientService),
          amount: amountNum
        })
      });
      if (ghlRes.ok) {
        const ghlData = await ghlRes.json();
        if (ghlData.contact?.id) ghlId = ghlData.contact.id;
      }
    } catch (err) {
      console.warn("No se pudo registrar el cliente en el CRM (usando ID local):", err);
    }

    const newLead: ClientLead = {
      id: `CLI-${crypto.randomUUID()}`,
      brokerId: user?.uid || "",
      brokerName,
      brokerEmail: user?.email || "",
      name: newClientName.trim(),
      email: newClientEmail.trim() || "contacto@cliente.com",
      phone: newClientPhone.trim(),
      serviceId: newClientService,
      serviceName: getServiceName(newClientService),
      amount: amountNum,
      estimatedCommission: Math.round(estCommission),
      stage: "lead",
      createdAt: new Date().toISOString().split("T")[0],
      lastActivity: "Enviado a StartPoint CRM · Oportunidad activa",
      ghlContactId: ghlId,
      notes: newClientNotes.trim() || "Referido por el broker en la plataforma Hub.",
      // "Referir Cliente" no exige ningún formulario ni documento — a
      // diferencia de "Admitir Cliente" (services/submit), este caso nace
      // honestamente como "Pendiente de Documentos" en vez de aparecer como
      // si ya fuera una aplicación en trámite.
      status: "pending_docs",
      syncStatus: "pending"
    };

    const updated = [newLead, ...clients];
    // Se espera a que el documento quede escrito en Firestore antes de pedirle
    // al servidor que lo notifique — si no, la ruta de notificación podría
    // leer el caso antes de que exista.
    await saveClients(updated);
    setIsAddModalOpen(false);

    // "Referir Cliente" no tiene ningún gate — el caso nace "Pendiente de
    // Documentos", así que de inmediato nos enviamos a nosotros mismos (el
    // broker) el enlace real del formulario oficial que falta, para
    // compartirlo con el cliente. No bloquea el flujo si falla (ej. Resend
    // no configurado).
    if (user) {
      user.getIdToken().then((token) => {
        fetch("/api/broker/clients/notify-pending", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ clientId: newLead.id })
        }).catch((err) => console.warn("No se pudo enviar el recordatorio del formulario faltante:", err));

        // A diferencia de "Admitir Cliente" (services/submit), este flujo
        // escribe el caso directo desde el cliente y no pasaba por ningún
        // lado que avisara al staff de la vertical correspondiente.
        fetch("/api/broker/clients/notify-new-case", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ clientId: newLead.id })
        }).catch((err) => console.warn("No se pudo notificar al equipo del caso nuevo:", err));
      });
    }

    // Reset fields
    setNewClientName("");
    setNewClientEmail("");
    setNewClientPhone("");
    setNewClientAmount("");
    setNewClientNotes("");
  };

  const getServiceName = (id: string) => {
    switch (id) {
      case "business-loan": return "Préstamo de Negocio (MCA)";
      case "personal-loan": return "Préstamo Personal";
      case "business-credit-cards": return "Tarjetas de Crédito de Negocio";
      case "mortgage-loan": return "Préstamo Hipotecario DSCR / FHA";
      case "credit-repair": return "Reparación de Crédito";
      case "adios-deudas": return "AdiosDeudas — Negociación de Deudas";
      case "incorporation": return "Registro de Compañía & EIN";
      case "auto-insurance": return "Seguro de Auto Personal";
      case "commercial-auto-insurance": return "Seguro Comercial de Auto & Trucking";
      case "home-insurance": return "Seguro de Casa (Homeowners)";
      case "business-insurance": return "Seguro de Negocio (General Liability)";
      case "workers-comp": return "Seguro de Compensación de Trabajadores";
      case "pos-services": return "Servicios de POS Merchant";
      default: return "Servicio E360";
    }
  };

  const handleUpdateStage = async (id: string, newStage: PipelineStage) => {
    const client = clients.find(c => c.id === id);
    
    const updated = clients.map(c => {
      if (c.id === id) {
        return {
          ...c,
          stage: newStage,
          lastActivity: `Actualizado a '${stageLabels[newStage].label}' hoy`
        };
      }
      return c;
    });
    saveClients(updated);
    if (selectedClient && selectedClient.id === id) {
      setSelectedClient({
        ...selectedClient,
        stage: newStage,
        lastActivity: `Actualizado a '${stageLabels[newStage].label}' hoy`
      });
    }

    if (client?.ghlOpportunityId && crmLocationId && crmApiKey) {
      try {
        const token = await user?.getIdToken();
        await fetch("/api/ghl/opportunities", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${token}`,
            "x-crm-location-id": crmLocationId,
          },
          body: JSON.stringify({
            opportunityId: client.ghlOpportunityId,
            stage: newStage,
            clientId: id
          })
        });
      } catch (error) {
        console.error("Error syncing stage to GHL:", error);
      }
    }
  };

  const filteredClients = useMemo(() => {
    return clients.filter(c => {
      const name = c.name || '';
      const email = c.email || '';
      const phone = c.phone || '';
      const serviceName = c.serviceName || '';
      const id = c.id || '';
      
      const matchesSearch = 
        name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        email.toLowerCase().includes(searchQuery.toLowerCase()) ||
        phone.includes(searchQuery) ||
        serviceName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        id.toLowerCase().includes(searchQuery.toLowerCase());

      const matchesStage = selectedStage === "all" || c.stage === selectedStage;
      return matchesSearch && matchesStage;
    });
  }, [clients, searchQuery, selectedStage]);

  // Cálculos de métricas — un contacto crudo sincronizado desde el CRM
  // (source === "ghl_sync") nunca sometió una solicitud real a E360, así que
  // no cuenta como "lead" ni aporta monto/comisión real a estos totales.
  // Antes sí se mezclaba, e inflaba "Leads Activos"/"Volumen"/"Comisiones"
  // con contactos que ni siquiera eligieron un servicio.
  const realLeads = useMemo(() => clients.filter((c) => c.source !== "ghl_sync"), [clients]);
  const rawContactCount = clients.length - realLeads.length;
  const totalVolume = useMemo(() => realLeads.reduce((acc, curr) => acc + (Number(curr.amount) || 0), 0), [realLeads]);
  const totalCommissions = useMemo(() => realLeads.reduce((acc, curr) => acc + (Number(curr.estimatedCommission) || 0), 0), [realLeads]);
  const conversionRate = useMemo(() => {
    if (realLeads.length === 0) return 0;
    const closed = realLeads.filter(c => c.stage === "approved" || c.stage === "paid").length;
    return Math.round((closed / realLeads.length) * 100);
  }, [realLeads]);

  const copyToClipboard = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div className="space-y-8">
      
      {/* BANNER INTEGRADOR GHL SUBCUENTA */}
      <div className="bg-gradient-to-r from-[#0A182D] via-[#0D213F] to-[#0A182D] border border-cyan-500/30 rounded-3xl p-6 relative overflow-hidden shadow-xl">
        <div className="absolute top-0 right-0 w-80 h-80 bg-cyan-500/10 blur-[90px] rounded-full pointer-events-none" />
        
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-6 relative z-10">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 bg-gradient-to-br from-cyan-400/20 to-blue-600/20 border border-cyan-400/40 rounded-2xl flex items-center justify-center text-cyan-400 shadow-[0_0_20px_rgba(0,224,240,0.15)]">
              <Users size={28} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className={`inline-block w-2.5 h-2.5 rounded-full ${crmLocationId ? "bg-emerald-400 animate-pulse" : "bg-gray-600"}`} />
                <span className={`text-xs font-mono font-semibold uppercase tracking-widest ${crmLocationId ? "text-emerald-400" : "text-gray-500"}`}>
                  {crmLocationId ? "Subcuenta CRM Conectada" : "Subcuenta CRM No Configurada"}
                </span>
              </div>
              <h2 className="text-xl md:text-2xl font-extrabold text-white mt-1">
                CRM & Pipeline de Leads
              </h2>
              <p className="text-xs text-gray-400 mt-1">
                {crmLocationId
                  ? <>Sincronización en tiempo real con tu ubicación CRM: <span className="font-mono text-cyan-400 font-semibold">{crmLocationId}</span></>
                  : "Configura tus credenciales CRM en tu Perfil para activar la sincronización."}
              </p>
            </div>
          </div>

          <div className="flex items-center flex-wrap gap-3 w-full md:w-auto">
            <button
              onClick={() => setIsBusinessCreditModalOpen(true)}
              className="px-4 py-2.5 bg-[#05101F] hover:bg-gray-800 border border-gray-800 text-gray-300 text-xs font-bold rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              <Building2 size={14} />
              <span>Business Credit Program</span>
            </button>

            <button
              onClick={handleSyncGHL}
              disabled={isSyncingGHL}
              className="px-4 py-2.5 bg-[#05101F] hover:bg-gray-800 border border-gray-800 text-gray-300 text-xs font-bold rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              <RefreshCw size={14} className={isSyncingGHL ? "animate-spin text-cyan-400" : ""} />
              <span>{isSyncingGHL ? "Sincronizando..." : "Sincronizar CRM"}</span>
            </button>

            <a
              href="https://app.startpoint.biz"
              target="_blank"
              rel="noopener noreferrer"
              className="px-4 py-2.5 bg-cyan-500 hover:bg-cyan-400 text-black font-extrabold rounded-xl text-xs transition-all flex items-center justify-center gap-2 cursor-pointer shadow-[0_0_15px_rgba(0,224,240,0.3)]"
            >
              <span>Abrir StartPoint CRM</span>
              <ExternalLink size={14} />
            </a>
          </div>
        </div>
      </div>

      {/* AVISO: APLICACIONES EXTERNAS NO SE REGISTRAN AUTOMÁTICAMENTE */}
      <div className="bg-gradient-to-r from-cyan-500/10 via-blue-500/5 to-transparent border border-cyan-500/30 rounded-2xl px-4 py-2.5 flex items-center gap-3 shadow-inner">
        <AlertCircle size={16} className="text-cyan-400 shrink-0" />
        <p className="text-[11px] text-gray-300 leading-snug">
          <strong className="text-cyan-300">Importante:</strong> las solicitudes de formularios externos (Seguros, POS, etc.) no aparecen automáticamente aquí — revisa el chat de la comunidad mientras tanto.
        </p>
      </div>

      {syncError && (
        <div className="bg-red-500/10 border border-red-500/30 rounded-2xl p-5 flex items-start gap-3.5 shadow-inner">
          <div className="p-2.5 bg-red-500/20 rounded-xl text-red-400 border border-red-500/30 shrink-0">
            <AlertCircle size={20} />
          </div>
          <div className="flex-grow">
            <h4 className="text-xs font-bold text-red-300 uppercase tracking-wider flex items-center gap-2">
              <span>Error de Sincronización CRM</span>
              <span className="bg-red-500/20 text-red-300 text-[9px] font-extrabold px-2 py-0.5 rounded-full border border-red-500/40">CRM API ERROR</span>
            </h4>
            <p className="text-xs text-red-200/80 mt-2 leading-relaxed">
              {syncError}
            </p>
            <div className="mt-3 pt-3 border-t border-red-500/20">
              <p className="text-[10px] text-red-300/70 font-semibold uppercase tracking-wider mb-1.5">Posibles soluciones:</p>
              <ul className="text-[11px] text-red-200/70 space-y-1 list-disc list-inside">
                <li>Verifica que tu Token PIT tenga los 8 scopes requeridos (contacts, opportunities, pipelines, locations)</li>
                <li>Reconfigura tus credenciales en el Wizard CRM (botón &ldquo;Guía CRM&rdquo; arriba)</li>
                <li>Si el error persiste, contacta a soporte VIP por WhatsApp</li>
              </ul>
            </div>
          </div>
          <button 
            onClick={() => setSyncError(null)}
            className="text-xs text-gray-500 hover:text-white px-2 py-1 cursor-pointer shrink-0"
          >
            Cerrar
          </button>
        </div>
      )}

      {/* METRICAS Y KPIS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        
        <div className="bg-[#0A182D]/60 border border-gray-800/80 p-5 rounded-2xl">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Leads Activos</span>
            <div className="w-8 h-8 rounded-xl bg-blue-500/10 text-blue-400 flex items-center justify-center">
              <Users size={16} />
            </div>
          </div>
          <p className="text-2xl font-extrabold text-white mt-3">{realLeads.length}</p>
          <p className="text-[10px] text-gray-500 mt-1">
            {rawContactCount > 0 ? `Sometidos a E360 · +${rawContactCount} contacto(s) de CRM sin someter` : "Total en tu pipeline"}
          </p>
        </div>

        <div className="bg-[#0A182D]/60 border border-gray-800/80 p-5 rounded-2xl">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Volumen Financiamiento</span>
            <div className="w-8 h-8 rounded-xl bg-cyan-500/10 text-cyan-400 flex items-center justify-center">
              <DollarSign size={16} />
            </div>
          </div>
          <p className="text-2xl font-extrabold text-cyan-400 mt-3">${totalVolume.toLocaleString()}</p>
          <p className="text-[10px] text-gray-500 mt-1">Monto acumulado en proceso</p>
        </div>

        <div className="bg-[#0A182D]/60 border border-gray-800/80 p-5 rounded-2xl">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Comisiones Estimadas</span>
            <div className="w-8 h-8 rounded-xl bg-emerald-500/10 text-emerald-400 flex items-center justify-center">
              <TrendingUp size={16} />
            </div>
          </div>
          <p className="text-2xl font-extrabold text-emerald-400 mt-3">${totalCommissions.toLocaleString()}</p>
          <p className="text-[10px] text-gray-500 mt-1">Beneficio proyectado broker</p>
        </div>

        <div className="bg-[#0A182D]/60 border border-gray-800/80 p-5 rounded-2xl">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Tasa de Conversión</span>
            <div className="w-8 h-8 rounded-xl bg-purple-500/10 text-purple-400 flex items-center justify-center">
              <CheckCircle2 size={16} />
            </div>
          </div>
          <p className="text-2xl font-extrabold text-purple-300 mt-3">{conversionRate}%</p>
          <p className="text-[10px] text-gray-500 mt-1">Casos cerrados exitosos</p>
        </div>

      </div>

      {/* CONTROLES Y NAVEGACIÓN PIPELINE */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4">
        
        {/* Filtros por etapa */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-2 lg:pb-0 scrollbar-none">
          <button
            onClick={() => setSelectedStage("all")}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-all ${
              selectedStage === "all"
                ? "bg-cyan-500 text-black font-bold shadow-md"
                : "bg-[#0A182D]/60 hover:bg-[#0A182D] text-gray-400 hover:text-white border border-gray-800/60"
            }`}
          >
            Todos ({clients.length})
          </button>
          {Object.entries(stageLabels).map(([key, info]) => {
            const count = clients.filter(c => c.stage === key).length;
            return (
              <button
                key={key}
                onClick={() => setSelectedStage(key)}
                className={`px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-all border ${
                  selectedStage === key
                    ? `${info.bg} ${info.color} font-bold shadow-sm`
                    : "bg-[#0A182D]/40 hover:bg-[#0A182D] text-gray-400 border-gray-800/60"
                }`}
              >
                {info.label} ({count})
              </button>
            );
          })}
        </div>

        {/* Buscador, Selector de Vista & Nuevo Cliente */}
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          {/* Selector de Vista: Tarjetas vs Kanban */}
          <div className="flex items-center bg-[#05101F] p-1 rounded-xl border border-gray-800">
            <button
              type="button"
              onClick={() => setViewMode("grid")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                viewMode === "grid"
                  ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-sm"
                  : "text-gray-400 hover:text-white"
              }`}
            >
              <LayoutGrid size={14} />
              <span className="hidden sm:inline">Tarjetas</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("kanban")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                viewMode === "kanban"
                  ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-sm"
                  : "text-gray-400 hover:text-white"
              }`}
            >
              <Columns3 size={14} />
              <span>Tablero Kanban</span>
            </button>
          </div>

          <div className="relative flex-grow sm:w-56">
            <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar cliente, tel, id..."
              className="w-full bg-[#0A182D]/80 border border-gray-800 rounded-xl py-2.5 pl-10 pr-4 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-cyan-500/60"
            />
          </div>

          <button
            onClick={() => setIsAddModalOpen(true)}
            className="px-4 py-2.5 bg-cyan-500 hover:bg-cyan-400 text-black font-extrabold rounded-xl text-xs transition-all flex items-center gap-2 shrink-0 shadow-[0_0_15px_rgba(0,224,240,0.15)] cursor-pointer"
          >
            <Plus size={16} />
            <span>Referir Cliente</span>
          </button>
        </div>

      </div>

      {/* LISTA DE CLIENTES: VISTA KANBAN VS VISTA TARJETAS */}
      {viewMode === "kanban" ? (
        <KanbanBoard
          clients={filteredClients}
          stageLabels={stageLabels}
          onUpdateStage={handleUpdateStage}
          onSelectClient={setSelectedClient}
          onOpenWhatsAppScripts={(client) => setWhatsAppModalClient(client)}
          applicationStatusClusters={APPLICATION_STATUS_CLUSTERS}
        />
      ) : filteredClients.length === 0 ? (
        <div className="bg-[#0A182D]/30 border border-gray-800/80 rounded-3xl p-12 text-center">
          <AlertCircle size={36} className="mx-auto text-gray-600 mb-3" />
          <h3 className="text-base font-bold text-gray-300">No se encontraron clientes</h3>
          <p className="text-xs text-gray-500 mt-1 max-w-sm mx-auto">
            Prueba ajustando el filtro de búsqueda o agrega tu primer prospecto haciendo clic en &ldquo;Referir Cliente&rdquo;.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredClients.map((client) => {
            const stageInfo = stageLabels[client.stage] || stageLabels.lead;
            const safeAmount = Number(client.amount) || 0;
            const safeCommission = Number(client.estimatedCommission) || 0;
            const cluster = resolvePipelineCluster(client.serviceId, client.serviceName);
            // Reparación de Crédito tiene su propio vocabulario (Activo/Pausado/
            // Cancelado) — sin pasar el cluster, un cliente pausado se mostraba
            // como "Declinado" y uno activo como "Fondeado / Pagado".
            const { reviewStatus: clientReviewStatus, creditRepairStatus: clientCreditRepairStatus } = deriveCaseStatus(client, cluster);
            const applicationStatusInfo =
              cluster === "credit_repair"
                ? CREDIT_REPAIR_STATUS_META[clientCreditRepairStatus || "pending_verification"]
                : REVIEW_STATUS_META[clientReviewStatus];
            // Contacto crudo sincronizado desde el CRM del broker — nunca
            // sometió ninguna solicitud real a E360, así que no debe mostrar
            // monto/comisión ni un estado de solicitud que no existe (ver
            // mismo criterio de exclusión que ya usa el Master Feed de Casos,
            // app/api/admin/cases/route.ts).
            const isGhlSyncOnly = client.source === "ghl_sync";
            const showApplicationStatus = APPLICATION_STATUS_CLUSTERS.includes(cluster) && !isGhlSyncOnly;
            // Sub-etapa del prestamista — solo mientras sigue "en revisión"
            // (una vez aprobado/declinado/fondeado, la etapa intermedia ya no
            // aporta nada). Nunca se muestra el nombre del prestamista en sí.
            const showFundingStage =
              (cluster === "fondeo_rapido" || cluster === "real_estate") &&
              clientReviewStatus === "in_review" &&
              isValidFundingStage(client.fundingStage);
            const fundingStageInfo = showFundingStage ? FUNDING_STAGE_META[client.fundingStage as keyof typeof FUNDING_STAGE_META] : null;
            return (
              <motion.div
                key={client.id}
                whileHover={{ y: -3 }}
                className="bg-[#0A182D]/50 hover:bg-[#0A182D]/90 border border-gray-800/80 hover:border-cyan-500/40 rounded-2xl p-5 transition-all flex flex-col justify-between group shadow-lg relative overflow-hidden"
              >
                <div className="space-y-4">
                  
                  {/* Header Tarjeta */}
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[10px] font-mono text-gray-500 font-bold">{client.id}</span>
                      <h3 className="font-extrabold text-white text-base group-hover:text-cyan-300 transition-colors mt-0.5">
                        {client.name}
                      </h3>
                    </div>
                    <span className={`px-2.5 py-1 rounded-full border text-[10px] font-extrabold uppercase tracking-wider ${stageInfo.bg} ${stageInfo.color}`}>
                      {stageInfo.label}
                    </span>
                  </div>

                  {/* Servicio & Detalles Financieros */}
                  <div className="bg-[#05101F]/70 border border-gray-900 rounded-xl p-3.5 space-y-2">
                    <p className="text-xs font-semibold text-cyan-400 flex items-center gap-1.5">
                      <Building size={14} className="shrink-0" />
                      <span className="truncate">{client.serviceName}</span>
                    </p>
                    {isGhlSyncOnly ? (
                      <p className="text-[10px] text-gray-500 pt-1 border-t border-gray-800/60">
                        Contacto importado de tu CRM — aún no sometido a ningún servicio E360.
                      </p>
                    ) : client.serviceId !== "credit-repair" && (
                      <div className="flex items-center justify-between text-xs pt-1 border-t border-gray-800/60">
                        <div>
                          <p className="text-[9px] text-gray-500 uppercase font-semibold">Monto</p>
                          <p className="font-bold text-white">${safeAmount.toLocaleString()}</p>
                        </div>
                        <div className="text-right">
                          <p className="text-[9px] text-gray-500 uppercase font-semibold">Comisión Est.</p>
                          <p className="font-bold text-emerald-400">${safeCommission.toLocaleString()}</p>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Estado real de la solicitud, actualizado manualmente por E360 (Financiamiento/Seguros) —
                      nunca para un contacto crudo de CRM, que no tiene ninguna solicitud real que mostrar. */}
                  {showApplicationStatus && (
                    <div className={`flex items-center justify-between text-[10px] font-bold px-3 py-2 rounded-xl border ${applicationStatusInfo.bg} ${applicationStatusInfo.color} ${applicationStatusInfo.border}`}>
                      <span>Estado de tu Solicitud (E360)</span>
                      <span>{applicationStatusInfo.label}</span>
                    </div>
                  )}

                  {/* Sub-etapa del prestamista (solo Financiamiento/Real Estate, mientras sigue en revisión) */}
                  {fundingStageInfo && (
                    <div className={`flex items-center justify-between text-[10px] font-bold px-3 py-2 rounded-xl border ${fundingStageInfo.bg} ${fundingStageInfo.color} ${fundingStageInfo.border}`}>
                      <span>Progreso</span>
                      <span>{fundingStageInfo.label}</span>
                    </div>
                  )}

                  {/* Fee de seguimiento mensual (solo Reparación de Crédito) */}
                  {client.serviceId === "credit-repair" && client.feeRoundStatus && (
                    <div className="space-y-1.5">
                      <div className={`flex items-center justify-between text-[10px] font-bold px-3 py-2 rounded-xl border ${
                        client.feeRoundStatus === "paid"
                          ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
                          : "bg-amber-500/10 border-amber-500/30 text-amber-400"
                      }`}>
                        <span>Fee Ronda {client.feeRoundNumber || 1} (${CREDIT_REPAIR_FEE_AMOUNT})</span>
                        <span>{client.feeRoundStatus === "paid" ? "Pagado a E360" : "Pendiente de pago"}</span>
                      </div>
                      {client.feeRoundStatus !== "paid" && (
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); setUploadProofClient(client); }}
                          className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 bg-[#05101F] border border-gray-800 hover:border-cyan-500/40 text-gray-300 hover:text-cyan-300 rounded-lg text-[10px] font-bold transition-colors"
                        >
                          <CreditCard size={11} /> Subir Comprobante
                        </button>
                      )}
                    </div>
                  )}

                  {/* Cuenta de monitoreo inactiva — dato manual de staff, ver
                      lib/services/case-status.ts. Fernando pidió explícitamente
                      que el broker siempre se entere de esto. */}
                  {client.serviceId === "credit-repair" && client.monitoringStatus === "inactive" && (
                    <div className="flex items-center gap-2 text-[10px] font-bold px-3 py-2 rounded-xl border bg-red-500/10 border-red-500/30 text-red-400">
                      <ShieldAlert size={13} className="shrink-0" />
                      <span>Cuenta de monitoreo inactiva — contacta a tu cliente</span>
                    </div>
                  )}

                  {/* Info de contacto rápido */}
                  <div className="space-y-1 text-xs text-gray-400">
                    <p className="flex items-center gap-2 truncate">
                      <Phone size={13} className="text-gray-500 shrink-0" />
                      <span>{client.phone}</span>
                    </p>
                    <p className="flex items-center gap-2 truncate">
                      <Mail size={13} className="text-gray-500 shrink-0" />
                      <span>{client.email}</span>
                    </p>
                  </div>

                  {/* Última actividad */}
                  <p className="text-[10px] text-gray-500 flex items-center gap-1.5 pt-2 border-t border-gray-800/50">
                    <Clock size={12} className="text-cyan-500/80" />
                    <span className="truncate">{client.lastActivity}</span>
                  </p>

                  {/* Badge de Tareas Pendientes */}
                  {(() => {
                    const clientTasks = getStoredTasksForClient(client.id);
                    if (clientTasks.length === 0) return null;
                    const pendingTasks = clientTasks.filter((t) => !t.completed).length;
                    return (
                      <div className="flex items-center gap-1.5 pt-2 border-t border-gray-800/50">
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-lg border ${
                            pendingTasks > 0
                              ? "bg-cyan-500/10 text-cyan-300 border-cyan-500/30"
                              : "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                          }`}
                        >
                          <CheckSquare size={11} />
                          <span>{pendingTasks > 0 ? `${pendingTasks} tareas pendientes` : "Tareas listas"}</span>
                        </span>
                      </div>
                    );
                  })()}

                </div>

                {/* Acciones de la Tarjeta */}
                <div className="mt-5 pt-3 border-t border-gray-800/80 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setWhatsAppModalClient(client)}
                      className="p-2 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 rounded-xl border border-emerald-500/20 transition-colors cursor-pointer"
                      title="Plantillas WhatsApp de 1 Clic (Auto-rellenadas con CRM)"
                    >
                      <MessageSquare size={14} />
                    </button>
                    <a
                      href={`tel:${client.phone}`}
                      className="p-2 bg-blue-500/10 hover:bg-blue-500/20 text-blue-400 rounded-xl border border-blue-500/20 transition-colors"
                      title="Llamar directamente"
                    >
                      <Phone size={14} />
                    </a>
                  </div>

                  <button
                    onClick={() => setSelectedClient(client)}
                    className="px-3.5 py-1.5 bg-[#05101F] hover:bg-gray-800 border border-gray-800 text-xs font-semibold text-gray-300 hover:text-white rounded-xl transition-all flex items-center gap-1"
                  >
                    <span>Ver Ficha</span>
                    <ChevronRight size={14} />
                  </button>
                </div>

              </motion.div>
            );
          })}
        </div>
      )}

      {/* MODAL DETALLE DEL CLIENTE */}
      <AnimatePresence>
        {selectedClient && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setSelectedClient(null)}
              className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="fixed inset-0 m-auto z-50 w-full max-w-3xl max-h-[90vh] bg-[#0A182D] border border-gray-800 rounded-3xl p-6 md:p-8 overflow-y-auto shadow-2xl flex flex-col justify-between"
            >
              <div>
                {/* Header Modal */}
                <div className="flex items-center justify-between pb-4 border-b border-gray-800">
                  <div>
                    <span className="text-xs font-mono text-cyan-400 font-bold">{selectedClient.id}</span>
                    <h2 className="text-xl font-extrabold text-white">{selectedClient.name}</h2>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setWhatsAppModalClient(selectedClient)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-xs font-bold transition-colors cursor-pointer"
                      title="Abrir plantillas de WhatsApp auto-rellenadas"
                    >
                      <MessageSquare size={13} />
                      <span className="hidden sm:inline">Scripts WhatsApp</span>
                    </button>
                    <button
                      onClick={() => setSelectedClient(null)}
                      className="p-2 text-gray-400 hover:text-white hover:bg-gray-800 rounded-full"
                    >
                      <X size={20} />
                    </button>
                  </div>
                </div>

                {/* Info CRM Sync */}
                <div className="my-5 bg-[#05101F] border border-cyan-500/20 rounded-2xl p-4 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 bg-cyan-500/10 text-cyan-400 rounded-xl flex items-center justify-center font-bold text-xs">
                      CRM
                    </div>
                    <div>
                      <p className="text-[10px] text-gray-400 uppercase font-semibold">CRM Contact ID</p>
                      <p className="text-xs font-mono text-white font-bold">{selectedClient.ghlContactId}</p>
                    </div>
                  </div>
                  <button
                    onClick={() => copyToClipboard(selectedClient.ghlContactId, selectedClient.id)}
                    className="p-2 text-gray-400 hover:text-cyan-400"
                  >
                    {copiedId === selectedClient.id ? <Check size={16} className="text-emerald-400" /> : <Copy size={16} />}
                  </button>
                </div>

                {/* Estado real de la solicitud (Financiamiento/Seguros), solo lectura */}
                {(() => {
                  if (selectedClient.source === "ghl_sync") return null;
                  const cluster = resolvePipelineCluster(selectedClient.serviceId, selectedClient.serviceName);
                  if (!APPLICATION_STATUS_CLUSTERS.includes(cluster)) return null;
                  const { reviewStatus: selectedReviewStatus, creditRepairStatus: selectedCreditRepairStatus } = deriveCaseStatus(selectedClient, cluster);
                  const info =
                    cluster === "credit_repair"
                      ? CREDIT_REPAIR_STATUS_META[selectedCreditRepairStatus || "pending_verification"]
                      : REVIEW_STATUS_META[selectedReviewStatus];
                  const showSelectedFundingStage =
                    (cluster === "fondeo_rapido" || cluster === "real_estate") &&
                    selectedReviewStatus === "in_review" &&
                    isValidFundingStage(selectedClient.fundingStage);
                  const selectedFundingStageInfo = showSelectedFundingStage
                    ? FUNDING_STAGE_META[selectedClient.fundingStage as keyof typeof FUNDING_STAGE_META]
                    : null;
                  return (
                    <div className="mb-6 bg-[#05101F] border border-gray-800 rounded-2xl p-4 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold text-gray-400 uppercase">Estado de tu Solicitud (E360)</span>
                        <span className={`px-2.5 py-1 rounded-full border text-[10px] font-extrabold uppercase tracking-wider ${info.bg} ${info.color} ${info.border}`}>
                          {info.label}
                        </span>
                      </div>
                      {selectedFundingStageInfo && (
                        <div className="flex items-center justify-between pt-2 border-t border-gray-800">
                          <span className="text-[10px] font-bold text-gray-400 uppercase">Progreso</span>
                          <span className={`px-2.5 py-1 rounded-full border text-[10px] font-extrabold uppercase tracking-wider ${selectedFundingStageInfo.bg} ${selectedFundingStageInfo.color} ${selectedFundingStageInfo.border}`}>
                            {selectedFundingStageInfo.label}
                          </span>
                        </div>
                      )}
                      {selectedClient.adminNotes && (
                        <p className="text-xs text-gray-300 leading-relaxed pt-2 border-t border-gray-800">
                          {selectedClient.adminNotes}
                        </p>
                      )}
                    </div>
                  );
                })()}

                {/* Si el caso nació sin formulario (ej. "Referir Cliente"), permite
                    avisarle al cliente cuál es el paso que falta, con un solo clic */}
                {deriveCaseStatus(selectedClient).reviewStatus === "pending_docs" && (
                  <div className="mb-6 bg-amber-500/5 border border-amber-500/30 rounded-2xl p-4 space-y-2">
                    <p className="text-[10px] font-bold text-amber-400 uppercase">Falta el formulario oficial</p>
                    <p className="text-xs text-gray-300">
                      Este caso todavía no tiene ningún formulario ni documento — el cliente no sabe que le falta este paso.
                    </p>
                    <button
                      onClick={handleNotifyPending}
                      disabled={isNotifyingPending}
                      className="inline-flex items-center gap-1.5 px-3 py-2 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/30 rounded-lg text-[11px] font-bold transition-colors disabled:opacity-50"
                    >
                      <Mail size={13} />
                      {isNotifyingPending ? "Enviando..." : "Notificar al Cliente por Correo"}
                    </button>
                    {notifyPendingMsg && <p className="text-[11px] text-gray-400">{notifyPendingMsg}</p>}
                  </div>
                )}

                {/* Notas de E360 para el broker (solo lectura) */}
                {(loadingBrokerNotes || brokerNotes.length > 0) && (
                  <div className="mb-6 bg-[#05101F] border border-gray-800 rounded-2xl p-4 space-y-3">
                    <span className="text-[10px] font-bold text-gray-400 uppercase">Notas de E360 sobre tu Caso</span>
                    {loadingBrokerNotes ? (
                      <p className="text-xs text-gray-500">Cargando notas...</p>
                    ) : (
                      <div className="space-y-2 max-h-48 overflow-y-auto">
                        {brokerNotes.map((note) => (
                          <div key={note.id} className="flex gap-2.5">
                            <div className="w-7 h-7 rounded-full bg-cyan-500/10 text-cyan-400 flex items-center justify-center shrink-0">
                              <User size={13} />
                            </div>
                            <div className="flex-1 bg-[#0A182D] border border-gray-800 rounded-xl p-2.5">
                              <div className="flex items-center justify-between mb-1">
                                <span className="text-[10px] font-bold text-cyan-400">{note.authorName}</span>
                                <span className="text-[9px] text-gray-500">{new Date(note.createdAt).toLocaleString()}</span>
                              </div>
                              <p className="text-xs text-gray-300 whitespace-pre-wrap">{note.content}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Documentos del caso — adjuntar o corregir el PDF de la solicitud
                    después de la admisión inicial (antes solo se podía al crear el caso) */}
                <div className="mb-6 bg-[#05101F] border border-gray-800 rounded-2xl p-4 space-y-3">
                  <span className="text-[10px] font-bold text-gray-400 uppercase">Documentos del Caso</span>

                  {loadingCaseDocuments ? (
                    <p className="text-xs text-gray-500">Cargando documentos...</p>
                  ) : caseDocuments.length === 0 ? (
                    <p className="text-xs text-gray-500">Sin documentos adjuntos todavía.</p>
                  ) : (
                    <div className="space-y-2">
                      {caseDocuments.map((doc) => (
                        <a
                          key={doc.id}
                          href={doc.downloadUrl || undefined}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`flex items-center gap-2 px-3 py-2 bg-[#0A182D] border border-gray-800 rounded-xl text-xs transition-colors ${
                            doc.downloadUrl ? "text-cyan-400 hover:border-cyan-500/40" : "text-gray-500 pointer-events-none"
                          }`}
                        >
                          <FileText size={14} className="shrink-0" />
                          <span className="flex-1 truncate">{doc.fileName}</span>
                          <span className="text-[10px] text-gray-500 shrink-0">{new Date(doc.createdAt).toLocaleDateString()}</span>
                        </a>
                      ))}
                    </div>
                  )}

                  <label className="flex items-center gap-3 px-4 py-2.5 bg-[#0A182D] border border-dashed border-gray-700 rounded-xl cursor-pointer hover:border-cyan-500 transition-colors">
                    <Upload size={16} className="text-gray-500 shrink-0" />
                    <span className="text-xs text-gray-400 truncate">
                      {uploadingDocument ? "Subiendo..." : "Adjuntar o reemplazar documento (imagen o PDF, máx. 8MB)"}
                    </span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,application/pdf"
                      className="hidden"
                      disabled={uploadingDocument}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) handleUploadDocument(file);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  {documentUploadError && (
                    <p className="text-[11px] text-red-400">{documentUploadError}</p>
                  )}
                </div>

                {/* Cambio de Etapa */}
                <div className="mb-6 space-y-2">
                  <label className="block text-xs font-semibold text-gray-400 uppercase">Cambiar Etapa en Pipeline:</label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {Object.entries(stageLabels)
                      // "Aprobado"/"Pagado" y "Declinado" son resultados oficiales que
                      // solo staff puede determinar (vía /api/admin/cases) — el broker
                      // ya no puede empujarlos directo a GHL (ver /api/ghl/opportunities).
                      .filter(([stKey]) => !["rejected", "approved", "paid"].includes(stKey))
                      .map(([stKey, stInfo]) => (
                        <button
                          key={stKey}
                          onClick={() => handleUpdateStage(selectedClient.id, stKey as PipelineStage)}
                          className={`p-2.5 rounded-xl border text-xs font-bold text-left transition-all ${
                            selectedClient.stage === stKey
                              ? `${stInfo.bg} ${stInfo.color} border-current ring-1 ring-cyan-500/40`
                              : "bg-[#05101F] border-gray-800 text-gray-400 hover:text-white"
                          }`}
                        >
                          {stInfo.label}
                        </button>
                      ))}
                  </div>
                </div>

                {/* Detalles del Caso */}
                <div className="space-y-4 text-xs">
                  {(() => {
                    const canEditApplication = ["pending_docs", "in_review"].includes(deriveCaseStatus(selectedClient).reviewStatus);
                    const isCreditRepair = selectedClient.serviceId === "credit-repair";

                    if (!isEditingApplication) {
                      return (
                        <div className="bg-[#05101F]/50 border border-gray-800 p-4 rounded-2xl space-y-2">
                          <div className="flex items-center justify-between pb-1">
                            <span className="text-[10px] font-bold text-gray-500 uppercase">Datos de la Aplicación</span>
                            {canEditApplication && (
                              <button
                                type="button"
                                onClick={() => setIsEditingApplication(true)}
                                className="inline-flex items-center gap-1.5 text-[11px] font-bold text-cyan-400 hover:text-cyan-300"
                              >
                                <Edit3 size={12} /> Corregir Aplicación
                              </button>
                            )}
                          </div>
                          <div className="flex justify-between">
                            <span className="text-gray-400">Servicio:</span>
                            <span className="font-bold text-white">{selectedClient.serviceName}</span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-gray-400">Email:</span>
                            <span className="font-bold text-white">{selectedClient.email || "—"}</span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-gray-400">Teléfono:</span>
                            <span className="font-bold text-white">{selectedClient.phone || "—"}</span>
                          </div>
                          {selectedClient.source === "ghl_sync" ? (
                            <p className="text-[11px] text-gray-500 pt-1">
                              Contacto importado de tu CRM — aún no sometido a ningún servicio E360, así que no tiene monto ni comisión todavía.
                            </p>
                          ) : (
                            !isCreditRepair && (
                              <>
                                <div className="flex justify-between">
                                  <span className="text-gray-400">Monto Solicitado:</span>
                                  <span className="font-bold text-white">${(Number(selectedClient.amount) || 0).toLocaleString()}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="text-gray-400">Comisión Estimada Broker:</span>
                                  <span className="font-bold text-emerald-400">${(Number(selectedClient.estimatedCommission) || 0).toLocaleString()}</span>
                                </div>
                              </>
                            )
                          )}
                          <div className="flex justify-between">
                            <span className="text-gray-400">Fecha de Ingreso:</span>
                            <span className="text-gray-300 font-mono">{selectedClient.createdAt}</span>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div className="bg-[#05101F]/50 border border-cyan-500/30 p-4 rounded-2xl space-y-3">
                        <span className="text-[10px] font-bold text-cyan-400 uppercase">Corrigiendo Aplicación</span>

                        <div>
                          <label className="block text-[10px] font-semibold text-gray-400 uppercase mb-1">Nombre</label>
                          <input
                            type="text"
                            value={editForm.name}
                            onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                            className="w-full bg-[#0A182D] border border-gray-800 rounded-lg p-2.5 text-white focus:outline-none focus:border-cyan-500"
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] font-semibold text-gray-400 uppercase mb-1">Email</label>
                            <input
                              type="email"
                              value={editForm.email}
                              onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                              className="w-full bg-[#0A182D] border border-gray-800 rounded-lg p-2.5 text-white focus:outline-none focus:border-cyan-500"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-gray-400 uppercase mb-1">Teléfono</label>
                            <input
                              type="tel"
                              value={editForm.phone}
                              onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                              className="w-full bg-[#0A182D] border border-gray-800 rounded-lg p-2.5 text-white focus:outline-none focus:border-cyan-500"
                            />
                          </div>
                        </div>
                        {!isCreditRepair && (
                          <div>
                            <label className="block text-[10px] font-semibold text-gray-400 uppercase mb-1">Monto Solicitado ($)</label>
                            <input
                              type="number"
                              value={editForm.amount}
                              onChange={(e) => setEditForm({ ...editForm, amount: e.target.value })}
                              className="w-full bg-[#0A182D] border border-gray-800 rounded-lg p-2.5 text-white focus:outline-none focus:border-cyan-500"
                            />
                          </div>
                        )}
                        <div>
                          <label className="block text-[10px] font-semibold text-gray-400 uppercase mb-1">Notas</label>
                          <textarea
                            rows={3}
                            value={editForm.notes}
                            onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                            className="w-full bg-[#0A182D] border border-gray-800 rounded-lg p-2.5 text-white focus:outline-none focus:border-cyan-500 resize-none"
                          />
                        </div>

                        {editError && <p className="text-[11px] text-red-400">{editError}</p>}

                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={handleSaveCorrection}
                            disabled={editSaving}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 bg-cyan-500 hover:bg-cyan-400 text-black rounded-lg text-xs font-extrabold transition-colors disabled:opacity-50"
                          >
                            {editSaving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                            Guardar Corrección
                          </button>
                          <button
                            type="button"
                            onClick={() => { setIsEditingApplication(false); setEditError(""); }}
                            disabled={editSaving}
                            className="flex-1 py-2 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded-lg text-xs font-bold transition-colors disabled:opacity-50"
                          >
                            Cancelar
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                  <div>
                    <h4 className="font-bold text-gray-300 mb-1">Notas y Seguimiento:</h4>
                    <p className="bg-[#05101F] border border-gray-800 p-3.5 rounded-xl text-gray-300 leading-relaxed">
                      {selectedClient.notes}
                    </p>
                  </div>
                </div>

                {/* Portal Oficial de Documentos CRM (#2) */}
                <div className="mt-6">
                  <CrmDocumentPortalCard client={selectedClient} />
                </div>

                {/* Gestor de Tareas y Recordatorios por Caso (#3) */}
                <div className="mt-6">
                  {/* key=clientId: fuerza que React remonte el componente al
                      cambiar de cliente, en vez de reutilizar la instancia y
                      depender de un efecto para resincronizar el estado. */}
                  <CaseTasksSection key={selectedClient.id} clientId={selectedClient.id} clientName={selectedClient.name} />
                </div>

              </div>

              {/* Footer Modal */}
              <div className="mt-6 pt-4 border-t border-gray-800 flex justify-end">
                <button
                  onClick={() => setSelectedClient(null)}
                  className="px-6 py-2.5 bg-cyan-500 text-black font-extrabold rounded-xl text-xs"
                >
                  Cerrar Ficha
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* MODAL REFERIR NUEVO CLIENTE */}
      <AnimatePresence>
        {isAddModalOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsAddModalOpen(false)}
              className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="fixed inset-0 m-auto z-50 w-full max-w-lg max-h-[90vh] bg-[#0A182D] border border-gray-800 rounded-3xl p-6 md:p-8 overflow-y-auto shadow-2xl"
            >
              <div className="flex items-center justify-between pb-4 border-b border-gray-800 mb-6">
                <div>
                  <h2 className="text-xl font-extrabold text-white">Referir / Registrar Cliente</h2>
                  <p className="text-xs text-gray-400 mt-0.5">Se creará automáticamente en la subcuenta de CRM de {brokerName}</p>
                </div>
                <button
                  onClick={() => setIsAddModalOpen(false)}
                  className="p-2 text-gray-400 hover:text-white hover:bg-gray-800 rounded-full"
                >
                  <X size={20} />
                </button>
              </div>

              <form onSubmit={handleAddClient} className="space-y-4 text-xs">
                <div>
                  <label className="block font-semibold text-gray-300 uppercase mb-1">Nombre Completo o Empresa *</label>
                  <input
                    type="text"
                    required
                    value={newClientName}
                    onChange={(e) => setNewClientName(e.target.value)}
                    placeholder="Ej: Juan Pérez o Transportes Pérez LLC"
                    className="w-full bg-[#05101F] border border-gray-800 rounded-xl p-3 text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-gray-300 uppercase mb-1">Teléfono Directo *</label>
                    <input
                      type="text"
                      required
                      value={newClientPhone}
                      onChange={(e) => setNewClientPhone(e.target.value)}
                      placeholder="+1 (305) 000-0000"
                      className="w-full bg-[#05101F] border border-gray-800 rounded-xl p-3 text-white focus:outline-none focus:border-cyan-500"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-gray-300 uppercase mb-1">Correo Electrónico</label>
                    <input
                      type="email"
                      value={newClientEmail}
                      onChange={(e) => setNewClientEmail(e.target.value)}
                      placeholder="cliente@ejemplo.com"
                      className="w-full bg-[#05101F] border border-gray-800 rounded-xl p-3 text-white focus:outline-none focus:border-cyan-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-gray-300 uppercase mb-1">Servicio Solicitado *</label>
                    <select
                      value={newClientService}
                      onChange={(e) => setNewClientService(e.target.value)}
                      className="w-full bg-[#05101F] border border-gray-800 rounded-xl p-3 text-white focus:outline-none focus:border-cyan-500"
                    >
                      <option value="business-loan">Préstamo de Negocio (MCA)</option>
                      <option value="personal-loan">Préstamo Personal</option>
                      <option value="business-credit-cards">Tarjetas de Crédito de Negocio</option>
                      <option value="mortgage-loan">Préstamo Hipotecario DSCR/FHA</option>
                      <option value="credit-repair">Reparación de Crédito</option>
                      <option value="adios-deudas">AdiosDeudas — Negociación de Deudas</option>
                      <option value="incorporation">Registro de Compañía & EIN</option>
                      <option value="auto-insurance">Seguro de Auto Personal</option>
                      <option value="commercial-auto-insurance">Seguro Comercial & Trucking</option>
                      <option value="home-insurance">Seguro de Casa (Homeowners)</option>
                      <option value="business-insurance">Seguro de Negocio (General Liability)</option>
                      <option value="workers-comp">Seguro de Workers&apos; Compensation</option>
                      <option value="pos-services">Terminales de POS Merchant</option>
                    </select>
                  </div>
                  {newClientService === "credit-repair" ? (
                    <div>
                      <label className="block font-semibold text-gray-300 uppercase mb-1">Monto Estimado ($)</label>
                      <div className="w-full bg-[#05101F]/60 border border-gray-800 rounded-xl p-3 text-gray-500 text-[11px] normal-case font-normal">
                        No aplica — Reparación de Crédito no maneja monto ni comisión en el Hub.
                      </div>
                    </div>
                  ) : (
                    <div>
                      <label className="block font-semibold text-gray-300 uppercase mb-1">
                        {newClientService === "adios-deudas" ? "Monto Total de Deuda ($)" : "Monto Estimado ($)"}
                      </label>
                      <input
                        type="number"
                        value={newClientAmount}
                        onChange={(e) => setNewClientAmount(e.target.value)}
                        placeholder={newClientService === "adios-deudas" ? "20000" : "50000"}
                        className="w-full bg-[#05101F] border border-gray-800 rounded-xl p-3 text-white focus:outline-none focus:border-cyan-500"
                      />
                    </div>
                  )}
                </div>

                <div>
                  <label className="block font-semibold text-gray-300 uppercase mb-1">Notas Iniciales o Detalles</label>
                  <textarea
                    rows={3}
                    value={newClientNotes}
                    onChange={(e) => setNewClientNotes(e.target.value)}
                    placeholder="Describe brevemente las necesidades del cliente..."
                    className="w-full bg-[#05101F] border border-gray-800 rounded-xl p-3 text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div className="pt-4 flex items-center justify-end gap-3 border-t border-gray-800">
                  <button
                    type="button"
                    onClick={() => setIsAddModalOpen(false)}
                    className="px-4 py-2.5 text-gray-400 hover:text-white"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="px-6 py-2.5 bg-gradient-to-r from-cyan-400 to-blue-600 text-black font-extrabold rounded-xl text-xs shadow-[0_0_15px_rgba(0,224,240,0.2)]"
                  >
                    Guardar y Sincronizar CRM
                  </button>
                </div>
              </form>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* MODAL PLANTILLAS WHATSAPP 1-CLIC (#4) */}
      <WhatsAppQuickScriptsModal
        client={whatsAppModalClient}
        brokerName={brokerName}
        isOpen={Boolean(whatsAppModalClient)}
        onClose={() => setWhatsAppModalClient(null)}
      />

      <BusinessCreditIntakeModal
        isOpen={isBusinessCreditModalOpen}
        onClose={() => setIsBusinessCreditModalOpen(false)}
      />

      <UploadFeeProofModal
        client={uploadProofClient}
        isOpen={Boolean(uploadProofClient)}
        onClose={() => setUploadProofClient(null)}
        onSuccess={() => setUploadProofClient(null)}
      />

    </div>
  );
}
