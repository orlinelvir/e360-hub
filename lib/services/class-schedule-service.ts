import { adminDb } from "@/lib/firebase-admin";
import {
  isValidDate,
  isValidTime24,
  sortSessions,
  type ClassSession,
  type ClassSessionInput,
  type ClassSessionStatus,
} from "@/lib/class-schedule";

// Colección raíz classSessions (bloqueada del lado cliente en firestore.rules):
// todo pasa por rutas API. La lectura pública (/api/class-schedule) solo expone
// estos mismos campos, que ya son información pública de las clases.
function sessionsRef() {
  if (!adminDb) throw new Error("Servidor no configurado");
  return adminDb.collection("classSessions");
}

const STATUSES: ClassSessionStatus[] = ["scheduled", "no_class", "tbd"];

function toSession(id: string, d: FirebaseFirestore.DocumentData): ClassSession {
  return {
    id,
    date: String(d.date || ""),
    time: String(d.time || "00:00"),
    timeLabel: String(d.timeLabel || ""),
    title: String(d.title || ""),
    weekLabel: String(d.weekLabel || ""),
    status: STATUSES.includes(d.status) ? d.status : "scheduled",
  };
}

export async function listClassSessions(from: string, to: string): Promise<ClassSession[]> {
  // Rango sobre un solo campo (date) → no necesita índice compuesto.
  const snap = await sessionsRef().where("date", ">=", from).where("date", "<=", to).get();
  return sortSessions(snap.docs.map((d) => toSession(d.id, d.data())));
}

/** Valida y normaliza una clase que viene del cliente. Devuelve error legible o la clase limpia. */
export function sanitizeSessionInput(raw: unknown): { ok: true; value: ClassSessionInput } | { ok: false; error: string } {
  const r = (raw ?? {}) as Record<string, unknown>;
  const title = String(r.title ?? "").trim();
  const timeLabel = String(r.timeLabel ?? "").trim();
  const weekLabel = String(r.weekLabel ?? "").trim();

  if (!isValidDate(r.date)) return { ok: false, error: `Fecha inválida: "${String(r.date)}"` };
  if (!isValidTime24(r.time)) return { ok: false, error: `Hora inválida en ${r.date}` };
  if (!STATUSES.includes(r.status as ClassSessionStatus)) return { ok: false, error: `Estado inválido en ${r.date}` };
  if (!title || title.length > 200) return { ok: false, error: `El tema es requerido (máx. 200 caracteres) en ${r.date}` };
  if (!timeLabel || timeLabel.length > 60) return { ok: false, error: `La hora mostrada es requerida en ${r.date}` };
  if (weekLabel.length > 120) return { ok: false, error: `El tema de la semana es muy largo en ${r.date}` };

  return {
    ok: true,
    value: { date: r.date, time: r.time, timeLabel, title, weekLabel, status: r.status as ClassSessionStatus },
  };
}

/**
 * Guarda varias clases. Con `replaceRange` borra antes todo lo existente en ese
 * rango de fechas (importar el calendario de un mes reemplaza al anterior en vez
 * de duplicar). Borrado + escritura en un mismo batch → es atómico.
 */
export async function saveClassSessions(
  sessions: ClassSessionInput[],
  replaceRange?: { from: string; to: string }
): Promise<{ created: number; removed: number }> {
  const ref = sessionsRef();
  const batch = adminDb!.batch();
  let removed = 0;

  if (replaceRange) {
    const old = await ref.where("date", ">=", replaceRange.from).where("date", "<=", replaceRange.to).get();
    old.docs.forEach((d) => batch.delete(d.ref));
    removed = old.size;
  }
  sessions.forEach((s) => batch.set(ref.doc(), s));

  await batch.commit();
  return { created: sessions.length, removed };
}
