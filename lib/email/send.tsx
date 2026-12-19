import { render } from "@react-email/components";
import { getResendClient, EMAIL_FROM, APP_BASE_URL, HARD_MONEY_WORK_SCOPE_EMAIL, CREDIT_REPAIR_NEW_APPLICATION_EMAIL, NEW_CASE_SUPPORT_EMAIL } from "./client";
import CaseStatusEmail, { CaseEmailStatus } from "./templates/CaseStatusEmail";
import CreditRepairStatusEmail, { CreditRepairEmailStatus } from "./templates/CreditRepairStatusEmail";
import MonitoringInactiveEmail from "./templates/MonitoringInactiveEmail";
import FeeOverdueReminderEmail, { FeeOverdueStage } from "./templates/FeeOverdueReminderEmail";
import BrokerWelcomeEmail from "./templates/BrokerWelcomeEmail";
import BrokerNoteEmail from "./templates/BrokerNoteEmail";
import WelcomeApplicationEmail from "./templates/WelcomeApplicationEmail";
import BrokerOnboardingEmail from "./templates/BrokerOnboardingEmail";
import PasswordResetEmail from "./templates/PasswordResetEmail";
import LoginEmailChangedEmail from "./templates/LoginEmailChangedEmail";
import MissingApplicationEmail from "./templates/MissingApplicationEmail";
import HardMoneyWorkScopeEmail from "./templates/HardMoneyWorkScopeEmail";
import NewCreditRepairApplicationEmail from "./templates/NewCreditRepairApplicationEmail";
import NewCaseStaffEmail from "./templates/NewCaseStaffEmail";
import TicketUpdateEmail, { TicketUpdateKind } from "./templates/TicketUpdateEmail";
import TaxAutomationEmail from "./templates/TaxAutomationEmail";
import RoundReportEmail, { RoundReportEmailProps, RoundReportRecipientType } from "./templates/RoundReportEmail";
import CustomMessageEmail from "./templates/CustomMessageEmail";

/**
 * Envío de notificaciones al broker. Nunca debe tumbar la acción principal
 * (cambio de status, nota nueva) si Resend falla o no está configurado —
 * por eso cada función atrapa sus propios errores y solo los loguea.
 */

interface CaseStatusEmailParams {
  brokerEmail: string;
  brokerName: string;
  clientName: string;
  serviceName: string;
  status: CaseEmailStatus;
  amount?: number;
  reason?: string;
}

export async function sendCaseStatusEmail(params: CaseStatusEmailParams): Promise<void> {
  const resend = getResendClient();
  if (!resend || !params.brokerEmail) return;

  const subjectByStatus: Record<CaseEmailStatus, string> = {
    approved: `✅ Aprobado: ${params.clientName}`,
    rejected: `⚠️ Declinado: ${params.clientName}`,
    funded: `💰 Fondeado: ${params.clientName}`,
  };

  try {
    await resend.emails.send({
      from: EMAIL_FROM,
      to: params.brokerEmail,
      subject: subjectByStatus[params.status],
      react: (
        <CaseStatusEmail
          brokerName={params.brokerName}
          clientName={params.clientName}
          serviceName={params.serviceName}
          status={params.status}
          amount={params.amount}
          reason={params.reason}
        />
      ),
    });
  } catch (err) {
    console.error("Error enviando email de cambio de status:", err);
  }
}

interface CreditRepairStatusEmailParams {
  brokerEmail: string;
  brokerName: string;
  clientName: string;
  status: CreditRepairEmailStatus;
  reason?: string;
}

