// Conversión de lo que el staff copia de Gemini / ChatGPT / Word / Gmail al formato
// que entiende el Redactor de Correos (Markdown mínimo, ver lib/email/markdown-lite.ts).
//
// Problema que resuelve: al copiar una respuesta de Gemini y pegarla en un cuadro de
// texto plano, el navegador entrega solo el texto — se pierden los saltos de línea, las
// negritas, las listas y los títulos, y todo queda en un único bloque. Aquí se lee el
// HTML del portapapeles (text/html), que SÍ conserva la estructura, y se convierte.
//
// Solo corre en el navegador (usa DOMParser).

const SKIP_TAGS = new Set([
  "SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "BUTTON", "SVG", "IMG", "VIDEO", "AUDIO", "IFRAME",
  "INPUT", "TEXTAREA", "SELECT", "MAT-ICON", "HEAD", "META", "LINK",
]);
// Elementos de interfaz de Gemini que no son parte del mensaje: fichas de fuentes/archivos
// ("THAILU_ESPINA_GALUE_R… +1"), citas, texto solo para lectores de pantalla.
// Se compara por nombre EXACTO de etiqueta/clase (nunca por subcadena): clases genéricas como
// "feedback-form", "fee-source" o "attachments" son contenido real y no se deben descartar.
const SKIP_TAG_RE = /^(?:SOURCE-INLINE-|SOURCES-CAROUSEL|SOURCE-FOOTNOTE|SOURCE-CHIP)/i;
const SKIP_CLASS_TOKENS = new Set([
  "sr-only", "visually-hidden", "cdk-visually-hidden", "source-inline-chip", "source-footnote", "sources-carousel-inline", "sources-carousel",
]);

function shouldSkip(el: Element): boolean {
  if (SKIP_TAGS.has(el.tagName.toUpperCase())) return true;
  if (el.getAttribute("aria-hidden") === "true") return true;
  if (SKIP_TAG_RE.test(el.tagName)) return true;
  const cls = typeof el.className === "string" ? el.className : "";
  return cls.split(/\s+/).some((t) => SKIP_CLASS_TOKENS.has(t.toLowerCase()));
}

const BLOCK_TAGS = new Set([
  "P", "DIV", "SECTION", "ARTICLE", "BLOCKQUOTE", "PRE", "HEADER", "FOOTER", "MAIN", "ASIDE", "FIGURE", "HR", "FORM",
]);

/** ¿El HTML del portapapeles trae estructura real (no solo un <span> suelto)? */
export function looksLikeRichHtml(html: string): boolean {
  return /<(p|div|br|ul|ol|li|h[1-6]|strong|b|em|i|table)[\s>/]/i.test(html);
}

function collapse(text: string): string {
  return text.replace(/[\u00a0\u2007\u202f]/g, " ").replace(/[\u200b\ufeff]/g, "").replace(/\s+/g, " ");
}

/** Marca el cuerpo (ya sin espacios en los bordes) de UNA línea; si no se puede expresar, lo devuelve igual. */
function markBody(body: string, mark: string): string {
  if (mark === "**") {
    let b = body.replace(/\*\*/g, "");
    // negrita + cursiva ("*x*" dentro de negrita) no se puede expresar: se conserva la negrita.
    if (/^\*[^*]+\*$/.test(b)) b = b.slice(1, -1);
    return b.trim() ? `**${b}**` : body;
  }
  // cursiva sobre texto que ya trae marcas: se deja como está
  return body.includes("*") ? body : `*${body}*`;
}

/**
 * Aplica una marca (** o *) a cada línea de `inner` por separado: markdown-lite solo entiende
 * negrita/cursiva dentro de una línea, así que `**párrafo 1\n\npárrafo 2**` se vería con asteriscos.
 */
function wrap(inner: string, mark: string): string {
  return inner
    .split("\n")
    .map((line) => {
      const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(line);
      if (!m || !m[2]) return line;
      return `${m[1]}${markBody(m[2], mark)}${m[3]}`;
    })
    .join("\n");
}

function styleOf(el: Element, prop: string): string {
  const m = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, "i").exec(el.getAttribute("style") || "");
  return m ? m[1].trim().toLowerCase() : "";
}

