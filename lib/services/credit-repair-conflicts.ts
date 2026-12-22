import { resolvePipelineCluster } from "@/lib/service-routing";
import type { CreditRepairFlag } from "@/lib/credit-repair/broker-directory-types";

// Conflictos al dar de alta un cliente del roster del Centro de Rondas: el mismo
// cliente ya está admitido por un broker (recibiría rondas por dos caminos), ya
// está en el roster, o el broker elegido está marcado "sin clientes de crédito".

export interface CreditRepairConflict {
  kind: "admitted" | "roster" | "broker_flag";
  /** Texto listo para mostrar en español. */
  message: string;
  /** Nombre del cliente o del broker involucrado. */
  name: string;
  email?: string;
  brokerName?: string;
}

const CLIENTS_CONCURRENCY = 15;

function norm(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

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

/**
 * Busca, sin distinguir mayúsculas, los casos de Reparación de Crédito que ya usan
 * este correo de cliente: admitidos (brokers/{uid}/clients, sin archivar) y del
 * roster. El correo de los clientes admitidos se guarda como lo escribió el
 * broker (sin normalizar), por eso no se puede buscar con un `where` exacto.
 */
export async function findCreditRepairConflicts(
  db: FirebaseFirestore.Firestore,
  params: { clientEmail: string; linkedBrokerId?: string }
): Promise<CreditRepairConflict[]> {
  const email = norm(params.clientEmail);
  const conflicts: CreditRepairConflict[] = [];
  if (!email) return conflicts;

  // listDocuments no lee los documentos: solo trae las referencias de cada broker.
  const [brokerRefs, rosterSnap] = await Promise.all([
    db.collection("brokers").listDocuments(),
    db.collection("creditRepairClients").where("email", "==", email).limit(5).get()
  ]);

  for (const r of rosterSnap.docs) {
    const d = r.data();
    conflicts.push({
      kind: "roster",
      message: `Ya está en el roster: ${d.name || "Sin nombre"}${d.linkedBrokerName ? ` (broker ${d.linkedBrokerName})` : ""}.`,
      name: String(d.name || "Sin nombre"),
      email: norm(d.email),
      brokerName: d.linkedBrokerName ? String(d.linkedBrokerName) : undefined
    });
  }

  const admitted: { ownerId: string; name: string }[] = [];
  await mapWithConcurrency(brokerRefs, CLIENTS_CONCURRENCY, async (brokerRef) => {
    const snap = await brokerRef.collection("clients").select("email", "name", "source", "serviceName", "serviceId", "archived").get();
    for (const cDoc of snap.docs) {
      const c = cDoc.data();
      if (norm(c.email) !== email) continue;
      if (c.source === "ghl_sync" || c.serviceName === "Cliente StartPoint CRM" || c.archived === true) continue;
      if (resolvePipelineCluster(c.serviceId, c.serviceName) !== "credit_repair") continue;
      admitted.push({ ownerId: brokerRef.id, name: String(c.name || "Sin nombre") });
    }
  });

  if (admitted.length > 0) {
    const ownerIds = Array.from(new Set(admitted.map((a) => a.ownerId)));
    const owners = await db.getAll(...ownerIds.map((id) => db.collection("brokers").doc(id)));
    const nameById = new Map(owners.map((o) => [o.id, String(o.data()?.displayName || o.data()?.name || o.data()?.email || o.id)]));
    for (const a of admitted) {
      const owner = nameById.get(a.ownerId) || a.ownerId;
      conflicts.push({
        kind: "admitted",
        message: `Ya está admitido en el Hub: ${a.name} (broker ${owner}). Recibiría las rondas por dos caminos.`,
        name: a.name,
        email,
        brokerName: owner
      });
    }
  }

  if (params.linkedBrokerId) {
    const brokerSnap = await db.collection("brokers").doc(params.linkedBrokerId).get();
    const flag = brokerSnap.data()?.creditRepairFlag as CreditRepairFlag | undefined;
    if (flag === "no_clients") {
      const name = String(brokerSnap.data()?.displayName || brokerSnap.data()?.name || brokerSnap.data()?.email || params.linkedBrokerId);
      conflicts.push({
        kind: "broker_flag",
        message: `${name} está marcado como "sin clientes de crédito" y este cliente lo contradice.`,
        name
      });
    }
  }

  return conflicts;
}
