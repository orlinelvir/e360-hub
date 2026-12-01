import { NextResponse } from "next/server";
import type { QueryDocumentSnapshot } from "firebase-admin/firestore";
import { verifyAuthToken, adminDb, adminStorage } from "@/lib/firebase-admin";
import { resolveUserRole, hasPermission, getRoleDefinition } from "@/lib/roles";
import { resolvePipelineCluster } from "@/lib/service-routing";
import { resolveCaseDocRef, CreditRepairCaseRef } from "@/lib/services/credit-repair-roster";

const SIGNED_URL_EXPIRY_MS = 15 * 60 * 1000;

async function authorize(request: Request) {
  const user = await verifyAuthToken(request);
  if (!user) return { error: NextResponse.json({ error: "No autorizado" }, { status: 401 }) };
  if (!adminDb) return { error: NextResponse.json({ error: "Servidor no configurado" }, { status: 500 }) };
  const role = await resolveUserRole(adminDb, user.uid, user.email);
  return { user, role };
}

async function signProofUrl(proofPath: string | undefined): Promise<string | null> {
  if (!proofPath || !adminStorage) return null;
  try {
    const [url] = await adminStorage.bucket().file(proofPath).getSignedUrl({
      action: "read",
      expires: Date.now() + SIGNED_URL_EXPIRY_MS
    });
    return url;
  } catch (err) {
    console.error(`No se pudo generar URL firmada para ${proofPath}:`, err);
    return null;
  }
}

/**
 * Tablero de radar de Fees de Reparación de Crédito — "💳 Fees" en
 * AdminCasesTab.tsx. Sin brokerId/clientId: una fila por caso con SOLO su
 * ronda más reciente (igual que hace el cron para decidir si ya toca crear la
 * siguiente). Con brokerId+clientId: historial completo de ese caso (usado
 * dentro del modal de detalle de un caso puntual).
 */