function weightIsBold(weight: string): boolean {
  if (!weight) return false;
  if (weight === "bold" || weight === "bolder") return true;
  const n = parseInt(weight, 10);
  return Number.isFinite(n) && n >= 600;
}

/** <b>/<strong> reales, o <span style="font-weight:700"> (Google Docs / Word). */
function isBoldEl(el: Element, tag: string): boolean {
  if (tag === "B" || tag === "STRONG") {
    // Google Docs envuelve TODO el contenido en <b id="docs-internal-guid-…" style="font-weight:normal">.
    if ((el.getAttribute("id") || "").toLowerCase().startsWith("docs-internal-guid")) return false;
    const w = styleOf(el, "font-weight");
    return !w || weightIsBold(w);
  }
  return tag === "SPAN" && weightIsBold(styleOf(el, "font-weight"));
}

function isItalicEl(el: Element, tag: string): boolean {
  if (tag === "EM" || tag === "I") return styleOf(el, "font-style") !== "normal";
  return tag === "SPAN" && /^(italic|oblique)/.test(styleOf(el, "font-style"));
}

function walkChildren(el: Node, listDepth: number): string {
  let out = "";
  el.childNodes.forEach((child) => {
    out += walk(child, listDepth);
  });
  return out;
}

/** Items de una lista, incluidas sublistas <ul> colgadas directo de <ul> (Google Docs) y envoltorios. */
function renderListItems(listEl: Element, ordered: boolean, listDepth: number, counter: { n: number }): string {
  let out = "";
  listEl.childNodes.forEach((child) => {
    if (child.nodeType !== 1) return;
    const el = child as Element;
    if (shouldSkip(el)) return;
    const tag = el.tagName.toUpperCase();
    if (tag === "UL" || tag === "OL") {
      // Sublista como hija directa de la lista: cuelga del item anterior, un nivel más adentro.
      out += `${walk(el, listDepth + 1).replace(/^\n+|\n+$/g, "")}\n`;
      return;
    }
    if (tag !== "LI") {
      out += renderListItems(el, ordered, listDepth, counter);
      return;
    }
    let text = "";
    let nested = "";
    el.childNodes.forEach((g) => {
      const isList = g.nodeType === 1 && /^(UL|OL)$/i.test((g as Element).tagName);
      if (isList) nested += `${walk(g, listDepth + 1).replace(/^\n+|\n+$/g, "")}\n`;
      else text += walk(g, listDepth);
    });
    const line = text.replace(/\s+/g, " ").trim();
    const marker = ordered ? `${counter.n}. ` : "- ";
    counter.n += 1;
    if (line) out += `${"  ".repeat(Math.min(listDepth, 3))}${marker}${line}\n`;
    out += nested;
  });
  return out;
}

function directRows(table: Element): Element[] {
  const rows: Element[] = [];
  Array.from(table.children).forEach((c) => {
    const t = c.tagName.toUpperCase();
    if (t === "TR") rows.push(c);
    else if (t === "THEAD" || t === "TBODY" || t === "TFOOT") rows.push(...Array.from(c.children).filter((r) => r.tagName.toUpperCase() === "TR"));
  });
  return rows;
}

function directCells(tr: Element): Element[] {
  return Array.from(tr.children).filter((c) => /^(TD|TH)$/i.test(c.tagName) && !shouldSkip(c));
}

