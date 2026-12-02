import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { verifyAuthToken, adminDb, adminStorage } from "@/lib/firebase-admin";
import { resolveUserRole, hasPermission, getRoleDefinition } from "@/lib/roles";
import { resolvePipelineCluster } from "@/lib/service-routing";
import { CREDIT_REPAIR_PAYMENT_LINK } from "@/lib/credit-repair-cloud";
import { sendRoundReportEmail } from "@/lib/email/send";
import {
  resolveCaseDocRef,
  listRoundReports,
  getLatestRoundNumber,
  createRoundReport,
  CreditRepairCaseRef,
  RoundReportData
} from "@/lib/services/credit-repair-roster";

const SIGNED_URL_EXPIRY_MS = 15 * 60 * 1000;
const MAX_ATTACHMENT_SIZE = 8 * 1024 * 1024;
const ALLOWED_ATTACHMENT_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const FEE_AMOUNT = 10;

async function authorize(request: Request) {
  const user = await verifyAuthToken(request);
  if (!user) return { error: NextResponse.json({ error: "No autorizado" }, { status: 401 }) };
  if (!adminDb) return { error: NextResponse.json({ error: "Servidor no configurado" }, { status: 500 }) };
  const role = await resolveUserRole(adminDb, user.uid, user.email);
  return { user, role };
}

function parseCaseRef(body: { brokerId?: string; clientId?: string; rosterClientId?: string }): CreditRepairCaseRef | null {
  if (body.rosterClientId) return { rosterClientId: body.rosterClientId };
  if (body.brokerId && body.clientId) return { brokerId: body.brokerId, clientId: body.clientId };
  return null;
}

async function checkClusterAccess(role: string, ref: CreditRepairCaseRef, client: FirebaseFirestore.DocumentData) {
  const cluster = "rosterClientId" in ref ? "credit_repair" : resolvePipelineCluster(client.serviceId, client.serviceName);
  if (cluster !== "credit_repair") {
    return { ok: false as const, error: "El Centro de Rondas solo aplica a Reparación de Crédito" };
  }
  if (role !== "admin") {
    const allowedClusters = getRoleDefinition(role)?.allowedClusters ?? [];
    if (!allowedClusters.includes(cluster)) {
      return { ok: false as const, error: "Acceso restringido. Este caso no pertenece a tu vertical asignada." };
    }
  }
  return { ok: true as const };
}

async function signAttachmentUrls(attachments: RoundReportData["attachments"]) {
  const storage = adminStorage;
  if (!storage) return attachments.map((a) => ({ ...a, url: null }));
  return Promise.all(
    attachments.map(async (a) => {
      try {
        const [url] = await storage.bucket().file(a.storagePath).getSignedUrl({ action: "read", expires: Date.now() + SIGNED_URL_EXPIRY_MS });
        return { ...a, url };
      } catch (err) {
        console.error(`No se pudo generar URL firmada para ${a.storagePath}:`, err);
        return { ...a, url: null };
      }
    })
  );
}

/**
 * Historial de rondas de un caso (admitido o solo-roster) — "Centro de
 * Rondas". GET lista el historial completo (snapshot inmutable por ronda,
 * ver lib/services/credit-repair-roster.ts).
 */
