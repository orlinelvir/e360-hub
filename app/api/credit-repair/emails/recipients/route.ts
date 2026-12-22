import { NextResponse } from "next/server";
import { MAX_BATCH_RECIPIENTS } from "@/lib/credit-repair/email-types";
import { authorizeEmailRequest, emailRouteError } from "@/lib/services/outbound-email";
import { lookupRecipientMemory } from "@/lib/services/outbound-recipient-memory";

export const dynamic = "force-dynamic";

/**
 * GET /api/credit-repair/emails/recipients?emails=a@x.com,b@y.com
 * → { memory: { "a@x.com": { firstName, recipientType, updatedAt } } }
 * Lo que el Redactor recuerda de cada dirección (saludo + tipo de destinatario) por envíos anteriores.
 * Las direcciones desconocidas no aparecen. Mismo permiso que ver la Bandeja de salida.
 */
export async function GET(request: Request) {
  try {
    const auth = await authorizeEmailRequest(request, "view_cases");
    if (!auth.ok) return auth.response;

    const raw = new URL(request.url).searchParams.get("emails") || "";
    const emails = raw.split(",").map((e) => e.trim()).filter(Boolean);
    if (emails.length > MAX_BATCH_RECIPIENTS * 2) {
      return NextResponse.json({ error: "Demasiadas direcciones en una sola consulta." }, { status: 400 });
    }
    return NextResponse.json({ memory: await lookupRecipientMemory(emails) });
  } catch (error) {
    return emailRouteError(error, "Emails recipients GET error");
  }
}
