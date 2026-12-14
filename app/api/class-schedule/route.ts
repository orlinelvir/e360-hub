import { NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase-admin";
import { addDays, isValidDate, todayET } from "@/lib/class-schedule";
import { listClassSessions } from "@/lib/services/class-schedule-service";

// Lectura PÚBLICA (sin login): la usa la página de Live Training y la pestaña
// Recursos. Solo devuelve las clases (fecha, hora, tema) — información que ya es
// pública. Rango máximo de 62 días para que nadie pueda pedir todo el historial.
export async function GET(request: Request) {
  if (!adminDb) {
    return NextResponse.json({ error: "Servidor no configurado" }, { status: 500 });
  }

  try {
    const params = new URL(request.url).searchParams;
    const today = todayET();
    const from = isValidDate(params.get("from")) ? params.get("from")! : today;
    let to = isValidDate(params.get("to")) ? params.get("to")! : addDays(from, 13);
    if (to < from) to = from;
    if (to > addDays(from, 62)) to = addDays(from, 62);

    const sessions = await listClassSessions(from, to);
    return NextResponse.json(
      { sessions, from, to },
      { headers: { "Cache-Control": "public, s-maxage=120, stale-while-revalidate=300" } }
    );
  } catch (error) {
    console.error("Class schedule GET error:", error);
    return NextResponse.json({ error: "No se pudo cargar el calendario de clases" }, { status: 500 });
  }
}
