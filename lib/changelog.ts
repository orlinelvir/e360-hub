// Catálogo de "Novedades del Hub" — un popup le muestra a cada persona, al
// iniciar sesión, solo lo que todavía no ha visto (ver
// app/api/changelog/route.ts y WhatsNewModal.tsx). Mismo patrón que
// lib/ai/guides.ts: un archivo de datos simple, editado a mano cada vez que
// se construye algo visible — no hay panel de administración para esto.
//
// Esta primera versión (noviembre 2026) se armó con un barrido completo del
// historial real de octubre-noviembre (git log), no solo de memoria — para
// que el primer rollout le muestre a todos, de una vez, todo lo que se
// perdieron, con fecha real de cuándo se publicó cada cosa. De aquí en
// adelante, agregar una entrada nueva cada vez que se construya algo visible
// debe ser parte normal del trabajo, no una tarea aparte.
//
// REGLAS AL AGREGAR UNA ENTRADA NUEVA:
// - "id" siempre sube en +1 desde la última entrada — nunca se reutiliza ni
//   se reordena uno ya publicado (es lo que determina qué es "nuevo" para
//   cada persona).
// - Nada de jerga técnica en el título ni la descripción — qué puede hacer
//   ahora la persona y en qué pestaña lo encuentra, nunca cómo está hecho.
// - "audience": "broker" (solo brokers), "staff" (solo empleados/admin,
//   nunca se le muestra a un broker), o "all" (ambos).
// - Se deja afuera a propósito lo que es pura corrección interna invisible
//   (nombres de parámetros de una API externa, reglas de seguridad del
//   lado del servidor, limpieza de código) — si la persona no nota ningún
//   cambio real al usar el Hub, no amerita una tarjeta aquí.

export type ChangelogAudience = "broker" | "staff" | "all";

