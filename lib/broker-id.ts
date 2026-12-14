// Formato real del ID de Broker E360: "E360-" + 6 dígitos (E360-000123), asignado
// de forma secuencial y atómica por lib/services/broker-registration.ts.
// Sin imports de servidor: lo usan también componentes "use client".
export const BROKER_ID_PREFIX = "E360-";
export const BROKER_ID_PAD = 6;

/**
 * true solo si el valor es un ID real. Los perfiles anteriores al 29 de octubre
 * de 2026 podían tener un ID de relleno guardado (ej. "BRK-360-001", el mismo
 * para varios brokers): no es único ni real, así que cuenta como "sin ID" y se
 * reemplaza por uno de verdad.
 */
export function isValidBrokerId(value: unknown): value is string {
  return typeof value === "string" && new RegExp(`^${BROKER_ID_PREFIX}\\d{${BROKER_ID_PAD}}$`).test(value);
}
