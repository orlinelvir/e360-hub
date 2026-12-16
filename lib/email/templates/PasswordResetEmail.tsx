import { Heading, Text, Button, Section } from "@react-email/components";
import EmailLayout from "./EmailLayout";

interface PasswordResetEmailProps {
  brokerName?: string;
  /**
   * Nombre de quien del equipo E360 envió el reset (flujo del admin). Si no se
   * pasa, el correo es el de "olvidé mi contraseña" pedido por el propio broker.
   */
  authorName?: string;
  resetLink: string;
  /** La cuenta entra normalmente con Google (no tiene contraseña): se aclara en el correo. */
  usesGoogle?: boolean;
}

export default function PasswordResetEmail({ brokerName, authorName, resetLink, usesGoogle }: PasswordResetEmailProps) {
  const greeting = brokerName?.trim() ? `Hola ${brokerName.trim()},` : "Hola,";

  return (
    <EmailLayout previewText="Restablece la contraseña de tu cuenta de E360 Hub" eyebrow="Seguridad de la cuenta" audience="broker">
      <Text style={{ color: "#8A94A6", fontSize: "13px", margin: "2px 0 2px" }}>{greeting}</Text>
      <Heading style={{ color: "#ffffff", fontSize: "19px", margin: "0 0 18px", lineHeight: "26px" }}>
        Restablece tu contraseña
      </Heading>

      <Text style={{ color: "#c4cad6", fontSize: "14px", lineHeight: "22px", margin: "0 0 22px" }}>
        {authorName
          ? `${authorName} del equipo de E360 solicitó un enlace para restablecer la contraseña de tu cuenta.`
          : "Recibimos una solicitud para restablecer la contraseña de tu cuenta de E360 Hub."}{" "}
        Haz clic en el botón de abajo para crear una nueva contraseña. Si tú no lo pediste, puedes ignorar este correo
        con confianza — tu contraseña actual sigue funcionando.
      </Text>

      {usesGoogle && (
        <Text style={{ color: "#c4cad6", fontSize: "13px", lineHeight: "20px", margin: "0 0 22px" }}>
          Tu cuenta normalmente entra con Google. Si prefieres seguir así, no necesitas hacer nada: usa el botón
          «Continuar con Google» en la pantalla de acceso. Este enlace además te permite crear una contraseña para
          entrar con tu correo.
        </Text>
      )}

      <Section style={{ margin: "0 0 22px" }}>
        <Button
          href={resetLink}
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
          Restablecer contraseña
        </Button>
      </Section>

      <Text style={{ color: "#8A94A6", fontSize: "12px", lineHeight: "18px", margin: "0 0 14px" }}>
        Este enlace es de un solo uso y expira en 1 hora por seguridad.{" "}
        {authorName
          ? "Si expiró, pide al equipo de E360 que te envíe uno nuevo."
          : "Si expiró, vuelve a la pantalla de acceso y pulsa «¿Olvidaste tu contraseña?» para pedir otro."}
      </Text>

      <Text style={{ color: "#8A94A6", fontSize: "11px", lineHeight: "16px", margin: 0, wordBreak: "break-all" }}>
        ¿El botón no funciona? Copia y pega este enlace en tu navegador:{" "}
        <a href={resetLink} style={{ color: "#00E0F0" }}>
          {resetLink}
        </a>
      </Text>
    </EmailLayout>
  );
}
