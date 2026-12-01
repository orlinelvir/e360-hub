import { Heading, Text, Button, Section } from "@react-email/components";
import EmailLayout from "./EmailLayout";

export type FeeOverdueStage = 0 | 1 | 2 | 3;

interface FeeOverdueReminderEmailProps {
  brokerName: string;
  clientName: string;
  roundNumber: number;
  stage: FeeOverdueStage;
  /** Enlace de pago real (CREDIT_REPAIR_PAYMENT_LINK) — se recibe como prop, esta plantilla no conoce lógica de negocio. */
  paymentLink: string;
}

// Una sola plantilla para las 4 etapas de seguimiento del fee de $10, en vez
// de 4 componentes separados: la etapa 0 es el primer aviso (neutral, no es
// "recordatorio" todavía), 1 y 2 son recordatorios cada vez más firmes, y la
// 3 es la única que explica la consecuencia real (no se pueden seguir
// presentando disputas) porque ya pasaron 21+ días sin pago.
const STAGE_META: Record<
  FeeOverdueStage,
  {
    badgeColor: string;
    badgeBg: string;
    icon: string;
    ctaLabel: string;
    showImpactAlert: boolean;
    title: (clientName: string, roundNumber: number) => string;
    body: (clientName: string, roundNumber: number) => string;
  }
> = {
  0: {
    badgeColor: "#00E0F0",
    badgeBg: "#0E3A40",
    icon: "$",
    ctaLabel: "Pagar fee de $10",
    showImpactAlert: false,
    title: (clientName, roundNumber) => `La ronda ${roundNumber} de ${clientName} ya está lista`,
    body: (clientName, roundNumber) =>
      `Ya generamos la ronda ${roundNumber} de seguimiento mensual de ${clientName}. Recuerda pagar a E360 el fee de $10 de esta ronda cuando puedas.`,
  },
  1: {
    badgeColor: "#F0C000",
    badgeBg: "#3A2E0E",
    icon: "!",
    ctaLabel: "Pagar ahora",
    showImpactAlert: false,
    title: (clientName, roundNumber) => `Recordatorio: la ronda ${roundNumber} de ${clientName} sigue pendiente de pago`,
    body: (clientName, roundNumber) =>
      `La ronda ${roundNumber} de ${clientName} ya lleva unos días sin que se pague el fee de $10. Te pedimos ponerte al día cuando puedas.`,
  },
  2: {
    badgeColor: "#F0C000",
    badgeBg: "#3A2E0E",
    icon: "!",
    ctaLabel: "Pagar ahora",
    showImpactAlert: false,
    title: (clientName, roundNumber) => `Segundo aviso: el fee de la ronda ${roundNumber} de ${clientName} sigue sin pagarse`,
    body: (clientName, roundNumber) =>
      `Ya han pasado 14 días sin que se pague el fee de $10 de la ronda ${roundNumber} de ${clientName}. Por favor resuelve el pago lo antes posible para no afectar el seguimiento del caso.`,
  },
  3: {
    badgeColor: "#F0A0A0",
    badgeBg: "#2A1414",
    icon: "!",
    ctaLabel: "Pagar ahora",
    showImpactAlert: true,
    title: (clientName, roundNumber) => `Aviso urgente: el fee de la ronda ${roundNumber} de ${clientName} sigue pendiente`,
    body: (clientName, roundNumber) =>
      `Han pasado más de 21 días sin que se pague el fee de $10 de la ronda ${roundNumber} de ${clientName}. Por favor resuélvelo cuanto antes.`,
  },
};

export default function FeeOverdueReminderEmail({ brokerName, clientName, roundNumber, stage, paymentLink }: FeeOverdueReminderEmailProps) {
  const meta = STAGE_META[stage];

  return (
    <EmailLayout
      previewText={meta.title(clientName, roundNumber)}
      eyebrow="Torre de Control · Reparación de Crédito"
      audience="broker"
    >
      <table role="presentation" cellPadding={0} cellSpacing={0} style={{ width: "100%", marginBottom: "22px" }}>
        <tbody>
          <tr>
            <td style={{ width: "56px", verticalAlign: "top" }}>
              <div
                style={{
                  width: "48px",
                  height: "48px",
                  borderRadius: "999px",
                  backgroundColor: meta.badgeBg,
                  border: `2px solid ${meta.badgeColor}`,
                  color: meta.badgeColor,
                  fontSize: "20px",
                  fontWeight: 800,
                  textAlign: "center",
                  lineHeight: "44px",
                }}
              >
                {meta.icon}
              </div>
            </td>
            <td style={{ verticalAlign: "top", paddingLeft: "4px" }}>
              <Text style={{ color: "#8A94A6", fontSize: "13px", margin: "2px 0 2px" }}>Hola {brokerName},</Text>
              <Heading style={{ color: "#ffffff", fontSize: "19px", margin: 0, lineHeight: "26px" }}>
                {meta.title(clientName, roundNumber)}
              </Heading>
            </td>
          </tr>
        </tbody>
      </table>

      <Section
        style={{
          backgroundColor: "#05101F",
          border: "1px solid #1B2C45",
          borderRadius: "14px",
          padding: "18px 20px",
          margin: "0 0 20px",
        }}
      >
        <Text style={{ color: "#ffffff", fontSize: "15px", fontWeight: 700, margin: "0 0 4px" }}>{clientName}</Text>
        <Text style={{ color: "#8A94A6", fontSize: "13px", margin: 0 }}>
          Ronda {roundNumber} · Reparación de Crédito · $10/mes
        </Text>
      </Section>

      {meta.showImpactAlert && (
        <Section
          style={{
            backgroundColor: "#2A1414",
            border: "1px solid #4A2323",
            borderRadius: "14px",
            padding: "14px 18px",
            margin: "0 0 20px",
          }}
        >
          <Text style={{ color: "#F0A0A0", fontSize: "11px", fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.05em", margin: "0 0 6px" }}>
            Impacto
          </Text>
          <Text style={{ color: "#E5C4C4", fontSize: "13px", lineHeight: "20px", margin: 0 }}>
            Sin este pago, E360 no puede seguir presentando disputas de crédito para este cliente.
          </Text>
        </Section>
      )}

      <Text style={{ color: "#C4CBD9", fontSize: "13px", lineHeight: "21px", margin: "0 0 22px" }}>
        {meta.body(clientName, roundNumber)}
      </Text>

      <Button
        href={paymentLink}
        style={{
          backgroundColor: "#00E0F0",
          color: "#031019",
          fontSize: "13px",
          fontWeight: 800,
          padding: "12px 22px",
          borderRadius: "12px",
          textDecoration: "none",
        }}
      >
        {meta.ctaLabel}
      </Button>
    </EmailLayout>
  );
}