// Vocabulario propio de Reparación de Crédito (Activo/Pausado/Cancelado/
// Declinado) — ver sendCaseStatusEmail arriba para el equivalente de
// préstamos (Aprobado/Declinado/Fondeado). No comparten plantilla porque
// "Fondeado" no tiene sentido para una suscripción de $10/mes.
export async function sendCreditRepairStatusEmail(params: CreditRepairStatusEmailParams): Promise<void> {
  const resend = getResendClient();
  if (!resend || !params.brokerEmail) return;

  const subjectByStatus: Record<CreditRepairEmailStatus, string> = {
    active: `✅ Activo: ${params.clientName}`,
    paused: `⏸ Pausado: ${params.clientName}`,
    cancelled: `⚠️ Cancelado: ${params.clientName}`,
    declined: `⚠️ Declinado: ${params.clientName}`,
    completed: `🎉 Completado: ${params.clientName}`,
  };

  try {
    await resend.emails.send({
      from: EMAIL_FROM,
      to: params.brokerEmail,
      subject: subjectByStatus[params.status],
      react: (
        <CreditRepairStatusEmail
          brokerName={params.brokerName}
          clientName={params.clientName}
          status={params.status}
          reason={params.reason}
        />
      ),
    });
  } catch (err) {
    console.error("Error enviando email de cambio de status de Reparación de Crédito:", err);
  }
}

interface MonitoringInactiveEmailParams {
  brokerEmail: string;
  brokerName: string;
  clientName: string;
  platformName: string;
  reason?: string;
}

// Avisa al broker que la cuenta de monitoreo de crédito de su cliente
// (Credit Hero Score, IdentityIQ, SmartCredit, MyScoreIQ, MyFreeScoreNow o
// PrivacyGuard, según lo que use el cliente — ver existingPlatform del caso)
// quedó inactiva o sin pagar, y que sin ella no podemos seguir presentando
// disputas para ese cliente.
export async function sendMonitoringInactiveEmail(params: MonitoringInactiveEmailParams): Promise<void> {
  const resend = getResendClient();
  if (!resend || !params.brokerEmail) return;

  try {
    await resend.emails.send({
      from: EMAIL_FROM,
      to: params.brokerEmail,
      subject: `⚠️ Cuenta de monitoreo inactiva — ${params.clientName}`,
      react: (
        <MonitoringInactiveEmail
          brokerName={params.brokerName}
          clientName={params.clientName}
          platformName={params.platformName}
          reason={params.reason}
        />
      ),
    });
  } catch (err) {
    console.error("Error enviando email de cuenta de monitoreo inactiva:", err);
  }
}

interface FeeOverdueReminderEmailParams {
  brokerEmail: string;
  brokerName: string;
  clientName: string;
  roundNumber: number;
  stage: FeeOverdueStage;
  paymentLink: string;
}

// Las 4 etapas de seguimiento del fee de $10/ronda (0 = aviso inicial neutral
// al crear la ronda, 1 y 2 = recordatorios cada ~7/14 días, 3 = aviso urgente
// a los 21+ días) comparten una sola plantilla — ver FeeOverdueReminderEmail.
const FEE_OVERDUE_SUBJECT_BY_STAGE: Record<FeeOverdueStage, (clientName: string, roundNumber: number) => string> = {
  0: (clientName, roundNumber) => `Ronda ${roundNumber} lista — ${clientName}`,
  1: (clientName) => `Recordatorio: fee pendiente — ${clientName}`,
  2: (clientName) => `Segundo aviso: fee pendiente — ${clientName}`,
  3: (clientName) => `🚨 Urgente: fee pendiente — ${clientName}`,
};

export async function sendFeeOverdueReminderEmail(params: FeeOverdueReminderEmailParams): Promise<void> {
  const resend = getResendClient();
  if (!resend || !params.brokerEmail) return;

  try {
    await resend.emails.send({
      from: EMAIL_FROM,
      to: params.brokerEmail,
      subject: FEE_OVERDUE_SUBJECT_BY_STAGE[params.stage](params.clientName, params.roundNumber),
      react: (
        <FeeOverdueReminderEmail
          brokerName={params.brokerName}
          clientName={params.clientName}
          roundNumber={params.roundNumber}
          stage={params.stage}
          paymentLink={params.paymentLink}
        />
      ),
    });
  } catch (err) {
    console.error("Error enviando email de recordatorio de fee pendiente:", err);
  }
}

