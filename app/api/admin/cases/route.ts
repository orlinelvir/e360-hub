import { NextResponse, after } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { verifyAuthToken, adminDb, adminAuth } from "@/lib/firebase-admin";
import { resolveUserRole, hasPermission, getRoleDefinition } from "@/lib/roles";
import { resolvePipelineCluster } from "@/lib/service-routing";
import { sendCaseStatusEmail, sendCreditRepairStatusEmail, sendWelcomeApplicationEmail, sendMonitoringInactiveEmail } from "@/lib/email/send";
import { CaseEmailStatus } from "@/lib/email/templates/CaseStatusEmail";
import { CreditRepairEmailStatus } from "@/lib/email/templates/CreditRepairStatusEmail";
import { createNotification } from "@/lib/services/notification-service";
import { deleteBrokerClient } from "@/lib/services/case-service";
import {
  deriveCaseStatus,
  justGotVerified,
  VALID_REVIEW_STATUSES,
  VALID_CREDIT_REPAIR_STATUSES,
  VALID_FUNDING_STAGES,
  VALID_MONITORING_STATUSES,
  ReviewStatus,
  CreditRepairStatus
} from "@/lib/services/case-status";
import { updateCRCLead, CRCLeadType } from "@/lib/credit-repair-cloud";

const STATUS_LABELS: Record<CaseEmailStatus, string> = {
  approved: "aprobada",
  rejected: "declinada",
  funded: "fondeada"
};

const NOTIFIABLE_STATUSES: CaseEmailStatus[] = ["approved", "rejected", "funded"];

const CREDIT_REPAIR_STATUS_LABELS: Record<CreditRepairEmailStatus, string> = {
  active: "activo",
  paused: "pausado",
  cancelled: "cancelado",
  declined: "declinado",
  completed: "completado"
};

// "pending_verification" es el estado inicial, nunca una transición real —
// no amerita correo/notificación al broker.
const NOTIFIABLE_CREDIT_REPAIR_STATUSES: CreditRepairEmailStatus[] = ["active", "paused", "cancelled", "declined", "completed"];

// Mapeo a los "type" que soporta CRC (ver lib/credit-repair-cloud.ts) — "Lead"
// es el único usado hasta ahora (al crear). Sincronización best-effort: si
// CRC rechaza el ID (ver updateCRCLead) no debe tumbar el cambio de estado
// real, que vive en Firestore. "completed" no tiene un "type" de CRC que le
// corresponda (CRC no distingue "programa terminado con éxito" de
// "inactivo") — se deja sin sincronizar, igual que pending_verification.
const CRC_TYPE_BY_STATUS: Record<CreditRepairStatus, CRCLeadType | null> = {
  pending_verification: null,
  active: "Lead",
  paused: "Suspended",
  cancelled: "Inactive",
  declined: "Lead/Inactive",
  completed: null
};

