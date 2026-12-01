// Datos y lógica del "Generador de Guiones" — portado 1:1 del documento HTML
// que JP compartió ("Guiones E360 para Brokers"), antes una herramienta
// suelta fuera del Hub. Todo el texto de ventas/objeciones/cumplimiento se
// mantiene exactamente igual al original (es contenido legal/de cumplimiento
// revisado por JP) — lo único que cambia es la forma: de funciones que
// escriben directo al DOM a funciones puras que devuelven datos, para que
// ScriptsSection.tsx los renderice con los componentes del Hub.

export type ScriptServiceKey = "credito" | "negocio" | "personal" | "inmob" | "formacion" | "impuestos";

export interface ScriptServiceDef {
  label: string;
  pain: string;
  step: string;
  who: string[];
  hooks: string[];
  bullets: string[];
  docs: string[];
  discovery: string[];
  explanation: string;
  objections: [string, string][];
}

export const SCRIPT_SERVICES: Record<ScriptServiceKey, ScriptServiceDef> = {
  credito: {
    label: "Reparación de crédito",
    pain: "le negaron un préstamo, una tarjeta o una vivienda por su crédito y no sabe por dónde empezar",
    step: "revisar tu reporte de crédito y armar un plan de pasos",
    who: [
      "personas a quienes les negaron un préstamo o una tarjeta",
      "familias que quieren comprar casa y su crédito las frena",
      "dueños de negocio con crédito personal bajo"
    ],
    hooks: [
      "¿Te negaron un préstamo por tu crédito y no sabes por qué?",
      "3 cosas que pueden estar bajando tu puntaje y que casi nadie revisa",
      "Antes de volver a aplicar{c}, revisa esto en tu reporte de crédito.",
      "Si tu meta es comprar casa, empieza por entender tu reporte de crédito.",
      "Puede haber errores en tu reporte de crédito. ¿Ya lo revisaste?",
      "Tu crédito no es una sentencia: es un punto de partida.",
      "Deja de adivinar: entiende qué dice tu reporte de crédito.",
      "Lo que nadie te explica sobre cómo funciona tu puntaje."
    ],
    bullets: ["Revisión de tu reporte de crédito", "Un plan claro de siguientes pasos", "Acompañamiento en español"],
    docs: [
      "Reporte de crédito completo (de las tres agencias, si es posible)",
      "Identificación vigente (solo por el canal seguro)",
      "Cartas de negación o de cobro, si las tiene"
    ],
    discovery: [
      "¿Qué pasó? ¿Te negaron algo recientemente? ¿Qué fue?",
      "¿Qué meta tienes: comprar casa, carro, abrir un negocio, un préstamo?",
      "¿Sabes más o menos cuál es tu puntaje? ¿Has visto tu reporte completo?",
      "¿Tienes cuentas en cobro, atrasos o saldos altos en tarjetas?",
      "¿Para cuándo te gustaría lograr esa meta?"
    ],
    explanation: "Revisamos tu reporte, identificamos qué está afectando tu perfil y armamos un plan de pasos. Los resultados varían según cada caso y no los podemos garantizar.",
    objections: [["¿Me garantizas que me suben el puntaje?", "No, y desconfía de quien te lo garantice. Lo que sí hacemos es revisar tu reporte y trabajar un plan. Los resultados dependen de cada caso."]]
  },
  negocio: {
    label: "Financiamiento de negocio",
    pain: "necesita capital para su negocio y no sabe qué opciones existen ni cómo calificar",
    step: "revisar tu perfil de negocio y ver qué opciones se pueden evaluar",
    who: [
      "dueños de negocios pequeños que necesitan capital",
      "emprendedores con negocio nuevo que quieren crecer",
      "dueños de multiservicios, restaurantes y tiendas"
    ],
    hooks: [
      "¿Tu negocio necesita capital para crecer y no sabes por dónde empezar?",
      "Antes de pedir financiamiento{c}, prepara esto.",
      "3 documentos que los prestamistas suelen pedir a un negocio.",
      "¿Te dijeron que no calificas? Revisemos el perfil de tu negocio.",
      "Capital de trabajo, equipo, inventario: ¿para qué lo necesitas?",
      "Tu negocio puede tener más opciones de las que piensas; depende de tu perfil.",
      "Lo que debes tener listo antes de aplicar a un financiamiento de negocio.",
      "Deja de dar vueltas: te guiamos con el proceso y los documentos."
    ],
    bullets: ["Revisión del perfil de tu negocio", "Te explicamos qué opciones se pueden evaluar", "Te guiamos con los documentos"],
    docs: [
      "Estados de cuenta bancarios del negocio (últimos meses)",
      "Declaraciones de impuestos recientes",
      "Documentos de la empresa (registro, EIN)",
      "Identificación vigente (solo por el canal seguro)"
    ],
    discovery: [
      "¿Qué tipo de negocio tienes y en qué ciudad y estado?",
      "¿Hace cuánto está en operación?",
      "¿Cuánto necesitas y para qué lo usarías?",
      "¿Cuánto factura aproximadamente al mes? (si te sientes cómodo compartiéndolo)",
      "¿Has solicitado financiamiento antes? ¿Qué pasó?",
      "¿Tienes cuenta bancaria del negocio y EIN?"
    ],
    explanation: "Revisamos tu perfil y el de tu negocio para ver qué opciones se pueden evaluar. Cada prestamista decide, y yo te guío con el proceso y los documentos.",
    objections: [["¿Cuál es la tasa?", "Depende del prestamista, del producto y de tu perfil; no te puedo prometer una tasa. Lo que hacemos es revisar tu perfil para ver qué opciones se pueden evaluar."]]
  },
  personal: {
    label: "Préstamo personal",
    pain: "necesita un préstamo personal y no sabe si califica o qué opciones tiene",
    step: "revisar tu perfil y explicarte tus opciones",
    who: [
      "personas con ingresos que necesitan un préstamo personal",
      "personas que quieren consolidar deudas",
      "personas con una emergencia o un gasto importante"
    ],
    hooks: [
      "¿Necesitas un préstamo personal y no sabes por dónde empezar?",
      "Antes de aplicar a un préstamo personal{c}, revisa esto.",
      "¿Te negaron un préstamo personal? Te explicamos qué pudo pasar.",
      "Consolidar deudas: ¿es una opción para ti? Revisemos tu caso.",
      "Lo que revisan los prestamistas antes de decidir sobre un préstamo personal.",
      "No todos los préstamos son iguales: te ayudamos a entender tus opciones.",
      "¿Ingresos variables? Cuéntanos tu caso y revisamos qué se puede evaluar."
    ],
    bullets: ["Revisamos tu perfil", "Te explicamos tus opciones", "Te acompañamos en el proceso"],
    docs: [
      "Comprobantes de ingreso (talones de pago, o estados de cuenta si es independiente)",
      "Identificación vigente (solo por el canal seguro)",
      "Reporte de crédito",
      "Declaración de impuestos reciente, si aplica"
    ],
    discovery: [
      "¿Cuánto necesitas y para qué?",
      "¿Cuál es tu fuente de ingresos? ¿Es fija o variable?",
      "¿Sabes más o menos cómo está tu crédito?",
      "¿Tienes otras deudas o pagos mensuales importantes?",
      "¿Te han negado antes? ¿Qué te dijeron?"
    ],
    explanation: "Revisamos tu perfil y tus ingresos para orientarte a las opciones que más sentido tengan. Cada prestamista decide y no puedo asegurar una aprobación.",
    objections: [["¿Me van a aprobar seguro?", "No te puedo asegurar una aprobación; cada prestamista decide. Lo que sí hago es revisar tu perfil y orientarte a la opción que más sentido tenga."]]
  },
  inmob: {
    label: "Bienes raíces (hipoteca, construcción, fix and flip)",
    pain: "quiere comprar, invertir o remodelar una propiedad y no sabe qué financiamiento le conviene",
    step: "revisar tu perfil y tu proyecto para ver qué financiamiento se puede evaluar",
    who: [
      "compradores de primera vivienda",
      "inversionistas que compran y remodelan (fix and flip)",
      "personas que quieren invertir en bienes raíces"
    ],
    hooks: [
      "¿Quieres comprar casa y no sabes por dónde empezar?",
      "Fix and flip: lo que el prestamista revisa antes de financiar tu proyecto.",
      "Antes de buscar propiedad{c}, prepara tu perfil.",
      "¿Primera casa? Te explicamos el proceso paso a paso.",
      "Compra, remodela y vende: ¿qué financiamiento existe para eso?",
      "3 errores que retrasan una compra de casa.",
      "Invertir en bienes raíces sin entender el financiamiento es adivinar."
    ],
    bullets: ["Revisión de tu perfil", "Opciones: hipoteca, construcción, fix and flip", "Guía paso a paso"],
    docs: [
      "Identificación vigente (solo por el canal seguro)",
      "Comprobantes de ingreso",
      "Declaraciones de impuestos recientes",
      "Estados de cuenta bancarios",
      "Detalles de la propiedad o del proyecto"
    ],
    discovery: [
      "¿La propiedad es para vivir o para inversión?",
      "¿Ya tienes la propiedad identificada? ¿Dónde?",
      "¿Cuál es el precio aproximado y cuánto tienes para el inicial?",
      "¿Cuánto costaría la remodelación y en cuánto tiempo?",
      "¿Has hecho proyectos como este antes?",
      "¿Cómo está tu crédito, más o menos?"
    ],
    explanation: "Revisamos tu perfil y tu proyecto para ver qué tipo de financiamiento se puede evaluar. Los requisitos cambian según el prestamista y el programa.",
    objections: [["¿Puede vivir mi familia ahí?", "En préstamos fix and flip la propiedad es de inversión y normalmente no se permite que viva el prestatario ni su familia. Lo confirmamos con el prestamista antes de cerrar."]]
  },
  formacion: {
    label: "Formación de empresa",
    pain: "quiere abrir o formalizar su negocio y no sabe por dónde empezar",
    step: "orientarte en el registro de tu empresa y los siguientes pasos",
    who: [
      "emprendedores que quieren abrir su LLC",
      "personas con un negocio informal que quieren formalizarse",
      "dueños de negocio que necesitan ordenar su empresa"
    ],
    hooks: [
      "¿Quieres abrir tu negocio y no sabes qué tipo de empresa te conviene?",
      "Antes de registrar tu LLC{c}, ten claro esto.",
      "Negocio informal: ¿cómo dar el paso para formalizarte?",
      "Registrar tu empresa es el primer paso para ordenar tus finanzas.",
      "3 cosas que necesitas después de registrar tu empresa.",
      "Separar tu dinero personal del de tu negocio: por dónde empezar."
    ],
    bullets: ["Te orientamos en el registro de tu empresa", "EIN y próximos pasos", "Acompañamiento en español"],
    docs: [
      "Identificación vigente (solo por el canal seguro)",
      "Nombre(s) deseado(s) para la empresa",
      "Dirección del negocio",
      "Tipo de actividad"
    ],
    discovery: [
      "¿Qué negocio quieres abrir o formalizar?",
      "¿En qué estado y ciudad?",
      "¿Trabajas solo o con socios?",
      "¿Ya tienes un nombre pensado?",
      "¿Qué meta tienes: financiamiento, facturar a empresas, separar tus finanzas?"
    ],
    explanation: "Te orientamos con el registro de tu empresa y los siguientes pasos, como el EIN y la cuenta bancaria del negocio.",
    objections: [["¿Qué tipo de empresa me conviene?", "Depende de tu actividad, del estado y de tu situación. Te orientamos con información general y, para temas legales o fiscales específicos, te recomendamos consultar con un abogado o contador."]]
  },
  impuestos: {
    label: "Preparación de impuestos",
    pain: "quiere declarar sus impuestos correctamente y no sabe qué documentos necesita",
    step: "decirte qué documentos reunir y preparar tu declaración",
    who: [
      "familias y trabajadores que declaran impuestos",
      "trabajadores independientes y contratistas",
      "dueños de negocio"
    ],
    hooks: [
      "¿Ya tienes tus documentos para declarar impuestos?",
      "Antes de la temporada de impuestos{c}, prepara esto.",
      "Independiente o contratista: lo que debes organizar para tus impuestos.",
      "Tus impuestos y tu perfil financiero están conectados.",
      "3 documentos que no puedes olvidar para tu declaración."
    ],
    bullets: ["Preparación con nuestro software de impuestos", "Te decimos qué documentos reunir", "Atención en español"],
    docs: [
      "W-2, 1099 u otros comprobantes de ingreso",
      "ID y SSN o ITIN de cada persona (solo por el canal seguro)",
      "Gastos y deducciones aplicables",
      "Declaración del año anterior"
    ],
    discovery: [
      "¿Eres empleado, independiente o tienes negocio?",
      "¿Tienes dependientes?",
      "¿Declaraste el año pasado? ¿Tienes copia?",
      "¿Tienes otros ingresos?",
      "¿Tienes alguna carta del IRS pendiente?"
    ],
    explanation: "Te decimos qué documentos reunir y preparamos tu declaración con nuestro software de impuestos.",
    objections: [["¿Cuánto me van a devolver?", "No puedo prometer un reembolso; depende de tu información. Lo calculamos al preparar la declaración."]]
  }
};