function walk(node: Node, listDepth: number): string {
  if (node.nodeType === 3) return collapse(node.textContent || "");
  if (node.nodeType !== 1) return "";
  const el = node as Element;
  if (shouldSkip(el)) return "";
  const tag = el.tagName.toUpperCase();

  if (/^H[1-6]$/.test(tag)) {
    const level = Math.min(parseInt(tag[1], 10), 3);
    const text = walkChildren(el, listDepth).replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
    return text ? `\n\n${"#".repeat(level)} ${text}\n\n` : "";
  }
  if (tag === "BR") return "\n";
  if (isBoldEl(el, tag) && isItalicEl(el, tag)) {
    return wrap(wrap(walkChildren(el, listDepth), "*"), "**");
  }
  if (isBoldEl(el, tag)) return wrap(walkChildren(el, listDepth), "**");
  if (isItalicEl(el, tag)) return wrap(walkChildren(el, listDepth), "*");

  if (tag === "UL" || tag === "OL") {
    const out = renderListItems(el, tag === "OL", listDepth, { n: parseInt(el.getAttribute("start") || "1", 10) || 1 });
    return `\n${out}\n`;
  }

  if (tag === "A") {
    const text = walkChildren(el, listDepth);
    const href = (el.getAttribute("href") || "").trim();
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
    const plain = m ? m[2] : text;
    if (!plain || !href || plain === href || /\s/.test(href)) return text;
    if (/^https:\/\//i.test(href)) {
      const label = plain.replace(/[[\]]/g, "").replace(/\s*\n\s*/g, " ").trim();
      if (!label) return text;
      // markdown-lite corta el destino en el primer ")": los paréntesis se codifican.
      const safe = href.replace(/\(/g, "%28").replace(/\)/g, "%29");
      return `${m ? m[1] : ""}[${label}](${safe})${m ? m[3] : ""}`;
    }
    // http://, mailto:, tel:… no se pueden enlazar: se conserva el destino a la vista.
    const shown = href.replace(/^(?:mailto|tel):/i, "");
    if (/^(?:https?:\/\/|mailto:|tel:)/i.test(href) && shown && !plain.includes(shown)) return `${text} (${shown})`;
    return text;
  }

  if (tag === "TABLE") {
    const rows = directRows(el).map(directCells).filter((cells) => cells.length > 0);
    // Tabla de maquetación (una sola columna / una sola celda): el contenido son párrafos y listas normales.
    if (rows.every((cells) => cells.length === 1)) {
      const blocks = rows.map((cells) => walkChildren(cells[0], listDepth)).filter((t) => t.trim());
      return blocks.length ? `\n\n${blocks.join("\n\n")}\n\n` : "";
    }
    let out = "";
    rows.forEach((cells) => {
      const texts = cells.map((c) => walkChildren(c, listDepth).replace(/\s+/g, " ").trim());
      if (texts.some(Boolean)) out += `${texts.join(" | ")}\n`;
    });
    return out ? `\n\n${out}\n` : "";
  }

  // Word: <p class="MsoListParagraph…"> con la viñeta como texto ("· Item").
  if (tag === "P" && /MsoListParagraph/i.test(typeof el.className === "string" ? el.className : "")) {
    const text = walkChildren(el, listDepth).replace(/\s+/g, " ").trim().replace(/^[·•o§▪◦]\s+/, "");
    return text ? `\n${/^\d{1,3}[.)]\s/.test(text) ? "" : "- "}${text}` : "";
  }

  const inner = walkChildren(el, listDepth);
  if (BLOCK_TAGS.has(tag)) return `\n\n${inner}\n\n`;
  return inner;
}

