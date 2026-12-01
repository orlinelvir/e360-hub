import { Heading, Text, Button, Section } from "@react-email/components";
import EmailLayout from "./EmailLayout";
import { APP_BASE_URL } from "../client";

interface MonitoringInactiveEmailProps {
  brokerName: string;
  clientName: string;
  /** Plataforma de monitoreo de crédito que usa el cliente, ej. "SmartCredit" — viene de existingPlatform del caso. */
  platformName: string;
  /** Nota libre opcional del staff (ej. motivo o detalle adicional reportado por el equipo). */
  reason?: string;
}

export default function MonitoringInactiveEmail({ brokerName, clientName, platformName, reason }: MonitoringInactiveEmailProps) {
  return (
    <EmailLayout
      previewText={`La cuenta de ${platformName} de ${clientName} está inactiva — no podemos seguir presentando disputas`}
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
                  backgroundColor: "#2A1414",
                  border: "2px solid #F0A0A0",
                  color: "#F0A0A0",
                  fontSize: "20px",
                  fontWeight: 800,
                  textAlign: "center",
                  lineHeight: "44px",
                }}
              >
                !
              </div>
            </td>
            <td style={{ verticalAlign: "top", paddingLeft: "4px" }}>
              <Text style={{ color: "#8A94A6", fontSize: "13px", margin: "2px 0 2px" }}>Hola {brokerName},</Text>
              <Heading style={{ color: "#ffffff", fontSize: "19px", margin: 0, lineHeight: "26px" }}>
                La cuenta de <span style={{ color: "#F0A0A0" }}>{platformName}</span> de {clientName} está inactiva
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
        <Text style={{ color: "#8A94A6", fontSize: "13px", margin: 0 }}>Monitoreo de Crédito · {platformName}</Text>
      </Section>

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
          Sin esta cuenta activa, no podemos seguir presentando disputas de crédito para este cliente.
        </Text>
      </Section>

      {reason && (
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
            Nota del equipo
          </Text>
          <Text style={{ color: "#E5C4C4", fontSize: "13px", lineHeight: "20px", margin: 0, whiteSpace: "pre-wrap" }}>
            {reason}
          </Text>
        </Section>
      )}

      <Text style={{ color: "#C4CBD9", fontSize: "13px", lineHeight: "21px", margin: "0 0 22px" }}>
        Por favor contacta a tu cliente para que reactive o ponga al día su suscripción de {platformName}. En cuanto
        quede resuelto, avísanos para retomar las disputas de este expediente.
      </Text>

      <Button
        href={`${APP_BASE_URL}/hub/broker-onboarding`}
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
        Ver en Mis Clientes
      </Button>
    </EmailLayout>
  );
}
