// Fee de $10 por ronda de Reparación de Crédito que los brokers le pagan a E360.
// Sin dependencias de servidor ni de React: lo importan el servidor (intake, cron, rondas)
// y el Redactor de Correos del navegador (botón de pago rápido y plantilla del recordatorio).

/** Enlace de pago de la cuota de $10. Un solo lugar: cambiarlo aquí lo cambia en todo el Hub. */
export const CREDIT_REPAIR_PAYMENT_LINK = "https://link.fastpaydirect.com/payment-link/6acf189f075ea22a20cde58f";

/** Texto del botón de pago (mismo que usa el correo automático de recordatorio del fee). */
export const CREDIT_REPAIR_FEE_BUTTON_LABEL = "Pagar fee de $10";
