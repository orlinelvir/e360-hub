// Formato mínimo para el cuerpo de los correos del Redactor (Centro de Rondas).
// Es un subconjunto deliberadamente pequeño de Markdown — lo que Gemini/ChatGPT
// entregan al copiar una respuesta — convertido a un árbol de datos (NO a HTML):
// la plantilla del correo lo pinta con elementos de React, así que NUNCA se
// inyecta HTML crudo y nada de lo que escriba el staff puede romper el correo.
//
// Soporta:
//   · Títulos:            # Título · ## Subtítulo · ### Sección
//   · Negrita / cursiva:  **negrita** · *cursiva*
//   · Listas:             - item · * item · • item (con sangría de 2 espacios = sublista)
//                         1. item · 2) item (numeradas)
//   · Enlaces:            [texto](https://…) y URLs https:// sueltas
//   · Párrafos con línea en blanco; los saltos simples dentro de un párrafo se respetan.
// Todo lo demás se muestra como texto tal cual.
//
// Sin dependencias de React ni de servidor: lo usan la plantilla (servidor) y,
// si hace falta, la UI (cliente).

export type InlineNode =
  | { type: "text"; text: string }
  | { type: "bold"; children: InlineNode[] }
  | { type: "italic"; children: InlineNode[] }
  | { type: "link"; href: string; children: InlineNode[] }
  | { type: "br" };

export interface ListItemNode {
  children: InlineNode[];
  sublists: ListNode[];
}

export interface ListNode {
  type: "list";
  ordered: boolean;
  start: number;
  items: ListItemNode[];
}

export type BlockNode =
  | { type: "heading"; level: 1 | 2 | 3; children: InlineNode[] }
  | { type: "paragraph"; children: InlineNode[] }
  | ListNode;

const MAX_LINK_LENGTH = 2000;
const MAX_INLINE_LINE_LENGTH = 4000;

