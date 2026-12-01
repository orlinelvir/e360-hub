import { NextResponse } from "next/server";
import { verifyAuthToken, adminDb } from "@/lib/firebase-admin";
import { resolveUserRole, hasPermission, getRoleDefinition } from "@/lib/roles";
import { createRosterClient, listRosterClients } from "@/lib/services/credit-repair-roster";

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
