import { NextResponse } from "next/server";
import { verifyAuthToken, adminDb } from "@/lib/firebase-admin";
import { resolveUserRole, hasPermission } from "@/lib/roles";
import { checkRateLimit } from "@/lib/services/rate-limit-service";
import { generateGeminiJson, GEMINI_MODEL_CHAIN } from "@/lib/ai/gemini";
import {
  buildRoundReportSystemInstruction,
  buildRoundReportUserContent,
  buildRoundReportVerificationSystemInstruction,
  buildRoundReportVerificationUserContent,
  RoundReportDraftInput
} from "@/lib/ai/round-report-prompt";

const RATE_LIMIT_MAX = 20;
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

interface DraftResult {
  diagnosisNarrative: string;
  clientInstructions: string;
  legalStrategy: string;
}

function isValidDraft(d: unknown): d is DraftResult {
  if (!d || typeof d !== "object") return false;
  const obj = d as Record<string, unknown>;
  return typeof obj.diagnosisNarrative === "string" && typeof obj.clientInstructions === "string" && typeof obj.legalStrategy === "string";
}

/**
 * Redacción asistida del Centro de Rondas — el staff ya hizo el diagnóstico
 * (puntajes, utilización, charge-offs, colecciones), esto solo REDACTA las 3
 * secciones narrativas en la voz de Fernando (ver round-report-prompt.ts).
 * Nunca envía nada ni toca Firestore — el staff siempre revisa/edita el
 * borrador antes de que /api/credit-repair/round-reports lo persista y envíe.
 */
export async function POST(request: Request) {
  const user = await verifyAuthToken(request);
  if (!user) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  if (!adminDb) {
    return NextResponse.json({ error: "Servidor no configurado" }, { status: 500 });
  }

  try {
    const role = await resolveUserRole(adminDb, user.uid, user.email);
    if (!hasPermission(role, "edit_cases")) {
      return NextResponse.json({ error: "Acceso restringido. Se requiere permiso para editar casos." }, { status: 403 });
    }

    const rateLimit = await checkRateLimit(user.uid, "round-report-draft", RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS);
    if (!rateLimit.allowed) {
      const retryMinutes = Math.ceil((rateLimit.retryAfterMs || 0) / 60000);
      return NextResponse.json(
        { error: `Alcanzaste el límite de borradores por hora. Intenta de nuevo en ${retryMinutes} minuto(s).` },
        { status: 429 }
      );
    }

    const input = (await request.json()) as RoundReportDraftInput;
    if (!input?.clientName || !input?.scores) {
      return NextResponse.json({ error: "Faltan datos de la ronda" }, { status: 400 });
    }

    const systemInstruction = buildRoundReportSystemInstruction();
    const userContent = buildRoundReportUserContent(input);
    const draft = await generateGeminiJson(systemInstruction, userContent, [], { models: GEMINI_MODEL_CHAIN, maxOutputTokens: 4096 });

    if (!isValidDraft(draft)) {
      console.error("Centro de Rondas: borrador con forma inesperada", draft);
      return NextResponse.json({ error: "La respuesta no tuvo el formato esperado. Inténtalo de nuevo." }, { status: 502 });
    }

    // Pase de autorevisión — best-effort, si falla se usa el borrador sin
    // verificar en vez de tumbar la generación completa (mismo criterio que
    // lib/ai/credit-report-prompt.ts).
    let finalDraft: DraftResult = draft;
    let corrections: string[] = [];
    try {
      const verificationSystem = buildRoundReportVerificationSystemInstruction();
      const verificationContent = buildRoundReportVerificationUserContent(JSON.stringify(input), JSON.stringify(draft));
      const verified = await generateGeminiJson(verificationSystem, verificationContent, [], { models: GEMINI_MODEL_CHAIN, maxOutputTokens: 4096 });
      if (isValidDraft(verified)) {
        finalDraft = verified;
        const rawCorrections = (verified as { correcciones_aplicadas?: unknown }).correcciones_aplicadas;
        corrections = Array.isArray(rawCorrections) ? rawCorrections.filter((c): c is string => typeof c === "string") : [];
      }
    } catch (err) {
      console.error("Error en la verificación automática del borrador de ronda (se usa el borrador sin verificar):", err);
    }

    return NextResponse.json({ success: true, draft: finalDraft, corrections });
  } catch (error) {
    console.error("Error generando borrador de ronda:", error);
    if (error instanceof Error && error.message === "rate_limit") {
      return NextResponse.json({ error: "Gemini alcanzó su límite de uso. Inténtalo de nuevo en unos minutos.", code: "rate_limited" }, { status: 429 });
    }
    const message = error instanceof Error ? error.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
