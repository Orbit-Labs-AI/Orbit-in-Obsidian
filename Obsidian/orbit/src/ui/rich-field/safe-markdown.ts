import type { App, Component } from "obsidian";
import { beforeCleaning } from "../stand-ins.ts";
import { MarkdownPreviewRenderer, MarkdownRenderer } from "./internals.ts";

export const BLOCKED_TAGS = new Set([
  "SCRIPT",
  "IFRAME",
  "OBJECT",
  "EMBED",
  "APPLET",
  "FRAME",
  "FRAMESET",
  "FORM",
  "STYLE",
  "LINK",
  "META",
  "BASE",
  "NOSCRIPT",
  "TEMPLATE",
  "ANIMATE",
  "SET",
  "FOREIGNOBJECT",
]);

const STRICT_BLOCKED_TAGS = new Set([
  ...BLOCKED_TAGS,
  "SVG",
  "MATH",
  "AUDIO",
  "VIDEO",
  "SOURCE",
  "TRACK",
  "PICTURE",
  "CANVAS",
  "INPUT",
  "BUTTON",
  "TEXTAREA",
  "SELECT",
  "OPTION",
]);

const LINE_BLOCK_TAGS = new Set([
  "ADDRESS",
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "DD",
  "DETAILS",
  "DIALOG",
  "DIV",
  "DL",
  "DT",
  "FIELDSET",
  "FIGCAPTION",
  "FIGURE",
  "FOOTER",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "HEADER",
  "HGROUP",
  "HR",
  "LI",
  "MAIN",
  "NAV",
  "OL",
  "PRE",
  "SECTION",
  "SUMMARY",
  "TABLE",
  "TBODY",
  "TD",
  "TFOOT",
  "TH",
  "THEAD",
  "TR",
  "UL",
]);

const URL_ATTRS = new Set([
  "href",
  "data-href",
  "src",
  "xlink:href",
  "action",
  "formaction",
  "poster",
  "data",
  "background",
]);

const ALLOWED_PROTOCOLS = new Set(["https", "http", "mailto"]);
const SAFE_DATA_IMAGE = /^data:image\/(?:png|jpeg|jpg|gif|webp|bmp);base64,[a-z0-9+/=]+$/i;
const VAULT_MEDIA_SCHEME = /^(?:app|capacitor):/i;
const UNSAFE_CSS =
  /expression\s*\(|javascript:|vbscript:|data:|@import|behavior\s*:|-moz-binding\s*:|url\s*\(|image-set\s*\(|position\s*:\s*fixed/i;
const PLAIN_TEXT_DISALLOWED = /[*_~`[\]!<>#|\\$&^=%]|https?:|mailto:|obsidian:|www\./i;
const PLAIN_LINE_BLOCK_TRIGGER =
  /^ {4,}|\t|^ {0,3}(?:[-+](?:[ \t]|$)|-(?:[ \t]*-){2,}[ \t]*$|\d+[.)](?:[ \t]|$))/m;
const STRICT_REMOVED_ATTRS = new Set([
  "srcdoc",
  "formaction",
  "xlink:href",
  "action",
  "ping",
  "background",
  "poster",
  "srcset",
  "style",
]);
const STRICT_LINK_ATTRS = new Set(["href", "data-href"]);
const TAG_START = /[A-Za-z/!?]/;
const MATH_LT = "\\lt ";
export const SAFE_BREAK = "\u2060";
const TAG_OR_IMAGE = /<(?=[a-z/!?])|!(?=\[)/gi;
const BREAK_IN_LINK = /(?<=!)(?:\u2060|%E2%81%A0)(?=\[|%5B)/gi;
const EMBED = /!\[\[(?:(?!\[\[|\]\]|!\[)[^<\n\r\u2028\u2029])+\]\]/y;
const CONTAINERS =
  /^(?:[ \t>]|(?:[-*+]|\d+[.)])(?=[ \t])|\[[^\]\n]\](?=[ \t])|\[[\^!][^\]\n]*\][:+-]?)*/;
const REFERENCE = /\[((?:\\[^]|[^\[\]\\])+)\]:\s*(?:<([^>\[\]]*)>|([^\s\[\]]+))/g;
const ITEM_OR_HEADING = /^[ \t>]*(?:[-*+]|\d+[.)]|#{1,6})(?:[ \t]|$)/;
const HEADING = /^[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)*#{1,6}(?:[ \t]|$)/;

const NAMED_ENTITIES: Readonly<Record<string, string>> = Object.freeze({
  colon: ":",
  sol: "/",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  tab: "\t",
  newline: "\n",
});

const ITEM_PREFIX =
  /^( {0,3}(?:[-*+]|\d{1,9}[.)])(?: {1,4}(?! )|[ \t]))(?:\[[^\]]\][ \t]+)?/;
const QUOTE = /^ {0,3}> ?/;
const TAB = 4;
const OWN_START =
  /^ {0,3}(?:(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)|#{1,6}(?:[ \t]|$)|`{3}|~{3}|(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$)/;
const OWN_BLOCK = /^ {0,3}(?:>|%%(?!.*%%)|<!--(?!.*-->))/;
const LIST_START = /^([ \t]*)(?:(?:[-*+]|\d+[.)])(?:[ \t]|$)|\[\^[^\]\s]+\]:)/;
const INTERRUPTING_ITEM = /^ {0,3}(?:[-*+]|1[.)])[ \t]/;
const ITEM_INDENT = /^ *(?:[-*+]|\d+[.)])(?: {1,4}(?! )| |$)/;
const INDENTED = /^(?: {4}|\t)/;
const HALF_INDENTED = /^ {1,3}\t/;
const MATH_START = /^ {0,3}\$\$ *[^$]*$/;
const MATH_END = /^[^$]*\$\$ *$/;
const COMMENT_START = /^ {0,3}%%[^%]*$/;
const COMMENT_END = /^[^%]*%%[ \t]*$/;
const DEFINITION = /^[ \t]*\[(?!\^)(?:\\.|[^\]\\])+\]:/;
const TITLE = /^\s*["'((]/;
const OPEN_DEFINITION =
  /^[ \t]*\[(?!\^)(?:\\.|[^\]\\])*(?:\\?$|\]:[ \t]*(?:$|(?:<[^>]*>|\S+)[ \t]+(?:"[^"]*|'[^']*|\([^)]*)$))/;

