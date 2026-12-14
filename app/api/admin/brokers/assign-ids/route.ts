import { NextResponse } from "next/server";
import { verifyAuthToken, adminDb } from "@/lib/firebase-admin";
import { resolveUserRole, hasPermission } from "@/lib/roles";
import { completeBrokerRegistration } from "@/lib/services/broker-registration";
import { isValidBrokerId } from "@/lib/broker-id";

// Cada asignación es una transacción (y consulta Firebase Auth): se hacen de a
// pocas por llamada para no pasar el tiempo máximo de la función. El botón del
// Roster repite la llamada hasta que no queden pendientes.
export const maxDuration = 60;
const BATCH_SIZE = 40;

// Brokers sin código = documento con rol "broker" (o sin rol) y sin brokerId.
// El personal (admin, soporte, etc.) no recibe código de broker.
function isBrokerWithoutId(data: FirebaseFirestore.DocumentData): boolean {
  const role = data.role || "broker";
  // Un ID con formato viejo/de relleno ("BRK-360-001") cuenta como faltante.
  return role === "broker" && !isValidBrokerId(data.brokerId);
}

async function authorize(request: Request) {
  const user = await verifyAuthToken(request);
  if (!user) return { error: NextResponse.json({ error: "No autorizado" }, { status: 401 }) } as const;
  if (!adminDb) return { error: NextResponse.json({ error: "Servidor no configurado" }, { status: 500 }) } as const;
  const role = await resolveUserRole(adminDb, user.uid, user.email);
  if (!hasPermission(role, "manage_brokers")) {
    return { error: NextResponse.json({ error: "Acceso restringido. Se requiere permiso para gestionar brokers." }, { status: 403 }) } as const;
  }
  return { db: adminDb } as const;
}

async function listMissing(db: FirebaseFirestore.Firestore) {
  const snap = await db.collection("brokers").select("role", "brokerId", "createdAt").get();
  return snap.docs
    .filter((d) => isBrokerWithoutId(d.data()))
    // Del más antiguo al más nuevo: los primeros brokers quedan con los números
    // más bajos. Sin fecha de creación van al final.
    .sort((a, b) => String(a.data().createdAt || "9999").localeCompare(String(b.data().createdAt || "9999")))
    .map((d) => d.id);
}

// GET → cuántos brokers faltan por recibir código.
export async function GET(request: Request) {
  const auth = await authorize(request);
  if ("error" in auth) return auth.error;
  try {
    const missing = await listMissing(auth.db);
    return NextResponse.json({ missing: missing.length });
  } catch (error) {
    console.error("Assign broker IDs GET error:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Error desconocido" }, { status: 500 });
  }
}

// POST → asigna código a la siguiente tanda. Uno por uno (no en paralelo) para
// que el orden de los números siga el orden de antigüedad. completeBrokerRegistration
// es idempotente: si el broker entra al Hub a la vez, no se le asignan dos códigos.
// OJO: aquí NO se sincroniza el contacto con GHL central (el etiquetado
// "Broker ID: ..." que sí hace el camino normal al registrarse/entrar). Es a
// propósito: sería una escritura masiva en el GHL de la empresa, y los brokers
// antiguos ya existen allá como contactos (riesgo de duplicados). Decidirlo con
// el dueño antes de agregarlo.
export async function POST(request: Request) {
  const auth = await authorize(request);
  if ("error" in auth) return auth.error;

  try {
    const missing = await listMissing(auth.db);
    const batch = missing.slice(0, BATCH_SIZE);

    let assigned = 0;
    const failed: string[] = [];
    for (const uid of batch) {
      try {
        const result = await completeBrokerRegistration(uid);
        if (result?.isNewAssignment) assigned++;
      } catch (err) {
        console.error(`No se pudo asignar código a ${uid}:`, err);
        failed.push(uid);
      }
    }

    return NextResponse.json({
      success: true,
      assigned,
      failed: failed.length,
      remaining: Math.max(0, missing.length - batch.length) + failed.length,
    });
  } catch (error) {
    console.error("Assign broker IDs POST error:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Error desconocido" }, { status: 500 });
  }
}