export interface ChangelogEntry {
  id: number;
  date: string; // AAAA-MM-DD, solo para mostrar
  audience: ChangelogAudience;
  icon: string; // nombre de ícono de lucide-react, ver ICON_MAP en WhatsNewModal.tsx
  title: string;
  description: string;
  tabHint?: string; // "Pestaña X", o "Mi Perfil", etc.
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    id: 1,
    date: "2026-10-01",
    audience: "broker",
    icon: "Building2",
    title: "Contacto Directo actualizado",
    description: "El trámite de registro de empresas ya no se maneja aquí — ahora se hace directo con nuestro aliado RL Multisourcing.",
    tabHint: "Soporte VIP → Contacto Directo"
  },
  {
    id: 2,
    date: "2026-10-01",
    audience: "staff",
    icon: "Activity",
    title: "Actividad del equipo, visible",
    description: "Ahora puedes ver el último inicio de sesión y la ubicación aproximada de cada broker.",
    tabHint: "Panel de Admin"
  },
  {
    id: 3,
    date: "2026-10-08",
    audience: "broker",
    icon: "Building2",
    title: "Nuevo contacto para dudas de LLC, EIN e ITIN",
    description: "Línea directa con nuestro aliado RL Multisourcing, disponible de 10am a 6pm.",
    tabHint: "Soporte VIP → Contacto Directo"
  },
  {
    id: 4,
    date: "2026-10-20",
    audience: "broker",
    icon: "HandCoins",
    title: "Nuevo servicio: Negociación de Deudas (AdiosDeudas)",
    description: "Un nuevo producto para ayudar a tus clientes a negociar sus deudas, con su propio formulario y comisión.",
    tabHint: "Inicio / Servicios"
  },
  {
    id: 5,
    date: "2026-10-20",
    audience: "broker",
    icon: "Calculator",
    title: "Calculadora Hipotecaria",
    description: "Estima pagos y elegibilidad en FHA, Convencional, DSCR, Fix & Flip y más, con un directorio de ayuda de enganche por estado.",
    tabHint: "Soporte VIP → Formularios y Recursos"
  },
  {
    id: 6,
    date: "2026-10-20",
    audience: "broker",
    icon: "RefreshCcw",
    title: "Reparación de Crédito se ve distinto en tu tablero",
    description: "En vez de un monto y comisión genéricos, ahora ves tu ronda de seguimiento mensual de $10, que es lo que de verdad aplica a este servicio.",
    tabHint: "Mis Clientes (CRM)"
  },
  {
    id: 7,
    date: "2026-10-20",
    audience: "broker",
    icon: "Edit3",
    title: "Puedes corregir tu propia aplicación",
    description: "Si tu caso sigue pendiente de documentos o en revisión, ya puedes editarlo tú mismo sin pedirle el cambio a soporte.",
    tabHint: "Mis Clientes (CRM)"
  },
  {
    id: 8,
    date: "2026-10-20",
    audience: "staff",
    icon: "ArrowUpDown",
    title: "Master Feed: ordenar y agrupar",
    description: "Ahora puedes ordenar los casos por columna y agruparlos de forma colapsable por Estado, Prioridad o Categoría.",
    tabHint: "Panel de Admin → Master Feed de Casos"
  },
  {
    id: 9,
    date: "2026-10-20",
    audience: "broker",
    icon: "Megaphone",
    title: "Centro de Marketing",
    description: "Textos de anuncios y guiones de venta listos para usar, filtrados por servicio y por red social.",
    tabHint: "Soporte VIP → Formularios y Recursos"
  },
  {
    id: 10,
    date: "2026-10-20",
    audience: "staff",
    icon: "Rows3",
    title: "Encabezados que ya no estorban",
    description: "Se corrigieron los encabezados del Master Feed que a veces se quedaban pegados y tapaban información al desplazarte.",
    tabHint: "Panel de Admin → Master Feed de Casos"
  },
  {
    id: 11,
    date: "2026-10-20",
    audience: "staff",
    icon: "LayoutDashboard",
    title: "Torre de Control rediseñada",
    description: "Nueva pestaña \"Resumen\" con lo más urgente apenas entras, y el menú organizado por categoría en vez de una sola fila de botones.",
    tabHint: "Panel de Admin"
  },
  {
    id: 12,
    date: "2026-10-21",
    audience: "staff",
    icon: "KeyRound",
    title: "Credenciales del cliente, directo en el caso",
    description: "En Reparación de Crédito ya no hay que volver a pedirle la contraseña de su plataforma al cliente — se revela bajo demanda desde el mismo caso.",
    tabHint: "Panel de Admin → Master Feed de Casos"
  },
  {
    id: 13,
    date: "2026-10-21",
    audience: "staff",
    icon: "Mail",
    title: "Aviso por correo de casos nuevos",
    description: "Se puede activar para que soporte reciba un correo cada vez que entra un caso nuevo, de cualquier servicio.",
    tabHint: "Panel de Admin → Equipo & Roles"
  },
  {
    id: 14,
    date: "2026-10-23",
    audience: "broker",
    icon: "Umbrella",
    title: "Seguros con un nuevo aliado: Zein Insurance Services",
    description: "Auto, casa, negocio y compensación laboral se cotizan ahora con ZIS, nuestro nuevo aliado de seguros.",
    tabHint: "Inicio / Servicios → Seguros"
  },
  {
    id: 15,
    date: "2026-10-26",
    audience: "broker",
    icon: "ClipboardCheck",
    title: "Calificador de Clientes",
    description: "Evalúa el perfil de tu cliente contra 10 productos de financiamiento distintos y ve su probabilidad de calificar en cada uno.",
    tabHint: "Soporte VIP → Formularios y Recursos"
  },
  {
    id: 16,
    date: "2026-10-28",
    audience: "staff",
    icon: "BarChart3",
    title: "Métricas más precisas en el Master Feed",
    description: "Los contactos que nunca llegaron a pedir un servicio real ya no se cuentan en los números ni se mezclan con los casos de verdad.",
    tabHint: "Panel de Admin → Master Feed de Casos"
  },
  {
    id: 17,
    date: "2026-10-29",
    audience: "broker",
    icon: "IdCard",
    title: "Tu credencial oficial de broker",
    description: "Ya tienes un número de identificación oficial de E360, único para ti.",
    tabHint: "Mi Perfil"
  },
  {
    id: 18,
    date: "2026-10-29",
    audience: "broker",
    icon: "FileSignature",
    title: "Firma tu contrato directamente desde el Hub",
    description: "Ya no necesitas buscar el contrato en otro lado. Fírmalo ahí mismo, con la garantía de devolución de 90 días explicada en español sencillo.",
    tabHint: "Mi Perfil → Mi Contrato"
  },
  {
    id: 19,
    date: "2026-10-29",
    audience: "broker",
    icon: "RefreshCcw",
    title: "Reparación de Crédito con estados propios",
    description: "Activo, Pausado, Cancelado o Declinado, en vez de los estados genéricos de un préstamo que no aplicaban a este servicio.",
    tabHint: "Mis Clientes (CRM)"
  },
  {
    id: 20,
    date: "2026-11-01",
    audience: "broker",
    icon: "Landmark",
    title: "Software de Taxes E360",
    description: "Nueva sección explicando nuestro producto de preparación de impuestos, para que lo conozcas y se lo puedas ofrecer a tus clientes.",
    tabHint: "Software Taxes"
  },
  {
    id: 21,
    date: "2026-11-01",
    audience: "broker",
    icon: "Landmark",
    title: "Oficina Virtual E360 para Taxes",
    description: "Un espacio nuevo para gestionar tus casos, facturas y comisiones de la temporada de impuestos.",
    tabHint: "Oficina Virtual"
  },
  {
    id: 22,
    date: "2026-11-02",
    audience: "broker",
    icon: "KanbanSquare",
    title: "Tablero visual para tus clientes",
    description: "Ahora puedes ver todos tus casos organizados en columnas por su estado y moverlos simplemente arrastrándolos con el mouse.",
    tabHint: "Mis Clientes (CRM)"
  },
  {
    id: 23,
    date: "2026-11-02",
    audience: "broker",
    icon: "ListChecks",
    title: "Tareas y documentos por cliente",
    description: "Cada cliente ahora tiene su propio espacio para anotar tareas pendientes y guardar los documentos que te ha compartido.",
    tabHint: "Mis Clientes (CRM) → abre un cliente"
  },
  {
    id: 24,
    date: "2026-11-02",
    audience: "broker",
    icon: "MessageCircle",
    title: "Mensajes de WhatsApp listos para enviar",
    description: "Textos ya redactados para avisarle a tu cliente sobre su caso — solo los copias y los pegas en WhatsApp.",
    tabHint: "Mis Clientes (CRM) → abre un cliente"
  },
  {
    id: 25,
    date: "2026-11-03",
    audience: "broker",
    icon: "Landmark",
    title: "La Oficina Virtual de Taxes ya guarda todo de verdad",
    description: "Tus casos, facturas y comisiones de impuestos ahora se quedan guardados permanentemente — ya no desaparecen al recargar la página.",
    tabHint: "Oficina Virtual"
  },
  {
    id: 26,
    date: "2026-11-04",
    audience: "broker",
    icon: "ScanSearch",
    title: "Revisor de Reporte de Crédito con Inteligencia Artificial",
    description: "Sube el reporte de crédito de tu cliente (una foto, un PDF o el texto) y en minutos obtienes qué le está afectando el puntaje y un plan claro para mejorarlo — listo para explicárselo.",
    tabHint: "Revisor de Crédito"
  },
  {
    id: 27,
    date: "2026-11-05",
    audience: "broker",
    icon: "BookOpen",
    title: "Todas las guías oficiales, descargables en un solo lugar",
    description: "Las guías de cada servicio (MCA, SBA, Reparación de Crédito, Onboarding, Servicios Adicionales y más) ya se pueden descargar directamente, sin tener que pedirlas.",
    tabHint: "Recursos → Biblioteca de Guías"
  },
  {
    id: 28,
    date: "2026-11-05",
    audience: "broker",
    icon: "Award",
    title: "Examen de Conocimiento del CRM",
    description: "Un examen corto para repasar lo que aprendiste en tu capacitación del CRM — a tu propio ritmo, las veces que quieras.",
    tabHint: "Recursos"
  },
  {
    id: 29,
    date: "2026-11-05",
    audience: "staff",
    icon: "ShieldCheck",
    title: "Guía de Inducción descargable para el equipo",
    description: "El guion de la llamada de onboarding con el cliente, con lo que hay que decir en cada paso, ahora se descarga con un clic.",
    tabHint: "Panel de Admin (botón arriba)"
  },
  {
    id: 30,
    date: "2026-11-05",
    audience: "staff",
    icon: "Trash2",
    title: "Eliminar admisiones duplicadas",
    description: "Si un cliente quedó registrado por error más de una vez, ya se puede borrar el duplicado directamente, sin pedir ayuda técnica.",
    tabHint: "Panel de Admin → Master Feed de Casos"
  },
  {
    id: 31,
    date: "2026-11-05",
    audience: "staff",
    icon: "UserCheck",
    title: "Estado del examen y del contrato, de un vistazo",
    description: "En la ficha de cada broker ahora se ve de inmediato si aprobó su examen del CRM y si ya firmó su contrato — útil para revisar solicitudes de reembolso.",
    tabHint: "Panel de Admin → Brokers"
  },
  {
    id: 32,
    date: "2026-11-08",
    audience: "broker",
    icon: "Users",
    title: "Módulo de Clientes en Oficina Virtual",
    description: "Lleva un registro de los clientes de tus servicios de impuestos, separado de tus clientes de financiamiento y seguros.",
    tabHint: "Oficina Virtual → Clientes"
  },
  {
    id: 33,
    date: "2026-11-08",
    audience: "broker",
    icon: "KanbanSquare",
    title: "Workflow de impuestos con tablero de leads",
    description: "Organiza tus prospectos de temporada de taxes en un tablero que puedes mover con el mouse, con tus propias etapas.",
    tabHint: "Oficina Virtual → Workflow"
  },
  {
    id: 34,
    date: "2026-11-08",
    audience: "broker",
    icon: "ListChecks",
    title: "Tareas dentro de Oficina Virtual",
    description: "Anota pendientes de tu temporada de impuestos y márcalos como completados, igual que ya puedes hacerlo con tus otros clientes.",
    tabHint: "Oficina Virtual → Tasks"
  },
  {
    id: 35,
    date: "2026-11-08",
    audience: "broker",
    icon: "CalendarClock",
    title: "Citas y calendario en Oficina Virtual",
    description: "Agenda y consulta tus citas de impuestos en lista, por día o en un calendario del mes completo.",
    tabHint: "Oficina Virtual → Appointments"
  },
  {
    id: 36,
    date: "2026-11-08",
    audience: "broker",
    icon: "FileSignature",
    title: "Formularios con link para tu cliente",
    description: "Arma un formulario de intake de impuestos y mándale a tu cliente un link para que lo llene él mismo, sin necesitar cuenta ni contraseña.",
    tabHint: "Oficina Virtual → Forms & Contracts"
  },
  {
    id: 37,
    date: "2026-11-08",
    audience: "broker",
    icon: "Zap",
    title: "Automatizaciones y recordatorios",
    description: "Configura avisos automáticos para fechas límite próximas, facturas vencidas o tareas atrasadas de tus casos de impuestos.",
    tabHint: "Oficina Virtual → Automations"
  },
  {
    id: 38,
    date: "2026-11-08",
    audience: "broker",
    icon: "LayoutDashboard",
    title: "Dashboard de Oficina Virtual con filtro de fechas real",
    description: "Los números principales ahora sí cambian según el rango de fechas que elijas, incluyendo un rango personalizado.",
    tabHint: "Oficina Virtual → Dashboard"
  },
  {
    id: 39,
    date: "2026-11-08",
    audience: "broker",
    icon: "Receipt",
    title: "Facturación de impuestos más completa",
    description: "Marca tus facturas como borrador, enviada, pagada o vencida, y cambia la fecha de vencimiento cuando haga falta.",
    tabHint: "Oficina Virtual → Facturación"
  },
  {
    id: 40,
    date: "2026-11-08",
    audience: "broker",
    icon: "Percent",
    title: "Reporte de comisiones de impuestos exportable",
    description: "Filtra tus comisiones por preparador o por fecha y descarga el reporte en PDF o Excel.",
    tabHint: "Oficina Virtual → Comisiones"
  },
  {
    id: 41,
    date: "2026-11-09",
    audience: "broker",
    icon: "ScanSearch",
    title: "El Revisor de Reporte de Crédito ya no falla",
    description: "Se corrigió un problema que hacía fallar el análisis en reportes grandes — ahora reintenta con otro modelo de IA automáticamente en vez de rendirse.",
    tabHint: "Revisor de Crédito"
  },
  {
    id: 42,
    date: "2026-11-09",
    audience: "broker",
    icon: "ScanSearch",
    title: "Puntajes exactos en el Revisor de Crédito",
    description: "La barra de cada buró (Equifax, Experian, TransUnion) ahora siempre muestra el número exacto del puntaje, en vez de quedarse en blanco.",
    tabHint: "Revisor de Crédito"
  },
  {
    id: 43,
    date: "2026-11-10",
    audience: "all",
    icon: "Rows3",
    title: "Se corrigió un scroll horizontal que aparecía de más",
    description: "Algunas pantallas mostraban una barra de desplazamiento lateral innecesaria. Ya no debería aparecer en ninguna página.",
    tabHint: "Todo el sitio"
  },
  {
    id: 44,
    date: "2026-11-10",
    audience: "broker",
    icon: "Building2",
    title: "Nuevo: formulario de Business Credit Program",
    description: "Mándale a tu cliente un link para que te dé los datos que necesitas para tramitar su número D-U-N-S y sus vendor accounts — sin límite de clientes.",
    tabHint: "Mis Clientes (CRM)"
  },
  {
    id: 45,
    date: "2026-11-10",
    audience: "broker",
    icon: "Edit3",
    title: "Corrige una captura del Business Credit Program sin reenviarla",
    description: "Si tu cliente anotó mal un dato, ya lo puedes corregir tú mismo desde la lista de capturas recibidas.",
    tabHint: "Mis Clientes (CRM) → Business Credit Program"
  },
  {
    id: 46,
    date: "2026-11-10",
    audience: "broker",
    icon: "ImageIcon",
    title: "Tu logo en el formulario de Business Credit Program",
    description: "Sube tu logo desde tu perfil y tus clientes lo verán a ellos en vez del logo de Emprende 360 al llenar ese formulario.",
    tabHint: "Mi Perfil"
  },
  {
    id: 47,
    date: "2026-11-10",
    audience: "broker",
    icon: "Sparkles",
    title: "Mis Clientes, más despejado",
    description: "Se reorganizaron los botones de la parte de arriba para que no se amontonen entre sí.",
    tabHint: "Mis Clientes (CRM)"
  },
  {
    id: 48,
    date: "2026-11-10",
    audience: "broker",
    icon: "Landmark",
    title: "Nuevo: Precalificador SBA",
    description: "Evalúa a detalle qué programa SBA le queda a tu cliente (Microcrédito, 7(a), Express, CAPLines, 504), con pago mensual estimado y la lista de documentos que vas a necesitarle pedir.",
    tabHint: "Soporte VIP → Formularios y Recursos"
  },
  {
    id: 49,
    date: "2026-11-13",
    audience: "broker",
    icon: "ShieldCheck",
    title: "Nueva guía: Información de Licencia E360",
    description: "Documento oficial de licencia y cumplimiento de la empresa, ahora disponible para ver o descargar — también llega como paso nuevo en el correo de bienvenida.",
    tabHint: "Soporte VIP → Biblioteca de Guías"
  },
  {
    id: 50,
    date: "2026-11-13",
    audience: "broker",
    icon: "LayoutDashboard",
    title: "Nuevo menú lateral en el Hub",
    description: "La navegación de arriba ahora vive en un menú vertical a la izquierda, más fácil de usar — en celular sigue igual, abajo de la pantalla.",
    tabHint: "Todo el Hub"
  },
  {
    id: 51,
    date: "2026-11-14",
    audience: "staff",
    icon: "FileSpreadsheet",
    title: "La barra de filtros ya no se pierde al hacer scroll",
    description: "En Master Feed de Casos, la barra de búsqueda y filtros se queda fija arriba al bajar por la lista — ya no hay que regresar al inicio para volver a filtrar.",
    tabHint: "Torre de Control → Master Feed de Casos"
  },
  {
    id: 52,
    date: "2026-11-14",
    audience: "all",
    icon: "LayoutDashboard",
    title: "Menú lateral: colapsar y secciones separadas",
    description: "Ahora puedes colapsar el menú de la izquierda a solo íconos con el botón de la flecha, y las secciones quedan separadas entre \"Mi Negocio\" y \"Equipo E360\".",
    tabHint: "Todo el Hub"
  },
  {
    id: 53,
    date: "2026-11-14",
    audience: "all",
    icon: "RefreshCcw",
    title: "Se corrigió el deslizamiento lateral que descuadraba la pantalla",
    description: "Ya no se puede arrastrar toda la pantalla hacia la derecha con el touchpad o el mouse — el menú lateral se queda fijo sin importar qué tan ancha sea la tabla que estés viendo.",
    tabHint: "Todo el Hub"
  },
  {
    id: 54,
    date: "2026-11-22",
    audience: "staff",
    icon: "Archive",
    title: "Archivar casos duplicados y filtro de Activos por defecto",
    description: "Master Feed de Casos ahora abre mostrando solo los casos activos (ya no se mezclan con aprobados/declinados). Se agregó un botón para archivar casos (reversible, no borra nada) y una nueva vista \"🔍 Duplicados\" que agrupa automáticamente casos con el mismo correo o teléfono, y señala por separado los que tienen nombres muy parecidos para que los revises.",
    tabHint: "Torre de Control → Master Feed de Casos"
  },
  {
    id: 55,
    date: "2026-11-22",
    audience: "all",
    icon: "Bot",
    title: "Asistente IA ahora flotante en todo el Hub, con sonido de aviso",
    description: "Ya no hace falta entrar a Soporte VIP para preguntarle al Asistente IA — ahora hay una burbuja flotante disponible en cualquier pantalla del Hub, con escalación a un agente humano eligiendo la categoría exacta de ayuda. Además, cuando entra un ticket nuevo (para staff) o te responden uno (para brokers), ahora suena un aviso corto — antes solo aparecía en la campana de notificaciones sin que nadie se diera cuenta.",
    tabHint: "Todo el Hub"
  },
  {
    id: 56,
    date: "2026-11-25",
    audience: "broker",
    icon: "Landmark",
    title: "Financiamiento: un solo botón para someter, y ahora ves el progreso real",
    description: "Al admitir un cliente de Financiamiento o Real Estate ya no hay dos botones distintos — solo \"Admitir Cliente\", que siempre deja tu caso registrado en \"Mis Clientes\" (antes el link externo no dejaba ningún registro). Además, mientras tu caso está en revisión, ahora puedes ver una etiqueta de progreso (ej. \"Enviado a Revisión del Prestamista\") en vez de solo \"En Revisión\" sin más detalle.",
    tabHint: "Mis Clientes (CRM)"
  },
  {
    id: 57,
    date: "2026-11-25",
    audience: "staff",
    icon: "HandCoins",
    title: "Financiamiento: etapa de prestamista + comisión corregida en Métricas",
    description: "El Master Feed de Casos de Financiamiento/Real Estate ahora tiene un campo para marcar la etapa visible al broker (enviado a prestamista, documentos solicitados, aprobación condicional) y un campo interno de prestamista/fondeador (nunca visible para el broker, carga bajo demanda). También se corrigió Métricas: Reparación de Crédito ya no aparece con una comisión inventada de $250 (no maneja comisión en el Hub).",
    tabHint: "Torre de Control → Master Feed de Casos / Métricas"
  },
  {
    id: 58,
    date: "2026-11-30",
    audience: "broker",
    icon: "ScrollText",
    title: "Nuevo: Generador de Guiones",
    description: "Llena los datos que ya te dio tu cliente (servicio, ciudad, monto, crédito, etc.) y genera un guion de llamada completo adaptado a su caso — o genera un paquete de marketing completo (ganchos, flyer, video, VSL, página de funnel y seguimiento de CRM) para el servicio y cliente ideal que elijas. Todo listo para copiar con un clic.",
    tabHint: "Guiones de Venta"
  },
  {
    id: 59,
    date: "2026-12-01",
    audience: "broker",
    icon: "CreditCard",
    title: "Reparación de Crédito: ya puedes subir tu comprobante de pago en cualquier ronda",
    description: "Antes solo se podía adjuntar el comprobante del fee de $10 al admitir al cliente — ahora, mientras una ronda de seguimiento mensual siga pendiente, puedes subir el comprobante directo desde la tarjeta del cliente en Mis Clientes. También verás un aviso si la cuenta de monitoreo de tu cliente (SmartCredit, IdentityIQ, etc.) quedó marcada como inactiva.",
    tabHint: "Mis Clientes (CRM)"
  },
  {
    id: 60,
    date: "2026-12-01",
    audience: "staff",
    icon: "ShieldAlert",
    title: "Reparación de Crédito: radar de fees + estado de cuenta de monitoreo",
    description: "Nueva vista \"💳 Fees\" en el Master Feed de Casos con todas las rondas de $10 pendientes, ordenadas por días de atraso, con el comprobante y una lectura automática de IA (solo visible para staff, nunca decide sola) para confirmar o rechazar más rápido. También se agregó un campo manual de estado de cuenta de monitoreo (con botón para notificar al broker por correo) y un indicador de si el caso se sincronizó bien con Credit Repair Cloud. Además, ahora salen correos reales (no solo la notificación in-app) cuando una ronda está lista y recordatorios escalonados a los 7/14/21 días si sigue sin pagarse.",
    tabHint: "Torre de Control → Master Feed de Casos → 💳 Fees"
  },
  {
    id: 61,
    date: "2026-12-01",
    audience: "broker",
    icon: "ScrollText",
    title: "Recursos: una sola tarjeta para el Generador de Guiones",
    description: "Las tarjetas de \"Plantillas de Redes Sociales\" y \"Scripts de Venta\" (contenido fijo, sin personalizar) se reemplazaron por un acceso directo al Generador de Guiones, que genera el guion o el paquete de marketing con los datos reales de tu cliente.",
    tabHint: "Recursos"
  },
  {
    id: 62,
    date: "2026-12-01",
    audience: "broker",
    icon: "Users",
    title: "Mis Clientes: ya no se mezclan contactos de tu CRM con leads reales",
    description: "Los contactos importados de tu subcuenta CRM (sin ningún servicio sometido todavía) ya no aparecen con un monto/comisión inventado ni con un estado de solicitud de E360 que nunca existió — ahora se marcan claramente como \"Contacto CRM, sin someter\". \"Leads Activos\", \"Volumen\", \"Comisiones\" y \"Tasa de Conversión\" ahora solo cuentan tus solicitudes reales sometidas a E360.",
    tabHint: "Mis Clientes (CRM)"
  },
  {
    id: 63,
    date: "2026-12-01",
    audience: "staff",
    icon: "Scale",
    title: "Nuevo: Centro de Rondas de Reparación de Crédito",
    description: "Compón y envía el reporte técnico de cada ronda (puntajes, diagnóstico, estrategia legal) directo desde el Hub, con redacción asistida por IA en tu propia voz y adjuntos reales por correo — ya no hace falta Gmail. Funciona también para clientes sin broker o donde el broker es su propio cliente, sin pasar por el Master de Casos. Marca la ronda final y el caso se cierra solo, sin cobrar fee.",
    tabHint: "Centro de Rondas"
  },
  {
    id: 64,
    date: "2026-12-01",
    audience: "staff",
    icon: "Sparkles",
    title: "Centro de Rondas: sube el PDF y deja que la IA extraiga todo",
    description: "Ya no hay que tipear puntajes ni cuentas a mano — sube el/los PDF del reporte de esta ronda y la IA extrae los puntajes de los 3 burós, utilización, charge-offs, colecciones y datos personales desactualizados directo del documento. El borrador también incluye ahora recomendaciones reales para colecciones (pay for delete, plan de pago, o verificar si no se reconoce la cuenta), los números oficiales de los burós para corregir datos personales, y el tipo de carta a generar en Credit Repair Cloud.",
    tabHint: "Centro de Rondas"
  },
  {
    id: 65,
    date: "2026-12-01",
    audience: "staff",
    icon: "ShieldAlert",
    title: "Centro de Rondas: estado de monitoreo y aviso de fee pendiente",
    description: "Cada tarjeta del Centro de Rondas ahora muestra si la cuenta de monitoreo del cliente está inactiva o si el fee anterior sigue sin pagarse, con un botón para marcar el estado y notificar al broker — funciona tanto para casos admitidos como para clientes directos del roster.",
    tabHint: "Centro de Rondas"
  },
  {
    id: 66,
    date: "2026-12-07",
    audience: "broker",
    icon: "FileWarning",
    title: "Admitir Cliente: arreglado el error al adjuntar un PDF o comprobante",
    description: "Algunos brokers no podían completar la admisión de un cliente (Financiamiento, Real Estate o Reparación de Crédito) cuando adjuntaban un PDF o una imagen — ahora el límite de tamaño es más claro (2MB por archivo) y, si el archivo pesa demasiado, se avisa de inmediato con un mensaje claro en vez de un error confuso.",
    tabHint: "Admitir Cliente"
  },
  {
    id: 67,
    date: "2026-12-09",
    audience: "staff",
    icon: "Mail",
    title: "Centro de Rondas: redacta y programa correos con adjuntos, y mira tus clientes por broker",
    description: "Ahora puedes escribir tus propios correos desde el Centro de Rondas (botón \"Nuevo correo\" o \"Correo\" en cada cliente), adjuntar documentos como el reporte de Credit Repair Cloud o el reporte de crédito actualizado, y enviarlos al momento o programarlos para más tarde, al estilo Gmail. La nueva \"Bandeja de salida\" muestra lo programado, enviado y tus borradores, y desde ahí puedes cambiar la hora o cancelar un envío. La vista \"Panorama\" agrupa a todos los clientes por broker o etapa y te avisa qué rondas están por vencer.",
    tabHint: "Centro de Rondas"
  },
  {
    id: 68,
    date: "2026-12-09",
    audience: "staff",
    icon: "Mail",
    title: "Redactor de Correos: pega desde Gemini y se conserva el formato",
    description: "Al pegar un correo escrito por Gemini (o ChatGPT, Word, Gmail) en el Redactor, ahora se respetan los párrafos, negritas, listas y títulos. El asunto, el saludo y la firma que venían dentro del texto pasan solos a su propio campo (adiós al \"Hola Estimado Héctor,,\"), y puedes revertirlo con \"Deshacer\". Si Gemini borró un enlace y dejó \"[suspicious link removed]\", el Redactor te avisa y te deja convertirlo en un botón. Además hay una barra con Negrita, Cursiva, Título y Lista para dar formato directamente.",
    tabHint: "Centro de Rondas"
  },
  {
    id: 69,
    date: "2026-12-09",
    audience: "staff",
    icon: "Mail",
    title: "Redactor de Correos: busca y elige brokers sin escribir sus correos, y nueva vista Brokers",
    description: "En el Redactor, al escribir en Para, Cc o Cco aparecen los brokers que coinciden (por nombre, correo, teléfono o nivel) para elegirlos con un clic. El botón \"Buscar brokers\" abre una lista con búsqueda, orden (A–Z, más clientes de crédito, más recientes, último contacto) y selección múltiple. Si agregas varios brokers en Para o Cc, te avisa que verán los correos de los demás y puedes pasarlos a Cco con un clic. En el Centro de Rondas hay una nueva vista \"Brokers\" con el mismo buscador y orden, que además muestra sus clientes de crédito, rondas atrasadas y cuándo fue el último correo, con botón \"Escribir\" por broker o a varios a la vez.",
    tabHint: "Centro de Rondas"
  },
  {
    id: 70,
    date: "2026-12-10",
    audience: "staff",
    icon: "Mail",
    title: "Redactor de Correos: envío individual a cada broker, con su propio saludo",
    description: "Cuando eliges a varios destinatarios en Para, el Redactor ahora los envía por separado: cada broker recibe su propio correo con \"Hola {su nombre}\" y nadie ve los correos de los demás. Puedes editar el nombre de cada uno antes de enviar, enviarlo ya o programarlo, y llegar hasta 25 destinatarios por envío. Al terminar ves quién recibió el correo y quién falló, y \"Reintentar fallidos\" no duplica los ya enviados. En la Bandeja de salida estos correos llevan la marca \"Envío individual\". Si prefieres un solo correo compartido, apaga el interruptor.",
    tabHint: "Centro de Rondas"
  },
  {
    id: 71,
    date: "2026-12-13",
    audience: "broker",
    icon: "Megaphone",
    title: "Tu material de mercadeo, siempre a la mano",
    description: "El paquete de mercadeo y todo lo que el equipo te entregue en tu sesión (logo, manual de marca, material para redes y tu página web) ahora queda guardado en el Hub. Lo puedes descargar o abrir cuando quieras, y te avisamos en la campanita cada vez que agreguemos algo nuevo. Ya no tienes que buscarlo en el chat ni en tu correo.",
    tabHint: "Recursos → Mi Material de Mercadeo"
  },
  {
    id: 72,
    date: "2026-12-13",
    audience: "staff",
    icon: "ImageIcon",
    title: "Publica el material de mercadeo de cada broker",
    description: "Nueva pestaña para entregar el material de mercadeo en la misma sesión: eliges al broker, subes el archivo (PDF, imágenes, ZIP, video o documento) o pegas un enlace de Drive o Canva, y el broker lo ve de inmediato en su sección de Recursos. Puedes avisarle por la campanita y quitar lo que ya no aplique.",
    tabHint: "Panel de Admin → Material de Mercadeo"
  },
  {
    id: 73,
    date: "2026-12-13",
    audience: "broker",
    icon: "CalendarClock",
    title: "Horario de la clase del domingo corregido",
    description: "La clase en vivo del domingo es por la mañana, de 9:00 AM a 10:00 AM (hora del Este), no por la noche como decía antes. El horario puede variar entre esas dos horas y se avisa desde el sábado en la noche en Avisos de la comunidad del grupo de WhatsApp.",
    tabHint: "Recursos → Capacitación E360"
  },
  {
    id: 74,
    date: "2026-12-13",
    audience: "broker",
    icon: "CalendarClock",
    title: "Clases en vivo: ahora ves el tema de cada día",
    description: "En Recursos ahora aparecen las próximas clases en vivo con su fecha, hora y el tema real de cada una (mercadeo, reparación de crédito, formación de compañías, financiamiento, bienes raíces e impuestos), y las que no habrá clase por feriado. La clase de impuestos del jueves es a las 12:00 PM, no a las 5:00 PM como se mostraba antes.",
    tabHint: "Recursos → Capacitación E360"
  },
  {
    id: 75,
    date: "2026-12-13",
    audience: "staff",
    icon: "CalendarClock",
    title: "Calendario de Clases: carga el documento de cada mes",
    description: "Nueva pestaña para publicar el calendario mensual de clases en vivo. Pegas el texto del documento de JP y el Hub lee cada clase (fecha, hora, tema, semana y los días sin clase), te la muestra para revisar y la publica. También puedes editar, agregar o quitar una clase suelta. Los brokers la ven en Recursos y el público en la página de Live Training.",
    tabHint: "Panel de Admin → Calendario de Clases"
  },
  {
    id: 76,
    date: "2026-12-13",
    audience: "broker",
    icon: "IdCard",
    title: "Tu ID de Broker E360",
    description: "Ahora al entrar te mostramos tu ID de Broker E360, tu identificación única. Úsalo cuando hables con soporte o con tu equipo para que te identifiquemos más rápido. Lo puedes copiar con un toque y siempre lo encuentras en tu perfil.",
    tabHint: "Mi Perfil"
  },
  {
    id: 77,
    date: "2026-12-13",
    audience: "staff",
    icon: "IdCard",
    title: "Asigna el ID de Broker a todos de una vez",
    description: "En el Roster de Brokers aparece un aviso con cuántos brokers con cuenta anterior todavía no tienen ID, y un botón para asignárselo a todos. Se les da del más antiguo al más nuevo. Los nuevos brokers lo reciben al crear su cuenta.",
    tabHint: "Panel de Admin → Roster de Brokers"
  },
  {
    id: 78,
    date: "2026-12-14",
    audience: "staff",
    icon: "Mail",
    title: "Estado real de los correos del Centro de Rondas",
    description: "Los correos programados ya no se quedan en «Programado» después de enviarse: el estado se actualiza solo (enviado, entregado, rebotado) con los avisos de Resend. Si Resend no deja consultar el estado, la Bandeja de salida ahora muestra un aviso con el motivo en vez de quedarse callada.",
    tabHint: "Centro de Rondas → Bandeja de salida"
  },
  {
    id: 79,
    date: "2026-12-15",
    audience: "broker",
    icon: "FileCheck",
    title: "Avisos claros al subir archivos",
    description: "Al admitir un cliente, si subes un archivo que no sirve (por ejemplo una página web .html en vez de un PDF, o una foto en formato HEIC) ahora te lo decimos de inmediato, con el nombre del archivo y qué hacer, en vez de un error genérico al final. El comprobante del pago de $10 acepta captura de pantalla (PNG, JPG, WEBP) o PDF.",
    tabHint: "Mis Clientes → Admitir Cliente"
  },
  {
    id: 80,
    date: "2026-12-15",
    audience: "broker",
    icon: "Bot",
    title: "Conoce a Piero, tu asistente de IA",
    description: "El asistente del botón flotante ahora tiene cara y nombre: Piero. Responde con formato claro (listas y negritas), oculta automáticamente números de SSN o tarjeta si se te escapan, y te recuerda que es una IA que puede equivocarse. Si está saturado, te dirige a Soporte VIP para hablar con una persona.",
    tabHint: "Botón flotante de Piero (abajo a la derecha)"
  },
  {
    id: 81,
    date: "2026-12-16",
    audience: "all",
    icon: "KeyRound",
    title: "Restablecer contraseña, ahora en español y con la marca E360",
    description: "Si olvidas tu contraseña, el correo de recuperación ahora llega con el diseño de E360 Hub y en español (antes era un correo genérico en inglés que a veces caía en spam). El enlace te lleva a una pantalla del Hub para crear tu nueva contraseña. Por seguridad, la pantalla de acceso ya no confirma si un correo tiene cuenta: si existe, el correo te llega en pocos minutos.",
    tabHint: "Pantalla de acceso → ¿Olvidaste tu contraseña?"
  },
  {
    id: 82,
    date: "2026-12-18",
    audience: "staff",
    icon: "ShieldCheck",
    title: "Cambiar el correo de acceso de un broker",
    description: "Ahora puedes cambiar el correo con el que un broker inicia sesión, sin que pierda sus clientes ni su historial. Se le avisa al correo anterior y al nuevo, se cierran sus sesiones abiertas y queda registro de quién lo hizo. No aplica a cuentas que entran solo con Google. Requiere permisos de administrador.",
    tabHint: "Torre de Control → Brokers → Control Avanzado del Cliente → Cambiar correo de acceso"
  },
  {
    id: 83,
    date: "2026-12-21",
    audience: "staff",
    icon: "Users",
    title: "Directorio de brokers: exportar, marcar quién tiene clientes de crédito y evitar duplicados",
    description: "En el Centro de Rondas, la vista Brokers ahora se puede descargar en CSV (respeta la búsqueda y los filtros). Cada broker lleva una marca que tú defines: «tiene clientes (fuera del Hub)», «sin clientes de crédito» o sin definir, y se puede marcar en bloque. Al dar de alta un cliente directo, el broker se elige de la lista real y se avisa si el cliente ya está admitido por un broker o ya está en el roster, para que no reciba las rondas dos veces.",
    tabHint: "Reparación de Crédito → Centro de Rondas → Brokers"
  },
  {
    id: 84,
    date: "2026-12-21",
    audience: "staff",
    icon: "Mail",
    title: "Redactor de Correos: botón de pago del fee en un clic y memoria de saludo y destinatario",
    description: "Al agregar un botón con enlace ahora hay un acceso directo «Botón de pago del fee ($10)» que lo deja listo con el enlace oficial de E360, sin buscarlo ni pegarlo (la plantilla «Recordatorio del fee» ya lo trae puesto). Además, el Redactor recuerda a cada persona a la que ya le escribiste: al volver a agregar su correo en «Para» se rellenan solos el saludo («Hola Héctor») y el tipo de destinatario; en el envío por separado cada dirección recupera su propio nombre. Siempre puedes cambiarlo a mano.",
    tabHint: "Reparación de Crédito → Centro de Rondas → Redactor de Correos"
  }
];

export function getLatestChangelogId(): number {
  return CHANGELOG.reduce((max, e) => Math.max(max, e.id), 0);
}