export interface EscapePolicy {
  readonly math: (text: string) => string;
  readonly tag?: (tag: string) => string;
  readonly blockImage?: (address: string) => boolean;
}

export interface SanitizeOptions {
  readonly extraBlockedTags?: readonly string[];
  readonly policy?: "default" | "strict";
  readonly vaultMedia?: boolean;
}

export interface SafeRenderOptions extends SanitizeOptions {
  readonly plainTextFastPath?: boolean;
}

interface FenceOpen {
  readonly char: string;
  readonly length: number;
  readonly info: string;
}

interface OpenCodeBlock extends FenceOpen {
  readonly kind: "code";
  readonly marker: string;
  readonly scope: readonly (">" | number)[];
  readonly indent: number;
  readonly itemStart: boolean;
}

interface CodeTrackerResult {
  readonly open: OpenCodeBlock;
  readonly fenceOpen: boolean;
  readonly fenceClose: boolean;
}

type LineKind = "text" | "code" | "kept" | "math";

const DEFAULT_ESCAPE_POLICY: EscapePolicy = {
  math: text => text.replaceAll("<", MATH_LT),
};

const indentOf = (text: string): number => (/^[ \t]*/.exec(text)?.[0].length ?? 0);
const leadOf = (line: string): string => (/^ */.exec(line)?.[0] ?? "");
const columnAfter = (column: number, char: string): number =>
  column + (char === "\t" ? TAB - (column % TAB) : 1);
const columnsOf = (text: string): number => Array.from(text).reduce(columnAfter, 0);
const hasText = (line: string): boolean => /[^\s>]/.test(line);
const referenceKey = (label: string): string =>
  label.replace(/\s+/g, " ").trim().toLowerCase().toUpperCase();
const startsTagOrImage = (last: string, next: string): boolean =>
  last === "!" ? next === "[" : last === "<" && TAG_START.test(next);
const keptApart = (text: string): string => text.replace(TAG_OR_IMAGE, found => found + SAFE_BREAK);
const codePoint = (n: number): string =>
  n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";

function parseFenceOpen(line: string): FenceOpen | null {
  const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (!m) return null;
  const marker = m[1]!;
  const info = m[2] ?? "";
  if (marker[0] === "`" && info.includes("`")) return null;
  return { char: marker[0]!, length: marker.length, info };
}

function isFenceClose(line: string, open: FenceOpen | null): boolean {
  if (!open) return false;
  const m = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
  return Boolean(m && m[1]![0] === open.char && m[1]!.length >= open.length);
}

