// Calendario de clases en vivo (Zoom). Fuente oficial: el documento mensual que
// prepara JP ("Calendario de Clases — <Mes> <Año>"). Los temas cambian cada mes,
// por eso NO van fijos en el código: se guardan en Firestore (classSessions) y
// el staff los carga/edita desde la Torre de Control. Este archivo solo tiene
// lo compartido entre navegador y servidor: tipos, el horario semanal de
// respaldo, formateo y el importador de texto del documento de JP.
// Todos los horarios son hora del Este (ET).

export type ClassSessionStatus = "scheduled" | "no_class" | "tbd";

export interface ClassSession {
  id: string;
  date: string; // AAAA-MM-DD
  time: string; // HH:mm (24h, ET) — solo para ordenar
  timeLabel: string; // lo que se muestra: "7:00 PM", "9:00 – 10:00 AM (puede variar)"
  title: string;
  weekLabel: string; // tema de la semana: "Reparación de Crédito"
  status: ClassSessionStatus;
}

export type ClassSessionInput = Omit<ClassSession, "id">;

// Horario semanal base — se muestra cuando todavía no hay un calendario cargado
// para la semana. Lunes–jueves salen del calendario de JP; el domingo es la
// excepción acordada: empieza entre 9:00 y 10:00 AM y se avisa desde el sábado
// en la noche en "Avisos de la comunidad".
export const WEEKLY_SCHEDULE = [
  { day: "Lunes", time: "7:00 PM" },
  { day: "Martes", time: "7:00 PM" },
  { day: "Miércoles", time: "12:00 PM" },
  { day: "Jueves", time: "12:00 PM", note: "Impuestos" },
  { day: "Domingo", time: "9:00 – 10:00 AM", note: "Preguntas y dudas de la comunidad" },
] as const;

export const SUNDAY_TIME_LABEL = "9:00 – 10:00 AM (puede variar)";
export const SUNDAY_NOTE =
  "La clase del domingo puede empezar a las 9:00 o a las 10:00 AM (ET). Se avisa desde el sábado en la noche en Avisos de la comunidad del grupo de WhatsApp.";

export const STATUS_LABEL: Record<ClassSessionStatus, string> = {
  scheduled: "Programada",
  no_class: "Sin clase",
  tbd: "Por confirmar",
};

