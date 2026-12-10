// Tipos compartidos del "Panorama" del Centro de Rondas (Reparación de
// Crédito). Los importan la ruta app/api/credit-repair/overview/route.ts y la
// UI (CreditRepairPipeline.tsx). Sin dependencias de servidor ni de React.

/** Días entre rondas — el programa manda un reporte técnico cada ~30 días. */
export const ROUND_INTERVAL_DAYS = 30;

/** Un cliente sin ronda enviada en más de estos días entra en "Atención". */
export const STALE_ROUND_DAYS = 35;

export interface OverviewLastRound {
  roundNumber: number;
  /** ISO 8601 del envío real (null si la ronda quedó sin fecha de envío). */
  sentAt: string | null;
  /** Fecha de corte del reporte, tal como se capturó (normalmente YYYY-MM-DD). */
  cutoffDate: string | null;
  /** "broker" | "client_direct" | "self" (o null en rondas antiguas). */
  recipientType: string | null;
  isFinalRound: boolean;
}

/**
 * Estructuralmente asignable a UnifiedCase de CreditRepairRoundsSection.tsx
 * (mismos nombres de campo) más los campos propios del Panorama.
 */
export interface OverviewCase {
  kind: "admitted" | "roster";
  /** `admitted:{brokerId}:{clientId}` o `roster:{id}` — único y estable. */
  key: string;
  brokerId?: string;
  clientId?: string;
  rosterClientId?: string;
  name: string;
  email: string;
  phone?: string;
  /** Valor de CreditRepairStatus (string para ser compatible con UnifiedCase). */
  status: string;
  /** Ronda actual: la mayor entre lo espejado en el caso y la última ronda real. */
  currentRoundNumber: number;
  brokerName?: string;
  brokerEmail?: string;
  monitoringStatus?: string;
  feeRoundStatus?: string;
  existingPlatform?: string;

  // ── Campos nuevos del Panorama ──
  /**
   * Id del broker dueño/vinculado: brokerId en los admitidos, linkedBrokerId
   * en el roster. Sirve para agrupar y para "Escribir al broker". Opcional.
   */
  ownerBrokerId?: string;
  /** ISO 8601 de alta del cliente (admisión / creación en el roster). */
  createdAt: string | null;
  /** Última ronda enviada (null si aún no hay ninguna o no se pudo leer). */
  lastRound: OverviewLastRound | null;
  /**
   * Rondas enviadas = número de la última ronda (las rondas son secuenciales
   * e inmutables, así que el número más alto equivale al total). Se lee con
   * UNA consulta limit(1) por cliente, sin traer toda la subcolección.
   */
  roundsSent: number;
  /**
   * ISO 8601 de la próxima ronda debida: (sentAt | cutoffDate) + 30 días, o
   * createdAt + 30 días si aún no hay ronda. null si el caso está completado,
   * cancelado, declinado o pausado, si está pendiente de verificación y aún
   * no tiene ronda, si la última ronda fue la final, o si no
   * se pudo calcular.
   */
  nextRoundDueAt: string | null;
  /** true si no se pudo leer la última ronda de este cliente (dato parcial). */
  roundLookupFailed?: boolean;
}

export interface OverviewResponse {
  cases: OverviewCase[];
  generatedAt: string;
}