function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    // Conserva la sangría inicial (las sublistas dependen de ella) y colapsa solo los espacios internos.
    .map((l) => {
      if (!l.trim()) return "";
      const lead = /^[ \t]*/.exec(l)?.[0].replace(/\t/g, "  ") ?? "";
      return lead + l.slice(/^[ \t]*/.exec(l)?.[0].length ?? 0).replace(/[ \t]+/g, " ").replace(/\s+$/, "");
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** HTML del portapapeles → Markdown mínimo. Devuelve "" si no se pudo. */
export function htmlToMarkdownLite(html: string): string {
  if (typeof DOMParser === "undefined") return "";
  try {
    const doc = new DOMParser().parseFromString(html, "text/html");
    return tidy(walkChildren(doc.body, 0));
  } catch {
    return "";
  }
}

/** ¿La conversión del HTML descartó muchísimo texto frente al texto plano del mismo portapapeles? */
export function conversionLooksLossy(markdown: string, plain: string): boolean {
  const p = plain.replace(/\s+/g, "");
  if (p.length < 80) return false;
  const m = markdown.replace(/[\s*#\-]/g, "");
  return m.length < p.length * 0.4;
}

// Texto que NO se debe partir por dentro: URL, correos, dominios "www." y nombres de archivo / dominio conocidos.
const UNSPLITTABLE_RE =
  /https?:\/\/[^\s<>"]+|www\.[^\s<>"]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|\b[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|edu|gov|pdf|docx?|xlsx?|png|jpe?g|txt|csv|zip|html?)\b/gi;
const ABBREVIATION_BEFORE_DOT_RE = /(?:^|[^A-Za-zÁÉÍÓÚÑáéíóúñ])(?:[A-ZÁÉÍÓÚÑ]|Dra?|Sra?|Srta|Lic|Ing|Mr|Mrs|Ms|Jr|Prof|Atte|Cía)$/;

/**
 * Texto plano → texto con saltos. Si ya trae saltos de línea solo se limpia. Si llegó TODO
 * en una línea larga (lo que pasa al copiar de ciertas páginas), se reconstruyen los cortes
 * donde un signo de puntuación queda pegado a una mayúscula ("…2026).Variaciones" →
 * "…2026).\n\nVariaciones"): en español normal siempre hay un espacio ahí.
 */
export function normalizePlainPaste(raw: string): { text: string; restructured: boolean } {
  const text = raw.replace(/\r\n?/g, "\n").replace(/[   ]/g, " ").replace(/[​﻿]/g, "");
  if (text.includes("\n") || text.length < 160) return { text: tidy(text), restructured: false };

  // Protege URL, correos y nombres de archivo para no cortarlos por dentro.
  const urls: string[] = [];
  const guarded = text.replace(UNSPLITTABLE_RE, (u) => {
    urls.push(u);
    return `\u0000${urls.length - 1}\u0000`;
  });
  const split = guarded.replace(/([.:;)\]])(?=[A-ZÁÉÍÓÚÑ¿¡])/g, (m, p: string, offset: number) => {
    // Abreviaturas ("U.S.A.", "Dr.Pérez"): no son fin de oración.
    if (p === "." && ABBREVIATION_BEFORE_DOT_RE.test(guarded.slice(Math.max(0, offset - 6), offset))) return m;
    return p === "." ? ".\n\n" : `${p}\n`;
  });
  const restored = split.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => urls[Number(i)] ?? "");
  const restructured = restored !== text;
  return { text: tidy(restored), restructured };
}

export interface PastedEmailParts {
  subject?: string;
  /** Nombre del saludo ("Estimado Héctor," → "Héctor"). */
  greetingName?: string;
  /** Cierre + firma pegados al final ("Saludos cordiales, Fernando Elvir…"), sin formato. */
  signature?: string;
  body: string;
}

/** Mismo tope que MAX_SUBJECT_LENGTH del Redactor: nunca se mueve al asunto más de esto (el resto se perdería). */
const MAX_PASTED_SUBJECT = 200;
// El ":" es obligatorio y debe haber valor ("Asunto pendiente con Equifax…" o "Subject to your approval…" NO son asuntos).
const SUBJECT_RE = /^\**\s*(?:asunto|subject)\s*\**\s*:\s*\**\s*(\S.*)$/i;
const SUBJECT_ONLY_RE = /^\**\s*(?:asunto|subject)\s*\**\s*:\s*\**\s*$/i;
const GREETING_RE = /^\**\s*(?:estimad[oa]s?|hola|buen[oa]s\s+(?:d[ií]as|tardes|noches)|querid[oa]s?|saludos)\b([^,:\n]{0,40})[,:]\**\s*$/i;
const CLOSING_RE = /^\**\s*(?:saludos(?:\s+cordiales)?|atentamente|cordialmente|un\s+saludo|con\s+aprecio|muchas\s+gracias|gracias)\s*[,.!]?\**\s*$/i;
const LIST_OR_HEADING_RE = /^(?:[-*•◦○▪‣–]|\d{1,3}[.)])\s+|^#{1,6}\s/;

function stripMarks(s: string): string {
  return s.replace(/\*+/g, "").replace(/\s+/g, " ").trim();
}

/** Una línea de firma real: corta, sin viñetas ni oraciones largas ni "P.D.". */
function isSignatureLine(raw: string): boolean {
  const t = raw.trim();
  const plain = stripMarks(t);
  if (!plain || plain.length >= 60) return false;
  if (LIST_OR_HEADING_RE.test(t)) return false;
  if (/^p\.?\s?d\b/i.test(plain) || /^p\.?\s?s\b/i.test(plain)) return false;
  if (/[.!?]$/.test(plain) && plain.split(/\s+/).length > 4) return false;
  return true;
}

