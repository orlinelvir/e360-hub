import { NextResponse } from "next/server";
import { verifyAuthToken, adminDb, adminAuth } from "@/lib/firebase-admin";
import { resolveUserRole, hasPermission, getRoleDefinition } from "@/lib/roles";
import { resolvePipelineCluster } from "@/lib/service-routing";
import { deriveCaseStatus } from "@/lib/services/case-status";
import { listRosterClients } from "@/lib/services/credit-repair-roster";
import {
  OverviewCase,
  OverviewLastRound,
  OverviewResponse,
  ROUND_INTERVAL_DAYS
} from "@/app/hub/broker-onboarding/components/credit-repair/overview-types";

// Nunca se cachea nada entre requests: el Panorama debe reflejar el estado real.
export const dynamic = "force-dynamic";

const ROUNDS_CONCURRENCY = 15;
const DAY_MS = 24 * 60 * 60 * 1000;
const NO_DUE_STATUSES = ["completed", "cancelled", "declined", "paused"];

/** Ejecuta `worker` sobre `items` con a lo más `limit` tareas en vuelo. */
async function mapWithConcurrency<T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      await worker(item);
    }
  });
  await Promise.all(runners);
}

function parseDateMs(value: unknown): number | null {
  if (typeof value !== "string" || !value) return null;
  // YYYY-MM-DD sin hora: se ancla a mediodía UTC para que no cambie de día
  // al mostrarse en cualquier zona horaria de América.
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T12:00:00Z`) : Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

function toIsoOrNull(value: unknown): string | null {
  const ms = parseDateMs(value);
  return ms === null ? null : new Date(ms).toISOString();
}

async function readLastRound(caseRef: FirebaseFirestore.DocumentReference): Promise<OverviewLastRound | null> {
  // select(): las rondas guardan diagnóstico/redacción completos (pesados) —
  // aquí solo hacen falta estos 5 campos.
  const snap = await caseRef
    .collection("rounds")
    .orderBy("roundNumber", "desc")
    .limit(1)
    .select("roundNumber", "sentAt", "cutoffDate", "recipientType", "isFinalRound", "createdAt")
    .get();
  if (snap.empty) return null;
  const d = snap.docs[0].data();
  return {
    roundNumber: Number(d.roundNumber) || 0,
    sentAt: toIsoOrNull(d.sentAt) ?? toIsoOrNull(d.createdAt),
    cutoffDate: typeof d.cutoffDate === "string" && d.cutoffDate ? d.cutoffDate : null,
    recipientType: typeof d.recipientType === "string" ? d.recipientType : null,
    isFinalRound: d.isFinalRound === true
  };
}

function computeNextRoundDueAt(c: OverviewCase): string | null {
  if (NO_DUE_STATUSES.includes(c.status)) return null;
  if (c.lastRound) {
    if (c.lastRound.isFinalRound) return null;
    const base = parseDateMs(c.lastRound.sentAt) ?? parseDateMs(c.lastRound.cutoffDate);
    return base === null ? null : new Date(base + ROUND_INTERVAL_DAYS * DAY_MS).toISOString();
  }
  // Sin ronda leída: si sabemos que ya hubo rondas (la lectura falló), no
  // inventamos una fecha desde el alta — sería un "vencida" falso.
  if (c.roundLookupFailed && c.currentRoundNumber > 0) return null;
  // Sin verificar y sin rondas: aún no le toca ronda, no es "vencida".
  if (c.status === "pending_verification") return null;
  const created = parseDateMs(c.createdAt);
  return created === null ? null : new Date(created + ROUND_INTERVAL_DAYS * DAY_MS).toISOString();
}

/**
 * Panorama de Reparación de Crédito — lista unificada de clientes admitidos
 * (brokers/{uid}/clients/{cid}) y solo-roster (creditRepairClients), cada uno
 * con su última ronda y la fecha de la próxima. Reemplaza el flat-list del
 * Centro de Rondas. Solo lectura; no incluye credenciales ni secretos.
 *
 * Lecturas de Firestore por request: 1 (brokers) + 1 por broker (clients) +
 * 1 (roster) + 1 por cliente (última ronda, limit 1, solo 6 campos).
 */
export async function GET(request: Request) {
  const user = await verifyAuthToken(request);
  if (!user) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  const db = adminDb;
  if (!db) {
    return NextResponse.json({ error: "Servidor no configurado" }, { status: 500 });
  }

  try {
    const role = await resolveUserRole(db, user.uid, user.email);
    if (!hasPermission(role, "view_cases")) {
      return NextResponse.json({ error: "Acceso restringido. Se requiere permiso para ver casos." }, { status: 403 });
    }
    if (role !== "admin") {
      const allowedClusters = getRoleDefinition(role)?.allowedClusters ?? [];
      if (!allowedClusters.includes("credit_repair")) {
        const empty: OverviewResponse = { cases: [], generatedAt: new Date().toISOString() };
        return NextResponse.json(empty);
      }
    }

    const cases: OverviewCase[] = [];
    // Referencia del documento de cada caso, para leer su última ronda.
    const refByKey = new Map<string, FirebaseFirestore.DocumentReference>();

    // ── Admitidos (misma selección que app/api/admin/cases/route.ts) ──
    const brokersSnap = await db.collection("brokers").get();
    await Promise.all(
      brokersSnap.docs.map(async (bDoc) => {
        const bData = bDoc.data();
        let brokerName: string | undefined = bData.displayName || bData.name;
        let brokerEmail: string = bData.email || "";
        if ((!brokerName || !brokerEmail) && adminAuth) {
          try {
            const authUser = await adminAuth.getUser(bDoc.id);
            if (!brokerName) brokerName = authUser.displayName || authUser.email || undefined;
            if (!brokerEmail) brokerEmail = authUser.email || "";
          } catch {
            // El usuario tampoco existe en Auth — queda el UID.
          }
        }
        brokerName = brokerName || bDoc.id;

        const clientsSnap = await bDoc.ref.collection("clients").get();
        clientsSnap.docs.forEach((cDoc) => {
          const c = cDoc.data();
          if (c.source === "ghl_sync" || c.serviceName === "Cliente StartPoint CRM") return;
          if (c.archived === true) return;
          const cluster = resolvePipelineCluster(c.serviceId, c.serviceName);
          if (cluster !== "credit_repair") return;

          const { creditRepairStatus } = deriveCaseStatus(c, cluster);
          const key = `admitted:${bDoc.id}:${cDoc.id}`;
          refByKey.set(key, cDoc.ref);
          cases.push({
            kind: "admitted",
            key,
            brokerId: bDoc.id,
            clientId: cDoc.id,
            ownerBrokerId: bDoc.id,
            name: c.name || "Sin nombre",
            email: c.email || "",
            phone: c.phone || undefined,
            status: creditRepairStatus || "pending_verification",
            currentRoundNumber: Math.max(Number(c.currentRoundNumber) || 0, Number(c.feeRoundNumber) || 0),
            brokerName,
            brokerEmail,
            monitoringStatus: c.monitoringStatus,
            feeRoundStatus: c.feeRoundStatus,
            createdAt: toIsoOrNull(c.createdAt),
            lastRound: null,
            roundsSent: 0,
            nextRoundDueAt: null
          });
        });
      })
    );

    // ── Roster (clientes directos / el broker es su propio cliente) ──
    const roster = await listRosterClients();
    for (const r of roster) {
      const key = `roster:${r.id}`;
      refByKey.set(key, db.collection("creditRepairClients").doc(r.id));
      cases.push({
        kind: "roster",
        key,
        rosterClientId: r.id,
        ownerBrokerId: r.linkedBrokerId || undefined,
        name: r.name || "Sin nombre",
        email: r.email || "",
        phone: r.phone || undefined,
        status: r.status || "pending_verification",
        currentRoundNumber: Math.max(Number(r.currentRoundNumber) || 0, Number(r.feeRoundNumber) || 0),
        brokerName: r.linkedBrokerName || undefined,
        brokerEmail: r.linkedBrokerEmail || undefined,
        monitoringStatus: r.monitoringStatus,
        feeRoundStatus: r.feeRoundStatus,
        existingPlatform: r.existingPlatform,
        createdAt: toIsoOrNull(r.createdAt),
        lastRound: null,
        roundsSent: 0,
        nextRoundDueAt: null
      });
    }

    // ── Última ronda por cliente (concurrencia acotada, tolerante a fallos) ──
    await mapWithConcurrency(cases, ROUNDS_CONCURRENCY, async (c) => {
      const ref = refByKey.get(c.key);
      if (!ref) return;
      try {
        const last = await readLastRound(ref);
        c.lastRound = last;
        c.roundsSent = last?.roundNumber ?? 0;
        if (last) c.currentRoundNumber = Math.max(c.currentRoundNumber, last.roundNumber);
      } catch (err) {
        console.error(`Overview: no se pudo leer la última ronda de ${c.key}:`, err);
        c.roundLookupFailed = true;
        c.roundsSent = c.currentRoundNumber;
      }
    });

    for (const c of cases) {
      c.nextRoundDueAt = computeNextRoundDueAt(c);
    }

    const body: OverviewResponse = { cases, generatedAt: new Date().toISOString() };
    return NextResponse.json(body);
  } catch (error) {
    console.error("Credit-repair overview GET error:", error);
    const message = error instanceof Error ? error.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
