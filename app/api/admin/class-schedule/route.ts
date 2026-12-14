import { NextResponse } from "next/server";
import { verifyAuthToken, adminDb } from "@/lib/firebase-admin";
import { resolveUserRole, hasPermission } from "@/lib/roles";
import { addDays, isValidDate, type ClassSessionInput } from "@/lib/class-schedule";
import { listClassSessions, sanitizeSessionInput, saveClassSessions } from "@/lib/services/class-schedule-service";

// Mismo permiso que ya protege el roster de brokers y el material de mercadeo.
const PERMISSION = "manage_brokers";
const MAX_SESSIONS_PER_REQUEST = 120;

async function authorize(request: Request) {
  const user = await verifyAuthToken(request);
  if (!user) return { error: NextResponse.json({ error: "No autorizado" }, { status: 401 }) } as const;
  if (!adminDb) return { error: NextResponse.json({ error: "Servidor no configurado" }, { status: 500 }) } as const;
  const role = await resolveUserRole(adminDb, user.uid, user.email);
  if (!hasPermission(role, PERMISSION)) {
    return { error: NextResponse.json({ error: "Acceso restringido. Se requiere permiso para gestionar brokers." }, { status: 403 }) } as const;
  }
  return { user } as const;
}

function monthRange(month: string): { from: string; to: string } | null {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return null;
  const from = `${month}-01`;
  const next = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1));
  const to = addDays(next.toISOString().slice(0, 10), -1);
  return { from, to };
}

// GET ?month=AAAA-MM → todas las clases de ese mes (para el editor).
export async function GET(request: Request) {
  const auth = await authorize(request);
  if ("error" in auth) return auth.error;

  try {
    const range = monthRange(new URL(request.url).searchParams.get("month") || "");
    if (!range) return NextResponse.json({ error: "month debe ser AAAA-MM" }, { status: 400 });
    const sessions = await listClassSessions(range.from, range.to);
    return NextResponse.json({ sessions });
  } catch (error) {
    console.error("Admin class schedule GET error:", error);
    const message = error instanceof Error ? error.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// POST { sessions: [...], replaceRange?: { from, to } }
// Sirve para importar un mes completo (con replaceRange, que reemplaza lo que
// hubiera en esas fechas) y para agregar una clase suelta (sin replaceRange).
// Todo se valida ANTES de escribir: si una fila es inválida no se guarda nada.
export async function POST(request: Request) {
  const auth = await authorize(request);
  if ("error" in auth) return auth.error;

  try {
    const body = await request.json();
    if (!Array.isArray(body.sessions) || body.sessions.length === 0) {
      return NextResponse.json({ error: "sessions debe ser una lista con al menos una clase" }, { status: 400 });
    }
    if (body.sessions.length > MAX_SESSIONS_PER_REQUEST) {
      return NextResponse.json({ error: `Máximo ${MAX_SESSIONS_PER_REQUEST} clases por envío` }, { status: 400 });
    }

    const clean: ClassSessionInput[] = [];
    for (const raw of body.sessions) {
      const result = sanitizeSessionInput(raw);
      if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
      clean.push(result.value);
    }

    let replaceRange: { from: string; to: string } | undefined;
    if (body.replaceRange) {
      const { from, to } = body.replaceRange;
      if (!isValidDate(from) || !isValidDate(to) || to < from || to > addDays(from, 92)) {
        return NextResponse.json({ error: "replaceRange inválido (máximo 92 días)" }, { status: 400 });
      }
      replaceRange = { from, to };
    }

    const result = await saveClassSessions(clean, replaceRange);
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    console.error("Admin class schedule POST error:", error);
    const message = error instanceof Error ? error.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// PATCH { id, ...campos } — edita una clase existente (reemplaza todos los campos).
export async function PATCH(request: Request) {
  const auth = await authorize(request);
  if ("error" in auth) return auth.error;

  try {
    const body = await request.json();
    const id = String(body.id || "");
    if (!id) return NextResponse.json({ error: "id es requerido" }, { status: 400 });

    const result = sanitizeSessionInput(body);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });

    const ref = adminDb!.collection("classSessions").doc(id);
    if (!(await ref.get()).exists) return NextResponse.json({ error: "Clase no encontrada" }, { status: 404 });
    await ref.set(result.value);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Admin class schedule PATCH error:", error);
    const message = error instanceof Error ? error.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// DELETE ?id=
export async function DELETE(request: Request) {
  const auth = await authorize(request);
  if ("error" in auth) return auth.error;

  try {
    const id = new URL(request.url).searchParams.get("id");
    if (!id) return NextResponse.json({ error: "id es requerido" }, { status: 400 });
    await adminDb!.collection("classSessions").doc(id).delete();
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Admin class schedule DELETE error:", error);
    const message = error instanceof Error ? error.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