export async function GET(request: Request) {
  const auth = await authorize(request);
  if (auth.error) return auth.error;
  const { role } = auth;

  if (!hasPermission(role!, "view_cases")) {
    return NextResponse.json({ error: "Acceso restringido. Se requiere permiso para ver casos." }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const brokerId = searchParams.get("brokerId") || undefined;
  const clientId = searchParams.get("clientId") || undefined;
  const rosterClientId = searchParams.get("rosterClientId") || undefined;
  const ref = parseCaseRef({ brokerId, clientId, rosterClientId });
  if (!ref) {
    return NextResponse.json({ error: "brokerId+clientId o rosterClientId son requeridos" }, { status: 400 });
  }

  try {
    const caseSnap = await resolveCaseDocRef(ref).get();
    if (!caseSnap.exists) {
      return NextResponse.json({ error: "Caso no encontrado" }, { status: 404 });
    }
    const access = await checkClusterAccess(role!, ref, caseSnap.data()!);
    if (!access.ok) {
      return NextResponse.json({ error: access.error }, { status: 403 });
    }

    const rounds = await listRoundReports(ref);
    const withUrls = await Promise.all(rounds.map(async (r) => ({ ...r, attachments: await signAttachmentUrls(r.attachments) })));

    return NextResponse.json({ rounds: withUrls });
  } catch (error) {
    console.error("Round-reports GET error:", error);
    const message = error instanceof Error ? error.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * Compone y ENVÍA una ronda nueva — el paso central del Centro de Rondas.
 * El correo se manda primero (con los adjuntos ya en memoria); solo si
 * realmente salió se persiste la ronda, se sube el respaldo a Storage y se
 * crea/liga la ronda de fee correspondiente — así un envío fallido nunca deja
 * un cobro de $10 fantasma sin su correo real.
 */
export async function POST(request: Request) {
  const auth = await authorize(request);
  if (auth.error) return auth.error;
  const { user, role } = auth;

  if (!hasPermission(role!, "edit_cases")) {
    return NextResponse.json({ error: "Acceso restringido. Se requiere permiso para editar casos." }, { status: 403 });
  }
  if (!adminDb) {
    return NextResponse.json({ error: "Servidor no configurado" }, { status: 500 });
  }

  try {
    const formData = await request.formData();
    const brokerId = String(formData.get("brokerId") || "") || undefined;
    const clientId = String(formData.get("clientId") || "") || undefined;
    const rosterClientId = String(formData.get("rosterClientId") || "") || undefined;
    const ref = parseCaseRef({ brokerId, clientId, rosterClientId });
    if (!ref) {
      return NextResponse.json({ error: "brokerId+clientId o rosterClientId son requeridos" }, { status: 400 });
    }

    const caseRef = resolveCaseDocRef(ref);
    const caseSnap = await caseRef.get();
    if (!caseSnap.exists) {
      return NextResponse.json({ error: "Caso no encontrado" }, { status: 404 });
    }
    const caseData = caseSnap.data()!;
    const access = await checkClusterAccess(role!, ref, caseData);
    if (!access.ok) {
      return NextResponse.json({ error: access.error }, { status: 403 });
    }

    const clientName = String(formData.get("clientName") || caseData.name || "Cliente");
    const isFinalRound = formData.get("isFinalRound") === "true";
    const cutoffDate = String(formData.get("cutoffDate") || "");
    const scores = JSON.parse(String(formData.get("scores") || "{}"));
    const scoreBracketLabel = String(formData.get("scoreBracketLabel") || "");
    const factorUpdates = JSON.parse(String(formData.get("factorUpdates") || "{}"));
    const diagnosis = JSON.parse(String(formData.get("diagnosis") || "{}"));
    const diagnosisNarrative = String(formData.get("diagnosisNarrative") || "");
    const clientInstructions = String(formData.get("clientInstructions") || "");
    const legalStrategy = String(formData.get("legalStrategy") || "");
    const recipientEmail = String(formData.get("recipientEmail") || "");
    const recipientFirstName = String(formData.get("recipientFirstName") || "");
    const recipientType = String(formData.get("recipientType") || "broker") as "broker" | "client_direct" | "self";

    if (!cutoffDate || !recipientEmail || !recipientFirstName || !diagnosisNarrative || !clientInstructions || !legalStrategy) {
      return NextResponse.json({ error: "Faltan campos requeridos de la ronda" }, { status: 400 });
    }

    const attachmentFiles = formData.getAll("attachments").filter((f): f is File => f instanceof File && f.size > 0);
    for (const file of attachmentFiles) {
      if (file.size > MAX_ATTACHMENT_SIZE) {
        return NextResponse.json({ error: `El adjunto ${file.name} no puede superar 8MB` }, { status: 400 });
      }
      if (!ALLOWED_ATTACHMENT_TYPES.includes(file.type)) {
        return NextResponse.json({ error: `El adjunto ${file.name} debe ser imagen (JPG/PNG/WEBP) o PDF` }, { status: 400 });
      }
    }
    const attachmentBuffers = await Promise.all(
      attachmentFiles.map(async (file) => ({ fileName: file.name, contentType: file.type, buffer: Buffer.from(await file.arrayBuffer()) }))
    );

    const roundNumber = (await getLatestRoundNumber(ref)) + 1;
    const paymentLink = isFinalRound ? undefined : CREDIT_REPAIR_PAYMENT_LINK;

    const sendResult = await sendRoundReportEmail({
      to: recipientEmail,
      recipientFirstName,
      recipientType,
      clientName,
      roundNumber,
      isFinalRound,
      cutoffDate,
      scores,
      scoreBracketLabel,
      factorUpdates: { deletions: Number(factorUpdates.deletions) || 0, additions: Number(factorUpdates.additions) || 0 },
      diagnosisNarrative,
      clientInstructions,
      legalStrategy,
      paymentLink,
      attachments: attachmentBuffers.map((a) => ({ filename: a.fileName, content: a.buffer }))
    });

    if (!sendResult.sent) {
      return NextResponse.json({ error: sendResult.error || "No se pudo enviar el correo de la ronda" }, { status: 502 });
    }

    const caseId = "rosterClientId" in ref ? ref.rosterClientId : ref.clientId;
    const attachments = await Promise.all(
      attachmentBuffers.map(async (a) => {
        const storagePath = `credit-repair-rounds/${caseId}/${roundNumber}/${Date.now()}-${a.fileName}`;
        try {
          if (adminStorage) await adminStorage.bucket().file(storagePath).save(a.buffer, { contentType: a.contentType });
        } catch (err) {
          console.error(`No se pudo guardar el respaldo del adjunto ${a.fileName} en Storage (el correo ya se envió):`, err);
        }
        return { fileName: a.fileName, storagePath };
      })
    );

    let feeRoundId: string | undefined;
    if (!isFinalRound) {
      const feeRoundRef = await caseRef.collection("feeRounds").add({
        roundNumber,
        amount: FEE_AMOUNT,
        status: "pending_review",
        paymentLink: CREDIT_REPAIR_PAYMENT_LINK,
        clientEmail: (caseData.email || recipientEmail || "").toLowerCase(),
        brokerId: brokerId || caseData.linkedBrokerId || "",
        leadId: caseId,
        createdAt: new Date().toISOString()
      });
      feeRoundId = feeRoundRef.id;
    }

    const actingStaffSnap = await adminDb.collection("brokers").doc(user!.uid).get();
    const actingStaffName = actingStaffSnap.data()?.displayName || actingStaffSnap.data()?.name || user!.email || "Staff";

    const roundId = await createRoundReport(ref, {
      roundNumber,
      cutoffDate,
      isFinalRound,
      scores,
      scoreBracketLabel,
      factorUpdates: {
        deletions: Number(factorUpdates.deletions) || 0,
        additions: Number(factorUpdates.additions) || 0,
        itemsRemoved: Array.isArray(factorUpdates.itemsRemoved) ? factorUpdates.itemsRemoved : []
      },
      diagnosis: {
        utilization: Array.isArray(diagnosis.utilization) ? diagnosis.utilization : [],
        chargeOffs: Array.isArray(diagnosis.chargeOffs) ? diagnosis.chargeOffs : [],
        collections: Array.isArray(diagnosis.collections) ? diagnosis.collections : [],
        collectionsClean: Boolean(diagnosis.collectionsClean),
        other: diagnosis.other || undefined,
        identityIssues: Array.isArray(diagnosis.identityIssues) ? diagnosis.identityIssues : []
      },
      draftedSections: { diagnosisNarrative, clientInstructions, legalStrategy },
      feeRoundId,
      attachments,
      recipientEmail,
      recipientType,
      createdBy: user!.uid,
      createdByName: actingStaffName,
      sentAt: new Date().toISOString()
    });

    // Espejo en el documento del caso — mismo patrón de feeRoundStatus/Number
    // que ya usan el cron/webhook, para que cualquier badge existente (Mis
    // Clientes, radar de Fees) refleje la ronda real sin lecturas extra.
    await caseRef.update({
      currentRoundNumber: roundNumber,
      lastActivity: `Ronda ${roundNumber}${isFinalRound ? " (final)" : ""} enviada — ${actingStaffName}`,
      ...(isFinalRound
        ? { status: "completed", feeRoundStatus: FieldValue.delete(), feeRoundNumber: FieldValue.delete() }
        : { feeRoundStatus: "pending_review", feeRoundNumber: roundNumber })
    });

    return NextResponse.json({ success: true, roundId, roundNumber, feeRoundId });
  } catch (error) {
    console.error("Round-reports POST error:", error);
    const message = error instanceof Error ? error.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
