// Plantillas rápidas del Redactor de Correos (Reparación de Crédito).
// Son texto plano: NO usan IA. El correo final ya imprime "Hola {nombre}," por
// su cuenta, así que ningún cuerpo empieza con saludo.
//
// Variables: {{broker}}, {{cliente}}, {{ronda}}. Si falta el dato se usa una
// frase neutra para que el texto siga leyéndose bien.
import type { OutboundRecipientType } from "@/lib/credit-repair/email-types";
import { CREDIT_REPAIR_FEE_BUTTON_LABEL, CREDIT_REPAIR_PAYMENT_LINK } from "@/lib/credit-repair/fee";

export interface TemplateVars {
  broker?: string | null;
  cliente?: string | null;
  ronda?: string | number | null;
}

export interface EmailTemplate {
  key: string;
  label: string;
  description: string;
  subject: string;
  /** Redactada para el broker (o cualquier tercero): habla del cliente en tercera persona. */
  body: string;
  /** Redactada para el propio cliente (cliente directo / el broker es su propio cliente): segunda persona. */
  bodyDirect: string;
  ctaLabel?: string | null;
  /** Enlace del botón (https). Solo las plantillas que ya traen su enlace correcto (p. ej. el pago del fee). */
  ctaUrl?: string | null;
}

const FALLBACKS = {
  broker: "tu equipo",
  cliente: "el cliente",
  ronda: "actual",
} as const;

export function applyTemplateVars(text: string, vars: TemplateVars): string {
  const value = (v: string | number | null | undefined, fallback: string) => {
    const s = v === null || v === undefined ? "" : String(v).trim();
    return s || fallback;
  };
  const clientName = value(vars.cliente, "");
  return text
    .replace(/\{\{\s*broker\s*\}\}/gi, value(vars.broker, FALLBACKS.broker))
    // Sin nombre, "de {{cliente}}" pasa a "del cliente" (y no "de el cliente").
    .replace(/\bde\s+\{\{\s*cliente\s*\}\}/gi, (match) => (clientName ? match.replace(/\{\{\s*cliente\s*\}\}/i, clientName) : "del cliente"))
    .replace(/\{\{\s*cliente\s*\}\}/gi, clientName || FALLBACKS.cliente)
    .replace(/\{\{\s*ronda\s*\}\}/gi, value(vars.ronda, FALLBACKS.ronda));
}

