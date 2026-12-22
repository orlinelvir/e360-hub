import { NextResponse } from "next/server";
import type {
  BatchResultItem,
  ComposeBatchResponse,
  OutboundEmailAttachment,
  OutboundEmailRecord,
} from "@/lib/credit-repair/email-types";
import {
  authorizeEmailRequest,
  batchRecordId,
  buildIdempotencyKey,
  copyAttachmentsToRecordFolder,
  deleteOutboundEmail,
  deliverViaResend,
  emailRouteError,
  getActorName,
  getOutboundEmail,
  isRateLimitFailure,
  loadAttachments,
  normalizeBatchRequest,
  pruneDraftFolder,
  saveOutboundEmail,
  withSignedAttachmentUrls,
  type LoadedAttachments,
} from "@/lib/services/outbound-email";
import { rememberRecipients } from "@/lib/services/outbound-recipient-memory";

// Envío individual: una entrega por destinatario, en serie y con pausa (Resend limita a pocas
// peticiones por segundo y su batch no admite adjuntos). 25 correos × ~0.6s + descargas.
export const maxDuration = 60;
export const dynamic = "force-dynamic";

const DELIVERY_GAP_MS = 600;
const RATE_LIMIT_BACKOFF_MS = [1500, 3000];
/** Pasado este tiempo ya no se inician entregas nuevas (el tope de la función es 60 s). */
const TIME_BUDGET_MS = 50_000;
const TIMEOUT_MESSAGE = "Se agotó el tiempo; reintenta para completar los pendientes";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * POST /api/credit-repair/emails/batch — envío (o programación) INDIVIDUAL a varios destinatarios.
 * Contrato en lib/credit-repair/email-types.ts (ComposeBatchRequest / ComposeBatchResponse).
 * Responde 200 con results[] aunque algunos fallen; solo los errores globales de validación son 4xx.
 */
