export interface GeminiMessage {
  role: "user" | "model";
  parts: { text: string }[];
}

// Cadena de respaldo de 3 modelos — confirmado en logs de producción el
// 2026-11-09: gemini-3.6-flash entró en un estado sostenido de 503 "alta
// demanda" que duró varias horas, y gemini-3.7-flash (el único respaldo por
// defecto de generateGeminiJson) también cayó en el mismo estado al poco
// rato — sin un tercer modelo distinto, CADA llamada fallaba sin ningún
// lugar a dónde recurrir. Cualquier ruta que llame a generateGeminiJson para
// algo que de verdad importa en producción (no solo el chat de soporte)
// debe pasar esta cadena explícitamente vía opts.models, no confiar en el
// default de 2 modelos.
//
// 2026-12-07: en el nivel gratis la cuota es POR MODELO (3.6/3.8 Flash: 20
// peticiones/día, 3.5 Flash Lite: 500/día). Un 429 en un modelo ya NO corta la
// cadena — se prueba el siguiente, y solo se lanza "rate_limit" si todos
// devuelven 429. gemini-3.7-flash no existe en el proyecto de producción, se
// reemplazó por gemini-3.8-flash.
export const GEMINI_MODEL_CHAIN = ["gemini-3.6-flash", "gemini-3.8-flash", "gemini-3.5-flash-lite"];

export interface GeminiInlineImage {
  mimeType: string;
  data: string; // base64, sin el prefijo data:...;base64,
}

export interface GeminiResponse {
  answer: string;
  suggestEscalation: boolean;
  relevantGuideSlugs: string[];
  relevantVideoSlugs: string[];
}

// Cadena del chat de soporte: la misma de las demás rutas + un 4.º respaldo.
// 2026-12-15: en producción se vio a los 3 modelos de GEMINI_MODEL_CHAIN devolver
// 503 "alta demanda" a la vez (Google, no la cuota: cero 429 en los logs), y
// gemini-3.6-flash además se queda colgado hasta agotar el timeout. Los
// gemini-2.5-* ya no existen para esta clave (404), así que el respaldo extra es
// gemini-3.1-flash-lite (respondió estable en las pruebas del mismo día).
const CHAT_MODEL_CHAIN = [...GEMINI_MODEL_CHAIN, "gemini-3.1-flash-lite"];
// Timeout por intento: un modelo colgado no debe consumir 12 s del total (la
// función del chat tiene maxDuration = 45 s).
const PER_MODEL_TIMEOUT_MS = 9_000;
// Si TODA la cadena falló por saturación (503/timeout, no por cuota), se reintenta
// una sola vez tras una pausa corta: los picos de "alta demanda" suelen durar segundos.
const RETRY_PASS_DELAY_MS = 1_500;
const RETRY_PASS_MAX_ELAPSED_MS = 22_000;
// Tope total de espera de modelos (el resto de los 45 s de maxDuration es Firestore).
const TOTAL_BUDGET_MS = 36_000;

/**
 * Llama a la API REST de Gemini con soporte para múltiples modelos y fallback automático.
 * @param systemInstruction Prompt del sistema y contexto.
 * @param history Historial de la conversación.
 * @param message Mensaje actual del usuario.
 */