/** Separa del cuerpo el "Asunto:", el saludo y la firma que Gemini suele incluir. */
export function extractEmailParts(markdown: string): PastedEmailParts {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const result: PastedEmailParts = { body: "" };

  const firstIdx = () => lines.findIndex((l) => l.trim() !== "");

  // 1) Asunto ("Asunto: X" o "Asunto:" y el título en la línea siguiente)
  let i = firstIdx();
  if (i !== -1) {
    const first = lines[i].trim();
    const m = SUBJECT_RE.exec(first);
    if (m) {
      const value = stripMarks(m[1]);
      if (value && value.length <= MAX_PASTED_SUBJECT) {
        result.subject = value;
        lines.splice(i, 1);
      }
    } else if (SUBJECT_ONLY_RE.test(first)) {
      const next = lines.findIndex((l, idx) => idx > i && l.trim() !== "");
      const value = next === -1 ? "" : stripMarks(lines[next]);
      if (value && value.length <= MAX_PASTED_SUBJECT && !LIST_OR_HEADING_RE.test(lines[next].trim()) && !GREETING_RE.test(lines[next].trim())) {
        result.subject = value;
        lines.splice(i, next - i + 1);
      }
    }
  }

  // 2) Saludo: solo si trae nombre ("Estimado Héctor," → "Hola Héctor,"); sin nombre se deja tal cual en el cuerpo.
  i = firstIdx();
  if (i !== -1) {
    const m = GREETING_RE.exec(lines[i].trim());
    if (m) {
      const name = stripMarks(m[1]);
      if (name) {
        result.greetingName = name;
        lines.splice(i, 1);
      }
    }
  }

  // 3) Cierre + firma: el último "Saludos cordiales," seguido de 1 a 4 líneas CORTAS (nombre, cargo, empresa…).
  // Sin nada después, o con párrafos/listas/P.D., se deja todo en el cuerpo y se conserva la firma por defecto.
  const nonEmpty: number[] = [];
  lines.forEach((l, idx) => {
    if (l.trim()) nonEmpty.push(idx);
  });
  for (let k = nonEmpty.length - 1; k >= 0 && nonEmpty.length - k <= 5; k--) {
    if (!CLOSING_RE.test(lines[nonEmpty[k]].trim())) continue;
    const afterIdx = nonEmpty.slice(k + 1);
    if (afterIdx.length < 1 || afterIdx.length > 4 || !afterIdx.every((idx) => isSignatureLine(lines[idx]))) continue;
    if (k === 0) continue; // todo el correo sería "firma": no hay cuerpo
    result.signature = [stripMarks(lines[nonEmpty[k]]), ...afterIdx.map((idx) => stripMarks(lines[idx]))].join("\n");
    lines.splice(nonEmpty[k]);
    break;
  }

  result.body = tidy(lines.join("\n"));
  return result;
}

const REMOVED_LINK_RE = /\[(?:suspicious link removed|link removed|enlace(?: sospechoso)? eliminado|link eliminado|url removed)\]/i;
const REMOVED_LINK_RE_G = new RegExp(REMOVED_LINK_RE.source, "gi");

/** Gemini reemplaza los enlaces que considera sospechosos por "[suspicious link removed]". */
export function hasRemovedLinkPlaceholder(text: string): boolean {
  return REMOVED_LINK_RE.test(text);
}

/**
 * Quita solo el marcador (y los espacios que quedan pegados a él). Si la línea queda vacía se
 * elimina, sin tocar el resto del mensaje (no reflowea espacios ni líneas en blanco ajenas).
 */
export function removeLinkPlaceholders(text: string): string {
  const out: string[] = [];
  text.split("\n").forEach((line) => {
    if (!REMOVED_LINK_RE.test(line)) {
      out.push(line);
      return;
    }
    const cleaned = line.replace(REMOVED_LINK_RE_G, "").replace(/[ \t]{2,}/g, " ").replace(/[ \t]+$/, "");
    if (cleaned.trim()) {
      out.push(cleaned);
      return;
    }
    // Línea que solo tenía el marcador: se quita junto con una línea en blanco vecina para no dejar un hueco doble.
    if (out.length > 0 && out[out.length - 1].trim() === "") out.pop();
  });
  return out.join("\n");
}

// ── Barra de formato del Redactor (funciones puras: devuelven el rango a reemplazar) ──

export interface TextEdit {
  from: number;
  to: number;
  text: string;
  selStart: number;
  selEnd: number;
}