interface BrokerWelcomeEmailParams {
  brokerEmail: string;
  brokerName: string;
  // undefined cuando el broker pagó pero todavía no tiene cuenta en el Hub
  // (ver "payment_completed" en app/api/webhooks/ghl/route.ts) — el ID real
  // solo se puede asignar una vez existe una cuenta de Firebase Auth.
  brokerId?: string;
}

// Correo real de bienvenida de broker — dispara desde 2 lugares posibles
// (ver lib/services/broker-registration.ts): el registro en el Hub, o el
// webhook de GHL de pago completado, lo que ocurra primero. Antes el único
// "bienvenida" era un tag disparando un correo básico desde GHL en texto
// plano, sin este nivel de detalle ni el ID real del broker.
export async function sendBrokerWelcomeEmail(params: BrokerWelcomeEmailParams): Promise<void> {
  const resend = getResendClient();
  if (!resend || !params.brokerEmail) return;

  try {
    await resend.emails.send({
      from: EMAIL_FROM,
      to: params.brokerEmail,
      subject: params.brokerId
        ? `¡Bienvenido a Emprende 360! Tu ID de Broker es ${params.brokerId}`
        : "¡Bienvenido a Emprende 360!",
      react: (
        <BrokerWelcomeEmail
          brokerName={params.brokerName}
          brokerEmail={params.brokerEmail}
          brokerId={params.brokerId}
        />
      ),
    });
  } catch (err) {
    console.error("Error enviando email de bienvenida de broker:", err);
  }
}

interface BrokerNoteEmailParams {
  brokerEmail: string;
  brokerName: string;
  clientName: string;
  serviceName: string;
  authorName: string;
  noteContent: string;
}

// A diferencia de la mayoría de funciones de este archivo, esta SÍ reporta el
// resultado real en vez de tragarse el error en silencio: el equipo de
// underwriting depende de que esta nota realmente le llegue al broker, y
// antes no había forma de saber si Resend había fallado — parecía "enviado"
// aunque nunca llegara.
export async function sendBrokerNoteEmail(params: BrokerNoteEmailParams): Promise<{ sent: boolean; error?: string }> {
  const resend = getResendClient();
  if (!resend) return { sent: false, error: "Resend no está configurado en el servidor (falta RESEND_API_KEY)." };
  if (!params.brokerEmail) return { sent: false, error: "El broker no tiene email registrado." };

  try {
    await resend.emails.send({
      from: EMAIL_FROM,
      to: params.brokerEmail,
      subject: `📝 Nueva nota sobre el caso de ${params.clientName}`,
      react: (
        <BrokerNoteEmail
          brokerName={params.brokerName}
          clientName={params.clientName}
          serviceName={params.serviceName}
          authorName={params.authorName}
          noteContent={params.noteContent}
        />
      ),
    });
    return { sent: true };
  } catch (err) {
    console.error("Error enviando email de nota para el broker:", err);
    const message = err instanceof Error ? err.message : "Error desconocido al enviar el correo.";
    return { sent: false, error: message };
  }
}

interface BrokerOnboardingEmailParams {
  brokerEmail: string;
  brokerName: string;
  authorName: string;
  message: string;
}

export async function sendBrokerOnboardingEmail(params: BrokerOnboardingEmailParams): Promise<void> {
  const resend = getResendClient();
  if (!resend || !params.brokerEmail) return;

  try {
    await resend.emails.send({
      from: EMAIL_FROM,
      to: params.brokerEmail,
      subject: `📋 Actualización de tu onboarding en E360`,
      react: (
        <BrokerOnboardingEmail
          brokerName={params.brokerName}
          authorName={params.authorName}
          message={params.message}
        />
      ),
    });
  } catch (err) {
    console.error("Error enviando email de onboarding al broker:", err);
  }
}

