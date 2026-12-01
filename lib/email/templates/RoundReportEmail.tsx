import { Heading, Text, Button, Section } from "@react-email/components";
import EmailLayout from "./EmailLayout";

export type RoundReportRecipientType = "broker" | "client_direct" | "self";

interface BureauScore {
  value: number;
  delta: number;
}

export interface RoundReportEmailProps {
  recipientFirstName: string;
  recipientType: RoundReportRecipientType;
  clientName: string;
  roundNumber: number;
  isFinalRound: boolean;
  cutoffDate: string;
  scores: {
    equifax: BureauScore;
    transunion: BureauScore;
    experian: BureauScore;
  };
  scoreBracketLabel: string;
  factorUpdates: { deletions: number; additions: number };
  diagnosisNarrative: string;
  clientInstructions: string;
  legalStrategy: string;
  paymentLink?: string;
}

const BUREAU_LABELS: Record<keyof RoundReportEmailProps["scores"], string> = {
  equifax: "Equifax",
  transunion: "TransUnion",
  experian: "Experian",
};

const POSITIVE_COLOR = "#34D399";
const NEGATIVE_COLOR = "#F0A0A0";
const NEUTRAL_COLOR = "#8A94A6";

function formatDelta(delta: number): { text: string; color: string } {
  if (delta > 0) return { text: `+${delta}`, color: POSITIVE_COLOR };
  if (delta < 0) return { text: `${delta}`, color: NEGATIVE_COLOR };
  return { text: "0", color: NEUTRAL_COLOR };
}

// Las 3 narrativas (diagnóstico, instrucciones, jugada legal) ya vienen
// redactadas por la IA y revisadas a mano por Fernando antes de llegar acá —
// esta plantilla solo las despliega, nunca genera ni edita el texto. Si traen
// párrafos separados por línea en blanco, se respetan como bloques
// independientes en vez de aplastarlos en un solo <Text>.
function renderParagraphs(content: string) {
  const paragraphs = content
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (paragraphs.length === 0) return null;

  return paragraphs.map((paragraph, idx) => (
    <Text
      key={idx}
      style={{
        color: "#C4CBD9",
        fontSize: "13px",
        lineHeight: "21px",
        margin: idx === paragraphs.length - 1 ? "0" : "0 0 12px",
        whiteSpace: "pre-wrap",
      }}
    >
      {paragraph}
    </Text>
  ));
}

function openingLine(recipientType: RoundReportRecipientType, recipientFirstName: string, clientName: string, roundNumber: number): string {
  switch (recipientType) {
    case "broker":
      return `Hola ${recipientFirstName}, aquí está el reporte de la ronda ${roundNumber} de tu cliente, ${clientName}.`;
    case "client_direct":
      return `Hola ${recipientFirstName}, aquí está el reporte de tu ronda ${roundNumber} de Reparación de Crédito.`;
    case "self":
      return `Hola ${recipientFirstName}, aquí está el reporte de tu propio expediente — ronda ${roundNumber}.`;
  }
}