function isMarked(body: string, mark: string): boolean {
  if (mark === "**") return body.length > 4 && body.startsWith("**") && body.endsWith("**");
  return body.length > 2 && body[0] === "*" && body[1] !== "*" && body.endsWith("*") && body[body.length - 2] !== "*";
}

const LINE_PREFIX_RE = /^(\s*(?:(?:[-*•◦○▪‣–]|\d{1,3}[.)])\s+|#{1,6}\s+)?)([\s\S]*?)(\s*)$/;

/**
 * Negrita / cursiva sobre la selección: ignora los espacios de los bordes, actúa línea por línea
 * (respetando viñetas y títulos), y si ya estaba marcada, la desmarca.
 */
export function toggleInlineMark(value: string, start: number, end: number, mark: "**" | "*"): TextEdit {
  const n = mark.length;
  let s = start;
  let e = end;
  while (s < e && /\s/.test(value[s])) s++;
  while (e > s && /\s/.test(value[e - 1])) e--;

  if (s === e) {
    const ph = mark === "**" ? "texto en negrita" : "texto en cursiva";
    return { from: end, to: end, text: `${mark}${ph}${mark}`, selStart: end + n, selEnd: end + n + ph.length };
  }

  const inner = value.slice(s, e);
  // Selección DENTRO de las marcas ("**[hola]**"): se quitan.
  if (!inner.includes("\n") && value.slice(s - n, s) === mark && value.slice(e, e + n) === mark && (mark === "**" || (value[s - 2] !== "*" && value[e + 1] !== "*"))) {
    return { from: s - n, to: e + n, text: inner, selStart: s - n, selEnd: s - n + inner.length };
  }

  const parts = inner.split("\n").map((line) => {
    const m = LINE_PREFIX_RE.exec(line);
    return m && m[2] ? { lead: m[1], body: m[2], trail: m[3] } : null;
  });
  const marked = parts.filter((p): p is { lead: string; body: string; trail: string } => !!p);
  const allMarked = marked.length > 0 && marked.every((p) => isMarked(p.body, mark));
  const text = inner
    .split("\n")
    .map((line, i) => {
      const p = parts[i];
      if (!p) return line;
      if (allMarked) return `${p.lead}${p.body.slice(n, -n)}${p.trail}`;
      return isMarked(p.body, mark) ? line : `${p.lead}${markBody(p.body, mark)}${p.trail}`;
    })
    .join("\n");
  return { from: s, to: e, text, selStart: s, selEnd: s + text.length };
}

const LIST_MARK_RE = /^(\s*)(?:[-*•◦○▪‣–]|\d{1,3}[.)])\s+/;
const HEADING_MARK_RE = /^#{1,6}\s+/;

/** Lista ("- ") o título ("## ") sobre las líneas completas que toca la selección; si ya lo tienen, lo quita. */
export function toggleLinePrefix(value: string, start: number, end: number, kind: "list" | "heading"): TextEdit {
  const lineStart = start === 0 ? 0 : value.lastIndexOf("\n", start - 1) + 1;
  // Selección que termina justo después de un salto (triple clic, Shift+↓): no incluye la línea siguiente.
  const effEnd = end > start && value[end - 1] === "\n" ? end - 1 : end;
  const nl = value.indexOf("\n", Math.max(effEnd, lineStart));
  const lineEnd = nl === -1 ? value.length : nl;
  const block = value.slice(lineStart, lineEnd);
  const prefix = kind === "list" ? "- " : "## ";
  const lines = block.split("\n");
  const nonBlank = lines.filter((l) => l.trim());

  let out: string;
  if (nonBlank.length === 0) {
    out = lines.length === 1 ? prefix : block;
  } else if (kind === "list") {
    const allHave = nonBlank.every((l) => LIST_MARK_RE.test(l));
    out = lines.map((l) => (!l.trim() ? l : allHave ? l.replace(LIST_MARK_RE, "$1") : LIST_MARK_RE.test(l) ? l : l.replace(/^(\s*)/, `$1${prefix}`))).join("\n");
  } else {
    const allHave = nonBlank.every((l) => l.startsWith(prefix));
    out = lines.map((l) => (!l.trim() ? l : allHave ? l.slice(prefix.length) : prefix + l.replace(HEADING_MARK_RE, "").trimStart())).join("\n");
  }
  return { from: lineStart, to: lineEnd, text: out, selStart: lineStart, selEnd: lineStart + out.length };
}
