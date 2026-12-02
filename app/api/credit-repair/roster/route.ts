import { NextResponse } from "next/server";
import { verifyAuthToken, adminDb } from "@/lib/firebase-admin";
import { resolveUserRole, hasPermission, getRoleDefinition } from "@/lib/roles";
import { VALID_MONITORING_STATUSES } from "@/lib/services/case-status";
import { sendMonitoringInactiveEmail } from "@/lib/email/send";
import { createNotification } from "@/lib/services/notification-service";
import { createRosterClient, listRosterClients, getRosterClient } from "@/lib/services/credit-repair-roster";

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

    const body = await request.json();
    const { name, email, phone, linkedBrokerId, linkedBrokerName, linkedBrokerEmail } = body;
    if (!name || !email) {
      return NextResponse.json({ error: "name y email son requeridos" }, { status: 400 });
    }

    const actingStaffSnap = await adminDb.collection("brokers").doc(user.uid).get();
    const actingStaffName = actingStaffSnap.data()?.displayName || actingStaffSnap.data()?.name || user.email || "Staff";

    const id = await createRosterClient({
      name: String(name).trim(),
      email: String(email).trim().toLowerCase(),
      phone: phone ? String(phone).trim() : undefined,
      linkedBrokerId: linkedBrokerId || undefined,
      linkedBrokerName: linkedBrokerName || undefined,
      linkedBrokerEmail: linkedBrokerEmail || undefined,
      createdByUid: user.uid,
      createdByName: actingStaffName
    });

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