interface PasswordResetEmailParams {
  brokerEmail: string;
  brokerName?: string;
  /** Solo en el flujo del admin ("Enviar reset" en Torre de Control). Sin él, es el correo de "olvidé mi contraseña". */
  authorName?: string;
  resetLink: string;
  /** La cuenta no tiene contraseña, entra con Google: el correo lo aclara. */
  usesGoogle?: boolean;
}

// A diferencia de las demás funciones de este archivo, esta SÍ lanza el error
// en vez de solo loguearlo: aquí el correo ES la acción principal (el reset que
// pidió el admin o el propio broker), no un efecto secundario de otra cosa — si
// Resend falla, quien lo pidió necesita saberlo para reintentar o buscar otro medio.
export async function sendPasswordResetEmail(params: PasswordResetEmailParams): Promise<void> {
  const resend = getResendClient();
  if (!resend) {
    throw new Error("Resend no está configurado en el servidor (falta RESEND_API_KEY).");
  }
  if (!params.brokerEmail) {
    throw new Error("El broker no tiene email registrado.");
  }

  const email = (
    <PasswordResetEmail
      brokerName={params.brokerName}
      authorName={params.authorName}
      resetLink={params.resetLink}
      usesGoogle={params.usesGoogle}
    />
  );

  // Versión en texto plano además del HTML: un correo solo-HTML suma puntos de
  // spam en los filtros corporativos (Proofpoint, Mimecast, SpamAssassin) y
  // algunos clientes lo muestran peor. Sin emoji en el asunto por lo mismo:
  // los correos de "restablece tu contraseña" ya los miran con lupa.
  const [html, text] = await Promise.all([render(email), render(email, { plainText: true })]);

  // resend.emails.send NO lanza excepción ante errores de la API (dominio sin
  // verificar, destinatario inválido, límite de Resend...): devuelve { data, error }.
  // Hay que revisarlo, o un envío rechazado se reportaría como enviado y la
  // persona esperaría un correo que nunca sale.
  const { error } = await resend.emails.send({
    from: EMAIL_FROM,
    to: params.brokerEmail,
    subject: "Restablece tu contraseña de E360 Hub",
    html,
    text,
    tags: [{ name: "type", value: "password_reset" }],
  });
  if (error) {
    throw new Error(`Resend rechazó el correo de restablecer contraseña: ${error.name} — ${error.message}`);
  }
}

interface LoginEmailChangedParams {
  oldEmail: string;
  newEmail: string;
  maskedNewEmail: string;
  brokerName?: string;
  alsoUsesGoogle?: boolean;
}

/**
 * Avisos del cambio de correo de acceso: uno al correo VIEJO (alerta de
 * seguridad: si no lo pidió nadie de E360, lo ve de inmediato) y otro al NUEVO
 * (confirma que es suyo y cómo entrar). Cada envío es independiente: el cambio
 * ya está hecho cuando se llama, así que NO lanza — devuelve qué se pudo y qué
 * no, para que el admin vea el aviso exacto en pantalla.
 */
