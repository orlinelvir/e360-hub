import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb, adminAuth } from "@/lib/firebase-admin";
import { resolvePipelineCluster } from "@/lib/service-routing";
import { authorizeEmailRequest, outboundEmailsCollection } from "@/lib/services/outbound-email";
import {
  CREDIT_REPAIR_FLAGS,
  type BrokerDirectoryEntry,
  type BrokerDirectoryResponse,
  type CreditRepairFlag
} from "@/lib/credit-repair/broker-directory-types";

// Nunca se cachea: el directorio debe reflejar el estado real.
export const dynamic = "force-dynamic";
// Un read de `clients` por broker: dejar margen en cuentas con muchos brokers.
export const maxDuration = 60;

const CLIENTS_CONCURRENCY = 15;
const AUTH_LOOKUP_CONCURRENCY = 5;
// Ventana de correos recientes para "último contacto" / "correos enviados".
const EMAIL_HISTORY_LIMIT = 1500;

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

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Timestamp de Firestore, Date, ISO/string o número → ms; null si no es una fecha válida. */
function toMs(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  let ms: number;
  if (typeof value === "string") {
    ms = Date.parse(value);
  } else if (typeof value === "number") {
    ms = value;
  } else if (value instanceof Date) {
    ms = value.getTime();
  } else if (typeof value === "object") {
    const v = value as { toDate?: () => Date; toMillis?: () => number; seconds?: number; _seconds?: number };
    if (typeof v.toMillis === "function") ms = v.toMillis();
    else if (typeof v.toDate === "function") ms = v.toDate().getTime();
    else if (typeof v._seconds === "number") ms = v._seconds * 1000;
    else if (typeof v.seconds === "number") ms = v.seconds * 1000;
    else return null;
  } else {
    return null;
  }
  return Number.isFinite(ms) ? ms : null;
}

