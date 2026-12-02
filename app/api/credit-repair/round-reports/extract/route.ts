import { NextResponse } from "next/server";
import { verifyAuthToken, adminDb } from "@/lib/firebase-admin";
import { resolveUserRole, hasPermission } from "@/lib/roles";
import { checkRateLimit } from "@/lib/services/rate-limit-service";
import { generateGeminiJson, GeminiInlineImage } from "@/lib/ai/gemini";
import { buildRoundExtractionSystemInstruction, buildRoundExtractionUserContent } from "@/lib/ai/round-report-prompt";

// Mismo tope que el Revisor de Reporte de Crédito — debe coincidir con
// MAX_PAGES del lado del cliente (ver pdf-reader.ts).
const MAX_IMAGES = 70;
// Fernando procesa 40+ clientes/día — un límite tan bajo como el del Revisor
// de Reporte (8/hora) le cortaría el flujo a media mañana.
const RATE_LIMIT_MAX = 60;
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

interface ExtractedRoundData {
  scores: { equifax: { value: number; delta: number }; transunion: { value: number; delta: number }; experian: { value: number; delta: number } };
  scoreBracketLabel: string;
  factorUpdates: { deletions: number; additions: number; itemsRemoved: string[] };
  diagnosis: {
    utilization: { issuer: string; pct: number; balance: number; limit: number }[];
    chargeOffs: { issuer: string; balance: number; status: string }[];
    collections: { issuer: string; balance: number; status: string }[];
    collectionsClean: boolean;
    other: string | null;
    identityIssues: string[];
  };
}

function isValidExtraction(d: unknown): d is ExtractedRoundData {
  if (!d || typeof d !== "object") return false;
  const obj = d as Record<string, unknown>;
  return !!obj.scores && typeof obj.scores === "object" && !!obj.diagnosis && typeof obj.diagnosis === "object";
}

/**
 * Extracción automática del diagnóstico de una ronda a partir del/los PDF(s)
 * que Fernando ya sube a Gemini a mano — esto es lo que de verdad ahorra
 * tiempo con 40+ clientes/día: nunca tipea un puntaje ni una cuenta, solo
 * confirma/corrige lo que la IA ya leyó antes de redactar y enviar.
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

    const rateLimit = await checkRateLimit(user.uid, "round-report-extract", RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS);
    if (!rateLimit.allowed) {
      const retryMinutes = Math.ceil((rateLimit.retryAfterMs || 0) / 60000);
      return NextResponse.json(
        { error: `Alcanzaste el límite de extracciones por hora. Intenta de nuevo en ${retryMinutes} minuto(s).` },
        { status: 429 }
      );
    }

    const body = await request.json();
    const rawImages = Array.isArray(body.images) ? body.images : [];
    const contextText = typeof body.contextText === "string" ? body.contextText : "";

    if (rawImages.length === 0) {
      return NextResponse.json({ error: "Sube al menos una imagen/página del reporte." }, { status: 400 });
    }
    if (rawImages.length > MAX_IMAGES) {
      return NextResponse.json({ error: `Sube un máximo de ${MAX_IMAGES} páginas/imágenes.` }, { status: 400 });
    }

    const images: GeminiInlineImage[] = rawImages.map((img: { mimeType?: string; data?: string }) => ({
      mimeType: typeof img.mimeType === "string" ? img.mimeType : "image/jpeg",
      data: typeof img.data === "string" ? img.data : ""
    }));
    if (images.some((img) => !img.data)) {
      return NextResponse.json({ error: "No se pudo leer alguna de las imágenes." }, { status: 400 });
    }

    const systemInstruction = buildRoundExtractionSystemInstruction();
    const userContent = buildRoundExtractionUserContent(contextText);

    let data: unknown;
    try {
      data = await generateGeminiJson(systemInstruction, userContent, images, { maxOutputTokens: 4096, timeoutMs: 55_000 });
    } catch (err) {
      if (err instanceof Error && err.message === "rate_limit") {
        return NextResponse.json({ error: "Gemini alcanzó su límite de uso. Inténtalo de nuevo en unos minutos.", code: "rate_limited" }, { status: 429 });
      }
      console.error("Error llamando a Gemini para extracción de ronda:", err);
      return NextResponse.json({ error: "Hubo un problema de conexión con el extractor. Inténtalo de nuevo." }, { status: 502 });
    }

    if (!isValidExtraction(data)) {
      console.error("Centro de Rondas: extracción con forma inesperada", data);
      return NextResponse.json({ error: "La respuesta no tuvo el formato esperado. Revisa que el PDF sea legible e inténtalo de nuevo." }, { status: 502 });
    }

    return NextResponse.json({ success: true, extraction: data });
  } catch (error) {
    console.error("Round-reports extract POST error:", error);
    const message = error instanceof Error ? error.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