export async function sendLoginEmailChangedEmails(
  params: LoginEmailChangedParams
): Promise<{ oldSent: boolean; newSent: boolean; errors: string[] }> {
  const resend = getResendClient();
  if (!resend) {
    return { oldSent: false, newSent: false, errors: ["Resend no está configurado en el servidor (falta RESEND_API_KEY)."] };
  }

  const loginUrl = `${APP_BASE_URL}/hub/broker-onboarding`;
  const errors: string[] = [];

  const sendOne = async (to: string, variant: "old" | "new"): Promise<boolean> => {
    try {
      const element = (
        <LoginEmailChangedEmail
          variant={variant}
          brokerName={params.brokerName}
          maskedNewEmail={params.maskedNewEmail}
          newEmail={params.newEmail}
          supportEmail={NEW_CASE_SUPPORT_EMAIL}
          loginUrl={loginUrl}
          alsoUsesGoogle={params.alsoUsesGoogle}
        />
      );
      const [html, text] = await Promise.all([render(element), render(element, { plainText: true })]);
      // resend.emails.send no lanza: devuelve { data, error } (ver sendPasswordResetEmail).
      const { error } = await resend.emails.send({
        from: EMAIL_FROM,
        to,
        subject: variant === "old" ? "Cambió el correo de acceso a tu cuenta de E360 Hub" : "Tu nuevo correo de acceso a E360 Hub",
        html,
        text,
        tags: [{ name: "type", value: `login_email_changed_${variant}` }],
      });
      if (error) {
        errors.push(`${variant === "old" ? "Correo anterior" : "Correo nuevo"}: ${error.message}`);
        return false;
      }
      return true;
    } catch (err) {
      errors.push(`${variant === "old" ? "Correo anterior" : "Correo nuevo"}: ${err instanceof Error ? err.message : "error desconocido"}`);
      return false;
    }
  };

  const [oldSent, newSent] = await Promise.all([sendOne(params.oldEmail, "old"), sendOne(params.newEmail, "new")]);
  return { oldSent, newSent, errors };
}

interface MissingApplicationEmailParams {
  brokerEmail: string;
  brokerName: string;
  clientName: string;
  serviceName: string;
  formLink?: string;
}

// Le llega al broker, nunca directo al cliente final — ver nota en
// notifyBrokerOfMissingApplication sobre por qué cambió. Reporta el
// resultado real (como sendBrokerNoteEmail) porque la UI le dice al broker
// "te enviamos el enlace" — antes eso se afirmaba aunque el correo nunca
// saliera (Resend sin configurar, o el send fallando en silencio).
export async function sendMissingApplicationEmail(params: MissingApplicationEmailParams): Promise<{ sent: boolean; error?: string }> {
  const resend = getResendClient();
  if (!resend) return { sent: false, error: "Resend no está configurado en el servidor (falta RESEND_API_KEY)." };
  if (!params.brokerEmail) return { sent: false, error: "El broker no tiene email registrado." };

  try {
    await resend.emails.send({
      from: EMAIL_FROM,
      to: params.brokerEmail,
      subject: `A ${params.clientName} le falta un paso en su solicitud de ${params.serviceName}`,
      react: (
        <MissingApplicationEmail
          brokerName={params.brokerName}
          clientName={params.clientName}
          serviceName={params.serviceName}
          formLink={params.formLink}
        />
      ),
    });
    return { sent: true };
  } catch (err) {
    console.error("Error enviando email de formulario faltante al broker:", err);
    const message = err instanceof Error ? err.message : "Error desconocido al enviar el correo.";
    return { sent: false, error: message };
  }
}

interface WelcomeApplicationEmailParams {
  brokerEmail: string;
  brokerName: string;
  clientName: string;
  serviceName: string;
}

// Le llega al broker, nunca directo al cliente final — JP: el cliente firmó
// contrato con el broker, no con E360, así que la comunicación pasa por él.
export async function sendWelcomeApplicationEmail(params: WelcomeApplicationEmailParams): Promise<void> {
  const resend = getResendClient();
  if (!resend || !params.brokerEmail) return;

  try {
    await resend.emails.send({
      from: EMAIL_FROM,
      to: params.brokerEmail,
      subject: `Recibimos la solicitud de ${params.clientName}`,
      react: <WelcomeApplicationEmail brokerName={params.brokerName} clientName={params.clientName} serviceName={params.serviceName} />,
    });
  } catch (err) {
    console.error("Error enviando email de bienvenida al broker:", err);
  }
}

interface HardMoneyWorkScopeEmailParams {
  brokerName: string;
  clientName: string;
  fileUrl: string;
  fileName: string;
}

