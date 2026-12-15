import { NextResponse, after } from "next/server";
import { verifyAuthToken, adminDb, adminStorage } from "@/lib/firebase-admin";
import { checkRateLimit } from "@/lib/services/rate-limit-service";
import { generateGeminiJson, GEMINI_MODEL_CHAIN } from "@/lib/ai/gemini";
import { findStaffUidsForCluster, notifyMany } from "@/lib/services/notification-service";
import { resolveMimeType, validateFileType } from "@/lib/file-types";

// Mismos límites que el comprobante de la Ronda 1 en credit-repair-intake/route.ts.
const MAX_PROOF_SIZE = 4 * 1024 * 1024;
const RATE_LIMIT_MAX = 10;
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

interface FeeProofAiVerification {
  checkedAt: string;
  skipped: boolean;
  skipReason?: string;
  looksValid?: boolean;
  confidenceLabel?: "alta" | "media" | "baja";
  extractedAmount?: number | null;
  extractedDate?: string | null;
  concerns?: string[];
}

function isValidAiVerification(d: unknown): d is Omit<FeeProofAiVerification, "checkedAt" | "skipped"> {
  if (!d || typeof d !== "object") return false;
  const obj = d as Record<string, unknown>;
  return typeof obj.looksValid === "boolean" && typeof obj.confidenceLabel === "string";
}

/**
 * Verificación best-effort con Gemini del comprobante de pago del fee de $10 —
 * SOLO funciona de forma confiable con imágenes (capturas de pantalla), no con
 * PDF, así que se omite para PDF en vez de arriesgar una lectura inventada.
 * NUNCA decide por sí sola si la ronda queda pagada o no — ver Decisión de
 * diseño en el plan: es una señal de confianza para que el staff decida más
 * rápido en el tablero de Fees, nunca se le muestra al broker.
 */
async function verifyFeeProof(mimeType: string, base64Data: string, clientName: string): Promise<FeeProofAiVerification> {
  const checkedAt = new Date().toISOString();

  if (!mimeType.startsWith("image/")) {
    return { checkedAt, skipped: true, skipReason: "El comprobante es un PDF — la verificación automática solo corre sobre capturas de pantalla." };
  }

  const systemInstruction = `Eres un verificador de comprobantes de pago para un fee mensual de $10 USD de reparación de crédito (E360). Te llega una captura de pantalla de un comprobante de pago. Responde ÚNICAMENTE con un JSON con esta forma exacta:
{
  "looksValid": true/false (¿parece un comprobante de pago real y legible, por un monto cercano a $10?),
  "confidenceLabel": "alta"|"media"|"baja" (qué tan seguro estás de tu lectura),
  "extractedAmount": number o null (el monto que detectas, si lo puedes leer),
  "extractedDate": string o null (la fecha del pago si aparece, en el formato que venga),
  "concerns": string[] (lista corta de cualquier inconsistencia: monto distinto a $10, imagen editada/recortada sospechosamente, fecha muy vieja, texto ilegible, etc. — arreglo vacío si no hay ninguna)
}
Nunca inventes datos que no puedas leer con claridad — usa null/baja confianza en ese caso. El cliente del pago se llama "${clientName}" (puede o no aparecer en la captura).`;

  try {
    const result = await generateGeminiJson(systemInstruction, "Verifica este comprobante de pago.", [{ mimeType, data: base64Data }], {
      models: GEMINI_MODEL_CHAIN,
      timeoutMs: 20_000,
      maxOutputTokens: 512
    });

    if (!isValidAiVerification(result)) {
      return { checkedAt, skipped: true, skipReason: "La verificación automática devolvió una respuesta con forma inesperada." };
    }

    return {
      checkedAt,
      skipped: false,
      looksValid: result.looksValid,
      confidenceLabel: result.confidenceLabel,
      extractedAmount: result.extractedAmount ?? null,
      extractedDate: result.extractedDate ?? null,
      concerns: Array.isArray(result.concerns) ? result.concerns.filter((c): c is string => typeof c === "string") : []
    };
  } catch (err) {
    console.error("Error verificando comprobante de fee con Gemini (se guarda el comprobante igual):", err);
    return { checkedAt, skipped: true, skipReason: "No se pudo completar la verificación automática." };
  }
}

