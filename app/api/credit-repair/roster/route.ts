import { NextResponse } from "next/server";
import { verifyAuthToken, adminDb, adminAuth } from "@/lib/firebase-admin";
import { resolveUserRole, hasPermission, getRoleDefinition } from "@/lib/roles";
import { VALID_MONITORING_STATUSES } from "@/lib/services/case-status";
import { sendMonitoringInactiveEmail } from "@/lib/email/send";
import { createNotification } from "@/lib/services/notification-service";
import { createRosterClient, listRosterClients, getRosterClient } from "@/lib/services/credit-repair-roster";
import { findCreditRepairConflicts } from "@/lib/services/credit-repair-conflicts";

// El alta recorre los clientes de todos los brokers para buscar duplicados: dejar margen.
export const maxDuration = 60;

const FIRESTORE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * Roster de Reparación de Crédito que NO vive bajo un broker (sin broker
 * real detrás, o el propio broker es el cliente — ver
 * lib/services/credit-repair-roster.ts). Los casos ya admitidos en
 * brokers/{uid}/clients/{cid} NO aparecen aquí — la pantalla del Centro de
 * Rondas los trae por separado desde /api/admin/cases y los combina.
 */
export async function GET(request: Request) {
  const user = await verifyAuthToken(request);
  if (!user) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  if (!adminDb) {
    return NextResponse.json({ error: "Servidor no configurado" }, { status: 500 });
  }

  try {
    const role = await resolveUserRole(adminDb, user.uid, user.email);
    if (!hasPermission(role, "view_cases")) {
      return NextResponse.json({ error: "Acceso restringido. Se requiere permiso para ver casos." }, { status: 403 });
    }
    if (role !== "admin") {
      const allowedClusters = getRoleDefinition(role)?.allowedClusters ?? [];
      if (!allowedClusters.includes("credit_repair")) {
        return NextResponse.json({ clients: [] });
      }
    }

    const clients = await listRosterClients();
    return NextResponse.json({ clients });
  } catch (error) {
    console.error("Credit-repair roster GET error:", error);
    const message = error instanceof Error ? error.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const user = await verifyAuthToken(request);
  if (!user) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  if (!adminDb) {
    return NextResponse.json({ error: "Servidor no configurado" }, { status: 500 });
  }

  try {
    const role = await resolveUserRole(adminDb, user.uid, user.email);
    if (!hasPermission(role, "edit_cases")) {
      return NextResponse.json({ error: "Acceso restringido. Se requiere permiso para editar casos." }, { status: 403 });
    }
    if (role !== "admin") {
      const allowedClusters = getRoleDefinition(role)?.allowedClusters ?? [];
      if (!allowedClusters.includes("credit_repair")) {
        return NextResponse.json({ error: "Acceso restringido. Esta vertical no está en tu rol asignado." }, { status: 403 });
      }
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Cuerpo de la solicitud inválido" }, { status: 400 });
    }
    const { name, email, phone, linkedBrokerId, linkedBrokerName, linkedBrokerEmail, force } = body;
    if (!name || !email) {
      return NextResponse.json({ error: "name y email son requeridos" }, { status: 400 });
    }
    const clientEmail = String(email).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail) || clientEmail.length > 254) {
      return NextResponse.json({ error: "El correo del cliente no es válido" }, { status: 400 });
    }

    // Broker asociado: si viene un ID, nombre y correo se leen de su perfil (no se
    // confía en lo que mande el navegador). Sin ID, se aceptan los datos escritos a
    // mano — para un broker que no está registrado en el Hub.
    let brokerId: string | undefined;
    let brokerName: string | undefined = linkedBrokerName ? String(linkedBrokerName).trim() : undefined;
    let brokerEmail: string | undefined = linkedBrokerEmail ? String(linkedBrokerEmail).trim().toLowerCase() : undefined;
    if (linkedBrokerId) {
      brokerId = String(linkedBrokerId).trim();
      if (!FIRESTORE_ID_RE.test(brokerId)) {
        return NextResponse.json({ error: "El broker seleccionado no es válido" }, { status: 400 });
      }
      const brokerSnap = await adminDb.collection("brokers").doc(brokerId).get();
      if (!brokerSnap.exists) {
        return NextResponse.json({ error: "El broker seleccionado ya no existe. Recarga la lista." }, { status: 404 });
      }
      const bData = brokerSnap.data() || {};
      brokerEmail = String(bData.email || "").trim().toLowerCase() || undefined;
      let resolvedName = String(bData.displayName || bData.name || "").trim();
      // Igual que el directorio y el Panorama: si el perfil no trae correo o nombre, se
      // completan desde Firebase Auth (el selector de la pantalla ya los muestra así).
      if ((!brokerEmail || !resolvedName) && adminAuth) {
        try {
          const authUser = await adminAuth.getUser(brokerId);
          if (!brokerEmail) brokerEmail = String(authUser.email || "").trim().toLowerCase() || undefined;
          if (!resolvedName) resolvedName = String(authUser.displayName || "").trim();
        } catch {
          // El usuario tampoco existe en Auth: queda lo que haya.
        }
      }
      brokerName = resolvedName || brokerEmail || undefined;
    }

    // El broker es su propio cliente (perfil interno): no es "un cliente más del broker",
    // así que ni choca con su marca "sin clientes" ni se la cambia.
    const isSelfClient = Boolean(brokerEmail) && brokerEmail === clientEmail;

    // Un cliente que ya está admitido por un broker (o ya en el roster) recibiría
    // las rondas por dos caminos. Se avisa; el staff puede confirmar y crearlo igual.
    // Con force=true el staff ya confirmó: no se repite el barrido (que es lo costoso).
    if (force !== true) {
      const conflicts = await findCreditRepairConflicts(adminDb, {
        clientEmail,
        linkedBrokerId: isSelfClient ? undefined : brokerId
      });
      if (conflicts.length > 0) {
        return NextResponse.json(
          { error: "Este cliente podría estar duplicado.", code: "conflict", conflicts },
          { status: 409 }
        );
      }
    }

    const actingStaffSnap = await adminDb.collection("brokers").doc(user.uid).get();
    const actingStaffName = actingStaffSnap.data()?.displayName || actingStaffSnap.data()?.name || user.email || "Staff";

    const id = await createRosterClient({
      name: String(name).trim(),
      email: clientEmail,
      phone: phone ? String(phone).trim() : undefined,
      linkedBrokerId: brokerId,
      linkedBrokerName: brokerName,
      linkedBrokerEmail: brokerEmail,
      createdByUid: user.uid,
      createdByName: actingStaffName
    });

    // Un broker con un cliente de crédito en el roster ya "tiene clientes": si no
    // estaba marcado (o estaba marcado "sin clientes" y el staff confirmó), se corrige.
    // Es de mejor esfuerzo: el cliente ya quedó creado y un fallo aquí no debe hacer
    // que el staff reintente el alta (duplicaría el cliente).
    if (brokerId && !isSelfClient) {
      try {
        const brokerRef = adminDb.collection("brokers").doc(brokerId);
        const flag = (await brokerRef.get()).data()?.creditRepairFlag;
        if (flag !== "has_clients") {
          await brokerRef.update({
            creditRepairFlag: "has_clients",
            creditRepairFlagUpdatedAt: new Date().toISOString(),
            creditRepairFlagUpdatedBy: user.uid
          });
        }
      } catch (markErr) {
        console.error(`Roster: no se pudo marcar al broker ${brokerId} como "tiene clientes":`, markErr);
      }
    }

    return NextResponse.json({ success: true, id });
  } catch (error) {
    console.error("Credit-repair roster POST error:", error);
    const message = error instanceof Error ? error.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * Estado de cuenta de monitoreo para clientes del roster directo — mismo
 * campo/correo que ya existe para casos admitidos (ver PATCH en
 * app/api/admin/cases/route.ts), pero ese endpoint solo opera sobre
 * brokers/{uid}/clients/{cid}. Sin esto, el caso real que motivó este
 * roster (el broker que es su propio cliente, o un cliente sin broker) se
 * quedaba sin forma de marcar/avisar que su cuenta de monitoreo está inactiva.
 */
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
    if (!hasPermission(role, "edit_cases")) {
      return NextResponse.json({ error: "Acceso restringido. Se requiere permiso para editar casos." }, { status: 403 });
    }
    if (role !== "admin") {
      const allowedClusters = getRoleDefinition(role)?.allowedClusters ?? [];
      if (!allowedClusters.includes("credit_repair")) {
        return NextResponse.json({ error: "Acceso restringido. Esta vertical no está en tu rol asignado." }, { status: 403 });
      }
    }

    const body = await request.json();
    const { id, monitoringStatus, notifyMonitoringInactive, monitoringStatusReason } = body;
    if (!id) {
      return NextResponse.json({ error: "id es requerido" }, { status: 400 });
    }
    if (monitoringStatus !== undefined && !VALID_MONITORING_STATUSES.includes(monitoringStatus)) {
      return NextResponse.json({ error: "monitoringStatus inválido" }, { status: 400 });
    }

    const client = await getRosterClient(id);
    if (!client) {
      return NextResponse.json({ error: "Cliente no encontrado" }, { status: 404 });
    }

    if (monitoringStatus !== undefined) {
      await adminDb.collection("creditRepairClients").doc(id).update({
        monitoringStatus,
        monitoringStatusUpdatedAt: new Date().toISOString()
      });
    }

    if (monitoringStatus === "inactive" && notifyMonitoringInactive && client.linkedBrokerEmail) {
      const platformName = client.existingPlatform || "su plataforma de monitoreo";
      await sendMonitoringInactiveEmail({
        brokerEmail: client.linkedBrokerEmail,
        brokerName: client.linkedBrokerName || "Broker",
        clientName: client.name,
        platformName,
        reason: monitoringStatusReason ? String(monitoringStatusReason).trim() : undefined
      });
      if (client.linkedBrokerId) {
        await createNotification(client.linkedBrokerId, {
          title: "Cuenta de monitoreo inactiva",
          message: `${client.name} — la cuenta de ${platformName} quedó inactiva/sin pagar.`,
          link: "clientes"
        });
      }
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Credit-repair roster PATCH error:", error);
    const message = error instanceof Error ? error.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