function mathClose(text: string, from = 0, end = text.length): number {
  for (let i = text.indexOf("$$", from); i >= 0 && i < end; i = text.indexOf("$$", i + 1)) {
    let slashes = 0;
    for (let j = i - 1; j >= 0 && text[j] === "\\"; j--) slashes++;
    if (slashes % 2 === 0) return i;
  }
  return -1;
}

const closesMathBlock = (line: string): boolean => mathClose(line) >= 0;

function opensMathBlock(line: string): boolean {
  const opener = /^ {0,3}\$\$/.exec(line);
  return Boolean(opener) && !closesMathBlock(line.slice(opener![0].length));
}

export function codeSpanEnd(text: string, start: number): number {
  let open = start;
  while (open < text.length && text[open] === "`") open++;
  const run = open - start;
  for (let at = text.indexOf("`", open); at >= 0; at = text.indexOf("`", at)) {
    let close = at;
    while (close < text.length && text[close] === "`") close++;
    if (close - at === run) return close;
    at = close;
  }
  return open;
}

function takeColumns(text: string, width: number): { readonly columns: number; readonly rest: string } {
  let at = 0;
  let columns = 0;
  while (columns < width && (text[at] === " " || text[at] === "\t")) {
    columns = columnAfter(columns, text[at++]!);
  }
  return { columns, rest: text.slice(at) };
}

function inContainers(
  line: string,
  scope: readonly (">" | number)[],
): { readonly rest: string; readonly levels: (">" | number)[] } {
  const levels: (">" | number)[] = [];
  let rest = line;
  for (const level of scope) {
    if (level === ">") {
      const quote = QUOTE.exec(rest);
      if (!quote) break;
      rest = rest.slice(quote[0].length);
      levels.push(level);
    } else {
      const inner = takeColumns(rest, level);
      const least = Math.min(level, TAB);
      if (
        inner.columns < least
        && inner.rest
        && !(inner.columns && scope[levels.length + 1] === ">" && inner.rest[0] === ">")
      ) {
        break;
      }
      rest = inner.rest;
      levels.push(rest ? Math.min(level, Math.max(least, inner.columns)) : level);
    }
  }
  return { rest, levels };
}

function leaves(
  inside: { readonly rest: string; readonly levels: readonly (">" | number)[] },
  scope: readonly (">" | number)[],
  above: string,
  open: OpenCodeBlock | null,
): boolean {
  if (inside.levels.length === scope.length) return false;
  return (
    scope.includes(">", inside.levels.length)
    || !hasText(above)
    || !inside.rest.trim()
    || OWN_START.test(inside.rest)
    || (!open && OWN_BLOCK.test(inside.rest))
  );
}

function fenceTracker(): (line: string) => CodeTrackerResult | null {
  let scope: (">" | number)[] = [];
  let open: OpenCodeBlock | null = null;
  let above = "";
  return (line: string): CodeTrackerResult | null => {
    const inside = inContainers(line, scope);
    const left = leaves(inside, scope, above, open);
    above = line;
    if (left) open = null;
    if (left || inside.levels.length === scope.length) scope = inside.levels;
    const outer = scope.length;
    let { rest } = inside;
    if (open) {
      const current = open;
      const fenceClose = isFenceClose(rest, open);
      if (fenceClose) open = null;
      return { open: current, fenceOpen: false, fenceClose };
    }
    for (;;) {
      const quote = QUOTE.exec(rest);
      const marker = quote ?? ITEM_PREFIX.exec(rest);
      if (!marker) break;
      scope.push(quote ? ">" : columnsOf(marker[1]!));
      rest = rest.slice(marker[0].length);
    }
    const code = parseFenceOpen(rest);
    if (!code) return null;
    open = {
      ...code,
      kind: "code",
      marker: code.char.repeat(code.length),
      info: code.info.trim(),
      scope: scope.slice(),
      indent: indentOf(rest),
      itemStart: scope.slice(outer).some(level => level !== ">"),
    };
    return { open, fenceOpen: true, fenceClose: false };
  };
}

