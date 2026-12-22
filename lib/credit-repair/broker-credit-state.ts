// Estado de "¿este broker tiene clientes de Reparación de Crédito?" que combina
// lo que el Hub ve (clientes admitidos) con la marca manual del staff. Lógica pura,
// sin dependencias de servidor ni de React: la usan la vista Brokers y el CSV.

import type { BrokerDirectoryEntry, CreditRepairFlag } from "./broker-directory-types";

export type BrokerCreditState =
  /** Tiene clientes admitidos en el Hub o el staff lo marcó como "tiene clientes". */
  | "has"
  /** El staff lo marcó "sin clientes" y el Hub no ve ninguno. */
  | "none"
  /** Marcado "sin clientes" pero tiene clientes admitidos: la marca ya no es cierta. */
  | "contradiction"
  /** Sin clientes en el Hub y sin marca: nadie lo ha confirmado. */
  | "undefined";

export function deriveBrokerCreditState(b: Pick<BrokerDirectoryEntry, "creditRepairClients" | "creditRepairFlag">): BrokerCreditState {
  const inHub = b.creditRepairClients > 0;
  if (inHub && b.creditRepairFlag === "no_clients") return "contradiction";
  if (inHub || b.creditRepairFlag === "has_clients") return "has";
  if (b.creditRepairFlag === "no_clients") return "none";
  return "undefined";
}

export const CREDIT_STATE_LABEL: Record<BrokerCreditState, string> = {
  has: "Tiene clientes de crédito",
  none: "Sin clientes de crédito",
  contradiction: "Contradicción",
  undefined: "Sin definir"
};

export const CREDIT_FLAG_LABEL: Record<CreditRepairFlag, string> = {
  has_clients: "Tiene clientes (fuera del Hub)",
  no_clients: "Sin clientes de crédito"
};