export async function GET(request: Request) {
  const auth = await authorize(request);
  if (auth.error) return auth.error;
  const { role } = auth;

  if (!hasPermission(role!, "view_cases")) {
    return NextResponse.json({ error: "Acceso restringido. Se requiere permiso para ver casos." }, { status: 403 });
  }

  if (!adminDb) {
    return NextResponse.json({ error: "Servidor no configurado" }, { status: 500 });
  }

  const { searchParams } = new URL(request.url);
  const brokerId = searchParams.get("brokerId");
  const clientId = searchParams.get("clientId");
  // Caso solo-roster (sin broker, ver lib/services/credit-repair-roster.ts) —
  // mismo historial de fees, distinta ruta de origen.
  const rosterClientId = searchParams.get("rosterClientId");

  try {
    if ((brokerId && clientId) || rosterClientId) {
      // Historial completo de un caso puntual.
      const caseRef: CreditRepairCaseRef = rosterClientId ? { rosterClientId } : { brokerId: brokerId!, clientId: clientId! };
      const clientRef = resolveCaseDocRef(caseRef);
      const clientSnap = await clientRef.get();
      if (!clientSnap.exists) {
        return NextResponse.json({ error: "Caso no encontrado" }, { status: 404 });
      }
      const client = clientSnap.data()!;
      // Un caso solo-roster siempre es credit_repair por definición (no tiene
      // serviceId/serviceName que resolver).
      const cluster = rosterClientId ? "credit_repair" : resolvePipelineCluster(client.serviceId, client.serviceName);
      if (cluster !== "credit_repair") {
        return NextResponse.json({ error: "El seguimiento de fees solo aplica a Reparación de Crédito" }, { status: 400 });
      }
      if (role !== "admin") {
        const allowedClusters = getRoleDefinition(role!)?.allowedClusters ?? [];
        if (!allowedClusters.includes(cluster)) {
          return NextResponse.json({ error: "Acceso restringido. Este caso no pertenece a tu vertical asignada." }, { status: 403 });
        }
      }

      const roundsSnap = await clientRef.collection("feeRounds").orderBy("roundNumber", "desc").get();
      const rounds = await Promise.all(
        roundsSnap.docs.map(async (d) => {
          const r = d.data();
          return { id: d.id, ...r, proofUrl: await signProofUrl(r.proofPath) };
        })
      );

      return NextResponse.json({ rounds });
    }

    // Vista general (radar): una fila por caso, solo la ronda más reciente.
    const allowedClusters: string[] | null = role === "admin" ? null : (getRoleDefinition(role!)?.allowedClusters ?? []);
    if (allowedClusters && !allowedClusters.includes("credit_repair")) {
      return NextResponse.json({ cases: [] });
    }

    const snap = await adminDb.collectionGroup("feeRounds").get();
    const byLead = new Map<string, QueryDocumentSnapshot>();
    for (const d of snap.docs) {
      const leadId = d.data().leadId as string | undefined;
      if (!leadId) continue;
      const existing = byLead.get(leadId);
      if (!existing || (Number(d.data().roundNumber) || 0) > (Number(existing.data().roundNumber) || 0)) {
        byLead.set(leadId, d);
      }
    }

    const brokerCache = new Map<string, { name: string }>();
    const cases = await Promise.all(
      Array.from(byLead.values()).map(async (roundDoc) => {
        const round = roundDoc.data();
        const clientRef = roundDoc.ref.parent.parent;
        if (!clientRef) return null;
        // Distingue brokers/{bid}/clients/{cid}/feeRounds (cluster a resolver)
        // de creditRepairClients/{id}/feeRounds (siempre credit_repair, sin
        // broker obligatorio — ver lib/services/credit-repair-roster.ts).
        const isRosterOnly = clientRef.parent.id === "creditRepairClients";
        const clientSnap = await clientRef.get();
        if (!clientSnap.exists) return null;
        const client = clientSnap.data()!;
        const cluster = isRosterOnly ? "credit_repair" : resolvePipelineCluster(client.serviceId, client.serviceName);
        if (cluster !== "credit_repair") return null;

        const brokerId = isRosterOnly
          ? (client.linkedBrokerId as string) || ""
          : clientRef.parent.parent?.id || (round.brokerId as string) || "";
        let brokerName = "Directo / Sin broker";
        if (brokerId) {
          if (!brokerCache.has(brokerId)) {
            const bSnap = await adminDb!.collection("brokers").doc(brokerId).get();
            brokerCache.set(brokerId, { name: bSnap.data()?.displayName || bSnap.data()?.name || brokerId });
          }
          brokerName = brokerCache.get(brokerId)!.name;
        }

        const daysSince = Math.floor((Date.now() - new Date(round.createdAt).getTime()) / (1000 * 60 * 60 * 24));

        return {
          brokerId,
          brokerName,
          clientId: clientRef.id,
          rosterClientId: isRosterOnly ? clientRef.id : undefined,
          clientName: client.name || "Cliente",
          monitoringStatus: client.monitoringStatus || "unknown",
          roundId: roundDoc.id,
          roundNumber: round.roundNumber,
          status: round.status,
          createdAt: round.createdAt,
          daysPending: round.status === "pending_review" ? daysSince : 0,
          hasProof: Boolean(round.proofPath),
          proofUrl: await signProofUrl(round.proofPath),
          aiVerification: round.aiVerification || null
        };
      })
    );

    return NextResponse.json({ cases: cases.filter(Boolean) });
  } catch (error) {
    console.error("Admin credit-repair-fees GET error:", error);
    const message = error instanceof Error ? error.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const auth = await authorize(request);
  if (auth.error) return auth.error;
  const { user, role } = auth;

  if (!hasPermission(role!, "edit_cases")) {
    return NextResponse.json({ error: "Acceso restringido. Se requiere permiso para editar casos." }, { status: 403 });
  }
  if (!adminDb) {
    return NextResponse.json({ error: "Servidor no configurado" }, { status: 500 });
  }

  try {
    const body = await request.json();
    const { brokerId, clientId, rosterClientId, roundId, status, note } = body;

    if ((!brokerId || !clientId) && !rosterClientId) {
      return NextResponse.json({ error: "brokerId+clientId o rosterClientId son requeridos" }, { status: 400 });
    }
    if (!roundId) {
      return NextResponse.json({ error: "roundId es requerido" }, { status: 400 });
    }
    if (status !== "paid" && status !== "pending_review") {
      return NextResponse.json({ error: "status inválido" }, { status: 400 });
    }

    const caseRef: CreditRepairCaseRef = rosterClientId ? { rosterClientId } : { brokerId, clientId };
    const clientRef = resolveCaseDocRef(caseRef);
    const clientSnap = await clientRef.get();
    if (!clientSnap.exists) {
      return NextResponse.json({ error: "Caso no encontrado" }, { status: 404 });
    }
    const client = clientSnap.data()!;
    const cluster = rosterClientId ? "credit_repair" : resolvePipelineCluster(client.serviceId, client.serviceName);
    if (cluster !== "credit_repair") {
      return NextResponse.json({ error: "El seguimiento de fees solo aplica a Reparación de Crédito" }, { status: 400 });
    }
    if (role !== "admin") {
      const allowedClusters = getRoleDefinition(role!)?.allowedClusters ?? [];
      if (!allowedClusters.includes(cluster)) {
        return NextResponse.json({ error: "Acceso restringido. Este caso no pertenece a tu vertical asignada." }, { status: 403 });
      }
    }

    const roundRef = clientRef.collection("feeRounds").doc(roundId);
    const roundSnap = await roundRef.get();
    if (!roundSnap.exists) {
      return NextResponse.json({ error: "Ronda no encontrada" }, { status: 404 });
    }

    const actingStaffSnap = await adminDb.collection("brokers").doc(user!.uid).get();
    const actingStaffName = actingStaffSnap.data()?.displayName || actingStaffSnap.data()?.name || user!.email || "Staff";

    await roundRef.update({
      status,
      ...(status === "paid"
        ? { paidAt: new Date().toISOString(), markedPaidBy: actingStaffName, markedPaidMethod: "manual" }
        : {}),
      ...(note ? { staffNote: String(note).trim() } : {})
    });

    // Espejar al documento del cliente SOLO si esta es su ronda más reciente —
    // mismo denormalizado que ya hace el cron/webhook, para que el badge que
    // ve el broker en Mis Clientes siempre refleje la última ronda real.
    const allRoundsSnap = await clientRef.collection("feeRounds").orderBy("roundNumber", "desc").limit(1).get();
    if (!allRoundsSnap.empty && allRoundsSnap.docs[0].id === roundId) {
      await clientRef.update({
        feeRoundStatus: status,
        feeRoundNumber: roundSnap.data()!.roundNumber || null
      });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Admin credit-repair-fees PATCH error:", error);
    const message = error instanceof Error ? error.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