export function codeLines(lines: readonly string[]): LineKind[] {
  const track = fenceTracker();
  let sure = lines[0]?.replace(/^\uFEFF/, "") !== "---";
  let block:
    | {
        readonly kind: LineKind;
        readonly lead: string | null;
        readonly closes?: (text: string) => boolean;
        readonly end?: RegExp;
      }
    | null = null;
  let afterBlank = true;
  let inList = false;
  let listOpen = false;
  let inFootnote = false;
  let itemIndent = 0;
  let indented = false;
  let defined = false;

  function openFence(line: string, open: OpenCodeBlock): { readonly kind: LineKind; readonly lead: string | null } {
    const own = !open.scope.length && !open.indent;
    const lead = open.itemStart
      ? " ".repeat(open.scope.reduce<number>((sum, level) => sum + (typeof level === "number" ? level : 0), 0))
      : leadOf(line);
    const mayBeRow = !afterBlank && line.includes("|");
    const mayBeText = open.itemStart && !afterBlank && !INTERRUPTING_ITEM.test(line);
    if (mayBeRow || mayBeText || (open.itemStart && line.includes("\t")) || (inFootnote && !afterBlank)) {
      sure = false;
    }
    return {
      kind: own && sure ? "kept" : "code",
      lead: own || open.scope.includes(">") || lead.length > 3 ? null : lead,
    };
  }

  function insideFence(line: string, blank: boolean, closes: boolean): void {
    const lead = block?.lead ?? null;
    if (lead !== null && !blank && (closes ? leadOf(line) !== lead : !line.startsWith(lead))) {
      sure = false;
    }
  }

  function insideBlock(line: string, blank: boolean): LineKind {
    const current = block!;
    const closed = current.closes!(line);
    if (!blank && current.lead !== null && (!line.startsWith(current.lead) || closed !== current.end!.test(line))) {
      sure = false;
    }
    if (closed) block = null;
    return current.kind;
  }

  function noteList(line: string): void {
    const start = LIST_START.exec(line);
    inList = Boolean(start && /^ {0,3}$/.test(start[1]!)) || (inList && /^\s/.test(line));
    if (start) itemIndent = ITEM_INDENT.exec(line)?.[0].length ?? Infinity;
    listOpen = Boolean(start) || (listOpen && !(afterBlank && /^\S/.test(line)));
    inFootnote = Boolean(start?.[0].endsWith("]:")) || (inFootnote && listOpen);
  }

  function outsideBlock(line: string): LineKind {
    if (
      OPEN_DEFINITION.test(line)
      || (defined && TITLE.test(line))
      || (HALF_INDENTED.test(line) && parseFenceOpen(line.trimStart()))
    ) {
      sure = false;
    }
    defined = DEFINITION.test(line);
    indented = INDENTED.test(line) && !inList && (afterBlank || indented);
    if (indented) return listOpen ? "code" : "kept";
    if (opensMathBlock(line)) {
      const lead = leadOf(line);
      if (!MATH_START.test(line) || (listOpen && !afterBlank && lead.length < itemIndent)) sure = false;
      block = { kind: "math", lead, closes: closesMathBlock, end: MATH_END };
      return "math";
    }
    if (COMMENT_START.test(line)) {
      if (inFootnote && !afterBlank) sure = false;
      block = { kind: "text", lead: leadOf(line), closes: text => text.includes("%%"), end: COMMENT_END };
    }
    return "text";
  }

  return lines.map((raw, index) => {
    const line = index ? raw : raw.replace(/^\uFEFF/, "");
    const blank = /^[ \t]*$/.test(line);
    let kind: LineKind = "text";
    if (block?.closes) {
      kind = insideBlock(line, blank);
    } else {
      const code = track(line);
      if (block && (!code || code.fenceOpen)) {
        sure = false;
        block = null;
      }
      if (code?.fenceOpen) block = openFence(line, code.open);
      else if (code) insideFence(line, blank, code.fenceClose);
      if (!blank && (!code || code.fenceOpen)) noteList(line);
      if (code) {
        kind = block!.kind;
        indented = defined = false;
      } else if (!blank) {
        kind = outsideBlock(line);
      }
      if (code?.fenceClose) block = null;
    }
    afterBlank = /^ {0,3}$/.test(line);
    return kind;
  });
}

function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (m, dec?: string, hex?: string, name?: string) =>
    dec
      ? codePoint(Number(dec))
      : hex
        ? codePoint(Number.parseInt(hex, 16))
        : (NAMED_ENTITIES[name?.toLowerCase() ?? ""] ?? m),
  );
}

const normalizeCss = (raw: string): string =>
  raw
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\\([0-9a-f]{1,6})[ \t\r\n\f]?/gi, (_, hex: string) => codePoint(Number.parseInt(hex, 16)))
    .replace(/\\([^\r\n\f0-9a-f])/gi, "$1");

