import { NextResponse } from "next/server";
import { render } from "@react-email/components";
import CustomMessageEmail from "@/lib/email/templates/CustomMessageEmail";
import { MAX_ATTACHMENTS, MAX_BODY_LENGTH, MAX_SUBJECT_LENGTH } from "@/lib/credit-repair/email-types";
import { authorizeEmailRequest, emailRouteError } from "@/lib/services/outbound-email";

export const maxDuration = 60;

const str = (v: unknown) => (typeof v === "string" ? v : "");

/**
 * Vista previa: renderiza con la MISMA plantilla del envío real y devuelve el
 * HTML para un <iframe srcDoc>. No envía ni guarda nada. El texto se escapa
 * (nunca se interpreta como HTML).
 * body { subject, bodyText, signature, recipientFirstName, ctaLabel?, ctaUrl?, attachmentNames? }
 */
export async function POST(request: Request) {
  try {
    const auth = await authorizeEmailRequest(request, "edit_cases");
    if (!auth.ok) return auth.response;

    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Solicitud no válida." }, { status: 400 });
    }

    const subject = str(body.subject);
    const bodyText = str(body.bodyText);
    if (subject.length > MAX_SUBJECT_LENGTH) {
      return NextResponse.json({ error: `El asunto no puede superar ${MAX_SUBJECT_LENGTH} caracteres.` }, { status: 400 });
    }
    if (bodyText.length > MAX_BODY_LENGTH) {
      return NextResponse.json({ error: `El mensaje no puede superar ${MAX_BODY_LENGTH} caracteres.` }, { status: 400 });
    }
    const attachmentNames = Array.isArray(body.attachmentNames)
      ? body.attachmentNames.filter((n): n is string => typeof n === "string").slice(0, MAX_ATTACHMENTS).map((n) => n.slice(0, 200))
      : [];

    const html = await render(
      CustomMessageEmail({
        recipientFirstName: str(body.recipientFirstName).slice(0, 80),
        bodyText,
        signature: str(body.signature).slice(0, 1000),
        ctaLabel: str(body.ctaLabel).slice(0, 60) || null,
        ctaUrl: str(body.ctaUrl).slice(0, 2000) || null,
        attachmentNames,
      })
    );
    return NextResponse.json({ html });
  } catch (error) {
    return emailRouteError(error, "Emails preview error");
  }
}
