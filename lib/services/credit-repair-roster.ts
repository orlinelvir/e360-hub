import { adminDb } from "@/lib/firebase-admin";
import { CreditRepairStatus } from "@/lib/services/case-status";

// Centro de Rondas — antes, Reparación de Crédito solo existía como
// brokers/{uid}/clients/{clientId} (requiere admisión formal con broker
// dueño). Fernando maneja 100+ clientes/mes así por fuera del Hub (por
// Gmail), muchos sin broker real detrás, o donde el propio broker es el
// cliente (caso real: "MARIO VALENZUELA, perfil interno"). Esta colección
// raíz cubre exactamente esos casos — nunca reemplaza ni migra los ya
// admitidos, que se quedan en su ruta de siempre.
export interface CreditRepairRosterClient {
  id: string;
  name: string;
  email: string;
  phone?: string;
  // Atribución opcional — a diferencia de brokers/{uid}/clients, aquí NO es
  // obligatorio tener un broker dueño. Solo denormalizado para mostrarlo en
  // el roster y, si existe, enrutar el correo de ronda a él en vez de al
  // cliente directo.
  linkedBrokerId?: string;
  linkedBrokerName?: string;
  linkedBrokerEmail?: string;
  monitoringStatus?: string;
  monitoringStatusUpdatedAt?: string;
  existingPlatform?: string;
  // Espejo del mismo patrón que ya usan los casos admitidos — se escribe
  // desde /api/credit-repair/round-reports al enviar una ronda, no aquí.
  feeRoundStatus?: string;
  feeRoundNumber?: number;
  status: CreditRepairStatus;
  currentRoundNumber: number;
  notes?: string;
  createdAt: string;
  createdByUid: string;
  createdByName: string;
}

/**
 * Referencia genérica a un caso de Reparación de Crédito — admitido
 * (brokerId+clientId, bajo brokers/{uid}/clients/{cid}) o solo-roster
 * (rosterClientId, bajo creditRepairClients/{id}). El Centro de Rondas opera
 * sobre cualquiera de las 2 sin duplicar lógica.
 */
export type CreditRepairCaseRef = { brokerId: string; clientId: string } | { rosterClientId: string };

export function resolveCaseDocRef(ref: CreditRepairCaseRef): FirebaseFirestore.DocumentReference {
  if (!adminDb) throw new Error("Servidor no configurado");
  if ("rosterClientId" in ref) {
    return adminDb.collection("creditRepairClients").doc(ref.rosterClientId);
  }
  return adminDb.collection("brokers").doc(ref.brokerId).collection("clients").doc(ref.clientId);
}

function rosterCollectionRef() {
  if (!adminDb) throw new Error("Servidor no configurado");
  return adminDb.collection("creditRepairClients");
}

function rosterDocRef(id: string) {
  return rosterCollectionRef().doc(id);
}

export async function createRosterClient(data: {
  name: string;
  email: string;
  phone?: string;
  linkedBrokerId?: string;
  linkedBrokerName?: string;
  linkedBrokerEmail?: string;
  createdByUid: string;
  createdByName: string;
}): Promise<string> {
  // Firestore rechaza `undefined` como valor de campo — linkedBrokerId/Name/
  // Email llegan así cuando el cliente no tiene broker (caso directo).
  const clean = JSON.parse(
    JSON.stringify({
      ...data,
      status: "pending_verification" as CreditRepairStatus,
      currentRoundNumber: 0,
      createdAt: new Date().toISOString()
    })
  );
  const docRef = await rosterCollectionRef().add(clean);
  return docRef.id;
}

export async function listRosterClients(): Promise<CreditRepairRosterClient[]> {
  const snap = await rosterCollectionRef().orderBy("createdAt", "desc").get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() } as CreditRepairRosterClient));
}

export async function getRosterClient(id: string): Promise<CreditRepairRosterClient | null> {
  const snap = await rosterDocRef(id).get();
  return snap.exists ? ({ id: snap.id, ...snap.data() } as CreditRepairRosterClient) : null;
}

/**
 * Historial de rondas (snapshot inmutable por ronda — estilo "case
 * timeline" de Salesforce Service Cloud) bajo cualquiera de las 2 rutas.
 * Nunca se edita una ronda ya enviada, solo se agregan nuevas.
 */
export interface RoundReportData {
  id: string;
  roundNumber: number;
  cutoffDate: string;
  isFinalRound: boolean;
  scores: {
    equifax: { value: number; delta: number };
    transunion: { value: number; delta: number };
    experian: { value: number; delta: number };
  };
  scoreBracketLabel: string;
  factorUpdates: { deletions: number; additions: number; itemsRemoved?: string[] };
  diagnosis: {
    utilization: { issuer: string; pct: number; balance: number; limit: number }[];
    chargeOffs: { issuer: string; balance: number; status: string }[];
    collections: { issuer: string; balance: number; status: string }[];
    collectionsClean: boolean;
    other?: string;
    identityIssues?: string[];
  };
  draftedSections: {
    diagnosisNarrative: string;
    clientInstructions: string;
    legalStrategy: string;
  };
  feeRoundId?: string;
  attachments: { fileName: string; storagePath: string }[];
  recipientEmail: string;
  recipientType: "broker" | "client_direct" | "self";
  createdBy: string;
  createdByName: string;
  createdAt: string;
  sentAt?: string;
}

function roundsRef(caseRef: FirebaseFirestore.DocumentReference) {
  return caseRef.collection("rounds");
}

export async function listRoundReports(ref: CreditRepairCaseRef): Promise<RoundReportData[]> {
  const caseRef = resolveCaseDocRef(ref);
  const snap = await roundsRef(caseRef).orderBy("roundNumber", "desc").get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() } as RoundReportData));
}

export async function getLatestRoundNumber(ref: CreditRepairCaseRef): Promise<number> {
  const caseRef = resolveCaseDocRef(ref);
  const snap = await roundsRef(caseRef).orderBy("roundNumber", "desc").limit(1).get();
  if (snap.empty) return 0;
  return Number(snap.docs[0].data().roundNumber) || 0;
}

export async function createRoundReport(
  ref: CreditRepairCaseRef,
  data: Omit<RoundReportData, "id" | "createdAt">
): Promise<string> {
  const caseRef = resolveCaseDocRef(ref);
  // Firestore rechaza `undefined` como valor de campo (a diferencia de un
  // campo simplemente ausente) — feeRoundId/sentAt/diagnosis.other llegan
  // como undefined en una ronda final o sin ese dato, así que se limpian
  // antes de escribir en vez de dejar que el caller tenga que acordarse.
  const clean = JSON.parse(JSON.stringify({ ...data, createdAt: new Date().toISOString() }));
  const docRef = await roundsRef(caseRef).add(clean);
  return docRef.id;
}