// Objeciones genéricas, aplican a cualquier servicio — se agregan siempre al
// final de la sección de objeciones, después de las específicas del servicio.
export const COMMON_OBJECTIONS: [string, string][] = [
  ["Lo voy a pensar", "Claro, es una decisión importante. ¿Qué parte te gustaría pensar? Así te ayudo a resolver esa duda ahora. Si prefieres, dejamos una llamada corta agendada para seguir."],
  ["¿Cuánto cuesta?", "Depende del servicio y de tu caso. En la cita te lo explico con detalle para que todo quede claro, sin sorpresas."],
  ["Ya me negaron antes", "Una negación no siempre es el final: revisamos el motivo y evaluamos si hay un camino distinto. No te puedo prometer un resultado, pero sí revisar tu caso."],
  ["No tengo tiempo", "Te entiendo. La cita es corta, y con tus documentos listos avanzamos más rápido. ¿Qué día y hora te queda mejor?"],
  ["¿Es seguro enviar mis documentos?", "Los documentos se envían solo por el enlace seguro que te damos, nunca por mensaje de texto ni por redes sociales."]
];

export type ScriptLineType = "D" | "P" | "N" | "W" | "T";

export interface ScriptLine {
  type: ScriptLineType;
  text: string;
}

export interface ScriptSection {
  title: string;
  lines: ScriptLine[];
}

