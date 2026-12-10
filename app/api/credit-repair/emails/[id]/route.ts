import { NextResponse } from "next/server";
import type { OutboundEmailRecord } from "@/lib/credit-repair/email-types";
import { getResendClient } from "@/lib/email/client";
import {
  authorizeEmailRequest,
  buildIdempotencyKey,
  deleteAttachmentFiles,
  pruneDraftFolder,
  deleteOutboundEmail,
  deliverViaResend,
  emailRouteError,
  getOutboundEmail,
  loadAttachments,
  reconcileOne,
  saveOutboundEmail,
  updateOutboundEmail,
  validateDraftId,
  validateScheduledFor,
  withSignedAttachmentUrls,
} from "@/lib/services/outbound-email";

export const maxDuration = 60;

const NOT_SCHEDULED_MESSAGE = "Solo se pueden cambiar los correos que están programados. Este correo ya no lo está.";

/**
 * Cancelar / reprogramar / enviar ahora un correo PROGRAMADO.
 * body { action: "cancel" } | { action: "reschedule", scheduledFor } | { action: "send_now" }
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await authorizeEmailRequest(request, "edit_cases");
    if (!auth.ok) return auth.response;

    const { id: rawId } = await params;
    const id = validateDraftId(rawId);

    let body: { action?: unknown; scheduledFor?: unknown };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Solicitud no válida." }, { status: 400 });
    }
    const action = body?.action;
    if (action !== "cancel" && action !== "reschedule" && action !== "send_now") {
      return NextResponse.json({ error: "Acción no válida." }, { status: 400 });
    }

    // Validar la hora antes de tocar nada.
    const newScheduledFor = action === "reschedule" ? validateScheduledFor(body.scheduledFor) : null;

    const rec = await getOutboundEmail(id);
    if (!rec) return NextResponse.json({ error: "Correo no encontrado." }, { status: 404 });
    if (rec.status !== "scheduled") return NextResponse.json({ error: NOT_SCHEDULED_MESSAGE }, { status: 409 });
    if (!rec.resendEmailId) {
      return NextResponse.json({ error: "Este correo no tiene un envío programado que modificar." }, { status: 409 });
    }
    const resend = getResendClient();
    if (!resend) return NextResponse.json({ error: "El servicio de correo no está configurado. Avisa a soporte." }, { status: 500 });

    // Si Resend rechaza el cambio, lo más común es que el correo ya haya salido o se haya cancelado: se sincroniza y se explica.
    const rejected = async (fallback: string) => {
      await reconcileOne(rec);
      if (rec.status !== "scheduled") return NextResponse.json({ error: NOT_SCHEDULED_MESSAGE, email: rec }, { status: 409 });
      return NextResponse.json({ error: fallback }, { status: 502 });
    };

    if (action === "cancel") {
      const { error } = await resend.emails.cancel(rec.resendEmailId);
      if (error) {
        console.error(`Resend no pudo cancelar ${rec.id}:`, error);
        return rejected("No se pudo cancelar el envío programado. Inténtalo de nuevo en un momento.");
      }
      const patch: Partial<OutboundEmailRecord> = { status: "canceled", lastEvent: "canceled", error: null };
      await updateOutboundEmail(rec.id, patch);
      return NextResponse.json({ success: true, email: await withSignedAttachmentUrls({ ...rec, ...patch, updatedAt: new Date().toISOString() }) });
    }

    if (action === "reschedule") {
      const { error } = await resend.emails.update({ id: rec.resendEmailId, scheduledAt: newScheduledFor! });
      if (error) {
        console.error(`Resend no pudo reprogramar ${rec.id}:`, error);
        return rejected("No se pudo cambiar la hora del envío. Inténtalo de nuevo en un momento.");
      }
      const patch: Partial<OutboundEmailRecord> = { scheduledFor: newScheduledFor, lastEvent: "scheduled", error: null };
      await updateOutboundEmail(rec.id, patch);
      return NextResponse.json({ success: true, email: await withSignedAttachmentUrls({ ...rec, ...patch, updatedAt: new Date().toISOString() }) });
    }

    // send_now: se validan los adjuntos ANTES de cancelar, para no dejar el correo cancelado por un adjunto roto.
    const loaded = await loadAttachments(rec.attachments, rec.createdBy, rec.id);
    const { error: cancelError } = await resend.emails.cancel(rec.resendEmailId);
    if (cancelError) {
      console.error(`Resend no pudo cancelar ${rec.id} para enviarlo ahora:`, cancelError);
      return rejected("No se pudo detener el envío programado, así que no se envió ahora. Inténtalo de nuevo.");
    }

    const delivery = await deliverViaResend({
      record: rec,
      buffers: loaded.buffers,
      idempotencyKey: buildIdempotencyKey([rec.id, "send_now", rec.resendEmailId]),
    });
    if (!delivery.ok) {
      console.error(`Correo ${rec.id}: se canceló la programación pero falló el envío inmediato: ${delivery.detail}`);
      const failed: OutboundEmailRecord = {
        ...rec,
        status: "failed",
        lastEvent: "canceled",
        error: "Se detuvo el envío programado pero no se pudo enviar ahora. Vuelve a enviarlo desde el Redactor.",
        updatedAt: new Date().toISOString(),
      };
      try {
        await saveOutboundEmail(failed);
      } catch (err) {
        console.error("No se pudo guardar el estado fallido del envío inmediato:", err);
      }
      return NextResponse.json({ error: failed.error, detail: delivery.detail }, { status: delivery.status === 409 ? 502 : delivery.status });
    }

    const done: OutboundEmailRecord = {
      ...rec,
      attachments: loaded.records,
      status: "sent",
      scheduledFor: null,
      resendEmailId: delivery.resendEmailId,
      lastEvent: "sent",
      sentAt: new Date().toISOString(),
      error: null,
      updatedAt: new Date().toISOString(),
    };
    try {
      await saveOutboundEmail(done);
    } catch (err) {
      console.error(`CRÍTICO: el correo ${done.id} (resend ${done.resendEmailId}) se envió ahora pero NO se pudo guardar en Firestore:`, err);
    }
    return NextResponse.json({ success: true, email: await withSignedAttachmentUrls(done) });
  } catch (error) {
    return emailRouteError(error, "Emails PATCH error");
  }
}

/** Borra un BORRADOR (y sus adjuntos). Los correos enviados/programados no se borran: se cancelan. */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await authorizeEmailRequest(request, "edit_cases");
    if (!auth.ok) return auth.response;
    const { actor } = auth;

    const { id: rawId } = await params;
    const id = validateDraftId(rawId);

    const rec = await getOutboundEmail(id);
    if (!rec) return NextResponse.json({ error: "Correo no encontrado." }, { status: 404 });
    if (rec.createdBy !== actor.uid && actor.role !== "admin") {
      return NextResponse.json({ error: "Este borrador pertenece a otro usuario." }, { status: 403 });
    }
    if (rec.status !== "draft") {
      return NextResponse.json({ error: "Solo se pueden borrar borradores. Para un correo programado, cancélalo." }, { status: 409 });
    }

    await deleteOutboundEmail(id);
    await deleteAttachmentFiles(rec);
    // También cualquier archivo suelto de la carpeta (quitado o subido sin guardar).
    await pruneDraftFolder(rec.createdBy, rec.id, []);
    return NextResponse.json({ success: true });
  } catch (error) {
    return emailRouteError(error, "Emails DELETE error");
  }
}
