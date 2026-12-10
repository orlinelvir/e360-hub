// Opciones de "Programar envío" estilo Gmail. Todo se calcula en la zona
// horaria LOCAL del usuario. Las funciones son puras (reciben `now`): nunca
// leen el reloj por su cuenta, así no rompen el render en servidor — quien las
// llama decide cuándo tomar la hora (al abrir el menú, al hacer clic).
import { MAX_SCHEDULE_DAYS } from "@/lib/credit-repair/email-types";

/** Anticipación mínima desde la UI (el servidor acepta 2 min; 3 deja margen por relojes distintos). */
export const SCHEDULE_MIN_LEAD_MS = 3 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Se queda 5 min corto de los 30 días para no chocar con el límite del proveedor. */
const MAX_SAFETY_MS = 5 * 60 * 1000;

export type QuickScheduleKey = "later_today" | "today_afternoon" | "tomorrow_morning" | "tomorrow_afternoon" | "monday_morning";

export interface QuickScheduleOption {
  key: QuickScheduleKey;
  label: string;
  sublabel: string;
  date: Date;
}

const WEEKDAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const WEEKDAYS_SHORT = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const MONTHS_SHORT = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

export function getScheduleWindow(now: Date): { min: Date; max: Date } {
  return {
    min: new Date(now.getTime() + SCHEDULE_MIN_LEAD_MS),
    max: new Date(now.getTime() + MAX_SCHEDULE_DAYS * DAY_MS - MAX_SAFETY_MS),
  };
}

/** Ajusta una fecha a la ventana permitida [ahora+3 min, ahora+30 días]. */
export function clampToWindow(date: Date, now: Date): Date {
  const { min, max } = getScheduleWindow(now);
  if (date.getTime() < min.getTime()) return min;
  if (date.getTime() > max.getTime()) return max;
  return date;
}

/** Devuelve un mensaje en español si la fecha no sirve para programar, o null si está bien. */
export function validateScheduleDate(date: Date | null, now: Date): string | null {
  if (!date || Number.isNaN(date.getTime())) return "Elige una fecha y hora válidas.";
  const { min, max } = getScheduleWindow(now);
  if (date.getTime() < min.getTime()) return "Elige un momento al menos 3 minutos en el futuro.";
  if (date.getTime() > max.getTime()) return `Solo se puede programar hasta ${MAX_SCHEDULE_DAYS} días hacia adelante.`;
  return null;
}

// ── Formato ────────────────────────────────────────────────────────────────

/** "8:00 AM" / "1:30 PM" (hora local, sin depender del idioma del navegador). */
export function formatTimeOfDay(date: Date): string {
  const h = date.getHours();
  const m = date.getMinutes();
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

function isSameLocalDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function addLocalDays(base: Date, days: number): Date {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + days, 12, 0, 0, 0);
}

/** "martes 10 de dic, 8:00 AM" (agrega el año si no es el actual). */
export function formatScheduleLong(date: Date, now: Date = new Date()): string {
  const year = date.getFullYear() !== now.getFullYear() ? ` de ${date.getFullYear()}` : "";
  return `${WEEKDAYS[date.getDay()]} ${date.getDate()} de ${MONTHS_SHORT[date.getMonth()]}${year}, ${formatTimeOfDay(date)}`;
}

/** "mar 10 dic, 8:00 AM" — versión corta para tablas y subtítulos. */
export function formatScheduleShort(date: Date, now: Date = new Date()): string {
  const year = date.getFullYear() !== now.getFullYear() ? ` ${date.getFullYear()}` : "";
  return `${WEEKDAYS_SHORT[date.getDay()]} ${date.getDate()} ${MONTHS_SHORT[date.getMonth()]}${year}, ${formatTimeOfDay(date)}`;
}

function formatWhen(date: Date, now: Date): string {
  if (isSameLocalDay(date, now)) return `hoy, ${formatTimeOfDay(date)}`;
  if (isSameLocalDay(date, addLocalDays(now, 1))) return `mañana, ${formatTimeOfDay(date)}`;
  return formatScheduleShort(date, now);
}