export async function generateGeminiResponse(
  systemInstruction: string,
  history: GeminiMessage[],
  message: string
): Promise<GeminiResponse> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("Falta la variable de entorno GEMINI_API_KEY");
  }

  const messages = [...history, { role: "user" as const, parts: [{ text: message }] }];

  const payload = {
    system_instruction: {
      parts: [{ text: systemInstruction }]
    },
    contents: messages,
    generationConfig: {
      temperature: 0.2, // Mantenerlo preciso y profesional
      maxOutputTokens: 1024,
      responseMimeType: "application/json", // Pediremos a Gemini que responda en JSON para extraer la sugerencia de escalación
    }
  };

  // Modificamos ligeramente el system instruction para asegurar que devuelva JSON
  const promptForJson = `
${systemInstruction}

IMPORTANTE: DEBES RESPONDER ÚNICAMENTE EN FORMATO JSON VÁLIDO CON LA SIGUIENTE ESTRUCTURA:
{
  "answer": "tu respuesta detallada aquí en formato markdown",
  "suggestEscalation": true/false (true si el usuario necesita hablar con un humano o pide contactar soporte, false en caso contrario),
  "relevantGuideSlugs": ["slug1"] (opcional, arreglo vacío si ninguno aplica; incluye 1-2 slugs SOLO si el
    documento está en la lista de "DOCUMENTOS/GUÍAS PDF DISPONIBLES" y responde directamente lo que pregunta
    el broker — nunca inventes un slug que no esté en esa lista),
  "relevantVideoSlugs": ["slug1"] (opcional, arreglo vacío si ninguno aplica; incluye 1 slug SOLO si el
    video está en la lista de "VIDEOS DE CLASES/CAPACITACIONES DISPONIBLES" y responde directamente lo que
    pregunta el broker — nunca inventes un slug que no esté en esa lista)
}
`;

  payload.system_instruction.parts[0].text = promptForJson;

  let lastError: Error | null = null;
  const startedAt = Date.now();

  // Hasta 2 pasadas por la cadena: la 2.ª solo si la 1.ª falló por saturación.
  for (let pass = 0; pass < 2; pass++) {
    let rateLimitedCount = 0;

    for (const model of CHAT_MODEL_CHAIN) {
      // Presupuesto total: con 2 pasadas nunca debe pasar del maxDuration de la ruta.
      const remainingMs = TOTAL_BUDGET_MS - (Date.now() - startedAt);
      if (remainingMs < 2_000) {
        lastError = lastError || new Error("Timeout esperando modelo (presupuesto de tiempo agotado)");
        break;
      }
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), Math.min(PER_MODEL_TIMEOUT_MS, remainingMs));
      try {
        const response = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify(payload),
          signal: controller.signal
        });

        if (!response.ok) {
          if (response.status === 429) {
            // Cuota por modelo: un 429 no agota la cadena (ver generateGeminiJson).
            console.warn(`Rate limit alcanzado con modelo ${model}, probando el siguiente.`);
            rateLimitedCount++;
            lastError = new Error("rate_limit");
            continue;
          }
          const errorText = await response.text();
          console.warn(`Aviso: Error con modelo ${model} (${response.status}):`, errorText);
          lastError = new Error(`Error en API Gemini (${response.status})`);
          continue;
        }

        const data = await response.json();
        const responseText = data?.candidates?.[0]?.content?.parts?.[0]?.text;

        if (!responseText) {
          lastError = new Error("Respuesta vacía de Gemini");
          continue;
        }

        try {
          const cleanJsonStr = responseText.replace(/^\s*```json/i, "").replace(/```\s*$/i, "").trim();
          const parsed = JSON.parse(cleanJsonStr);
          return {
            answer: parsed.answer || responseText,
            suggestEscalation: !!parsed.suggestEscalation,
            relevantGuideSlugs: Array.isArray(parsed.relevantGuideSlugs) ? parsed.relevantGuideSlugs : [],
            relevantVideoSlugs: Array.isArray(parsed.relevantVideoSlugs) ? parsed.relevantVideoSlugs : []
          };
        } catch {
          return {
            answer: responseText,
            suggestEscalation: false,
            relevantGuideSlugs: [],
            relevantVideoSlugs: []
          };
        }
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          console.warn(`Timeout (${PER_MODEL_TIMEOUT_MS}ms) esperando al modelo ${model}.`);
          lastError = new Error(`Timeout esperando modelo ${model}`);
        } else {
          lastError = err instanceof Error ? err : new Error(String(err));
        }
      } finally {
        clearTimeout(timeout);
      }
    }

    // Todos devolvieron 429 → cuota real agotada; reintentar no sirve.
    if (rateLimitedCount === CHAT_MODEL_CHAIN.length) {
      throw new Error("rate_limit");
    }

    // Saturación (503 / timeout / vacío) en toda la cadena: un reintento corto.
    const canRetry = pass === 0 && Date.now() - startedAt < RETRY_PASS_MAX_ELAPSED_MS;
    if (!canRetry) break;
    console.warn("Toda la cadena de Gemini falló por saturación, reintentando una vez.");
    await new Promise((resolve) => setTimeout(resolve, RETRY_PASS_DELAY_MS));
  }

  throw lastError || new Error("No se pudo conectar con el Asistente IA");
}

