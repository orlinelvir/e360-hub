// Búsqueda y orden de brokers — funciones puras (sin React ni servidor) que
// comparten el selector del Redactor de Correos y la vista "Brokers".

import type { BrokerDirectoryEntry } from "@/lib/credit-repair/broker-directory-types";

export type BrokerSortKey =
  | "name"
  | "clients"
  | "newest"
  | "contacted_recent"
  | "contacted_oldest";

export const BROKER_SORT_OPTIONS: { key: BrokerSortKey; label: string; hint: string }[] = [
  { key: "name", label: "Nombre (A–Z)", hint: "Orden alfabético" },
  { key: "clients", label: "Más clientes de crédito", hint: "Con más clientes de Reparación de Crédito primero" },
  { key: "newest", label: "Más recientes", hint: "Registrados hace menos tiempo primero" },
  { key: "contacted_recent", label: "Contactados recientemente", hint: "Con el correo más reciente primero" },
  { key: "contacted_oldest", label: "Sin contactar / hace más", hint: "Nunca contactados primero, luego los más antiguos" },
];

/** minúsculas + sin acentos + espacios colapsados. */
export function normalizeText(value: string): string {
  return (value || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const digitsOnly = (s: string) => (s || "").replace(/\D+/g, "");

interface Prepared {
  name: string;
  email: string;
  phoneDigits: string;
  haystack: string;
}

const preparedCache = new WeakMap<BrokerDirectoryEntry, Prepared>();

function prepare(b: BrokerDirectoryEntry): Prepared {
  let p = preparedCache.get(b);
  if (!p) {
    const name = normalizeText(b.name);
    const email = normalizeText(b.email);
    const phoneDigits = digitsOnly(b.phone);
    p = { name, email, phoneDigits, haystack: `${name} ${email} ${normalizeText(b.tier)} ${phoneDigits}` };
    preparedCache.set(b, p);
  }
  return p;
}

/**
 * Puntaje de coincidencia: 0 = no coincide. TODOS los términos deben aparecer.
 * Más alto = mejor (nombre que empieza con el término > palabra del nombre >
 * correo > contiene en cualquier campo).
 */
export function scoreBroker(b: BrokerDirectoryEntry, query: string): number {
  const q = normalizeText(query);
  if (!q) return 1;
  const p = prepare(b);
  const terms = q.split(" ").filter(Boolean);
  let total = 0;
  for (const term of terms) {
    const termDigits = digitsOnly(term);
    let s = 0;
    if (p.name.startsWith(term)) s = 100;
    else if (p.name.split(" ").some((w) => w.startsWith(term))) s = 80;
    else if (p.email.startsWith(term)) s = 70;
    else if (p.name.includes(term)) s = 50;
    else if (p.email.includes(term)) s = 40;
    else if (termDigits.length >= 3 && p.phoneDigits.includes(termDigits)) s = 35;
    else if (p.haystack.includes(term)) s = 20;
    if (s === 0) return 0;
    total += s;
  }
  return total;
}

const ms = (iso: string | null) => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
};

function compareBy(key: BrokerSortKey, a: BrokerDirectoryEntry, b: BrokerDirectoryEntry): number {
  switch (key) {
    case "clients":
      return b.creditRepairClients - a.creditRepairClients;
    case "newest":
      return (ms(b.createdAt) ?? -Infinity) - (ms(a.createdAt) ?? -Infinity);
    case "contacted_recent":
      return (ms(b.lastEmailedAt) ?? -Infinity) - (ms(a.lastEmailedAt) ?? -Infinity);
    case "contacted_oldest": {
      const ax = ms(a.lastEmailedAt);
      const bx = ms(b.lastEmailedAt);
      if (ax === null && bx === null) return 0;
      if (ax === null) return -1; // nunca contactado primero
      if (bx === null) return 1;
      return ax - bx;
    }
    default:
      return 0;
  }
}

const byName = (a: BrokerDirectoryEntry, b: BrokerDirectoryEntry) =>
  normalizeText(a.name).localeCompare(normalizeText(b.name), "es") || a.email.localeCompare(b.email);

/**
 * Filtra por `query` y ordena. Con texto de búsqueda, la relevancia manda y el
 * orden elegido desempata; sin texto, manda el orden elegido. Siempre desempata
 * por nombre para que el orden sea estable.
 */
export function searchAndSortBrokers(
  brokers: BrokerDirectoryEntry[],
  query: string,
  sort: BrokerSortKey
): BrokerDirectoryEntry[] {
  const q = query.trim();
  const scored = brokers
    .map((b) => ({ b, score: scoreBroker(b, q) }))
    .filter((x) => x.score > 0);
  scored.sort((x, y) => {
    if (q && y.score !== x.score) return y.score - x.score;
    return compareBy(sort, x.b, y.b) || byName(x.b, y.b);
  });
  return scored.map((x) => x.b);
}

/** Primer nombre para el saludo ("Héctor Pérez" → "Héctor"). */
export function brokerFirstName(name: string): string {
  const first = (name || "").trim().split(/\s+/)[0] || "";
  return /@/.test(first) ? "" : first;
}

/** "hace 3 días", "hoy", "nunca" — para mostrar el último contacto. */
export function formatLastContact(iso: string | null, now: number = Date.now()): string {
  const t = ms(iso);
  if (t === null) return "Nunca";
  const days = Math.floor((now - t) / 86_400_000);
  if (days <= 0) return "Hoy";
  if (days === 1) return "Ayer";
  if (days < 30) return `Hace ${days} días`;
  const months = Math.floor(days / 30);
  return months === 1 ? "Hace 1 mes" : `Hace ${months} meses`;
}