export function splitPlainTextParagraphs(source: string): string[] | null {
  if (!source || PLAIN_TEXT_DISALLOWED.test(source)) return null;
  const normalized = source.includes("\r") ? source.replace(/\r\n/g, "\n") : source;
  const trimmed = normalized.trim();
  if (!trimmed || PLAIN_LINE_BLOCK_TRIGGER.test(normalized)) return null;
  if (!normalized.includes("\n")) return [normalized];
  const paragraphs = trimmed.split(/\n{2,}/);
  return paragraphs.some(p => !p || p.includes("\n")) ? null : paragraphs;
}

export function safeUrl(
  value: string,
  attrName = "",
  tagName = "",
  options: { readonly vaultMedia?: boolean } = {},
): boolean {
  const decoded = decodeEntities(value.trim()).replace(/[\u0000-\u001f\u007f\s]+/g, "");
  if (!decoded) return true;
  const upperTag = tagName.toUpperCase();
  const lowerAttr = attrName.toLowerCase();
  if ((upperTag === "IMG" || upperTag === "IMAGE") && lowerAttr === "src" && SAFE_DATA_IMAGE.test(decoded)) {
    return true;
  }
  if (options.vaultMedia && upperTag === "IMG" && lowerAttr === "src" && VAULT_MEDIA_SCHEME.test(decoded)) {
    return true;
  }
  if (upperTag === "A" && STRICT_LINK_ATTRS.has(lowerAttr) && decoded === value && /^obsidian:\/\/orbit\?/.test(value)) return true;
  if (decoded.startsWith("//") || decoded.startsWith("\\\\")) return false;
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(decoded);
  if (!m) return true;
  return (
    ALLOWED_PROTOCOLS.has(m[1]!.toLowerCase())
    && (!lowerAttr || lowerAttr === "href" || lowerAttr === "data-href")
    && (!upperTag || upperTag === "A" || upperTag === "AREA")
  );
}