function toIsoOrNull(value: unknown): string | null {
  const ms = toMs(value);
  if (ms === null) return null;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Cuántos clientes de Reparación de Crédito admitidos (sin archivados) tiene el broker. */
async function countCreditRepairClients(brokerRef: FirebaseFirestore.DocumentReference): Promise<number> {
  // select(): solo los campos que deciden si el cliente cuenta.
  const snap = await brokerRef.collection("clients").select("source", "serviceName", "serviceId", "archived").get();
  let count = 0;
  for (const cDoc of snap.docs) {
    const c = cDoc.data();
    if (c.source === "ghl_sync" || c.serviceName === "Cliente StartPoint CRM") continue;
    if (c.archived === true) continue;
    if (resolvePipelineCluster(c.serviceId, c.serviceName) !== "credit_repair") continue;
    count++;
  }
  return count;
}

/**
 * Historial de correos por dirección (minúsculas): cuántos correos activos
 * (enviados o programados) la incluyeron y la fecha del más reciente.
 * Una sola query ordenada por createdAt (índice de un campo, sin índice
 * compuesto). Si falla se devuelve un mapa vacío: el directorio sigue sirviendo.
 */
async function loadEmailHistory(): Promise<{
  history: Map<string, { count: number; lastMs: number }>;
  truncated: boolean;
}> {
  const history = new Map<string, { count: number; lastMs: number }>();
  let truncated = false;
  try {
    const snap = await outboundEmailsCollection()
      .orderBy("createdAt", "desc")
      .limit(EMAIL_HISTORY_LIMIT)
      .select("status", "to", "cc", "bcc", "sentAt", "scheduledFor", "createdAt")
      .get();
    // Si se llenó la ventana, hay correos más antiguos que no se contaron.
    truncated = snap.size >= EMAIL_HISTORY_LIMIT;
    for (const doc of snap.docs) {
      const d = doc.data();
      // Borradores, cancelados y fallidos nunca llegaron al broker.
      if (d.status !== "sent" && d.status !== "scheduled") continue;
      const ms = toMs(d.sentAt) ?? toMs(d.scheduledFor) ?? toMs(d.createdAt) ?? 0;
      const seen = new Set<string>();
      for (const list of [d.to, d.cc, d.bcc]) {
        if (!Array.isArray(list)) continue;
        for (const raw of list) {
          const email = str(raw).toLowerCase();
          if (email) seen.add(email); // un correo cuenta una vez por dirección
        }
      }
      for (const email of seen) {
        const prev = history.get(email);
        if (prev) {
          prev.count += 1;
          if (ms > prev.lastMs) prev.lastMs = ms;
        } else {
          history.set(email, { count: 1, lastMs: ms });
        }
      }
    }
  } catch (err) {
    console.error("Credit-repair brokers: no se pudo leer el historial de correos:", err);
    history.clear();
  }
  return { history, truncated };
}

/**
 * Directorio de brokers registrados para el Redactor de Correos y la vista
 * "Brokers" del Centro de Rondas. Solo lectura; devuelve únicamente los campos
 * del contrato BrokerDirectoryEntry (sin credenciales ni datos de clientes).
 *
 * Lecturas de Firestore por request: 1 (brokers) + 1 por broker (clients, solo
 * 4 campos; cuenta como 1 lectura por cliente) + 1 (outboundEmails, máx. 1500
 * docs con 7 campos) + llamadas a Auth para brokers sin correo en Firestore.
 */
export async function GET(request: Request) {
  const auth = await authorizeEmailRequest(request, "view_cases");
  if (!auth.ok) return auth.response;
  const db = adminDb;
  if (!db) {
    return NextResponse.json({ error: "Servidor no configurado" }, { status: 500 });
  }

  try {
    const [brokersSnap, { history, truncated: historyTruncated }, rosterSnap] = await Promise.all([
      db.collection("brokers").get(),
      loadEmailHistory(),
      // Clientes del roster (Centro de Rondas) ligados a un broker: cuentan igual que los admitidos.
      db.collection("creditRepairClients").select("linkedBrokerId").get().catch((err) => {
        console.error("Credit-repair brokers: no se pudo leer el roster:", err);
        return null;
      })
    ]);
    const rosterByBroker = new Map<string, number>();
    for (const r of rosterSnap?.docs ?? []) {
      const id = str(r.data().linkedBrokerId);
      if (id) rosterByBroker.set(id, (rosterByBroker.get(id) ?? 0) + 1);
    }

    const entries: BrokerDirectoryEntry[] = [];
    // Los que no tienen correo se completan luego desde Firebase Auth
    // (igual que overview/route.ts); el nombre de Auth solo aplica si el doc no traía uno.
    const needsAuthLookup: { entry: BrokerDirectoryEntry; hadExplicitName: boolean }[] = [];
    const refs: { entry: BrokerDirectoryEntry; ref: FirebaseFirestore.DocumentReference }[] = [];

    for (const bDoc of brokersSnap.docs) {
      const uid = bDoc.id;
      if (!uid) continue;
      const d = bDoc.data();
      const email = str(d.email).toLowerCase();
      const explicitName = str(d.displayName) || str(d.name);
      const name = explicitName || (email ? email.split("@")[0] : "") || "Broker sin nombre";
      const hist = email ? history.get(email) : undefined;
      const entry: BrokerDirectoryEntry = {
        uid,
        name,
        email,
        phone: str(d.phone),
        tier: str(d.tier),
        role: str(d.role) || "broker",
        createdAt: toIsoOrNull(d.createdAt),
        creditRepairClients: 0,
        creditRepairFlag: CREDIT_REPAIR_FLAGS.includes(d.creditRepairFlag) ? (d.creditRepairFlag as CreditRepairFlag) : null,
        lastEmailedAt: hist && hist.lastMs > 0 ? new Date(hist.lastMs).toISOString() : null,
        emailsSent: hist ? hist.count : 0
      };
      entries.push(entry);
      refs.push({ entry, ref: bDoc.ref });
      if (!email) needsAuthLookup.push({ entry, hadExplicitName: Boolean(explicitName) });
    }

    await Promise.all([
      mapWithConcurrency(refs, CLIENTS_CONCURRENCY, async ({ entry, ref }) => {
        try {
          entry.creditRepairClients = (await countCreditRepairClients(ref)) + (rosterByBroker.get(entry.uid) ?? 0);
        } catch (err) {
          console.error(`Credit-repair brokers: no se pudieron contar los clientes de ${entry.uid}:`, err);
        }
      }),
      adminAuth
        ? mapWithConcurrency(needsAuthLookup, AUTH_LOOKUP_CONCURRENCY, async ({ entry, hadExplicitName }) => {
            try {
              const authUser = await adminAuth!.getUser(entry.uid);
              const email = str(authUser.email).toLowerCase();
              const name = str(authUser.displayName) || (email ? email.split("@")[0] : "");
              if (email) {
                entry.email = email;
                const hist = history.get(email);
                if (hist) {
                  entry.emailsSent = hist.count;
                  entry.lastEmailedAt = hist.lastMs > 0 ? new Date(hist.lastMs).toISOString() : null;
                }
              }
              if (name && !hadExplicitName) entry.name = name;
            } catch {
              // El usuario tampoco existe en Auth — queda "Broker sin nombre".
            }
          })
        : Promise.resolve()
    ]);

    // historyTruncated: la ventana de correos se llenó, así que "sin contacto" puede ser
    // solo "contacto anterior a la ventana". (Campo extra; el contrato compartido puede
    // declararlo como opcional.)
    const body: BrokerDirectoryResponse & { historyTruncated: boolean } = {
      brokers: entries,
      generatedAt: new Date().toISOString(),
      historyTruncated
    };
    return NextResponse.json(body);
  } catch (error) {
    console.error("Credit-repair brokers GET error:", error);
    const message = error instanceof Error ? error.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// Tope por solicitud: la selección masiva de la pantalla nunca pasa de aquí.
const MAX_FLAG_UIDS = 200;

/**
 * Fija (o quita) la marca manual "tiene / no tiene clientes de Reparación de
 * Crédito" de uno o varios brokers. Body: { uids: string[], flag: "has_clients" |
 * "no_clients" | null } (null = volver a "sin definir"). La marca solo la escribe
 * el staff por aquí (firestore.rules la protege del lado del cliente).
 */
export async function PATCH(request: Request) {
  const auth = await authorizeEmailRequest(request, "edit_cases");
  if (!auth.ok) return auth.response;
  const db = adminDb;
  if (!db) {
    return NextResponse.json({ error: "Servidor no configurado" }, { status: 500 });
  }

  let body: { uids?: unknown; flag?: unknown };
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
    body = parsed;
  } catch {
    return NextResponse.json({ error: "Cuerpo de la solicitud inválido" }, { status: 400 });
  }

  const flag = body.flag;
  if (flag !== null && !(typeof flag === "string" && (CREDIT_REPAIR_FLAGS as readonly string[]).includes(flag))) {
    return NextResponse.json({ error: "La marca debe ser has_clients, no_clients o null" }, { status: 400 });
  }
  if (!Array.isArray(body.uids) || body.uids.length === 0) {
    return NextResponse.json({ error: "Falta al menos un broker" }, { status: 400 });
  }
  if (body.uids.length > MAX_FLAG_UIDS) {
    return NextResponse.json({ error: `Máximo ${MAX_FLAG_UIDS} brokers por solicitud` }, { status: 400 });
  }
  const uids = Array.from(new Set(body.uids.map((u) => (typeof u === "string" ? u.trim() : "")))).filter(Boolean);
  // Un uid con "/" apuntaría a otra ruta de Firestore.
  if (uids.length === 0 || uids.some((u) => !/^[A-Za-z0-9_-]{1,128}$/.test(u))) {
    return NextResponse.json({ error: "Identificadores de broker inválidos" }, { status: 400 });
  }

  try {
    const refs = uids.map((uid) => db.collection("brokers").doc(uid));
    const snaps = await db.getAll(...refs);
    const missing = snaps.filter((snap) => !snap.exists).map((snap) => snap.id);
    if (missing.length > 0) {
      return NextResponse.json({ error: `No se encontraron ${missing.length} broker(es). Recarga la lista e inténtalo de nuevo.` }, { status: 404 });
    }

    const now = new Date().toISOString();
    const batch = db.batch();
    for (const ref of refs) {
      batch.update(ref, {
        creditRepairFlag: flag === null ? FieldValue.delete() : flag,
        creditRepairFlagUpdatedAt: now,
        creditRepairFlagUpdatedBy: auth.actor.uid
      });
    }
    await batch.commit();
    return NextResponse.json({ success: true, updated: uids.length, flag });
  } catch (error) {
    console.error("Credit-repair brokers PATCH error:", error);
    const message = error instanceof Error ? error.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