export default function RoundReportEmail({
  recipientFirstName,
  recipientType,
  clientName,
  roundNumber,
  isFinalRound,
  cutoffDate,
  scores,
  scoreBracketLabel,
  factorUpdates,
  diagnosisNarrative,
  clientInstructions,
  legalStrategy,
  paymentLink,
}: RoundReportEmailProps) {
  const audience = recipientType === "broker" ? "broker" : "client";
  const heading = isFinalRound ? `Resultados Finales R${roundNumber}` : `Resultados R${roundNumber}`;
  const legalStrategyHeading = isFinalRound ? "Plan de Mantenimiento" : "Nuestra Jugada Legal";
  const showPaymentCta = !isFinalRound && !!paymentLink;

  return (
    <EmailLayout
      previewText={`${heading} de ${clientName} — corte ${cutoffDate}`}
      eyebrow="Centro de Rondas · Reparación de Crédito"
      audience={audience}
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
                  backgroundColor: "#0E3A40",
                  border: "2px solid #00E0F0",
                  color: "#00E0F0",
                  fontSize: "20px",
                  fontWeight: 800,
                  textAlign: "center",
                  lineHeight: "44px",
                }}
              >
                ✓
              </div>
            </td>
            <td style={{ verticalAlign: "top", paddingLeft: "4px" }}>
              <Text style={{ color: "#8A94A6", fontSize: "13px", margin: "2px 0 2px" }}>
                {openingLine(recipientType, recipientFirstName, clientName, roundNumber)}
              </Text>
              <Heading style={{ color: "#ffffff", fontSize: "19px", margin: 0, lineHeight: "26px" }}>{heading}</Heading>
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
          margin: "0 0 16px",
        }}
      >
        <Text style={{ color: "#ffffff", fontSize: "15px", fontWeight: 700, margin: "0 0 4px" }}>{clientName}</Text>
        <Text style={{ color: "#8A94A6", fontSize: "13px", margin: "0 0 14px" }}>Corte: {cutoffDate}</Text>

        <table role="presentation" cellPadding={0} cellSpacing={0} style={{ width: "100%" }}>
          <tbody>
            <tr>
              {(Object.keys(scores) as Array<keyof typeof scores>).map((bureau) => {
                const { value, delta } = scores[bureau];
                const deltaMeta = formatDelta(delta);
                return (
                  <td key={bureau} style={{ textAlign: "center", padding: "0 6px" }}>
                    <Text style={{ color: "#8A94A6", fontSize: "11px", fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.04em", margin: "0 0 4px" }}>
                      {BUREAU_LABELS[bureau]}
                    </Text>
                    <Text style={{ color: "#ffffff", fontSize: "22px", fontWeight: 800, margin: "0 0 2px" }}>{value}</Text>
                    <Text style={{ color: deltaMeta.color, fontSize: "13px", fontWeight: 700, margin: 0 }}>{deltaMeta.text}</Text>
                  </td>
                );
              })}
            </tr>
          </tbody>
        </table>

        <Text style={{ color: "#C4CBD9", fontSize: "13px", margin: "14px 0 0", textAlign: "center" }}>{scoreBracketLabel}</Text>
      </Section>

      <Section
        style={{
          backgroundColor: "#05101F",
          border: "1px solid #1B2C45",
          borderRadius: "14px",
          padding: "12px 20px",
          margin: "0 0 20px",
        }}
      >
        <Text style={{ color: "#C4CBD9", fontSize: "13px", margin: 0 }}>
          {factorUpdates.deletions} eliminación(es), {factorUpdates.additions} adición(es) esta ronda
        </Text>
      </Section>

      <Section style={{ margin: "0 0 20px" }}>
        <Text style={{ color: "#00E0F0", fontSize: "11px", fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.05em", margin: "0 0 8px" }}>
          Diagnóstico
        </Text>
        {renderParagraphs(diagnosisNarrative)}
      </Section>

      <Section style={{ margin: "0 0 20px" }}>
        <Text style={{ color: "#00E0F0", fontSize: "11px", fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.05em", margin: "0 0 8px" }}>
          Lo Que Necesitamos De Ti
        </Text>
        {renderParagraphs(clientInstructions)}
      </Section>

      <Section style={{ margin: "0 0 20px" }}>
        <Text style={{ color: "#00E0F0", fontSize: "11px", fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.05em", margin: "0 0 8px" }}>
          {legalStrategyHeading}
        </Text>
        {renderParagraphs(legalStrategy)}
      </Section>

      {showPaymentCta ? (
        <Section
          style={{
            backgroundColor: "#3A2E0E",
            border: "1px solid #5A4A1E",
            borderRadius: "14px",
            padding: "16px 20px",
            margin: "0 0 22px",
          }}
        >
          <Text style={{ color: "#F0C000", fontSize: "11px", fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.05em", margin: "0 0 8px" }}>
            Fee Administrativo
          </Text>
          <Text style={{ color: "#E5D9B4", fontSize: "13px", lineHeight: "20px", margin: "0 0 14px" }}>
            Procesa el pago del fee administrativo de $10 correspondiente a esta ronda.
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
            Pagar fee de $10
          </Button>
        </Section>
      ) : (
        isFinalRound && (
          <Section
            style={{
              backgroundColor: "#05101F",
              border: "1px solid #1B2C45",
              borderRadius: "14px",
              padding: "14px 20px",
              margin: "0 0 22px",
            }}
          >
            <Text style={{ color: "#C4CBD9", fontSize: "13px", lineHeight: "20px", margin: 0 }}>
              Este ha sido el cierre oficial del ciclo de reparación. No se requiere pago de fee administrativo para esta ronda.
            </Text>
          </Section>
        )
      )}

      <Text style={{ color: "#8A94A6", fontSize: "13px", lineHeight: "20px", margin: 0 }}>
        Fernando Elvir — Especialista en Reparación de Crédito, Emprende 360
      </Text>
    </EmailLayout>
  );
}
