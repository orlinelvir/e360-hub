import { Heading, Text, Button, Section } from "@react-email/components";
import EmailLayout from "./EmailLayout";

interface LoginEmailChangedEmailProps {
  /** "old": aviso de seguridad al correo que se deja. "new": bienvenida al correo nuevo. */
  variant: "old" | "new";
  brokerName?: string;
  /** Correo nuevo ya enmascarado (j***@gmail.com) — solo se usa en el aviso al correo viejo. */
  maskedNewEmail?: string;
  /** Correo nuevo completo — solo se muestra en el correo que llega a ese mismo buzón. */
  newEmail?: string;
  /** Correo de soporte al que escribir si no reconoce el cambio. */
  supportEmail: string;
  loginUrl: string;
  /** La cuenta también entra con Google: se aclara que ese acceso no cambió. */
  alsoUsesGoogle?: boolean;
}

export default function LoginEmailChangedEmail({
  variant,
  brokerName,
  maskedNewEmail,
  newEmail,
  supportEmail,
  loginUrl,
  alsoUsesGoogle,
}: LoginEmailChangedEmailProps) {
  const greeting = brokerName?.trim() ? `Hola ${brokerName.trim()},` : "Hola,";
  const isOld = variant === "old";

  return (
    <EmailLayout
      previewText={isOld ? "El correo de acceso a tu cuenta de E360 Hub fue cambiado" : "Este es ahora tu correo de acceso a E360 Hub"}
      eyebrow="Seguridad de la cuenta"
      audience="broker"
    >
      <Text style={{ color: "#8A94A6", fontSize: "13px", margin: "2px 0 2px" }}>{greeting}</Text>
      <Heading style={{ color: "#ffffff", fontSize: "19px", margin: "0 0 18px", lineHeight: "26px" }}>
        {isOld ? "Cambiamos el correo de acceso a tu cuenta" : "Este es ahora tu correo de acceso"}
      </Heading>

      {isOld ? (
        <>
          <Text style={{ color: "#c4cad6", fontSize: "14px", lineHeight: "22px", margin: "0 0 18px" }}>
            El equipo de E360 cambió el correo con el que entras a E360 Hub. A partir de ahora entras con{" "}
            <strong style={{ color: "#ffffff" }}>{maskedNewEmail}</strong>
            {alsoUsesGoogle
              ? ", y con este correo ya no puedes entrar con contraseña. El botón «Continuar con Google» sigue funcionando con tu cuenta de Google."
              : ", y este correo ya no sirve para iniciar sesión."}{" "}
            Tu contraseña no cambió y tus sesiones abiertas se cerrarán en breve: tendrás que volver a entrar.
          </Text>
          <Text style={{ color: "#c4cad6", fontSize: "14px", lineHeight: "22px", margin: "0 0 22px" }}>
            <strong style={{ color: "#ffffff" }}>¿No pediste este cambio?</strong> Escríbenos de inmediato a{" "}
            <a href={`mailto:${supportEmail}`} style={{ color: "#00E0F0" }}>
              {supportEmail}
            </a>{" "}
            y lo revisamos.
          </Text>
        </>
      ) : (
        <>
          <Text style={{ color: "#c4cad6", fontSize: "14px", lineHeight: "22px", margin: "0 0 18px" }}>
            El equipo de E360 actualizó tu cuenta: ahora entras a E360 Hub con{" "}
            <strong style={{ color: "#ffffff" }}>{newEmail}</strong>. Usa tu contraseña de siempre. Si no la recuerdas, en la
            pantalla de acceso pulsa «¿Olvidaste tu contraseña?» y te llegará un enlace a este correo.
          </Text>
          {alsoUsesGoogle && (
            <Text style={{ color: "#c4cad6", fontSize: "13px", lineHeight: "20px", margin: "0 0 18px" }}>
              Tu acceso con el botón «Continuar con Google» no cambió: sigue siendo tu cuenta de Google de siempre.
            </Text>
          )}
          <Section style={{ margin: "0 0 22px" }}>
            <Button
              href={loginUrl}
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
              Ir a E360 Hub
            </Button>
          </Section>
          <Text style={{ color: "#8A94A6", fontSize: "12px", lineHeight: "18px", margin: "0 0 4px" }}>
            ¿No esperabas este cambio? Escríbenos a{" "}
            <a href={`mailto:${supportEmail}`} style={{ color: "#00E0F0" }}>
              {supportEmail}
            </a>
            .
          </Text>
        </>
      )}
    </EmailLayout>
  );
}