export async function POST(request: Request) {
  const startedAt = Date.now();
  try {
    const auth = await authorizeEmailRequest(request, "edit_cases");
    if (!auth.ok) return auth.response;
    const { actor } = auth;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Solicitud no válida." }, { status: 400 });
    }

    const input = normalizeBatchRequest(body, actor);
    const scheduled = input.mode === "schedule";
    const recordIds = input.recipients.map((r) => batchRecordId(input.draftId, r.email));

    // Estado previo de cada registro (idempotencia). Un fallo de lectura aborta ANTES de enviar nada.
    const existing = await Promise.all(recordIds.map((id) => getOutboundEmail(id)));

    // Veredicto previo por destinatario: ya enviado/programado (ok sin reenviar), ajeno (falla) o pendiente.
    const results: (BatchResultItem | null)[] = input.recipients.map((r, i) => {
      const ex = existing[i];
      if (!ex) return null;
      if (ex.createdBy !== actor.uid) {
        return { email: r.email, ok: false, record: null, error: "Ya existe un correo para este destinatario que pertenece a otro usuario." };
      }
      if (ex.status === "sent" || ex.status === "scheduled") return { email: r.email, ok: true, record: ex };
      // Cancelado a propósito por el staff: un reintento del lote NO lo reenvía (estado terminal).
      if (ex.status === "canceled") {
        return { email: r.email, ok: false, record: ex, error: "Este correo fue cancelado; no se reenvía. Crea un envío nuevo si quieres enviarlo." };
      }
      return null;
    });
    const pending = results.map((r, i) => (r === null ? i : -1)).filter((i) => i >= 0);

    // Los adjuntos se leen UNA vez (los buffers se reutilizan en cada envío). Si no queda nada
    // pendiente (reintento de un lote ya completo) no hacen falta, y la carpeta puede estar limpia.
    let loaded: LoadedAttachments = { records: [], buffers: [] };
    if (pending.length > 0) loaded = await loadAttachments(input.attachments, actor.uid, input.draftId);

    const actorName = pending.length > 0 ? await getActorName(actor) : "";
    let lastDeliveryAt = 0;

    for (const i of pending) {
      const recipient = input.recipients[i];
      const recordId = recordIds[i];
      const email = recipient.email;
      try {
        // Sin tiempo: no se inician más entregas; los pendientes se reportan (nada queda sin informar).
        if (Date.now() - startedAt > TIME_BUDGET_MS) {
          results[i] = { email, ok: false, record: null, error: TIMEOUT_MESSAGE };
          continue;
        }
        const prev = existing[i];

        // Cada correo es autónomo: copia propia de los adjuntos (cancelar/borrar uno no toca a los demás).
        let attachments: OutboundEmailAttachment[];
        try {
          attachments = await copyAttachmentsToRecordFolder(loaded.records, actor.uid, input.draftId, recordId);
        } catch (err) {
          console.error(`Batch ${input.draftId}: no se pudieron copiar los adjuntos para ${recordId}:`, err);
          results[i] = { email, ok: false, record: null, error: "No se pudieron preparar los adjuntos para este destinatario. Reintenta." };
          continue;
        }

        // normalizeBatchRequest ya excluyó a todos los destinatarios de CC/CCO.
        const { cc, bcc } = input;
        const now = new Date().toISOString();
        const base: OutboundEmailRecord = {
          id: recordId,
          status: "draft",
          to: [email],
          cc,
          bcc,
          replyTo: input.replyTo,
          recipientFirstName: recipient.firstName,
          recipientType: input.recipientType,
          subject: input.subject,
          bodyText: input.bodyText,
          signature: input.signature,
          ctaLabel: input.ctaLabel,
          ctaUrl: input.ctaUrl,
          attachments,
          caseRef: input.caseRef,
          scheduledFor: null,
          resendEmailId: null,
          lastEvent: null,
          sentAt: null,
          error: null,
          batchId: input.draftId,
          createdBy: prev?.createdBy || actor.uid,
          createdByName: prev?.createdByName || actorName,
          createdAt: prev?.createdAt || now,
          updatedAt: now,
        };

        // Reintentar un registro fallido/cancelado con el mismo contenido: Resend devolvería la respuesta
        // en caché de la primera vez (id viejo, cancelado/rebotado), así que el id previo entra en la clave.
        const idempotencyKey = buildIdempotencyKey([
          recordId,
          input.mode,
          input.scheduledFor || "",
          email,
          cc.join(","),
          bcc.join(","),
          recipient.firstName,
          input.subject,
          input.bodyText,
          input.signature,
          input.ctaLabel || "",
          input.ctaUrl || "",
          attachments.map((a) => a.storagePath).join(","),
          prev?.resendEmailId || "",
        ]);

        // Pausa entre entregas + reintentos con espera si Resend responde 429.
        const wait = lastDeliveryAt + DELIVERY_GAP_MS - Date.now();
        if (wait > 0) await sleep(wait);
        let delivery = await deliverViaResend({
          record: base,
          buffers: loaded.buffers,
          scheduledAt: scheduled ? input.scheduledFor! : undefined,
          idempotencyKey,
        });
        lastDeliveryAt = Date.now();
        for (const backoff of RATE_LIMIT_BACKOFF_MS) {
          if (delivery.ok || !isRateLimitFailure(delivery)) break;
          if (Date.now() - startedAt + backoff > TIME_BUDGET_MS + 2_000) break;
          await sleep(backoff);
          delivery = await deliverViaResend({
            record: base,
            buffers: loaded.buffers,
            scheduledAt: scheduled ? input.scheduledFor! : undefined,
            idempotencyKey,
          });
          lastDeliveryAt = Date.now();
        }

        if (!delivery.ok) {
          console.error(`Batch ${input.draftId}: correo a ${recordId} (${input.mode}) rechazado por Resend: ${delivery.detail}`);
          // 409 = otro intento idéntico está en curso / ya se procesó: no se marca como fallido.
          if (delivery.status === 409) {
            results[i] = { email, ok: false, record: prev ? await withSignedAttachmentUrls(prev) : null, error: delivery.message };
            continue;
          }
          const failed: OutboundEmailRecord = { ...base, status: "failed", scheduledFor: input.scheduledFor, error: delivery.message };
          try {
            const current = await getOutboundEmail(recordId);
            if (!current || (current.status !== "sent" && current.status !== "scheduled")) await saveOutboundEmail(failed);
          } catch (err) {
            console.error("No se pudo guardar el registro del envío fallido:", err);
          }
          results[i] = { email, ok: false, record: await withSignedAttachmentUrls(failed), error: delivery.message };
          continue;
        }

        const done: OutboundEmailRecord = {
          ...base,
          status: scheduled ? "scheduled" : "sent",
          scheduledFor: scheduled ? input.scheduledFor : null,
          resendEmailId: delivery.resendEmailId,
          lastEvent: scheduled ? "scheduled" : "sent",
          sentAt: scheduled ? null : new Date().toISOString(),
          error: null,
          updatedAt: new Date().toISOString(),
        };
        try {
          await saveOutboundEmail(done);
        } catch (err) {
          // El correo YA salió/quedó programado en Resend: no se le dice al usuario que falló.
          console.error(
            `CRÍTICO: el correo ${done.id} (${done.status}, resend ${done.resendEmailId}) se envió pero NO se pudo guardar en Firestore:`,
            err
          );
        }
        results[i] = { email, ok: true, record: await withSignedAttachmentUrls(done) };
      } catch (err) {
        // Un destinatario nunca aborta a los demás.
        console.error(`Batch ${input.draftId}: error inesperado con ${recordId}:`, err);
        results[i] = { email, ok: false, record: null, error: "Ocurrió un error inesperado con este destinatario. Reintenta." };
      }
    }

    const finalResults: BatchResultItem[] = await Promise.all(
      results.map(async (r, i): Promise<BatchResultItem> => {
        const item = r ?? { email: input.recipients[i].email, ok: false, record: null, error: TIMEOUT_MESSAGE };
        const record = item.record && item.record.attachments.some((a) => a.url === undefined) ? await withSignedAttachmentUrls(item.record) : item.record;
        return item.ok ? { email: item.email, ok: true, record } : { email: item.email, ok: false, record, error: item.error };
      })
    );

    const failed = finalResults.filter((r) => !r.ok).length;
    const allOk = failed === 0;

    // Memoria del Redactor: cada destinatario al que sí salió el correo se recuerda con SU saludo y el tipo.
    const okEmails = new Set(finalResults.filter((r) => r.ok).map((r) => r.email.toLowerCase()));
    await rememberRecipients(
      input.recipients
        .filter((r) => okEmails.has(r.email.toLowerCase()))
        .map((r) => ({ email: r.email, firstName: r.firstName, recipientType: input.recipientType })),
      actor.uid
    );

    if (allOk) {
      // La carpeta/borrador del batch era solo el área de preparación: ya no hace falta. Si ese mismo id
      // lo usa un correo normal ya enviado/programado/fallido, no se toca (sus adjuntos viven ahí).
      try {
        const draft = await getOutboundEmail(input.draftId);
        if (!draft) {
          await pruneDraftFolder(actor.uid, input.draftId, []);
        } else if (draft.status === "draft" && draft.createdBy === actor.uid) {
          await deleteOutboundEmail(input.draftId);
          await pruneDraftFolder(actor.uid, input.draftId, []);
        }
      } catch (err) {
        console.error("No se pudo limpiar el borrador del envío individual:", err);
      }
    }

    const response: ComposeBatchResponse = {
      success: allOk,
      batchId: input.draftId,
      sent: finalResults.length - failed,
      failed,
      results: finalResults,
    };
    return NextResponse.json(response);
  } catch (error) {
    return emailRouteError(error, "Emails batch POST error");
  }
}