// Pedido de JP por nota de voz: que el work scope de un Hard Money le llegue
// directo a underwriting al momento de admitir al cliente, en vez de
// depender de que el broker se acuerde de reenviarlo por su cuenta.
export async function sendHardMoneyWorkScopeEmail(params: HardMoneyWorkScopeEmailParams): Promise<void> {
  const resend = getResendClient();
  if (!resend) return;

  try {
    await resend.emails.send({
      from: EMAIL_FROM,
      to: HARD_MONEY_WORK_SCOPE_EMAIL,
      subject: `Work scope Hard Money — ${params.clientName} (${params.brokerName})`,
      react: (
        <HardMoneyWorkScopeEmail
          brokerName={params.brokerName}
          clientName={params.clientName}
          fileUrl={params.fileUrl}
          fileName={params.fileName}
        />
      ),
    });
  } catch (err) {
    console.error("Error enviando email de work scope Hard Money:", err);
  }
}

interface NewCreditRepairApplicationEmailParams {
  brokerName: string;
  clientName: string;
}

// Pedido explícito de Fernando: además del aviso en el Hub, quiere enterarse
// por su correo personal de cada solicitud nueva de Reparación de Crédito.
export async function sendNewCreditRepairApplicationEmail(params: NewCreditRepairApplicationEmailParams): Promise<void> {
  const resend = getResendClient();
  if (!resend) return;

  try {
    await resend.emails.send({
      from: EMAIL_FROM,
      to: CREDIT_REPAIR_NEW_APPLICATION_EMAIL,
      subject: `Nueva solicitud de Reparación de Crédito — ${params.clientName}`,
      react: <NewCreditRepairApplicationEmail brokerName={params.brokerName} clientName={params.clientName} />,
    });
  } catch (err) {
    console.error("Error enviando email de nueva solicitud de Reparación de Crédito:", err);
  }
}

interface NewCaseStaffEmailParams {
  brokerName: string;
  clientName: string;
  serviceName: string;
}

// Checkbox de "Notificar casos nuevos por correo" en Equipo & Roles — a
// diferencia del correo de Reparación de Crédito (un destinatario fijo, pedido
// explícito de Fernando), este aplica a cualquier vertical y manda siempre a
// la bandeja compartida de soporte, no a un correo personal.
export async function sendNewCaseEmailToSupport(params: NewCaseStaffEmailParams): Promise<void> {
  const resend = getResendClient();
  if (!resend) return;

  try {
    await resend.emails.send({
      from: EMAIL_FROM,
      to: NEW_CASE_SUPPORT_EMAIL,
      subject: `Nueva solicitud — ${params.clientName} (${params.serviceName})`,
      react: <NewCaseStaffEmail brokerName={params.brokerName} clientName={params.clientName} serviceName={params.serviceName} />,
    });
  } catch (err) {
    console.error("Error enviando email de nueva solicitud a soporte:", err);
  }
}

interface TicketUpdateEmailParams {
  brokerEmail: string;
  brokerName: string;
  ticketSubject: string;
  senderName: string;
  messagePreview?: string;
}

// Los dos avisos de tickets (respuesta del staff y cierre) comparten plantilla;
// el broker debe enterarse por correo además de la notificación in-app, porque
// el reclamo que originó esto fue exactamente "le respondí y nunca me avisaron".
async function sendTicketUpdateEmail(kind: TicketUpdateKind, params: TicketUpdateEmailParams): Promise<void> {
  const resend = getResendClient();
  if (!resend || !params.brokerEmail) return;

  const subject =
    kind === "reply"
      ? `Soporte respondió a tu ticket: ${params.ticketSubject}`
      : `Ticket resuelto: ${params.ticketSubject}`;

  try {
    await resend.emails.send({
      from: EMAIL_FROM,
      to: params.brokerEmail,
      subject,
      react: (
        <TicketUpdateEmail
          kind={kind}
          brokerName={params.brokerName}
          ticketSubject={params.ticketSubject}
          senderName={params.senderName}
          messagePreview={params.messagePreview}
        />
      ),
    });
  } catch (err) {
    console.error(`Error enviando email de ticket (${kind}):`, err);
  }
}

