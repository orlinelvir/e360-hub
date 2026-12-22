import { NextResponse } from "next/server";
import type { OutboundEmailRecord, OutboundEmailStatus } from "@/lib/credit-repair/email-types";
import {
  authorizeEmailRequest,
  buildIdempotencyKey,
  deliverViaResend,
  emailRouteError,
  getActorName,
  getOutboundEmail,
  listOutboundEmails,
  loadAttachments,
  normalizeComposeRequest,
  reconcileOutboundEmails,
  saveOutboundEmail,
  pruneDraftFolder,
  withSignedAttachmentUrls,
} from "@/lib/services/outbound-email";
import { rememberRecipients } from "@/lib/services/outbound-recipient-memory";

// Descarga adjuntos de Storage, habla con Resend (hasta ~15 consultas con pausa
// en GET): necesita más margen que el default.
export const maxDuration = 60;

const VALID_STATUSES = ["draft", "scheduled", "sent", "failed", "canceled", "all"] as const;

/**
 * Redactor de Correos del Centro de Rondas — lista (GET) y envío / programación /
 * borrador (POST). Contrato en lib/credit-repair/email-types.ts. No usa IA.
 */
export async function GET(request: Request) {
  try {
    const auth = await authorizeEmailRequest(request, "view_cases");
    if (!auth.ok) return auth.response;
    const { actor } = auth;

    const { searchParams } = new URL(request.url);
    const statusParam = searchParams.get("status") || "all";
    if (!(VALID_STATUSES as readonly string[]).includes(statusParam)) {
      return NextResponse.json({ error: "Estado no válido" }, { status: 400 });
    }
    const limit = Number(searchParams.get("limit"));

    const emails = await listOutboundEmails({
      limit: Number.isFinite(limit) && limit > 0 ? limit : 100,
      status: statusParam as OutboundEmailStatus | "all",
      brokerId: searchParams.get("brokerId") || undefined,
      clientId: searchParams.get("clientId") || undefined,
      rosterClientId: searchParams.get("rosterClientId") || undefined,
      draftsOnlyForUid: actor.role === "admin" ? undefined : actor.uid,
    });

    const sync = await reconcileOutboundEmails(emails);

    // Si la sincronización movió un correo fuera del estado filtrado, ya no corresponde a esta vista.
    const visible = statusParam === "all" ? emails : emails.filter((e) => e.status === statusParam);
    const withUrls = await Promise.all(visible.map(withSignedAttachmentUrls));
    return NextResponse.json({ emails: withUrls, sync: { error: sync.error } });
  } catch (error) {
    return emailRouteError(error, "Emails GET error");
  }
}

export async function POST(request: Request) {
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

    const input = normalizeComposeRequest(body, actor);
    const existing = await getOutboundEmail(input.draftId);

    if (existing) {
      // Los adjuntos viven en la carpeta de quien creó el borrador (las reglas de Storage solo
      // permiten subir a la carpeta propia), así que solo su autor puede guardarlo o enviarlo.
      // Los admins pueden verlo y cancelarlo/borrarlo desde [id], pero no reescribirlo aquí.
      if (existing.createdBy !== actor.uid) {
        return NextResponse.json({ error: "Este correo pertenece a otro usuario. Solo quien lo creó puede editarlo o enviarlo." }, { status: 403 });
      }
      // Idempotencia: un doble clic o un reintento de red no debe duplicar el envío.
      if (existing.status === "sent" || existing.status === "scheduled") {
        return NextResponse.json({ success: true, email: await withSignedAttachmentUrls(existing) });
      }
    }

    const now = new Date().toISOString();
    const base: OutboundEmailRecord = {
      id: input.draftId,
      status: "draft",
      to: input.to,
      cc: input.cc,
      bcc: input.bcc,
      replyTo: input.replyTo,
      recipientFirstName: input.recipientFirstName,
      recipientType: input.recipientType,
      subject: input.subject,
      bodyText: input.bodyText,
      signature: input.signature,
      ctaLabel: input.ctaLabel,
      ctaUrl: input.ctaUrl,
      attachments: input.attachments,
      caseRef: input.caseRef,
      scheduledFor: null,
      resendEmailId: null,
      lastEvent: null,
      sentAt: null,
      error: null,
      createdBy: existing?.createdBy || actor.uid,
      createdByName: existing?.createdByName || (await getActorName(actor)),
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    // ── Borrador: solo guarda ──
    if (input.mode === "draft") {
      await saveOutboundEmail(base);
      return NextResponse.json({ success: true, email: await withSignedAttachmentUrls(base) });
    }

    // ── Enviar / programar: re-valida adjuntos contra Storage ANTES de enviar ──
    const loaded = await loadAttachments(input.attachments, actor.uid, input.draftId);
    const verified: OutboundEmailRecord = { ...base, attachments: loaded.records };
    const scheduled = input.mode === "schedule";

    const idempotencyKey = buildIdempotencyKey([
      input.draftId,
      input.mode,
      input.scheduledFor || "",
      input.to.join(","),
      input.cc.join(","),
      input.bcc.join(","),
      input.subject,
      input.bodyText,
      input.signature,
      input.ctaUrl || "",
      loaded.records.map((a) => a.storagePath).join(","),
    ]);

    // Se envía PRIMERO y se persiste DESPUÉS: nunca queda registrado como enviado algo que no salió.
    const delivery = await deliverViaResend({
      record: verified,
      buffers: loaded.buffers,
      scheduledAt: scheduled ? input.scheduledFor! : undefined,
      idempotencyKey,
    });

    if (!delivery.ok) {
      console.error(`Correo ${input.draftId} (${input.mode}) rechazado por Resend: ${delivery.detail}`);
      // 409 = otro intento idéntico está en curso / ya se procesó: no lo marcamos como fallido.
      if (delivery.status !== 409) {
        try {
          const current = await getOutboundEmail(input.draftId);
          if (!current || (current.status !== "sent" && current.status !== "scheduled")) {
            await saveOutboundEmail({ ...verified, status: "failed", scheduledFor: input.scheduledFor, error: delivery.message });
          }
        } catch (err) {
          console.error("No se pudo guardar el registro del envío fallido:", err);
        }
      }
      return NextResponse.json({ error: delivery.message, detail: delivery.detail }, { status: delivery.status });
    }

    const done: OutboundEmailRecord = {
      ...verified,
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
    // Memoria del Redactor: la próxima vez que se agregue esta dirección, saludo y tipo ya salen rellenos.
    // El nombre solo se recuerda con UN destinatario (con varios en un solo correo el saludo no es de nadie en particular).
    await rememberRecipients(
      done.to.map((email) => ({ email, firstName: done.to.length === 1 ? done.recipientFirstName : "", recipientType: done.recipientType })),
      done.createdBy
    );
    // Limpieza de adjuntos huérfanos (quitados con la papelera o subidos y abandonados).
    await pruneDraftFolder(done.createdBy, done.id, done.attachments.map((a) => a.storagePath));
    return NextResponse.json({ success: true, email: await withSignedAttachmentUrls(done) });
  } catch (error) {
    return emailRouteError(error, "Emails POST error");
  }
}