export const EMAIL_TEMPLATES: EmailTemplate[] = [
  {
    key: "round_followup",
    label: "Seguimiento de ronda",
    description: "Cómo va la ronda y qué sigue.",
    subject: "Seguimiento de la ronda {{ronda}} de {{cliente}}",
    body: `Te escribo para darte un breve seguimiento de la ronda {{ronda}} de {{cliente}}.

Seguimos trabajando en las disputas y te iré avisando de cualquier movimiento relevante. Si hay algo que {{cliente}} deba hacer de su lado (por ejemplo, mantener sus cuentas al día o evitar nuevas consultas de crédito), por favor recuérdaselo para no frenar el avance.

Si tienes dudas o quieres que revisemos algo en particular, responde a este correo y lo vemos.`,
    bodyDirect: `Te escribo para darte un breve seguimiento de tu ronda {{ronda}}.

Seguimos trabajando en tus disputas y te iré avisando de cualquier movimiento relevante. Mientras tanto, te pedimos mantener tus cuentas al día y evitar nuevas consultas de crédito para no frenar el avance.

Si tienes dudas o quieres que revisemos algo en particular, responde a este correo y lo vemos.`,
  },
  {
    key: "documents_requested",
    label: "Documentos solicitados",
    description: "Pedir reporte actualizado y documentos del cliente.",
    subject: "Documentos pendientes de {{cliente}} — ronda {{ronda}}",
    body: `Para poder avanzar con la ronda {{ronda}} de {{cliente}} necesitamos los siguientes documentos:

1. El reporte de crédito actualizado (PDF completo, todas las páginas).
2. El documento del sistema de Credit Repair Cloud con el estado actual de las disputas.

Puedes responder a este correo con los archivos, o enviármelos por el medio que te resulte más cómodo. En cuanto los recibamos, continuamos con la siguiente ronda.`,
    bodyDirect: `Para poder avanzar con tu ronda {{ronda}} necesitamos los siguientes documentos:

1. Tu reporte de crédito actualizado (PDF completo, todas las páginas).
2. El documento de Credit Repair Cloud con el estado actual de tus disputas.

Puedes responder a este correo con los archivos. En cuanto los recibamos, continuamos con la siguiente ronda.`,
  },
  {
    key: "round_fee_reminder",
    label: "Recordatorio del fee de la ronda ($10)",
    description: "Recordar el fee de $10 de la ronda.",
    subject: "Recordatorio: fee de la ronda {{ronda}} de {{cliente}}",
    body: `Un recordatorio amistoso: para iniciar la ronda {{ronda}} de {{cliente}} falta confirmar el fee de la ronda, que es de $10 USD.

En cuanto se complete, preparamos y enviamos el reporte de la ronda sin demoras. Si ya se realizó el pago, ignora este mensaje o respóndeme con el comprobante para que lo verifiquemos.

Gracias por tu apoyo y por mantener todo al día.`,
    bodyDirect: `Un recordatorio amistoso: para iniciar tu ronda {{ronda}} falta confirmar el fee de la ronda, que es de $10 USD.

En cuanto se complete, preparamos y te enviamos el reporte de la ronda sin demoras. Si ya hiciste el pago, ignora este mensaje o respóndeme con el comprobante para que lo verifiquemos.

Gracias por mantener todo al día.`,
    // Ya trae el botón de pago con el enlace correcto: no hay que buscarlo ni pegarlo.
    ctaLabel: CREDIT_REPAIR_FEE_BUTTON_LABEL,
    ctaUrl: CREDIT_REPAIR_PAYMENT_LINK,
  },
  {
    key: "monitoring_inactive",
    label: "Cuenta de monitoreo inactiva",
    description: "Avisar que el monitoreo de crédito necesita reactivarse.",
    subject: "Acción requerida: reactivar el monitoreo de {{cliente}}",
    body: `Notamos que la cuenta de monitoreo de crédito de {{cliente}} aparece inactiva. Sin el monitoreo activo no podemos ver sus reportes actualizados, y eso detiene el avance de la ronda {{ronda}}.

Por favor pídele que reactive su cuenta de monitoreo (o que la actualice si el método de pago venció) y que nos confirme cuando esté lista. Si necesita ayuda con el proceso, con gusto lo guiamos.`,
    bodyDirect: `Notamos que tu cuenta de monitoreo de crédito aparece inactiva. Sin el monitoreo activo no podemos ver tus reportes actualizados, y eso detiene el avance de tu ronda {{ronda}}.

Por favor reactívala (o actualiza el método de pago si venció) y confírmanos cuando esté lista. Si necesitas ayuda con el proceso, con gusto te guiamos.`,
  },
  {
    key: "program_closing",
    label: "Cierre del programa",
    description: "Cerrar el programa y recomendaciones de mantenimiento.",
    subject: "Cierre del programa de reparación de crédito — {{cliente}}",
    body: `Con la ronda {{ronda}} damos por cerrado el programa de reparación de crédito de {{cliente}}. Fue un gusto trabajar contigo en este proceso.

Para mantener los resultados, te recomendamos que {{cliente}} pague a tiempo, mantenga su utilización de crédito baja y evite abrir cuentas nuevas sin necesidad. Seguiremos disponibles para cualquier duda sobre el cierre o los próximos pasos.

Gracias por tu confianza en Emprende 360.`,
    bodyDirect: `Con la ronda {{ronda}} damos por cerrado tu programa de reparación de crédito. Fue un gusto acompañarte en este proceso.

Para mantener los resultados, te recomendamos pagar a tiempo, mantener tu utilización de crédito baja y evitar abrir cuentas nuevas sin necesidad. Seguiremos disponibles para cualquier duda sobre el cierre o los próximos pasos.

Gracias por tu confianza en Emprende 360.`,
  },
  {
    key: "blank",
    label: "Mensaje en blanco",
    description: "Empezar desde cero.",
    subject: "",
    body: "",
    bodyDirect: "",
  },
];

/** Aplica una plantilla (asunto + cuerpo) con las variables ya reemplazadas. */
export function renderTemplate(
  template: EmailTemplate,
  vars: TemplateVars,
  recipientType: OutboundRecipientType
): { subject: string; bodyText: string; ctaLabel: string | null; ctaUrl: string | null } {
  const direct = recipientType === "client_direct" || recipientType === "self";
  return {
    subject: applyTemplateVars(template.subject, vars),
    bodyText: applyTemplateVars(direct ? template.bodyDirect : template.body, vars),
    ctaLabel: template.ctaLabel ?? null,
    ctaUrl: template.ctaUrl ?? null,
  };
}