function leavesVault(url: string, policy: EscapePolicy): boolean {
  const address = decodeEntities(url)
    .replace(/\\([!-/:-@[-`{-~])/g, "$1")
    .replace(/[\u0000- ]+/g, "");
  return Boolean((/:|^[\\/]{2}/.test(address) && !SAFE_DATA_IMAGE.test(address)) || policy.blockImage?.(address));
}

function inlineMathEnd(text: string, start: number): number {
  if (text.startsWith("$$", start)) {
    const close = text.indexOf("$$", start + 2);
    return close > start + 2 && text[close - 1] !== "\\" ? close + 2 : -1;
  }
  const first = text[start + 1];
  if (!first || /\s|\$/.test(first)) return -1;
  for (let at = start + 1; at < text.length && text[at] !== "\n"; at++) {
    if (text[at] === "\\") {
      at++;
      continue;
    }
    if (text[at] === "$") {
      return /\s/.test(text[at - 1] ?? "") || /\d/.test(text[at + 1] ?? "") ? -1 : at + 1;
    }
  }
  return -1;
}

function imageBrackets(text: string): Map<number, number> {
  const stack: number[] = [];
  const ends = new Map<number, number>();
  for (let at = 0; at < text.length; at++) {
    if (text[at] === "\\") {
      at++;
      continue;
    }
    if (text[at] === "[") stack.push(at);
    else if (text[at] === "]" && stack.length) ends.set(stack.pop()!, at);
  }
  return ends;
}

function destinationAt(
  text: string,
  startAt: number,
  unclosed: Set<string>,
): { readonly url: string; readonly end: number } {
  let at = startAt;
  while (/\s/.test(text[at] ?? "")) at++;
  const angle = text[at] === "<";
  if (angle) at++;
  const from = at;
  let depth = 0;
  for (; at < text.length; at++) {
    const c = text[at]!;
    if (c === "\\") {
      at++;
      continue;
    }
    if (angle) {
      if (c === ">") break;
      continue;
    }
    if (/\s/.test(c) || (c === ")" && !depth)) break;
    if (c === "(") depth++;
    if (c === ")") depth--;
  }
  const url = text.slice(from, at);
  if (angle) at++;
  while (/\s/.test(text[at] ?? "")) at++;
  if (text[at] === '"' || text[at] === "'" || text[at] === "(") {
    const close = text[at] === "(" ? ")" : text[at]!;
    if (unclosed.has(close)) return { url, end: -1 };
    for (at++; at < text.length && text[at] !== close; at++) {
      if (text[at] === "\\") at++;
    }
    if (at >= text.length) unclosed.add(close);
    at++;
    while (/\s/.test(text[at] ?? "")) at++;
  }
  return { url, end: text[at] === ")" ? at + 1 : -1 };
}

function readImage(
  text: string,
  start: number,
  ends: Map<number, number>,
  references: Map<string, boolean>,
  policy: EscapePolicy,
  unclosed: Set<string>,
): { readonly altEnd?: number; readonly end?: number; readonly local?: boolean } {
  const altEnd = ends.get(start + 1);
  const key = (from: number, to: number): string => referenceKey(text.slice(from, to));
  if (altEnd !== undefined) {
    const alt = key(start + 2, altEnd);
    const { url, end } =
      text[altEnd + 1] === "(" ? destinationAt(text, altEnd + 2, unclosed) : { url: "", end: -1 };
    if (end > 0 && leavesVault(url, policy)) return { altEnd, end };
    const labelEnd = text[altEnd + 1] === "[" ? ends.get(altEnd + 1) : undefined;
    const name = (end < 0 && labelEnd !== undefined ? key(altEnd + 2, labelEnd) : "") || alt;
    if (end < 0 && references.get(name)) return { altEnd, end: (labelEnd ?? altEnd) + 1 };
    if (!references.get(alt) && (end > 0 || references.has(name))) return { local: true };
  }
  EMBED.lastIndex = start;
  return { local: EMBED.test(text) };
}

function escapeInlineParagraph(
  text: string,
  references: Map<string, boolean>,
  policy: EscapePolicy,
): string {
  if (!text.includes("<") && !text.includes("![")) return text;
  const ends = text.includes("![") ? imageBrackets(text) : null;
  const skip = new Map<number, number>();
  const unclosed = new Set<string>();
  let out = "";
  let last = "";
  let i = 0;
  const add = (piece: string): void => {
    if (!piece) return;
    out += (startsTagOrImage(last, piece[0]!) ? SAFE_BREAK : "") + piece;
    last = piece.at(-1)!;
  };
  while (i < text.length) {
    const skipTo = skip.get(i);
    if (skipTo !== undefined) {
      add(SAFE_BREAK);
      i = skipTo;
      continue;
    }
    const ch = text[i]!;
    if (ch === "\\") {
      add(text.slice(i, i + 2));
      i += 2;
      continue;
    }
    if (ch === "`") {
      const end = codeSpanEnd(text, i);
      add(keptApart(text.slice(i, end)));
      i = end;
      continue;
    }
    if (ch === "$") {
      const end = inlineMathEnd(text, i);
      if (end > 0) {
        add(keptApart(policy.math(text.slice(i, end))));
        i = end;
        continue;
      }
    }
    if (ch === "!" && text[i + 1] === "[" && ends) {
      const { altEnd, end, local } = readImage(text, i, ends, references, policy, unclosed);
      if (end !== undefined && altEnd !== undefined) skip.set(altEnd, end);
      add(end !== undefined ? SAFE_BREAK : local ? "![" : "!");
      i += end !== undefined || local ? 2 : 1;
      continue;
    }
    if (ch === "<" && TAG_START.test(text[i + 1] ?? "")) {
      const tag = policy.tag ? /^<[^<>]*>/.exec(text.slice(i))?.[0] : undefined;
      if (tag && policy.tag && !tag.includes("![")) {
        add(policy.tag(tag));
        i += tag.length;
        continue;
      }
      add("&lt;");
    } else {
      add(ch);
    }
    i++;
  }
  return out;
}

function referencesOf(
  lines: readonly string[],
  kinds: readonly LineKind[],
  policy: EscapePolicy,
): Map<string, boolean> {
  const references = new Map<string, boolean>();
  const text = lines
    .map((line, i) => (kinds[i] === "kept" ? "" : line.replace(CONTAINERS, "")))
    .join("\n");
  for (const match of text.matchAll(REFERENCE)) {
    const key = referenceKey(match[1]!);
    references.set(key, Boolean(references.get(key)) || leavesVault(match[2] ?? match[3] ?? "", policy));
  }
  return references;
}

function readLines(text: string): {
  readonly parts: string[];
  readonly lines: string[];
  readonly kinds: LineKind[];
  readonly kept: string;
} {
  const parts = text.split(/(\r\n|\n|\r)/);
  const lines = parts.filter((_, index) => index % 2 === 0);
  const kinds = codeLines(lines);
  return { parts, lines, kinds, kept: lines.filter((_, index) => kinds[index] === "kept").join("\n") };
}

function escapeLines(
  source: { readonly parts: readonly string[]; readonly lines: readonly string[]; readonly kinds: readonly LineKind[] },
  policy: EscapePolicy,
): string {
  const { parts, lines, kinds } = source;
  const references = referencesOf(lines, kinds, policy);
  const out: string[] = [];
  let chunk: string[] = [];
  let quoted = 0;
  const flush = (): void => {
    if (chunk.length) {
      out.push(escapeInlineParagraph(chunk.join(""), references, policy));
      chunk = [];
    }
  };
  lines.forEach((line, index) => {
    const eol = parts[2 * index + 1] ?? "";
    const kind = kinds[index]!;
    if (kind !== "text") {
      flush();
      out.push(kind === "kept" ? line : keptApart(kind === "math" ? policy.math(line) : line), eol);
      return;
    }
    const lead = /^[ \t>]*/.exec(line)?.[0] ?? "";
    const depth = (lead.match(/>/g) ?? []).length;
    if (depth !== quoted || ITEM_OR_HEADING.test(line)) flush();
    quoted = depth;
    chunk.push(line, eol);
    if (/^[ \t]*$/.test(line) || HEADING.test(line)) flush();
  });
  flush();
  return out.join("");
}

export function escapeHtmlOutsideCode(
  markdown: string,
  policy: EscapePolicy = DEFAULT_ESCAPE_POLICY,
): string {
  if (!markdown.includes("<") && !markdown.includes("![")) return markdown;
  const source = readLines(markdown);
  const escaped = escapeLines(source, policy);
  if (!source.kept || readLines(escaped).kept === source.kept) return escaped;
  return escapeLines(
    { ...source, kinds: source.kinds.map(kind => (kind === "kept" ? "code" : kind)) },
    policy,
  );
}

function urlScheme(value: string | null): string {
  const cleaned = decodeEntities(value ?? "").replace(/[\u0000- \u007f]+/g, "");
  if (cleaned.startsWith("//") || cleaned.startsWith("\\\\")) return "network";
  return /^([a-z][a-z0-9+.-]*):/i.exec(cleaned)?.[1]?.toLowerCase() ?? "";
}

function sanitizeStrictNode(node: Element, tag: string, vaultMedia: boolean): boolean {
  if (tag === "IMG") {
    const scheme = urlScheme(node.getAttribute("src"));
    if (scheme && !(vaultMedia && (scheme === "app" || scheme === "capacitor"))) {
      const alt = node.getAttribute("alt") ?? "";
      if (alt && node.ownerDocument && node.parentNode) {
        node.parentNode.insertBefore(node.ownerDocument.createTextNode(alt), node);
      }
      node.remove();
      return false;
    }
  }
  for (const attr of Array.from(node.attributes)) {
    const name = attr.name.toLowerCase();
    if (STRICT_REMOVED_ATTRS.has(name)) {
      node.removeAttribute(attr.name);
    } else if (STRICT_LINK_ATTRS.has(name)) {
      const scheme = urlScheme(attr.value);
      if (scheme && !safeUrl(attr.value, name, tag)) {
        node.removeAttribute(attr.name);
        if (tag === "A") {
          for (const k of ["href", "data-href", "target"]) node.removeAttribute(k);
          node.classList.remove("external-link", "internal-link");
        }
      }
    } else if (
      (name === "src" || name === "data")
      && urlScheme(attr.value)
      && !(
        vaultMedia
        && tag === "IMG"
        && name === "src"
        && (urlScheme(attr.value) === "app" || urlScheme(attr.value) === "capacitor")
      )
    ) {
      node.removeAttribute(attr.name);
    }
  }
  return true;
}

export function joinBreaks(root: Element): void {
  for (const link of root.querySelectorAll("a")) {
    for (const { name, value } of Array.from(link.attributes)) {
      const written = value.replace(BREAK_IN_LINK, "");
      if (written !== value) link.setAttribute(name, written);
    }
  }
  if (!root.textContent?.includes(SAFE_BREAK)) return;
  const nodes: Node[] = Array.from(root.childNodes);
  while (nodes.length) {
    const node = nodes.pop()!;
    if (node.nodeType !== 3) {
      for (const child of Array.from(node.childNodes)) nodes.push(child);
    } else if (node.textContent?.includes(SAFE_BREAK)) {
      node.textContent = node.textContent.replaceAll(SAFE_BREAK, "");
    }
  }
}

export function sanitizeRenderedDom(root: Element, options: SanitizeOptions = {}): Element {
  const { extraBlockedTags = [], policy = "default", vaultMedia = false } = options;
  joinBreaks(root);
  const strict = policy === "strict";
  const baseBlocked = strict ? STRICT_BLOCKED_TAGS : BLOCKED_TAGS;
  const blocked = extraBlockedTags.length
    ? new Set([...baseBlocked, ...extraBlockedTags.map(tag => tag.toUpperCase())])
    : baseBlocked;
  for (const node of Array.from(root.querySelectorAll("*"))) {
    if (!node.parentNode) continue;
    const tag = node.tagName.toUpperCase();
    if (blocked.has(tag)) {
      node.remove();
      continue;
    }
    if (strict && !sanitizeStrictNode(node, tag, vaultMedia)) continue;
    for (const attr of Array.from(node.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value;
      if (
        name.startsWith("on")
        || name === "srcdoc"
        || name === "ping"
        || (name === "style" && UNSAFE_CSS.test(normalizeCss(val)))
        || (URL_ATTRS.has(name) && !safeUrl(val, name, tag, { vaultMedia }))
        || (name === "srcset"
          && val
            .split(",")
            .map(part => part.trim().split(/\s+/)[0] ?? "")
            .filter(Boolean)
            .some(u => !safeUrl(u, "src", tag, { vaultMedia })))
      ) {
        node.removeAttribute(attr.name);
      }
    }
  }
  return root;
}

export function flattenLineBlocks(root: HTMLElement): void {
  const doc = root.ownerDocument;
  const hasBlock = Array.from(root.querySelectorAll("*")).some(el => {
    const tag = el.tagName.toUpperCase();
    return LINE_BLOCK_TAGS.has(tag) || (tag === "P" && el.parentElement !== root);
  });
  if (!hasBlock && root.children.length <= 1) return;
  const p = doc.createElement("p");
  const appendInline = (node: Node, needSpace: { value: boolean }): void => {
    if (node.nodeType === 3) {
      const val = node.nodeValue ?? "";
      if (!val) return;
      if (needSpace.value && !/^\s/.test(val) && p.childNodes.length) {
        p.appendChild(doc.createTextNode(" "));
      }
      needSpace.value = false;
      p.appendChild(node);
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    if (tag === "HR" || tag === "BR") {
      needSpace.value = true;
      return;
    }
    if (tag === "P" || LINE_BLOCK_TAGS.has(tag)) {
      if (p.childNodes.length) needSpace.value = true;
      for (const child of Array.from(el.childNodes)) appendInline(child, needSpace);
      if (p.childNodes.length) needSpace.value = true;
      return;
    }
    if (needSpace.value && p.childNodes.length) {
      p.appendChild(doc.createTextNode(" "));
      needSpace.value = false;
    }
    p.appendChild(el);
  };
  const state = { value: false };
  for (const child of Array.from(root.childNodes)) appendInline(child, state);
  root.replaceChildren(p);
}

export async function renderSafeMarkdown(
  app: App,
  markdown: string,
  container: HTMLElement,
  sourcePath: string,
  component: Component,
  options: SafeRenderOptions = {},
): Promise<void> {
  const doc = container.ownerDocument;
  if (options.plainTextFastPath !== false && !options.extraBlockedTags?.length) {
    const plain = splitPlainTextParagraphs(markdown);
    if (plain) {
      container.replaceChildren(
        ...plain.map(text => {
          const p = doc.createElement("p");
          p.textContent = text;
          return p;
        }),
      );
      return;
    }
  }
  const escaped = escapeHtmlOutsideCode(markdown);
  const stripBreaks = (root: HTMLElement): void => {
    joinBreaks(root);
  };
  const preview = MarkdownPreviewRenderer as
    | {
        registerPostProcessor?(fn: (root: HTMLElement) => void, sortOrder?: number): void;
        unregisterPostProcessor?(fn: (root: HTMLElement) => void): void;
      }
    | undefined;
  const cleaned = beforeCleaning(container, options.policy === "strict");
  preview?.registerPostProcessor?.(stripBreaks, -Infinity);
  try {
    container.replaceChildren();
    await MarkdownRenderer.render(app, escaped, container, sourcePath, component);
  } finally {
    preview?.unregisterPostProcessor?.(stripBreaks);
  }
  sanitizeRenderedDom(container, options);
  cleaned();
}