export async function sendTicketReplyEmail(params: TicketUpdateEmailParams): Promise<void> {
  await sendTicketUpdateEmail("reply", params);
}

export async function sendTicketResolvedEmail(params: TicketUpdateEmailParams): Promise<void> {
  await sendTicketUpdateEmail("resolved", params);
}

interface TaxAutomationEmailParams {
  to: string;
  recipientName: string;
  subject: string;
  message: string;
  audience?: "broker" | "client";
}

export async function sendTaxAutomationEmail(params: TaxAutomationEmailParams): Promise<void> {
  const resend = getResendClient();
  if (!resend || !params.to) return;

  try {
    await resend.emails.send({
      from: EMAIL_FROM,
      to: params.to,
      subject: params.subject,
      react: <TaxAutomationEmail recipientName={params.recipientName} message={params.message} audience={params.audience} />,
    });
  } catch (err) {
    console.error("Error enviando email de automatización de Oficina Virtual:", err);
  }
}

interface RoundReportEmailParams {
  to: string;
  recipientFirstName: string;
  recipientType: RoundReportRecipientType;
  clientName: string;
  roundNumber: number;
  isFinalRound: boolean;
  cutoffDate: string;
  scores: RoundReportEmailProps["scores"];
  scoreBracketLabel: string;
  factorUpdates: { deletions: number; additions: number };
  diagnosisNarrative: string;
  clientInstructions: string;
  legalStrategy: string;
  paymentLink?: string;
  attachments?: { filename: string; content: Buffer }[];
}

// Único correo de todo el Hub que puede ir directo al cliente final (o al
// propio miembro de staff, en un caso de auto-referido) — excepción
// documentada e intencional, ver nota al inicio de este archivo. El Centro de
// Rondas de Reparación de Crédito compone el reporte por ronda (scores,
// diagnóstico, estrategia) y lo manda con adjuntos reales (imagen de score,
// PDF del reporte) usando `attachments` de Resend — primer uso de esa
// capacidad en este archivo. Reporta el resultado real (como
// sendBrokerNoteEmail/sendMissingApplicationEmail) porque quien llama necesita
// saber con certeza si el correo con sus adjuntos salió antes de marcar la
// ronda como "enviada" en Firestore.
export async function sendRoundReportEmail(params: RoundReportEmailParams): Promise<{ sent: boolean; error?: string }> {
  const resend = getResendClient();
  if (!resend) return { sent: false, error: "Resend no está configurado en el servidor (falta RESEND_API_KEY)." };
  if (!params.to) return { sent: false, error: "No hay un correo de destino para el reporte de ronda." };

  const subject = `Resultados R${params.roundNumber}${params.isFinalRound ? " (Final)" : ""}, Auditoría Técnica${
    params.isFinalRound ? " y Cierre" : " y Plan de Ataque"
  } - ${params.clientName}`;

  try {
    // resend.emails.send NO lanza excepción ante errores de la API (dominio sin
    // verificar, adjunto inválido, etc.): devuelve { data, error }. Hay que
    // revisarlo, o un envío rechazado se reportaría como enviado.
    const { error } = await resend.emails.send({
      from: EMAIL_FROM,
      to: params.to,
      subject,
      react: (
        <RoundReportEmail
          recipientFirstName={params.recipientFirstName}
          recipientType={params.recipientType}
          clientName={params.clientName}
          roundNumber={params.roundNumber}
          isFinalRound={params.isFinalRound}
          cutoffDate={params.cutoffDate}
          scores={params.scores}
          scoreBracketLabel={params.scoreBracketLabel}
          factorUpdates={params.factorUpdates}
          diagnosisNarrative={params.diagnosisNarrative}
          clientInstructions={params.clientInstructions}
          legalStrategy={params.legalStrategy}
          paymentLink={params.paymentLink}
        />
      ),
      ...(params.attachments && params.attachments.length > 0
        ? { attachments: params.attachments.map((a) => ({ filename: a.filename, content: a.content })) }
        : {}),
    });
    if (error) {
      console.error("Resend rechazó el email de reporte de ronda:", error);
      return { sent: false, error: error.message || "Resend rechazó el correo." };
    }
    return { sent: true };
  } catch (err) {
    console.error("Error enviando email de reporte de ronda:", err);
    const message = err instanceof Error ? err.message : "Error desconocido al enviar el correo.";
    return { sent: false, error: message };
  }
}