export function isSafeHttpsHref(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_LINK_LENGTH || /[\s\u0000-\u001f<>"]/.test(trimmed)) return false;
  try {
    return new URL(trimmed).protocol === "https:";
  } catch {
    return false;
  }
}

// ── Inline ─────────────────────────────────────────────────────────────────

// Regex globales: se busca desde `lastIndex` y se guarda la próxima coincidencia de cada
// patrón (en vez de re-escanear y recortar el texto en cada vuelta), de modo que un patrón
// que no encuentra nada se escanea UNA sola vez por línea.
const INLINE_PATTERNS: { kind: "link" | "bold" | "italic" | "url"; re: RegExp }[] = [
  // La URL admite un nivel de paréntesis balanceados: [w](https://es.wikipedia.org/wiki/A_(b))
  { kind: "link", re: /\[([^\]\n]+)\]\((https:\/\/(?:[^()\s]|\([^()\s]*\))+)\)/g },
  // `(?!\*)` evita que ***x*** deje un asterisco suelto: queda negrita con cursiva dentro.
  { kind: "bold", re: /\*\*(?=\S)([\s\S]+?)(?<=\S)\*\*(?!\*)/g },
  { kind: "italic", re: /(?<![*\w])\*(?=[^\s*])([^*\n]+?)(?<=[^\s*])\*(?![*\w])/g },
  { kind: "url", re: /https:\/\/[^\s<>"]+/g },
];

function pushText(out: InlineNode[], text: string) {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.type === "text") last.text += text;
  else out.push({ type: "text", text });
}

/** Quita puntuación final que no forma parte del enlace: "https://x.com/pago)." → "https://x.com/pago" (conserva ")" balanceado). */
function trimUrlTail(raw: string): string {
  let end = raw.length;
  let open = 0;
  let close = 0;
  for (let i = 0; i < end; i++) {
    const c = raw.charCodeAt(i);
    if (c === 40) open++;
    else if (c === 41) close++;
  }
  while (end > 0) {
    const ch = raw[end - 1];
    if (ch === "." || ch === "," || ch === ";" || ch === ":" || ch === "!" || ch === "?" || ch === "]") end--;
    else if (ch === ")" && close > open) {
      close--;
      end--;
    } else break;
  }
  return raw.slice(0, end);
}

/** Convierte una línea (sin saltos) a nodos inline. Anidación acotada para evitar recursión excesiva. */
export function parseInline(text: string, depth = 0): InlineNode[] {
  // Líneas absurdamente largas (sin saltos) se dejan como texto: evita trabajo cuadrático en el servidor.
  if (text.length > MAX_INLINE_LINE_LENGTH) return [{ type: "text", text }];
  const out: InlineNode[] = [];
  // undefined = hay que (re)buscar · null = ya no hay más coincidencias en este texto.
  const cache: (RegExpExecArray | null | undefined)[] = INLINE_PATTERNS.map(() => undefined);
  let pos = 0;

  while (pos < text.length) {
    let bestIdx = -1;
    let best: RegExpExecArray | null = null;
    for (let i = 0; i < INLINE_PATTERNS.length; i++) {
      let m = cache[i];
      if (m === undefined || (m !== null && m.index < pos)) {
        const re = INLINE_PATTERNS[i].re;
        re.lastIndex = pos;
        m = re.exec(text);
        cache[i] = m;
      }
      if (m && (!best || m.index < best.index)) {
        best = m;
        bestIdx = i;
      }
    }
    if (!best) {
      pushText(out, text.slice(pos));
      break;
    }

    const kind = INLINE_PATTERNS[bestIdx].kind;
    const match = best;
    pushText(out, text.slice(pos, match.index));
    let consumed = match[0].length;

    if (kind === "link") {
      if (isSafeHttpsHref(match[2])) {
        out.push({ type: "link", href: match[2], children: depth < 3 ? parseInline(match[1], depth + 1) : [{ type: "text", text: match[1] }] });
      } else {
        pushText(out, match[0]);
      }
    } else if (kind === "url") {
      const url = trimUrlTail(match[0]);
      consumed = url.length;
      if (isSafeHttpsHref(url)) out.push({ type: "link", href: url, children: [{ type: "text", text: url }] });
      else pushText(out, match[0].slice(0, consumed));
    } else {
      const inner = depth < 3 ? parseInline(match[1], depth + 1) : [{ type: "text", text: match[1] } as InlineNode];
      out.push({ type: kind as "bold" | "italic", children: inner });
    }

    pos = match.index + consumed;
  }

  return out;
}

function withLineBreaks(lines: string[]): InlineNode[] {
  const out: InlineNode[] = [];
  lines.forEach((line, i) => {
    out.push(...parseInline(line));
    if (i < lines.length - 1) out.push({ type: "br" });
  });
  return out;
}

// ── Bloques ────────────────────────────────────────────────────────────────

// Todas estas expresiones son lineales: `\s` y `\S` nunca compiten por los mismos caracteres
// y las líneas llegan ya sin espacios finales (evita backtracking cúbico con rachas de espacios).
const HEADING_RE = /^(#{1,6})\s+(\S.*)$/;
const LIST_RE = /^(\s*)([-*•◦○▪‣–]|\d{1,3}[.)])\s+(\S.*)$/;
const MAX_LIST_DEPTH = 3;

/** Quita "##" de cierre solo si va precedido de espacio ("## Título ##"); "# C#" conserva su "#". */
function stripClosingHashes(text: string): string {
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === 35) end--;
  if (end === text.length || end === 0) return text;
  return /\s/.test(text[end - 1]) ? text.slice(0, end).trimEnd() : text;
}

/** "# 3 cuentas" (texto de siempre con "#" como "número") no es un título; "# 1. Resultados" sí. */
function isHeadingText(hashes: string, text: string): boolean {
  if (hashes.length > 1) return true;
  return !/^\d/.test(text) || /^\d{1,3}[.)]\s/.test(text);
}