/**
 * El broker sube el comprobante de pago del fee de $10 de la ronda ACTUAL de
 * Reparación de Crédito — antes esto solo era posible en la Ronda 1 (al
 * admitir al cliente); las rondas 2+ (creadas por el cron mensual) no tenían
 * ningún punto de entrada para adjuntar comprobante. Nunca cambia el status
 * de la ronda (eso lo decide un humano en el tablero de Fees, o lo marca el
 * webhook de pago de GHL) — solo adjunta el archivo + la lectura de IA y
 * avisa a staff de que hay algo nuevo que revisar.
 */
export async function POST(request: Request) {
  const user = await verifyAuthToken(request);
  if (!user) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  if (!adminDb || !adminStorage) {
    return NextResponse.json({ error: "Servidor no configurado" }, { status: 500 });
  }

  const rateLimit = await checkRateLimit(user.uid, "fee-proof-verification", RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS);
  if (!rateLimit.allowed) {
    const retryMinutes = Math.ceil((rateLimit.retryAfterMs || 0) / 60000);
    return NextResponse.json({ error: `Demasiadas solicitudes seguidas. Intenta de nuevo en ${retryMinutes} minuto(s).` }, { status: 429 });
  }

  try {
    const formData = await request.formData();
    const clientId = String(formData.get("clientId") || "");
    const file = formData.get("file");

    if (!clientId) {
      return NextResponse.json({ error: "clientId es requerido" }, { status: 400 });
    }
    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json({ error: "El comprobante es requerido" }, { status: 400 });
    }
    if (file.size > MAX_PROOF_SIZE) {
      return NextResponse.json({ error: "El comprobante no puede superar 4MB" }, { status: 400 });
    }
    const fileTypeError = validateFileType(file, "image_or_pdf");
    if (fileTypeError) {
      return NextResponse.json({ error: `Comprobante de pago: ${fileTypeError}` }, { status: 400 });
    }

    const clientRef = adminDb.collection("brokers").doc(user.uid).collection("clients").doc(clientId);
    const clientSnap = await clientRef.get();
    if (!clientSnap.exists) {
      return NextResponse.json({ error: "Caso no encontrado" }, { status: 404 });
    }
    const clientData = clientSnap.data()!;

    const roundsSnap = await clientRef.collection("feeRounds").orderBy("roundNumber", "desc").limit(1).get();
    if (roundsSnap.empty) {
      return NextResponse.json({ error: "Este caso no tiene ninguna ronda de seguimiento todavía" }, { status: 400 });
    }
    const roundDoc = roundsSnap.docs[0];
    const roundData = roundDoc.data();
    if (roundData.status === "paid") {
      return NextResponse.json({ error: "La ronda actual ya está marcada como pagada" }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const fileType = resolveMimeType(file);
    const ext = fileType === "application/pdf" ? "pdf" : fileType.split("/")[1] || "bin";
    const proofPath = `credit-repair-proofs/${user.uid}/${clientId}/round-${roundData.roundNumber}-${Date.now()}.${ext}`;
    await adminStorage.bucket().file(proofPath).save(buffer, { contentType: fileType });

    const aiVerification = await verifyFeeProof(fileType, buffer.toString("base64"), clientData.name || "Cliente");

    await roundDoc.ref.update({
      proofPath,
      proofUploadedAt: new Date().toISOString(),
      aiVerification
    });

    // Avisa a staff de Reparación de Crédito que hay un comprobante nuevo que
    // revisar en el tablero de Fees — nunca incluye la lectura de la IA en el
    // mensaje (esa solo se ve al abrir el tablero), solo que hay algo nuevo.
    after(async () => {
      const staffUids = await findStaffUidsForCluster("credit_repair");
      await notifyMany(staffUids, {
        title: "Comprobante de fee recibido",
        message: `Reparación de Crédito · ${clientData.name || "Cliente"}: ronda ${roundData.roundNumber} tiene un comprobante nuevo para revisar.`,
        link: "admin"
      });
    });

    return NextResponse.json({
      success: true,
      message: "Recibimos tu comprobante. Nuestro equipo lo confirmará pronto."
    });
  } catch (error) {
    console.error("Broker fee-proof POST error:", error);
    const message = error instanceof Error ? error.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