function D(text: string): ScriptLine { return { type: "D", text }; }
function P(text: string): ScriptLine { return { type: "P", text }; }
function N(text: string): ScriptLine { return { type: "N", text }; }
function W(text: string): ScriptLine { return { type: "W", text }; }
function T(text: string): ScriptLine { return { type: "T", text }; }

const AMOUNT_LABELS: Record<string, string> = {
  "1": "menos de $10,000",
  "2": "entre $10,000 y $50,000",
  "3": "entre $50,000 y $150,000",
  "4": "más de $150,000"
};

export interface CallScriptParams {
  serviceKey: ScriptServiceKey;
  clientName: string;
  brokerName: string;
  city: string;
  businessType: string;
  timeInBusiness: "" | "n" | "a" | "b" | "c" | "d";
  amountSought: "" | "1" | "2" | "3" | "4";
  useOfFunds: string;
  creditRange: "" | "1" | "2" | "3" | "4";
  monthlyIncome: "" | "1" | "2" | "3";
}

export function buildCallScript(p: CallScriptParams): ScriptSection[] {
  const S = SCRIPT_SERVICES[p.serviceKey];
  const nm = p.clientName.trim();
  const br = p.brokerName.trim() || "[tu nombre]";
  const city = p.city.trim();
  const biz = p.businessType.trim();
  const { timeInBusiness: tm, amountSought: am, useOfFunds: use, creditRange: cr, monthlyIncome: inc } = p;
  const k = p.serviceKey;

  const sections: ScriptSection[] = [];

  sections.push({
    title: "1. Apertura (30 segundos)",
    lines: [
      D(`Hola, ¿hablo con ${nm || "[nombre]"}? Habla ${br} de Emprende 360. Te llamo porque pediste información sobre ${S.label.toLowerCase()}. ¿Tienes unos minutos para conversar?`),
      D("Perfecto. Voy a hacerte unas preguntas cortas para entender tu situación y ver cómo te puedo ayudar. Con calma, sin presión."),
      N("Sonríe al hablar, usa el nombre del cliente y habla en las mismas palabras de tu anuncio.")
    ]
  });

  const known: string[] = [];
  if (biz) known.push(`tienes un negocio de ${biz}`);
  if (city) known.push(`estás en ${city}`);
  if (use) known.push(`buscas el dinero para ${use}`);
  if (am) known.push(`necesitas ${AMOUNT_LABELS[am]}`);
  const discoveryLines: ScriptLine[] = [];
  if (known.length) discoveryLines.push(D(`Según lo que me compartiste, ${known.join(", ")}. ¿Lo entendí bien?`));
  S.discovery.forEach((q) => discoveryLines.push(P(q)));
  discoveryLines.push(N("Escucha más de lo que hablas. Anota las palabras exactas del cliente en el CRM."));
  sections.push({ title: "2. Descubrimiento", lines: discoveryLines });

  const a: ScriptLine[] = [];
  if (k === "negocio" || k === "formacion") {
    if (tm === "n") a.push(D("Como todavía no tienes el negocio en operación, lo primero es ordenar la base: registro de la empresa, EIN y cuenta bancaria. Con eso se construye un perfil para evaluar opciones más adelante."));
    if (tm === "a") a.push(D("Como tu negocio es nuevo, vamos a ver qué opciones se pueden evaluar para negocios en etapa inicial. Es posible que primero convenga fortalecer el perfil del negocio."));
    if (tm === "b") a.push(D("Muchos programas revisan cuánto tiempo lleva operando el negocio. Con tus meses de trayectoria vamos a revisar qué se puede evaluar y qué documentos ayudan."));
    if (tm === "c" || tm === "d") a.push(D("Los prestamistas suelen revisar la trayectoria del negocio, y la tuya es un punto a tu favor para la revisión. Vamos a ver tus documentos para evaluar opciones."));
    if (inc === "1") a.push(D("Como las ventas todavía son moderadas, los montos que se puedan evaluar pueden ser más conservadores. Lo vemos con tus estados de cuenta."));
    if (inc === "3") a.push(D("Con ese nivel de ventas hay más productos que se pueden revisar; todo depende de tus estados de cuenta y del prestamista."));
  }
  if (am === "1") a.push(D("Para un monto como el que buscas, normalmente el proceso es más ágil y la documentación es menor."));
  if (am === "2") a.push(D("Para ese monto se suelen pedir estados de cuenta recientes y, según el caso, información de impuestos."));
  if (am === "3" || am === "4") a.push(D("Para un monto de ese tamaño es normal que se pida más documentación: estados de cuenta, impuestos y, según el caso, información del negocio o de la propiedad. Entre más ordenado esté todo, mejor."));
  if (cr === "1" || cr === "2") {
    a.push(D("Con ese rango de crédito algunas opciones pueden ser limitadas. Podemos revisar tu caso y, si conviene, trabajar primero en fortalecer tu perfil. No te puedo garantizar resultados, pero sí te digo con honestidad cuál es el mejor camino."));
    a.push(N("Si el crédito es el obstáculo principal, ofrece la revisión de crédito como primer paso."));
  }
  if (cr === "3") a.push(D("Tu crédito está en un rango medio. Cada prestamista lo evalúa distinto, así que vamos a revisar tus opciones con calma."));
  if (cr === "4") a.push(D("Un buen perfil de crédito es uno de los factores que se revisan, pero cada prestamista decide con todo el conjunto: ingresos, documentos y tipo de producto."));
  if (!cr && k !== "formacion" && k !== "impuestos") a.push(P("Todavía no me dijiste cómo está tu crédito. ¿Sabes más o menos tu puntaje o has visto tu reporte?"));
  if (use === "consolidar deudas") a.push(D("Para consolidar deudas lo importante es que el pago nuevo realmente te ayude. Lo revisamos con tus números antes de decidir."));
  if (use === "remodelar una propiedad" || use === "comprar una propiedad") a.push(D("Cuando es una propiedad, el prestamista revisa tanto tu perfil como el proyecto. Ten a la mano los detalles de la propiedad."));
  a.unshift(D(S.explanation));
  sections.push({ title: "3. Explicación (adaptada al cliente)", lines: a });

  sections.push({
    title: "4. Documentos que necesitamos",
    lines: [
      D("Para avanzar, necesitaría que reúnas lo siguiente:"),
      ...S.docs.map((x) => T("• " + x)),
      W("No pidas número de Seguro Social, claves bancarias ni documentos por teléfono, texto o redes sociales. Solo por el enlace o canal seguro.")
    ]
  });

  const objectionLines: ScriptLine[] = [...S.objections, ...COMMON_OBJECTIONS].map(([q, r]) =>
    T(`Si dice: "${q}"\nResponde: "${r}"`)
  );
  sections.push({ title: "5. Objeciones frecuentes", lines: objectionLines });

  sections.push({
    title: "6. Cierre y siguiente paso",
    lines: [
      D(`Entonces, el siguiente paso es ${S.step}. ¿Qué día y hora te queda mejor para tu cita?`),
      D("Perfecto. Te llegará una confirmación por mensaje y por correo. ¿Me confirmas tu número y tu correo?"),
      D("Para la cita, ten listos los documentos que hablamos. Cualquier cosa me escribes."),
      N("Anota en el CRM: lo que dijo el cliente con sus palabras, el monto, el uso y el día de la cita. Confirma el consentimiento para SMS.")
    ]
  });

  sections.push({
    title: "Cumplimiento",
    lines: [
      W("No prometas aprobación, tasa, monto, ingresos ni aumento de puntaje. Di siempre que cada prestamista decide y que los resultados varían."),
      W("No le digas que Emprende 360 o tú son el prestamista. Somos asesoría y gestión de financiamiento.")
    ]
  });

  return sections;
}