export async function GET(request: Request) {
  const user = await verifyAuthToken(request);
  if (!user) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  if (!adminDb) {
    return NextResponse.json({ error: "Servidor no configurado" }, { status: 500 });
  }

  try {
    const userRole = await resolveUserRole(adminDb, user.uid, user.email);

    // Ver casos: cualquier rol con el permiso "view_cases" (o "all", que solo admin tiene) —
    // antes esto era una lista de role-IDs a mano que se desalineaba de ROLE_DEFINITIONS
    // (ej. sales_agent tiene view_cases pero no estaba en la lista).
    if (!hasPermission(userRole, "view_cases")) {
      return NextResponse.json(
        { error: "Acceso restringido. Se requiere rol de empleado o administrador." },
        { status: 403 }
      );
    }

    // Por defecto NUNCA se devuelven casos archivados (ver PATCH abajo) — la
    // vista "Archivados" del Master de Casos pide esto explícito.
    const { searchParams } = new URL(request.url);
    const includeArchived = searchParams.get("includeArchived") === "true";

    // Determinar qué clusters puede ver el usuario según su rol (admin ve todos, sin filtrar).
    const allowedClusters: string[] | null = userRole === "admin" ? null : (getRoleDefinition(userRole)?.allowedClusters ?? []);

    const brokersSnap = await adminDb.collection("brokers").get();
    const allCases: Array<{
      id: string;
      brokerId: string;
      brokerName: string;
      brokerEmail: string;
      brokerTier: string;
      name: string;
      email: string;
      phone: string;
      serviceName: string;
      serviceId?: string;
      pipelineCluster: string;
      amount: number;
      estimatedCommission: number;
      reviewStatus: string;
      syncStatus: string;
      createdAt: string;
      lastActivity?: string;
      notes?: string;
      adminNotes?: string;
      ghlContactId?: string;
      ghlOpportunityId?: string;
      feeRoundNumber?: number;
      feeRoundStatus?: string;
      creditRepairStatus?: string;
      officialFormConfirmed?: boolean;
      archived?: boolean;
      archivedAt?: string;
      archivedBy?: string;
      archivedReason?: string;
      // Solo fondeo_rapido/real_estate — sub-etapa visible para el broker
      // (ver lib/services/case-status.ts). El nombre del prestamista en sí
      // NUNCA viaja por aquí a propósito — ver /api/admin/cases/financing.
      fundingStage?: string;
      // Solo credit_repair — estado de la cuenta de monitoreo del cliente
      // (Credit Hero Score, SmartCredit, etc.), capturado a mano por staff.
      // A diferencia del prestamista, este SÍ es visible para el broker.
      monitoringStatus?: string;
      monitoringStatusUpdatedAt?: string;
      // Señal de "radar" de Credit Repair Cloud: ya se guardaba al admitir
      // (ver credit-repair-intake/route.ts) pero nunca se exponía aquí.
      crcSynced?: boolean;
      crcSyncError?: string;
      crcLeadId?: string;
    }> = [];

    await Promise.all(
      brokersSnap.docs.map(async (bDoc) => {
        const bData = bDoc.data();
        let brokerName = bData.displayName || bData.name;
        let brokerEmail = bData.email || "";
        // Si el doc de Firestore quedó incompleto (ej. auto-provisioning viejo
        // que no guardó displayName/email), cae al perfil real de Firebase
        // Auth antes de mostrar el UID crudo como "nombre" del broker.
        if ((!brokerName || !brokerEmail) && adminAuth) {
          try {
            const authUser = await adminAuth.getUser(bDoc.id);
            if (!brokerName) brokerName = authUser.displayName || authUser.email || undefined;
            if (!brokerEmail) brokerEmail = authUser.email || "";
          } catch {
            // El usuario tampoco existe en Auth — no queda más que el UID.
          }
        }
        brokerName = brokerName || bDoc.id;
        const brokerTier = bData.tier || "Junior Broker";

        const clientsSnap = await bDoc.ref.collection("clients").get();

        clientsSnap.docs.forEach((cDoc) => {
          const c = cDoc.data();

          // Contactos crudos sincronizados desde la subcuenta GHL del broker
          // (pestaña "Mis Clientes (CRM)") — nunca fueron una solicitud de
          // servicio real, solo viven en la misma subcolección por
          // conveniencia. "source" es la marca nueva; el texto fijo cubre los
          // que ya existían en Firestore antes de que existiera ese campo.
          if (c.source === "ghl_sync" || c.serviceName === "Cliente StartPoint CRM") {
            return;
          }

          // Por defecto excluir casos archivados (duplicados/inactivos
          // resueltos) — la vista "Archivados" del Master de Casos pide
          // includeArchived=true explícito para verlos.
          if (c.archived === true && !includeArchived) {
            return;
          }

          const amt = Number(c.amount) || 0;
          // Antes "0 || fallback" trataba un estimatedCommission real de 0
          // (ej. todo caso de Reparación de Crédito, que no maneja comisión)
          // como si no existiera, e inventaba $250 — Fernando fue explícito:
          // nada de costos/comisión inventados en el Hub. El fallback de
          // adivinar por % solo aplica cuando el campo de verdad no existe.
          const comm = c.estimatedCommission !== undefined && c.estimatedCommission !== null
            ? Number(c.estimatedCommission)
            : (amt > 0 ? Math.round(amt * 0.05) : 0);
          const cluster = resolvePipelineCluster(c.serviceId, c.serviceName);

          // Filtrar por permisos de vertical si corresponde
          if (allowedClusters && !allowedClusters.includes(cluster)) {
            return;
          }

          const { reviewStatus, syncStatus, creditRepairStatus } = deriveCaseStatus(c, cluster);

          allCases.push({
            id: cDoc.id,
            brokerId: bDoc.id,
            brokerName,
            brokerEmail,
            brokerTier,
            name: c.name || "Sin nombre",
            email: c.email || "",
            phone: c.phone || "",
            serviceName: c.serviceName || c.serviceId || "Servicio",
            serviceId: c.serviceId,
            pipelineCluster: cluster,
            amount: amt,
            estimatedCommission: comm,
            reviewStatus,
            syncStatus,
            createdAt: c.createdAt || "",
            lastActivity: c.lastActivity,
            notes: c.notes,
            adminNotes: c.adminNotes,
            ghlContactId: c.ghlContactId,
            ghlOpportunityId: c.ghlOpportunityId,
            feeRoundNumber: c.feeRoundNumber,
            feeRoundStatus: c.feeRoundStatus,
            creditRepairStatus,
            officialFormConfirmed: c.officialFormConfirmed,
            archived: c.archived === true,
            archivedAt: c.archivedAt,
            archivedBy: c.archivedBy,
            archivedReason: c.archivedReason,
            fundingStage: c.fundingStage,
            monitoringStatus: c.monitoringStatus,
            monitoringStatusUpdatedAt: c.monitoringStatusUpdatedAt,
            crcSynced: c.crcSynced,
            crcSyncError: c.crcSyncError,
            crcLeadId: c.crcLeadId,
          });
        });
      })
    );

    // Ordenar de más reciente a más antiguo
    allCases.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    return NextResponse.json({ cases: allCases, total: allCases.length });
  } catch (error) {
    console.error("Admin cases GET error:", error);
    const message = error instanceof Error ? error.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const user = await verifyAuthToken(request);
  if (!user) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  if (!adminDb) {
    return NextResponse.json({ error: "Servidor no configurado" }, { status: 500 });
  }

  try {
    const role = await resolveUserRole(adminDb, user.uid, user.email);

    // Editar casos: cualquier rol con permiso "edit_cases" (o "all") — antes exigía
    // admin estricto aunque los especialistas (underwriter_mca, specialist_*) tienen
    // este permiso definido en su rol y no podían usarlo.
    if (!hasPermission(role, "edit_cases")) {
      return NextResponse.json(
        { error: "Acceso restringido. Se requiere permiso para editar casos." },
        { status: 403 }
      );
    }

    const body = await request.json();
    const {
      brokerId,
      clientId,
      reviewStatus,
      adminNotes,
      estimatedCommission,
      statusReason,
      archived,
      archivedReason,
      fundingStage,
      monitoringStatus,
      notifyMonitoringInactive,
      monitoringStatusReason
    } = body;

    if (!brokerId || !clientId) {
      return NextResponse.json({ error: "brokerId y clientId son requeridos" }, { status: 400 });
    }

    const actingStaffSnap = await adminDb.collection("brokers").doc(user.uid).get();
    const actingStaffName = actingStaffSnap.data()?.displayName || actingStaffSnap.data()?.name || user.email || "Staff";

    const clientRef = adminDb.collection("brokers").doc(brokerId).collection("clients").doc(clientId);
    const clientSnap = await clientRef.get();

    if (!clientSnap.exists) {
      return NextResponse.json({ error: "Caso no encontrado" }, { status: 404 });
    }

    const client = clientSnap.data()!;
    const clientCluster = resolvePipelineCluster(client.serviceId, client.serviceName);
    const isCreditRepairCase = clientCluster === "credit_repair";

    // Reparación de Crédito tiene su propio vocabulario de estado
    // (Activo/Pausado/Cancelado/Declinado) — "Aprobado/Fondeado" no aplica a
    // una suscripción de $10/mes. Ver lib/services/case-status.ts.
    if (reviewStatus !== undefined) {
      const validStatuses: string[] = isCreditRepairCase ? VALID_CREDIT_REPAIR_STATUSES : VALID_REVIEW_STATUSES;
      if (!validStatuses.includes(reviewStatus)) {
        return NextResponse.json({ error: "reviewStatus inválido" }, { status: 400 });
      }
    }

    // Sub-etapa de prestamista — solo tiene sentido en Financiamiento/Real
    // Estate (ver lib/services/case-status.ts). `null` la limpia.
    const isFinancingCluster = clientCluster === "fondeo_rapido" || clientCluster === "real_estate";
    if (fundingStage !== undefined && fundingStage !== null) {
      if (!isFinancingCluster) {
        return NextResponse.json({ error: "fundingStage solo aplica a Financiamiento/Real Estate" }, { status: 400 });
      }
      if (!VALID_FUNDING_STAGES.includes(fundingStage)) {
        return NextResponse.json({ error: "fundingStage inválido" }, { status: 400 });
      }
    }

    // Estado de la cuenta de monitoreo — solo tiene sentido en Reparación de
    // Crédito (ver lib/services/case-status.ts). `null` la limpia.
    if (monitoringStatus !== undefined && monitoringStatus !== null) {
      if (!isCreditRepairCase) {
        return NextResponse.json({ error: "monitoringStatus solo aplica a Reparación de Crédito" }, { status: 400 });
      }
      if (!VALID_MONITORING_STATUSES.includes(monitoringStatus)) {
        return NextResponse.json({ error: "monitoringStatus inválido" }, { status: 400 });
      }
    }

    // Un especialista solo puede editar casos de su propio cluster (admin no tiene restricción).
    if (role !== "admin") {
      const allowedClusters = getRoleDefinition(role)?.allowedClusters ?? [];
      if (!allowedClusters.includes(clientCluster)) {
        return NextResponse.json(
          { error: "Acceso restringido. Este caso no pertenece a tu vertical asignada." },
          { status: 403 }
        );
      }
    }

    const { reviewStatus: previousReviewStatus, creditRepairStatus: previousCreditRepairStatus } = deriveCaseStatus(client, clientCluster);

    const updatePayload: Record<string, unknown> = {
      lastActivity: `Actualizado por Admin: ${new Date().toLocaleDateString()}`,
      // Quién tocó el caso por última vez — antes nada registraba esto, lo
      // que hacía imposible medir actividad real de staff por persona.
      updatedByUid: user.uid,
      updatedByName: actingStaffName,
      // Timestamp ISO real (lastActivity de arriba es solo texto legible, no
      // sirve para filtrar por fecha) — lo necesita el panel de Actividad del Staff.
      updatedAt: new Date().toISOString()
    };

    if (reviewStatus !== undefined) updatePayload.status = reviewStatus;
    if (adminNotes !== undefined) updatePayload.adminNotes = adminNotes;
    // Reparación de Crédito no maneja comisión en el Hub — es algo que el
    // broker decide directamente, no algo que el staff fije desde acá. Se
    // ignora server-side (no solo se oculta en la UI) para que ningún
    // cliente de la API pueda colarla igual.
    if (estimatedCommission !== undefined && clientCluster !== "credit_repair") {
      updatePayload.estimatedCommission = Number(estimatedCommission);
    }
    if (fundingStage !== undefined) {
      updatePayload.fundingStage = fundingStage === null ? FieldValue.delete() : fundingStage;
    }
    if (monitoringStatus !== undefined) {
      if (monitoringStatus === null) {
        updatePayload.monitoringStatus = FieldValue.delete();
        updatePayload.monitoringStatusUpdatedAt = FieldValue.delete();
      } else {
        updatePayload.monitoringStatus = monitoringStatus;
        updatePayload.monitoringStatusUpdatedAt = new Date().toISOString();
      }
    }

    // Archivado — reversible, no es el borrado permanente (DELETE abajo).
    // Al archivar se estampa quién/cuándo (mismo patrón que updatedByUid/
    // updatedByName); al desarchivar se limpian esos campos.
    if (archived !== undefined) {
      updatePayload.archived = Boolean(archived);
      if (archived === true) {
        updatePayload.archivedAt = new Date().toISOString();
        updatePayload.archivedBy = actingStaffName;
        if (archivedReason !== undefined) updatePayload.archivedReason = archivedReason;
      } else {
        updatePayload.archivedAt = FieldValue.delete();
        updatePayload.archivedBy = FieldValue.delete();
        updatePayload.archivedReason = FieldValue.delete();
      }
    }

    await clientRef.update(updatePayload);

    const brokerSnap = await adminDb.collection("brokers").doc(brokerId).get();
    const brokerData = brokerSnap.data();
    const brokerEmail = brokerData?.email || "";
    const brokerName = brokerData?.displayName || brokerData?.name || "Broker";

    // Avisar al broker de que la cuenta de monitoreo de su cliente quedó
    // inactiva/sin pagar — dato 100% manual (CRC no lo expone por API, ver
    // lib/credit-repair-cloud.ts), así que el staff lo dispara con un clic
    // explícito (notifyMonitoringInactive:true) en vez de mandar correo en
    // cada guardado del dropdown de estado.
    if (isCreditRepairCase && monitoringStatus === "inactive" && notifyMonitoringInactive && brokerEmail) {
      const platformSnap = await clientRef.collection("creditRepairCase").doc("case").get();
      const platformName = (platformSnap.exists && platformSnap.data()?.existingPlatform) || "su plataforma de monitoreo";

      after(() =>
        sendMonitoringInactiveEmail({
          brokerEmail,
          brokerName,
          clientName: client.name || "Cliente",
          platformName,
          reason: monitoringStatusReason ? String(monitoringStatusReason).trim() : undefined
        })
      );

      after(() =>
        createNotification(brokerId, {
          title: "Cuenta de monitoreo inactiva",
          message: `${client.name || "Cliente"} — la cuenta de ${platformName} quedó inactiva/sin pagar.`,
          link: "clientes"
        })
      );
    }

    // El broker se entera de que "recibimos la aplicación" justo cuando el
    // caso sale de "Pendiente de Documentos" por primera vez — ej. un caso
    // creado sin gate (Referir Cliente) que un admin confirma manualmente
    // tras revisar la documentación por fuera del sistema. Nunca le llega
    // directo al cliente — JP fue explícito: el cliente firmó contrato con
    // el broker, no con E360, así que toda comunicación pasa por el broker.
    // El "recibimos tu aplicación" de arriba no aplica a Reparación de
    // Crédito — su propio correo de solicitud nueva ya existe
    // (sendNewCreditRepairApplicationEmail) y "pending_docs" ahí significa
    // "pendiente de verificación", no "falta el formulario oficial".
    if (!isCreditRepairCase && reviewStatus !== undefined && justGotVerified(previousReviewStatus, reviewStatus as ReviewStatus) && brokerEmail) {
      after(() =>
        sendWelcomeApplicationEmail({
          brokerEmail,
          brokerName,
          clientName: client.name || "Cliente",
          serviceName: client.serviceName || client.serviceId || "tu solicitud"
        })
      );
    }

    if (isCreditRepairCase) {
      // Notificar solo si el estado realmente cambió a uno de los 4 estados
      // relevantes ("pending_verification" es el inicial, nunca una
      // transición real que amerite correo).
      if (
        reviewStatus !== undefined &&
        reviewStatus !== previousCreditRepairStatus &&
        NOTIFIABLE_CREDIT_REPAIR_STATUSES.includes(reviewStatus as CreditRepairEmailStatus)
      ) {
        const newStatus = reviewStatus as CreditRepairEmailStatus;

        after(() =>
          sendCreditRepairStatusEmail({
            brokerEmail,
            brokerName,
            clientName: client.name || "Cliente",
            status: newStatus,
            reason: statusReason ? String(statusReason).trim() : undefined,
          })
        );

        after(() =>
          createNotification(brokerId, {
            title: `Reparación de Crédito ${CREDIT_REPAIR_STATUS_LABELS[newStatus]}`,
            message: `${client.name || "Cliente"} — Reparación de Crédito`,
            link: "clientes"
          })
        );

        // Sincronización best-effort con CRC (ver updateCRCLead en
        // lib/credit-repair-cloud.ts) — nunca debe tumbar el cambio de
        // estado real, que ya quedó guardado en Firestore arriba. El ID que
        // acepta updateRecord sigue sin confirmar (ver comentario en
        // updateCRCLead), así que esto puede fallar silenciosamente hasta
        // tener la doc oficial de CRC.
        const crcLeadId = client.crcLeadId as string | undefined;
        const crcType = CRC_TYPE_BY_STATUS[newStatus as CreditRepairStatus];
        const crcApiAuthKey = process.env.CRC_API_AUTH_KEY;
        const crcSecretKey = process.env.CRC_SECRET_KEY;
        if (crcLeadId && crcType && crcApiAuthKey && crcSecretKey) {
          after(async () => {
            try {
              const result = await updateCRCLead(crcLeadId, crcType, { apiAuthKey: crcApiAuthKey, secretKey: crcSecretKey });
              if (!result.success) {
                console.error("Error sincronizando estado con Credit Repair Cloud:", result.errorCode, result.errorMessage, result.raw);
              }
            } catch (error) {
              console.error("Error llamando a updateRecord de Credit Repair Cloud:", error);
            }
          });
        }
      }
    } else if (reviewStatus !== undefined && reviewStatus !== previousReviewStatus && NOTIFIABLE_STATUSES.includes(reviewStatus)) {
      // Notificar al broker por correo solo si el status realmente cambió a uno de
      // los 3 estados relevantes (evita reenviar en cada guardado de comisión/notas).
      after(() =>
        sendCaseStatusEmail({
          brokerEmail,
          brokerName,
          clientName: client.name || "Cliente",
          serviceName: client.serviceName || client.serviceId || "Servicio",
          status: reviewStatus,
          amount: Number(client.amount) || undefined,
          reason: statusReason ? String(statusReason).trim() : undefined,
        })
      );

      after(() =>
        createNotification(brokerId, {
          title: `Solicitud ${STATUS_LABELS[reviewStatus as CaseEmailStatus]}`,
          message: `${client.name || "Cliente"} — ${client.serviceName || client.serviceId || "Servicio"}`,
          link: "clientes"
        })
      );
    }

    return NextResponse.json({ success: true, updated: updatePayload });
  } catch (error) {
    console.error("Admin cases PATCH error:", error);
    const message = error instanceof Error ? error.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// Borrado de admisiones/casos — más sensible e irreversible que PATCH, así que
// se exige rol admin estricto (no solo el permiso "edit_cases", que también
// tienen los especialistas de vertical). Caso de uso real: admisiones
// duplicadas por doble envío del formulario de intake (sin validación contra
// duplicados — ver lib/services/case-service.ts). Pensado para usarse desde
// el panel de admin, nunca por el broker.
export async function DELETE(request: Request) {
  const user = await verifyAuthToken(request);
  if (!user) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  if (!adminDb) {
    return NextResponse.json({ error: "Servidor no configurado" }, { status: 500 });
  }

  try {
    const role = await resolveUserRole(adminDb, user.uid, user.email);
    if (role !== "admin") {
      return NextResponse.json({ error: "Solo un administrador puede eliminar una admisión." }, { status: 403 });
    }

    const body = await request.json();
    const { brokerId, clientId, confirmName } = body;

    if (!brokerId || !clientId || !confirmName) {
      return NextResponse.json({ error: "brokerId, clientId y confirmName son requeridos" }, { status: 400 });
    }

    const clientRef = adminDb.collection("brokers").doc(brokerId).collection("clients").doc(clientId);
    const clientSnap = await clientRef.get();
    if (!clientSnap.exists) {
      return NextResponse.json({ error: "Caso no encontrado" }, { status: 404 });
    }

    const actualName = (clientSnap.data()!.name || "").trim().toLowerCase();
    // Defensa contra borrar el duplicado equivocado: el admin debe escribir
    // el nombre exacto del cliente que está viendo antes de que el botón se
    // active (ver AdminCasesTab.tsx) — esto solo confirma que el servidor
    // recibió ese mismo nombre, no reemplaza esa verificación visual.
    if (actualName !== String(confirmName).trim().toLowerCase()) {
      return NextResponse.json({ error: "El nombre de confirmación no coincide con el del caso." }, { status: 400 });
    }

    const actingStaffSnap = await adminDb.collection("brokers").doc(user.uid).get();
    const actingStaffName = actingStaffSnap.data()?.displayName || actingStaffSnap.data()?.name || user.email || "Staff";

    const result = await deleteBrokerClient(brokerId, clientId);

    try {
      await adminDb.collection("adminDeletionLog").add({
        brokerId,
        clientId,
        clientName: result.clientName,
        ghlContactId: result.ghlContactId || null,
        ghlOpportunityId: result.ghlOpportunityId || null,
        notesDeleted: result.notesDeleted,
        documentsDeleted: result.documentsDeleted,
        storageFilesDeleted: result.storageFilesDeleted,
        deletedByUid: user.uid,
        deletedByName: actingStaffName,
        deletedAt: new Date().toISOString()
      });
    } catch (error) {
      console.error("Error guardando bitácora de borrado (el borrado ya se completó):", error);
    }

    return NextResponse.json({ success: true, deleted: result });
  } catch (error) {
    console.error("Admin cases DELETE error:", error);
    const message = error instanceof Error ? error.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