export function parseMarkdownLite(source: string): BlockNode[] {
  const lines = source
    .replace(/\r\n?/g, "\n")
    // Saltos "suaves" de Word/Docs (LS, PS, VT, FF, NEL): `.` no los cruza, así que se vuelven saltos normales.
    .replace(/[\u2028\u2029\u000b\u000c\u0085]/g, "\n")
    .replace(/\t/g, "  ")
    .split("\n")
    .map((l) => l.trimEnd());

  // Para cada línea: índice de la próxima línea no vacía (permite listas "sueltas" con líneas en blanco entre items).
  const nextNonBlank: number[] = new Array(lines.length);
  let nb = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    nextNonBlank[i] = nb;
    if (lines[i].length > 0) nb = i;
  }

  const blocks: BlockNode[] = [];
  let paragraph: string[] = [];
  // Pila de listas abiertas (por profundidad) para la lista actual.
  let listStack: { list: ListNode; indent: number }[] = [];
  // Último item de lista y su sangría, para pegarle las líneas de continuación (item que se envuelve).
  let lastItem: ListItemNode | null = null;
  let lastItemIndent = 0;
  let prevWasItem = false;

  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push({ type: "paragraph", children: withLineBreaks(paragraph.map((l) => l.trim())) });
      paragraph = [];
    }
  };
  const flushList = () => {
    listStack = [];
    lastItem = null;
    prevWasItem = false;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (!line.trim()) {
      flushParagraph();
      prevWasItem = false;
      // Una línea en blanco solo cierra la lista si lo que sigue NO es otro item.
      const next = nextNonBlank[i];
      if (next < 0 || !LIST_RE.test(lines[next])) flushList();
      continue;
    }

    const t = line.trim();
    const heading = HEADING_RE.exec(t);
    if (heading) {
      const text = stripClosingHashes(heading[2]);
      if (isHeadingText(heading[1], text)) {
        flushParagraph();
        flushList();
        blocks.push({ type: "heading", level: Math.min(heading[1].length, 3) as 1 | 2 | 3, children: parseInline(text) });
        continue;
      }
    }

    const li = LIST_RE.exec(line);
    if (li) {
      flushParagraph();
      const indent = li[1].length;
      const marker = li[2];
      const ordered = /\d/.test(marker);
      const number = ordered ? parseInt(marker, 10) : 1;
      const item: ListItemNode = { children: parseInline(li[3]), sublists: [] };
      lastItem = item;
      lastItemIndent = indent;
      prevWasItem = true;

      // Cierra niveles más profundos que la sangría actual.
      while (listStack.length > 0 && indent < listStack[listStack.length - 1].indent) listStack.pop();

      const top = listStack[listStack.length - 1];
      if (top && indent === top.indent && top.list.ordered === ordered) {
        top.list.items.push(item);
      } else if (top && indent > top.indent) {
        if (listStack.length < MAX_LIST_DEPTH) {
          // Sublista del último item de la lista superior.
          const parentItem = top.list.items[top.list.items.length - 1];
          const sub: ListNode = { type: "list", ordered, start: number, items: [item] };
          parentItem.sublists.push(sub);
          listStack.push({ list: sub, indent });
        } else {
          // Profundidad máxima: el item se queda en el nivel más hondo permitido.
          top.list.items.push(item);
        }
      } else {
        // Lista nueva al nivel raíz (o cambio de tipo en el mismo nivel).
        if (top && indent === top.indent) listStack.pop();
        const fresh: ListNode = { type: "list", ordered, start: number, items: [item] };
        if (listStack.length === 0) {
          blocks.push(fresh);
        } else {
          const parent = listStack[listStack.length - 1].list;
          parent.items[parent.items.length - 1].sublists.push(fresh);
        }
        listStack.push({ list: fresh, indent });
      }
      continue;
    }

    // Línea sangrada justo después de un item: es la continuación de ese item (texto envuelto).
    if (prevWasItem && lastItem && line.length - line.trimStart().length > lastItemIndent) {
      lastItem.children.push({ type: "br" }, ...parseInline(t));
      continue;
    }

    // Línea normal: si venía una lista, se cierra.
    flushList();
    paragraph.push(line);
  }

  flushParagraph();
  return blocks;
}

/** Texto plano de nodos inline (para el texto de vista previa del correo). */
export function inlineToPlainText(nodes: InlineNode[]): string {
  return nodes
    .map((n) => {
      if (n.type === "text") return n.text;
      if (n.type === "br") return " ";
      return inlineToPlainText(n.children);
    })
    .join("");
}

export function markdownLiteToPlainText(source: string): string {
  const parts: string[] = [];
  const walkList = (list: ListNode) => {
    for (const item of list.items) {
      parts.push(inlineToPlainText(item.children));
      item.sublists.forEach(walkList);
    }
  };
  for (const block of parseMarkdownLite(source)) {
    if (block.type === "list") walkList(block);
    else parts.push(inlineToPlainText(block.children));
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}