/**
 * Versión genérica de generateGeminiResponse, sin el envoltorio
 * answer/suggestEscalation específico del chat de soporte — devuelve el JSON
 * crudo que el modelo generó (el caller valida/castea la forma esperada).
 * Soporta imágenes (ej. páginas de un reporte escaneado) vía inline_data.
 * Pensada para prompts grandes de salida (ej. el Revisor de Reporte de
 * Crédito), así que usa menos modelos en la cadena y timeouts más largos que
 * generateGeminiResponse — un JSON de varios KB tarda más en generarse que
 * una respuesta de chat corta.
 */
export async function generateGeminiJson(
  systemInstruction: string,
  text: string,
  images: GeminiInlineImage[] = [],
  opts: { models?: string[]; timeoutMs?: number; maxOutputTokens?: number } = {}
): Promise<unknown> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("Falta la variable de entorno GEMINI_API_KEY");
  }

  const models = opts.models || ["gemini-3.6-flash", "gemini-3.8-flash"];
  const timeoutMs = opts.timeoutMs || 55_000;

  const parts: Array<Record<string, unknown>> = [];
  if (text) parts.push({ text });
  images.forEach((img) => parts.push({ inline_data: { mime_type: img.mimeType, data: img.data } }));

  const payload = {
    system_instruction: { parts: [{ text: systemInstruction }] },
    contents: [{ role: "user", parts }],
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: opts.maxOutputTokens || 8192,
      responseMimeType: "application/json"
    }
  };

  let lastError: Error | null = null;
  let rateLimitedCount = 0;

  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal
      });

      if (!response.ok) {
        if (response.status === 429) {
          // La cuota de Gemini es POR MODELO (en el nivel gratis, 3.6/3.8 Flash
          // tienen solo 20 peticiones/día mientras Flash Lite tiene 500). Un 429
          // en un modelo NO significa que los demás estén agotados — se sigue la
          // cadena, y solo se lanza rate_limit si TODOS los modelos devolvieron 429.
          console.warn(`Rate limit alcanzado con modelo ${model}, probando el siguiente.`);
          rateLimitedCount++;
          lastError = new Error("rate_limit");
          continue;
        }
        const errorText = await response.text();
        console.warn(`Aviso: Error con modelo ${model} (${response.status}):`, errorText);
        lastError = new Error(`Error en API Gemini (${response.status})`);
        continue;
      }

      const data = await response.json();
      const candidate = data?.candidates?.[0];
      const responseText = candidate?.content?.parts?.[0]?.text;

      if (!responseText) {
        // finishReason "MAX_TOKENS" significa que el JSON se cortó a medias —
        // un reintento con el siguiente modelo de la cadena no lo arregla (el
        // límite es el mismo), pero vale la pena distinguirlo en el log.
        if (candidate?.finishReason === "MAX_TOKENS") {
          console.warn(`Modelo ${model} cortó la respuesta por MAX_TOKENS.`);
        }
        lastError = new Error("Respuesta vacía de Gemini");
        continue;
      }

      try {
        const cleanJsonStr = responseText.replace(/^\s*```json/i, "").replace(/```\s*$/i, "").trim();
        return JSON.parse(cleanJsonStr);
      } catch {
        lastError = new Error("invalid_json");
        continue;
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        console.warn(`Timeout (${timeoutMs}ms) esperando al modelo ${model}.`);
        lastError = new Error(`Timeout esperando modelo ${model}`);
      } else {
        lastError = err instanceof Error ? err : new Error(String(err));
      }
    } finally {
      clearTimeout(timeout);
    }
  }

  // Todos los modelos devolvieron 429 → límite real de cuota, no un fallo transitorio.
  if (rateLimitedCount === models.length) {
    throw new Error("rate_limit");
  }
  throw lastError || new Error("No se pudo conectar con el Asistente IA");
}