export interface MarketingPackParams {
  serviceKey: ScriptServiceKey;
  brokerName: string;
  idealClient: string;
  city: string;
  painOverride: string;
}

export function buildMarketingPack(p: MarketingPackParams): ScriptSection[] {
  const S = SCRIPT_SERVICES[p.serviceKey];
  const br = p.brokerName.trim() || "[tu nombre o marca]";
  const city = p.city.trim();
  const c = city ? " en " + city : "";
  const who = p.idealClient;
  const pain = p.painOverride.trim() || S.pain;
  const hooks = S.hooks.map((x) => x.replace("{c}", c));

  const sections: ScriptSection[] = [];

  sections.push({
    title: "1. Tu frase de cliente ideal",
    lines: [T(`Ayudo a ${who} que ${pain} a ${S.step}.`), N("Todo lo demás (anuncio, video, página y SMS) debe sonar como esta frase.")]
  });

  sections.push({
    title: "2. Ganchos para anuncios, flyers y videos",
    lines: [...hooks.map((x) => T(x)), N("Prueba 2 o 3 ganchos y quédate con el que más respuestas te dé.")]
  });

  sections.push({
    title: "3. Flyer",
    lines: [
      T("TÍTULO: " + hooks[0]),
      T(`SUBTÍTULO: ${br} te ayuda a ${S.step}${c}.`),
      ...S.bullets.map((b) => T("• " + b)),
      T("BOTÓN / LLAMADO: Agenda tu cita"),
      T("LETRA PEQUEÑA: Los servicios, requisitos y disponibilidad pueden variar. No se garantizan resultados ni aprobaciones.")
    ]
  });

  sections.push({
    title: "4. Video corto (30 a 45 segundos)",
    lines: [
      T("0-3 s (GANCHO): " + hooks[0]),
      T(`3-15 s (PROBLEMA): Mucha gente ${pain}. Y lo más difícil es no saber por dónde empezar.`),
      T("15-25 s (GIRO): La buena noticia es que primero se puede revisar tu perfil y entender tus opciones."),
      T(`25-38 s (QUIÉN SOY): Soy ${br} y ayudo a ${who} a ${S.step}.`),
      T("38-45 s (LLAMADO): Agenda tu cita en el enlace. Los resultados varían según cada caso."),
      N("Graba en vertical, con buena luz y subtítulos. Habla como le hablarías a una persona, no a una cámara.")
    ]
  });

  sections.push({
    title: "5. VSL (video largo, 3 a 5 minutos)",
    lines: [
      T(`1. GANCHO: ${hooks[0]}`),
      T(`2. IDENTIFICACIÓN: "Si eres ${who}, este video es para ti."`),
      T(`3. PROBLEMA: "Mucha gente ${pain}."`),
      T("4. LO QUE PASA NORMALMENTE: errores comunes y por qué da frustración (sin prometer nada)."),
      T(`5. SOLUCIÓN: tu proceso en 3 pasos: (1) conversamos, (2) revisamos tu perfil, (3) te guiamos para ${S.step}.`),
      T(`6. QUIÉN ERES: "Soy ${br}…" Cuenta tu experiencia real. No inventes cifras, premios ni testimonios.`),
      T('7. QUÉ SIGUE: "Agenda tu cita en el botón de abajo."'),
      T('8. CIERRE: repite el llamado y lee el aviso: "Los resultados y aprobaciones no están garantizados."'),
      N("Usa las mismas palabras del anuncio en los primeros 10 segundos del video.")
    ]
  });

  sections.push({
    title: "6. Página del funnel",
    lines: [
      T("TITULAR: " + hooks[0]),
      T(`SUBTITULAR: ${br} te ayuda a ${S.step}${c}.`),
      ...S.bullets.map((b) => T("• " + b)),
      T("BOTÓN: Agenda tu cita"),
      T("FORMULARIO: pide solo lo necesario (nombre, teléfono, correo, tipo de negocio o servicio, monto aproximado) y deja la casilla de consentimiento para SMS y correo."),
      T(`PÁGINA DE GRACIAS: "¡Gracias! Recibimos tu información. En unos minutos te escribimos al teléfono que nos diste para confirmar tu cita. Soy ${br} y voy a estar contigo en el proceso."`),
      W("No pidas Seguro Social, claves ni documentos en el formulario.")
    ]
  });

  sections.push({
    title: "7. Seguimiento en el CRM (misma voz)",
    lines: [
      T(`SMS DE BIENVENIDA: Hola {{contact.first_name}}, soy ${br} de Emprende 360. Recibimos tu solicitud sobre ${S.label.toLowerCase()}. ¿Te puedo llamar hoy para entender tu caso? Responde SÍ. Para no recibir mensajes, responde STOP.`),
      T(`SMS SI NO CONTESTA (día 2): Hola {{contact.first_name}}, soy ${br}. Quería ayudarte a ${S.step}. ¿Te queda mejor en la mañana o en la tarde?`),
      T(`CORREO (asunto): ${hooks[0]}`),
      T(`CORREO (cuerpo): Hola {{contact.first_name}}, gracias por tu interés. Soy ${br} y ayudo a ${who} a ${S.step}. Agenda tu cita aquí: [enlace del calendario]. Los resultados varían según cada caso.`),
      N("Revisa en tu cuenta de StartPoint cómo se escribe la variable del nombre antes de activar el mensaje.")
    ]
  });

  sections.push({
    title: "8. Lista de cohesión (revisa antes de publicar)",
    lines: [
      T("☐ ¿El anuncio, el video, la página y el SMS prometen lo mismo?"),
      T("☐ ¿Usan las mismas palabras del cliente?"),
      T("☐ ¿Habla la misma persona en el video y en la llamada?"),
      T("☐ ¿Ningún texto promete aprobación, tasa, monto, ingreso ni puntaje?"),
      T("☐ ¿Está el aviso de que los resultados no están garantizados?"),
      T("☐ ¿Está la categoría especial de anuncios en Meta (crédito/financiamiento)?"),
      T("☐ ¿El formulario tiene el consentimiento para SMS?")
    ]
  });

  return sections;
}

export function sectionsToPlainText(sections: ScriptSection[]): string {
  return sections.map((s) => s.title.toUpperCase() + "\n" + s.lines.map((l) => l.text).join("\n")).join("\n\n");
}
