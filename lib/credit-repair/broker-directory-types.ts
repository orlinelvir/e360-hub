// Contrato compartido del directorio de brokers del Centro de Rondas.
// Lo usan: app/api/credit-repair/brokers/route.ts (servidor), el selector de
// destinatarios del Redactor de Correos y la vista "Brokers". Sin dependencias
// de servidor ni de React.

export interface BrokerDirectoryEntry {
  /** UID del documento brokers/{uid}. */
  uid: string;
  /** displayName || name || parte local del correo || "Broker sin nombre". */
  name: string;
  /** Correo en minúsculas ("" si el broker no tiene uno registrado). */
  email: string;
  phone: string;
  tier: string;
  /** Rol del documento ("broker" por defecto; también puede ser un rol de staff). */
  role: string;
  /** ISO 8601 de alta, o null. */
  createdAt: string | null;
  /** Clientes de Reparación de Crédito admitidos por este broker (sin archivados). */
  creditRepairClients: number;
  /** ISO 8601 del último correo (enviado o programado) dirigido a este broker, o null. */
  lastEmailedAt: string | null;
  /** Cuántos correos (no borradores/cancelados/fallidos) se le han enviado o programado. */
  emailsSent: number;
}

export interface BrokerDirectoryResponse {
  brokers: BrokerDirectoryEntry[];
  generatedAt: string;
}