/** "en 2 h", "hace 3 días", "ahora"… relativo a `now`. */
export function formatRelative(date: Date, now: Date): string {
  const diff = date.getTime() - now.getTime();
  const abs = Math.abs(diff);
  const future = diff > 0;
  const wrap = (text: string) => (future ? `en ${text}` : `hace ${text}`);
  const minutes = Math.round(abs / 60000);
  if (abs < 60_000) return "ahora mismo";
  if (minutes < 60) return wrap(`${minutes} min`);
  const hours = Math.round(abs / 3_600_000);
  if (hours < 24) return wrap(`${hours} h`);
  const days = Math.round(abs / DAY_MS);
  if (days < 45) return wrap(`${days} ${days === 1 ? "día" : "días"}`);
  return formatScheduleShort(date, now);
}

/** Nombre de la zona horaria del usuario, ej. "America/Bogota (GMT-5)". */
export function getTimeZoneLabel(date: Date = new Date()): string {
  try {
    const tz = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    const short = new Intl.DateTimeFormat("es", { timeZoneName: "short" })
      .formatToParts(date)
      .find((p) => p.type === "timeZoneName")?.value;
    if (tz && short) return `${tz.replace(/_/g, " ")} (${short})`;
    return tz ? tz.replace(/_/g, " ") : "hora local";
  } catch {
    return "hora local";
  }
}

// ── <input type="datetime-local"> ──────────────────────────────────────────

/** Date → "YYYY-MM-DDTHH:mm" en hora local (formato del input datetime-local). */
export function toDatetimeLocalValue(date: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}`;
}

/** "YYYY-MM-DDTHH:mm" (hora local) → Date, o null si está vacío/inválido. */
export function fromDatetimeLocalValue(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
  if (!match) return null;
  const [, y, mo, d, h, mi] = match.map(Number);
  const date = new Date(y, mo - 1, d, h, mi, 0, 0);
  return Number.isNaN(date.getTime()) ? null : date;
}

// ── Opciones rápidas ───────────────────────────────────────────────────────

/** Fecha local de un día (offset) a una hora exacta. El constructor local maneja
 *  cambios de mes/año y de horario de verano (una hora inexistente se corre sola). */
function localAt(base: Date, dayOffset: number, hour: number): Date {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + dayOffset, hour, 0, 0, 0);
}

/**
 * Opciones rápidas de programación (estilo Gmail), en la zona horaria local.
 * Solo devuelve las que caen dentro de la ventana permitida y sin repetir.
 */
export function listQuickOptions(now: Date): QuickScheduleOption[] {
  const candidates: QuickScheduleOption[] = [];

  // En 1 hora (redondeado al minuto siguiente).
  const inOneHour = new Date(Math.ceil((now.getTime() + 60 * 60 * 1000) / 60000) * 60000);
  candidates.push({
    key: "later_today",
    label: isSameLocalDay(inOneHour, now) ? "Más tarde hoy (en 1 hora)" : "En 1 hora",
    sublabel: formatWhen(inOneHour, now),
    date: inOneHour,
  });

  // Hoy 1:00 PM — solo si todavía falta bastante y no es casi lo mismo que "en 1 hora".
  const todayAfternoon = localAt(now, 0, 13);
  if (
    todayAfternoon.getTime() > now.getTime() + SCHEDULE_MIN_LEAD_MS &&
    Math.abs(todayAfternoon.getTime() - inOneHour.getTime()) >= 15 * 60 * 1000
  ) {
    candidates.push({ key: "today_afternoon", label: "Hoy en la tarde (1:00 PM)", sublabel: formatWhen(todayAfternoon, now), date: todayAfternoon });
  }

  const tomorrowMorning = localAt(now, 1, 8);
  candidates.push({ key: "tomorrow_morning", label: "Mañana en la mañana (8:00 AM)", sublabel: formatWhen(tomorrowMorning, now), date: tomorrowMorning });

  const tomorrowAfternoon = localAt(now, 1, 13);
  candidates.push({ key: "tomorrow_afternoon", label: "Mañana en la tarde (1:00 PM)", sublabel: formatWhen(tomorrowAfternoon, now), date: tomorrowAfternoon });

  // Próximo lunes (si hoy es lunes, el de la semana siguiente; si mañana es lunes, ya está cubierto arriba).
  const daysUntilMonday = (8 - now.getDay()) % 7 || 7;
  const monday = localAt(now, daysUntilMonday, 8);
  candidates.push({ key: "monday_morning", label: "El lunes en la mañana (8:00 AM)", sublabel: formatWhen(monday, now), date: monday });

  const seen = new Set<number>();
  return candidates.filter((option) => {
    if (validateScheduleDate(option.date, now)) return false;
    const t = option.date.getTime();
    if (seen.has(t)) return false;
    seen.add(t);
    return true;
  });
}