interface CustomEmailParams {
  to: string[];
  cc?: string[];
  bcc?: string[];
  replyTo?: string | string[];
  subject: string;
  recipientFirstName: string;
  bodyText: string;
  signature?: string;
  ctaLabel?: string | null;
  ctaUrl?: string | null;
  attachments?: { filename: string; content: Buffer; contentType?: string }[];
  /** ISO 8601 UTC (máx. 30 días); si se omite el correo sale de inmediato. */
  scheduledAt?: string;
  idempotencyKey?: string;
}

export interface CustomEmailResult {
  sent: boolean;
  /** id del correo en Resend (también cuando solo quedó programado). */
  id?: string;
  error?: string;
  /** Código del error de Resend (ej. "validation_error"), útil para decidir el mensaje al usuario. */
  errorName?: string;
}

// Redactor de Correos del Centro de Rondas: mensaje libre escrito por el staff
// (sin IA), con adjuntos y envío inmediato o programado. Igual que
// sendRoundReportEmail, reporta el resultado real porque quien llama decide
// qué estado guardar según haya salido o no — y revisa el { error } que
// devuelve Resend, porque send() no lanza excepciones por errores de la API.
export async function sendCustomEmail(params: CustomEmailParams): Promise<CustomEmailResult> {
  const resend = getResendClient();
  if (!resend) return { sent: false, error: "Resend no está configurado en el servidor (falta RESEND_API_KEY)." };
  if (!params.to || params.to.length === 0) return { sent: false, error: "No hay un correo de destino." };

  try {
    const { data, error } = await resend.emails.send(
      {
        from: EMAIL_FROM,
        to: params.to,
        ...(params.cc && params.cc.length > 0 ? { cc: params.cc } : {}),
        ...(params.bcc && params.bcc.length > 0 ? { bcc: params.bcc } : {}),
        ...(params.replyTo && params.replyTo.length > 0 ? { replyTo: params.replyTo } : {}),
        subject: params.subject,
        react: (
          <CustomMessageEmail
            recipientFirstName={params.recipientFirstName}
            bodyText={params.bodyText}
            signature={params.signature}
            ctaLabel={params.ctaLabel}
            ctaUrl={params.ctaUrl}
            attachmentNames={(params.attachments || []).map((a) => a.filename)}
          />
        ),
        tags: [{ name: "type", value: "credit_repair_custom" }],
        ...(params.attachments && params.attachments.length > 0
          ? {
              attachments: params.attachments.map((a) => ({
                filename: a.filename,
                content: a.content,
                ...(a.contentType ? { contentType: a.contentType } : {}),
              })),
            }
          : {}),
        ...(params.scheduledAt ? { scheduledAt: params.scheduledAt } : {}),
      },
      params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : undefined
    );
    if (error) {
      console.error("Resend rechazó el correo personalizado:", error);
      return { sent: false, error: error.message || "Resend rechazó el correo.", errorName: error.name };
    }
    return { sent: true, id: data?.id };
  } catch (err) {
    console.error("Error enviando correo personalizado:", err);
    const message = err instanceof Error ? err.message : "Error desconocido al enviar el correo.";
    return { sent: false, error: message };
  }
}
