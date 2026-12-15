import { NextResponse } from "next/server";
import { getResendClient } from "@/lib/email/client";
import { applyResendWebhookEvent } from "@/lib/services/outbound-email";

// Resend avisa aquí cuando un correo sale, se entrega, rebota, etc. Así la Bandeja de salida del
// Centro de Rondas se actualiza sola, sin depender de que la llave de Resend pueda consultar
// correos (una llave de "solo enviar" no puede, y el correo se quedaba en "Programado").
//
// Configuración (una vez, en resend.com → Webhooks):
//   Endpoint:  https://<tu-dominio>/api/webhooks/resend
//   Eventos:   email.sent, email.delivered, email.delivery_delayed, email.bounced,
//              email.complained, email.failed, email.suppressed, email.opened, email.clicked
//   Luego copia el "Signing secret" (whsec_…) a la variable RESEND_WEBHOOK_SECRET en Vercel.
export const maxDuration = 30;

export async function POST(request: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  const resend = getResendClient();
  if (!secret || !resend) {
    console.error("Webhook de Resend recibido pero falta RESEND_WEBHOOK_SECRET o RESEND_API_KEY.");
    return NextResponse.json({ error: "Webhook no configurado" }, { status: 503 });
  }

  // La firma se calcula sobre el cuerpo EXACTO: hay que leerlo como texto, no como JSON.
  const payload = await request.text();

  const id = request.headers.get("svix-id");
  const timestamp = request.headers.get("svix-timestamp");
  const signature = request.headers.get("svix-signature");
  if (!id || !timestamp || !signature) {
    return NextResponse.json({ error: "Faltan encabezados de firma" }, { status: 400 });
  }

  let event: { type: string; data?: { email_id?: string } };
  try {
    event = resend.webhooks.verify({ payload, headers: { id, timestamp, signature }, webhookSecret: secret }) as typeof event;
  } catch {
    return NextResponse.json({ error: "Firma no válida" }, { status: 401 });
  }

  // Solo interesan los eventos de correo; el resto (dominios, contactos…) se confirma y se ignora.
  const emailId = event.data?.email_id;
  if (!event.type?.startsWith("email.") || !emailId) {
    return NextResponse.json({ received: true });
  }

  try {
    const updated = await applyResendWebhookEvent(emailId, event.type);
    return NextResponse.json({ received: true, updated });
  } catch (err) {
    // 500 → Resend reintenta el evento más tarde.
    console.error(`Error aplicando el evento ${event.type} del correo ${emailId}:`, err);
    return NextResponse.json({ error: "No se pudo procesar el evento" }, { status: 500 });
  }
}