const DAY_NAMES = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
const MONTH_NAMES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const MONTH_ABBR = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${MONTH_NAMES[(m || 1) - 1]} ${y}`;
}

/** Día de la semana de una fecha AAAA-MM-DD (sin depender de la zona horaria). */
export function dayName(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return DAY_NAMES[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

export function shortDate(date: string): string {
  const [, m, d] = date.split("-").map(Number);
  return `${d} ${MONTH_ABBR[m - 1]}`;
}

/** "Hoy" en hora del Este como AAAA-MM-DD — las clases se anuncian en ET. */
export function todayET(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  return parts; // en-CA da AAAA-MM-DD
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function isValidDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function to24h(label: string): string | null {
  const m = label.trim().match(/^(\d{1,2}):(\d{2})\s*([AaPp])\.?[Mm]\.?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 1 || h > 12 || min > 59) return null;
  if (m[3].toLowerCase() === "p" && h !== 12) h += 12;
  if (m[3].toLowerCase() === "a" && h === 12) h = 0;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

export function isValidTime24(value: unknown): value is string {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function sortSessions<T extends { date: string; time: string }>(list: T[]): T[] {
  return [...list].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}

// ─── Importador del texto del documento de JP ──────────────────────────────
// Formato esperado (tal cual sale al copiar el PDF):
//   SEMANA 2   Reparación de Crédito   7 – 13 de diciembre
//   Lunes   7 dic   7:00 PM   Qué es la reparación de crédito...
// El mes/año de cada fila sale de la fecha de la propia fila ("7 dic"); el año
// se toma del parámetro (el documento no lo trae por fila). Una semana que cruza
// de año (30 dic – 5 ene) se resuelve sola: si el mes de la fila es enero y el
// documento es de diciembre, sube de año.

export interface ParsedImport {
  sessions: ClassSessionInput[];
  skipped: string[]; // líneas que parecían una clase pero no se pudieron leer
}

const ROW_RE = /^(Lunes|Martes|Mi[eé]rcoles|Jueves|Viernes|S[aá]bado|Domingo)\s+(\d{1,2})\s+([A-Za-zñÑ]{3,10})\.?\s+(\d{1,2}:\d{2}\s*[AaPp]\.?[Mm]\.?)\s+(.+)$/;
// Rango de fechas al final del título: "30 nov – 6 dic", "7 – 13 de diciembre" o "30 de noviembre – 6 de diciembre".
const WEEK_RE = /^SEMANA\s+\d+\s+(.+?)\s+\d{1,2}(?:\s+(?:de\s+)?[A-Za-zñÑ]{3,12})?\s*[–—-]\s*\d{1,2}\s+(?:de\s+)?[A-Za-zñÑ]{3,12}\s*$/i;

function monthIndex(token: string): number {
  const t = token.toLowerCase().slice(0, 3);
  return MONTH_ABBR.findIndex((a) => a === t);
}

export function parseClassCalendarText(text: string, year: number): ParsedImport {
  const sessions: ClassSessionInput[] = [];
  const skipped: string[] = [];
  let weekLabel = "";
  let firstMonth: number | null = null;

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+/g, " ").trim();
    if (!line) continue;

    const week = line.match(WEEK_RE);
    if (week) {
      weekLabel = week[1].trim();
      continue;
    }
    // Un título de semana que no se pudo leer NO se ignora en silencio: si no, las
    // clases siguientes heredarían el tema de la semana anterior sin que nadie lo note.
    if (/^SEMANA\s+\d+/i.test(line)) {
      skipped.push(line);
      weekLabel = "";
      continue;
    }

    const row = line.match(ROW_RE);
    if (!row) {
      if (/^(Lunes|Martes|Mi[eé]rcoles|Jueves|Viernes|S[aá]bado|Domingo)\s+\d/i.test(line)) skipped.push(line);
      continue;
    }

    const day = Number(row[2]);
    const month = monthIndex(row[3]);
    const time = to24h(row[4]);
    if (month < 0 || !time || day < 1 || day > 31) {
      skipped.push(line);
      continue;
    }

    if (firstMonth === null) firstMonth = month;
    // Si el documento arranca en diciembre y una fila cae en enero, es del año siguiente.
    const rowYear = firstMonth >= 9 && month <= 2 ? year + 1 : year;
    const date = `${rowYear}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    if (!isValidDate(date)) {
      skipped.push(line);
      continue;
    }

    const title = row[5].trim();
    const isSunday = /^domingo$/i.test(row[1]);
    const noClass = /^sin clase/i.test(title);
    const tbd = /por confirmar/i.test(title);

    sessions.push({
      date,
      time: isSunday ? "09:00" : time,
      // El domingo NO sigue el horario del documento: empieza entre 9 y 10 AM.
      timeLabel: isSunday ? SUNDAY_TIME_LABEL : row[4].replace(/\s+/g, " ").toUpperCase().replace(/\./g, ""),
      title: noClass ? title.replace(/^sin clase\s*[—–-]\s*/i, "").trim() || "Sin clase" : title,
      weekLabel,
      status: noClass ? "no_class" : tbd ? "tbd" : "scheduled",
    });
  }

  return { sessions: sortSessions(sessions), skipped };
}

/** "19:00" → "7:00 PM" */
export function formatTime12(time24: string): string {
  const [h, m] = time24.split(":").map(Number);
  const suffix = h >= 12 ? "PM" : "AM";
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m).padStart(2, "0")} ${suffix}`;
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * Lista de los próximos `days` días (desde `from`) para mostrar a brokers y al
 * público. Cada día usa las clases reales cargadas; si ese día no tiene nada
 * cargado, cae al horario semanal fijo de ese día de la semana. Así, a fin de
 * mes (cuando solo hay unos días cargados) o antes de importar el calendario, la
 * lista nunca queda incompleta ni vacía.
 */
export function buildUpcomingClasses(sessions: ClassSession[], from: string, days: number): ClassSession[] {
  const out: ClassSession[] = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(from, i);
    const real = sessions.filter((s) => s.date === date);
    if (real.length > 0) {
      out.push(...sortSessions(real));
      continue;
    }
    const base = WEEKLY_SCHEDULE.find((w) => w.day === dayName(date));
    if (!base) continue;
    const isSunday = base.day === "Domingo";
    out.push({
      id: `fallback-${date}`,
      date,
      time: isSunday ? "09:00" : to24h(base.time) || "00:00",
      timeLabel: isSunday ? SUNDAY_TIME_LABEL : base.time,
      title: "note" in base && base.note ? base.note : "Tema por confirmar",
      weekLabel: "",
      status: "scheduled",
    });
  }
  return out;
}
