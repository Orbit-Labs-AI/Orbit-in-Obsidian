import { splitsCharacter } from "../markdown/text.ts";
import type { Block, MarkdownTree, Span } from "../markdown/tree.ts";
import type { Cut, FileRef, NoteRef, Taken, Ways } from "../outgoing.ts";

export function removed(from: number, to: number, kind: Taken, what: string, ref?: Cut["ref"]): Cut {
  return { from, to, insert: "", kind, does: "out", what, ...(ref && { ref }) };
}

export const MAX_EMBED_DEPTH = 16;
export const REVIEW_OPENING_LINES = 20;
export const WEB_SCHEME = /^(?:(?:https?|ftps?):\/\/\S|(?:mailto|tel|doi):\S)/i;
export const ORBIT_COMMENT = /^<!--[ \t]*orbit[-:]/i;
export const REVIEW_HOOKED_TYPE = /(?:^|\|)orbit-review-[0-9a-f-]+$/i;
export const REVIEW_PLAIN_TYPE = /^(?:danger|warning|info|success)$/i;
export const REVIEW_PLAIN_TITLE = /^Agent 撰写(?:\s|$|·)/;
export const QUERY_LANGS = new Set(["base", "dataview", "dataviewjs", "tasks", "query"]);
export const MEDIA_TAGS = new Set(["img", "image", "video", "audio", "source", "iframe", "embed", "object", "track"]);
export const PAIRED_MEDIA_TAGS = new Set(["video", "audio", "iframe", "object"]);
export const RESOURCE_TAGS = new Set([...MEDIA_TAGS, "link", "script", "area", "use", "feimage", "base", "frame", "frameset", "portal", "bgsound", "applet", "input"]);
export const URL_ATTRS = ["src", "poster", "data", "href", "xlink:href"] as const;
export const CARD_WIDTH_SUFFIX = /[ \t]*(?<!\\)\|\d{2,4}[ \t]*$/;
export const STANDALONE_ID_LINE = /^[ \t]*\^([A-Za-z0-9-]+)[ \t]*$/;
export const MENTION_BEFORE = /(?:^|[^\p{L}\p{N}_@/\\.+-]|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])$/u;

const MAX_WHAT_LENGTH = 160;
const ANY_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif", "tif", "tiff", "heic"]);
export const FILE_EXTS = new Set([
  ...IMAGE_EXTS,
  "mp3", "wav", "ogg", "m4a", "flac", "aac", "opus",
  "mp4", "webm", "mov", "mkv", "ogv", "m4v",
  "pdf", "docx", "doc", "xlsx", "xls", "pptx", "ppt", "csv", "tsv",
  "zip", "tar", "gz", "7z", "rar", "epub", "txt", "json", "xml", "yaml", "yml",
  "html", "htm", "css", "js", "ts", "canvas", "excalidraw", "base",
]);
const WIDTH_ONLY = /^(\d+)(?:x\d+)?$/;

export type TargetKind =
  | { readonly kind: "empty" }
  | { readonly kind: "web"; readonly url: string }
  | { readonly kind: "anchor-heading"; readonly heading: string; readonly ref: NoteRef }
  | { readonly kind: "anchor-block"; readonly block: string; readonly ref: NoteRef }
  | { readonly kind: "local"; readonly address: string }
  | { readonly kind: "attachment"; readonly target: string }
  | { readonly kind: "vault-note"; readonly ref: NoteRef };

export interface HtmlAttr {
  readonly name: string;
  readonly rawValue: string;
  readonly value: string;
  readonly from: number;
  readonly to: number;
}

export interface HtmlTag {
  readonly start: number;
  readonly end: number;
  readonly name: string;
  readonly close: boolean;
  readonly selfClosing: boolean;
  readonly attrs: readonly HtmlAttr[];
}

export interface HtmlLimits {
  noDoubleQuote: number;
  noSingleQuote: number;
  readonly noCloseTag: Map<string, number>;
}

export const normalize = (raw: string): string => raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
export const normalizeRefLabel = (label: string): string => label.trim().replace(/\s+/g, " ").toLowerCase();

export function withoutKeep(ways: Ways | undefined): Ways | undefined {
  if (!ways || ways.keep === undefined) return ways;
  const { keep: _, ...rest } = ways;
  return rest;
}

export function snippetWays(ways: Ways | undefined): Ways | undefined {
  if (!ways || (ways.keep === undefined && ways.embed === undefined && ways.freeze === undefined)) return ways;
  const { keep: _k, embed: _e, freeze: _f, ...rest } = ways;
  return rest;
}

export function wellFormed(text: string): string {
  if (!/[\uD800-\uDFFF]/.test(text)) return text;
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if ((code & 0xf800) !== 0xd800) {
      out += text[i]!;
      continue;
    }
    if (code < 0xdc00 && i + 1 < text.length && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      out += text[i]! + text[i + 1]!;
      i++;
    } else {
      out += "\uFFFD";
    }
  }
  return out;
}

export function summary(raw: string, fallback = ""): string {
  const clean = wellFormed(raw).replace(/\s+/g, " ").trim();
  if (!clean) return fallback;
  if (clean.length <= MAX_WHAT_LENGTH) return clean;
  let cut = MAX_WHAT_LENGTH - 1;
  if (splitsCharacter(clean, cut)) cut--;
  return clean.slice(0, cut).trimEnd() + "…";
}

export function decodePct(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function decodeEntities(raw: string): string {
  if (!raw.includes("&")) return raw;
  return raw.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos|colon|tab|newline|sol|bsol|period|num|quest|equals|percnt|excl|commat));/gi, (full, hex?: string, dec?: string, named?: string) => {
    if (hex || dec) {
      const n = Number.parseInt(hex ?? dec!, hex ? 16 : 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : full;
    }
    switch (named?.toLowerCase()) {
      case "amp": return "&";
      case "lt": return "<";
      case "gt": return ">";
      case "quot": return '"';
      case "apos": return "'";
      case "colon": return ":";
      case "tab": return "\t";
      case "newline": return "\n";
      case "sol": return "/";
      case "bsol": return "\\";
      case "period": return ".";
      case "num": return "#";
      case "quest": return "?";
      case "equals": return "=";
      case "percnt": return "%";
      case "excl": return "!";
      case "commat": return "@";
      default: return full;
    }
  });
}

const unescapeMd = (raw: string): string => raw.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, "$1");

export function extOf(path: string): string {
  const base = path.split(/[?#]/, 1)[0]!.split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 && dot < base.length - 1 ? base.slice(dot + 1).toLowerCase() : "";
}

export const baseName = (path: string): string => decodePct(path.split(/[?#]/, 1)[0]!.split("/").pop() ?? "").trim();

function baseNameNoExt(path: string): string {
  const name = baseName(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

function parseNoteRef(rawTarget: string): NoteRef {
  const hash = rawTarget.indexOf("#");
  const notePart = decodePct(hash < 0 ? rawTarget : rawTarget.slice(0, hash)).trim();
  const frag = hash < 0 ? null : decodePct(rawTarget.slice(hash + 1)).trim();
  if (!frag) return { note: notePart, heading: null, block: null };
  if (frag.startsWith("^")) return { note: notePart, heading: null, block: frag.slice(1).trim() || null };
  return { note: notePart, heading: frag, block: null };
}

export function trimTrailingPunctuation(raw: string): number {
  let end = raw.length;
  while (end > 0 && /[.,!?:;，。；：！？]/.test(raw[end - 1]!)) end--;
  return end;
}

export function findFallbackFrontmatter(source: string): { readonly to: number; readonly endLine: number } | null {
  const nl0 = source.indexOf("\n");
  if (nl0 < 0 || !/^---[ \t]*$/.test(source.slice(0, nl0))) return null;
  let at = nl0 + 1;
  let line = 1;
  while (at <= source.length) {
    const nl = source.indexOf("\n", at);
    const end = nl < 0 ? source.length : nl;
    if (/^(?:---|\.\.\.)[ \t]*$/.test(source.slice(at, end))) return { to: end, endLine: line };
    if (nl < 0) break;
    at = nl + 1;
    line++;
  }
  return null;
}

export function labelForRef(ref: NoteRef): string {
  if (ref.note && ref.heading) return `${ref.note}#${ref.heading}`;
  if (ref.note && ref.block) return `${ref.note}#^${ref.block}`;
  if (ref.note) return ref.note;
  if (ref.heading) return `#${ref.heading}`;
  if (ref.block) return `#^${ref.block}`;
  return "";
}

export function refKey(ref: NoteRef): string {
  return `${ref.note.trim().replace(/\.md$/i, "").toLowerCase()}#${ref.heading?.trim().toLowerCase() ?? ""}#^${ref.block?.trim().toLowerCase() ?? ""}`;
}

export function classifyTarget(raw: string, isHtml: boolean, treatBareAsAttachment = false): TargetKind {
  const clean = decodeEntities(isHtml ? raw : unescapeMd(raw)).replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!clean) return { kind: "empty" };
  if (WEB_SCHEME.test(clean) && !/\s/.test(clean)) return { kind: "web", url: clean };
  if (clean.startsWith("#")) {
    const rest = clean.slice(1);
    if (rest.startsWith("^")) {
      const block = rest.slice(1).trim();
      return { kind: "anchor-block", block, ref: { note: "", heading: null, block: block || null } };
    }
    const heading = decodePct(rest).trim();
    return { kind: "anchor-heading", heading, ref: { note: "", heading: heading || null, block: null } };
  }
  if (ANY_SCHEME.test(clean) || clean.startsWith("\\\\") || /^\/\/[^/]/.test(clean)) {
    return { kind: "local", address: clean };
  }
  const ext = extOf(clean);
  if (ext === "md") return { kind: "vault-note", ref: parseNoteRef(clean) };
  if (FILE_EXTS.has(ext) || treatBareAsAttachment) {
    return { kind: "attachment", target: decodePct(clean.split("#", 1)[0]!).trim() };
  }
  return { kind: "vault-note", ref: parseNoteRef(clean) };
}

export function parseImageLabel(raw: string | null): { readonly words: string; readonly width: number | null } {
  if (!raw) return { words: "", width: null };
  const trimmed = raw.trim();
  if (!trimmed) return { words: "", width: null };
  const lone = WIDTH_ONLY.exec(trimmed);
  if (lone) return { words: "", width: Number.parseInt(lone[1]!, 10) };
  for (let i = trimmed.length - 1; i >= 0; i--) {
    if (trimmed[i] === "|" && (i === 0 || trimmed[i - 1] !== "\\")) {
      const m = WIDTH_ONLY.exec(trimmed.slice(i + 1).trim());
      if (m) return { words: trimmed.slice(0, i).trim(), width: Number.parseInt(m[1]!, 10) };
      break;
    }
  }
  return { words: trimmed, width: null };
}

export function wikiWords(target: string, heading: string | null, alias: string | null): string {
  const cleanAlias = alias?.trim() ?? "";
  if (cleanAlias) return cleanAlias.replace(/^@(?=\S)/, "");
  const page = target.trim().split("/").pop()?.replace(/\.md$/i, "").trim().replace(/^@(?=\S)/, "") ?? "";
  const heads = heading ? heading.split("#").map(h => h.trim()).filter(Boolean) : [];
  return [page, ...heads].filter(Boolean).join(" > ");
}

const escapeAttr = (raw: string): string =>
  wellFormed(raw).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const escapeBracket = (raw: string): string => wellFormed(raw).replace(/([\[\]])/g, "\\$1");

export function formatMdDest(dest: string): string {
  const clean = wellFormed(dest);
  if (!clean) return "";
  return /[\s<>()]/.test(clean) ? `<${clean.replace(/[<>\r\n]/g, "")}>` : clean;
}

export function formatAttachmentInsert(ref: FileRef, to: string, embed: boolean): string {
  if (embed && IMAGE_EXTS.has(extOf(ref.target))) {
    const alt = ref.words || baseNameNoExt(to) || baseNameNoExt(ref.target);
    return ref.width !== null
      ? `<img src="${escapeAttr(to)}" width="${ref.width}" alt="${escapeAttr(alt)}">`
      : `![${escapeBracket(alt)}](${formatMdDest(to)})`;
  }
  const label = ref.words || baseName(to) || baseName(ref.target);
  return `[${escapeBracket(label)}](${formatMdDest(to)})`;
}

const isWs = (c: string | undefined): boolean => c === " " || c === "\t" || c === "\n" || c === "\r";
const isAsciiLetter = (c: string | undefined): boolean => c !== undefined && ((c >= "a" && c <= "z") || (c >= "A" && c <= "Z"));
const isTagNameChar = (c: string | undefined): boolean => isAsciiLetter(c) || (c !== undefined && ((c >= "0" && c <= "9") || c === "-"));
const isAttrStart = (c: string | undefined): boolean => isAsciiLetter(c) || c === "_" || c === ":";
const isAttrChar = (c: string | undefined): boolean => isAttrStart(c) || (c !== undefined && ((c >= "0" && c <= "9") || c === "." || c === "-"));
const isUnquotedAttrChar = (c: string | undefined): boolean =>
  c !== undefined && !isWs(c) && c !== '"' && c !== "'" && c !== "=" && c !== "<" && c !== ">" && c !== "`";

export function htmlTagAt(text: string, i: number, limitEnd: number, limits: HtmlLimits): HtmlTag | null {
  if (i + 2 >= limitEnd || text[i] !== "<") return null;
  if (text[i + 1] === "/") {
    if (!isAsciiLetter(text[i + 2])) return null;
    let j = i + 3;
    while (j < limitEnd && isTagNameChar(text[j])) j++;
    const name = text.slice(i + 2, j).toLowerCase();
    while (j < limitEnd && isWs(text[j])) j++;
    return j < limitEnd && text[j] === ">" ? { start: i, end: j + 1, name, close: true, selfClosing: false, attrs: [] } : null;
  }
  if (!isAsciiLetter(text[i + 1])) return null;
  let j = i + 2;
  while (j < limitEnd && isTagNameChar(text[j])) j++;
  const name = text.slice(i + 1, j).toLowerCase();
  const attrs: HtmlAttr[] = [];
  let needSep = true;
  while (j < limitEnd) {
    const wsStart = j;
    if (needSep) {
      let separated = false;
      while (j < limitEnd && isWs(text[j])) { j++; separated = true; }
      if (j >= limitEnd) return null;
      if (text[j] === ">") return { start: i, end: j + 1, name, close: false, selfClosing: false, attrs };
      if (text[j] === "/" && j + 1 < limitEnd && text[j + 1] === ">") {
        return { start: i, end: j + 2, name, close: false, selfClosing: true, attrs };
      }
      if (text[j] === "/") {
        j++;
        separated = true;
        while (j < limitEnd && isWs(text[j])) j++;
      }
      if (j >= limitEnd) return null;
      if (!separated) return null;
    } else {
      while (j < limitEnd && isWs(text[j])) j++;
      if (j >= limitEnd) return null;
      if (text[j] === ">") return { start: i, end: j + 1, name, close: false, selfClosing: false, attrs };
      if (text[j] === "/" && j + 1 < limitEnd && text[j + 1] === ">") {
        return { start: i, end: j + 2, name, close: false, selfClosing: true, attrs };
      }
      if (text[j] === "/") {
        j++;
        while (j < limitEnd && isWs(text[j])) j++;
      }
      if (j >= limitEnd) return null;
    }
    const ch = text[j]!;
    if (ch === ">") return { start: i, end: j + 1, name, close: false, selfClosing: false, attrs };
    if (ch === "/" && j + 1 < limitEnd && text[j + 1] === ">") {
      return { start: i, end: j + 2, name, close: false, selfClosing: true, attrs };
    }
    if (!isAttrStart(ch)) return null;
    const attrStart = j++;
    while (j < limitEnd && isAttrChar(text[j])) j++;
    const attrName = text.slice(attrStart, j).toLowerCase();
    while (j < limitEnd && isWs(text[j])) j++;
    let quoted = false;
    if (j < limitEnd && text[j] === "=") {
      j++;
      while (j < limitEnd && isWs(text[j])) j++;
      if (j >= limitEnd) return null;
      const q = text[j]!;
      if (q === '"' || q === "'") {
        if (j >= (q === '"' ? limits.noDoubleQuote : limits.noSingleQuote)) return null;
        const close = text.indexOf(q, j + 1);
        if (close < 0 || close >= limitEnd) {
          if (close < 0) {
            if (q === '"') limits.noDoubleQuote = Math.min(limits.noDoubleQuote, j);
            else limits.noSingleQuote = Math.min(limits.noSingleQuote, j);
          }
          return null;
        }
        const rawValue = text.slice(j + 1, close);
        j = close + 1;
        quoted = true;
        attrs.push({ name: attrName, rawValue, value: decodeEntities(rawValue), from: wsStart, to: j });
      } else {
        const valStart = j;
        while (j < limitEnd && isUnquotedAttrChar(text[j])) j++;
        if (j === valStart) return null;
        const rawValue = text.slice(valStart, j);
        attrs.push({ name: attrName, rawValue, value: decodeEntities(rawValue), from: wsStart, to: j });
      }
    } else {
      attrs.push({ name: attrName, rawValue: "", value: "", from: wsStart, to: j });
    }
    needSep = !quoted;
  }
  return null;
}

export function findCloseTag(text: string, tagName: string, from: number, limitEnd: number, limits: HtmlLimits): { readonly start: number; readonly end: number } | null {
  const noClose = limits.noCloseTag.get(tagName);
  if (noClose !== undefined && from >= noClose) return null;
  let pos = from;
  const target = "</" + tagName;
  while (pos < limitEnd) {
    const idx = text.indexOf("<", pos);
    if (idx < 0 || idx >= limitEnd) break;
    if (text.slice(idx, idx + target.length).toLowerCase() === target) {
      let j = idx + target.length;
      while (j < limitEnd && isWs(text[j])) j++;
      if (j < limitEnd && text[j] === ">") return { start: idx, end: j + 1 };
    }
    pos = idx + 1;
  }
  if (limitEnd === text.length) limits.noCloseTag.set(tagName, from);
  return null;
}

export function commentWhat(raw: string): string {
  if (raw.startsWith("%%")) {
    return summary(raw.endsWith("%%") && raw.length >= 4 ? raw.slice(2, -2) : raw.slice(2), "%%");
  }
  if (raw.startsWith("<!--")) {
    return summary(raw.endsWith("-->") && raw.length >= 7 ? raw.slice(4, -3) : raw.slice(4), "<!-- -->");
  }
  return summary(raw, "comment");
}

export function orbitMarkWhat(raw: string): string {
  const m = /^<!--[ \t]*(orbit[-:][\s\S]*?)(?:-->)?$/i.exec(raw.trim());
  return summary(m ? m[1]! : raw, "orbit-mark");
}

export function lineQuotePrefixBefore(source: string, pos: number): string {
  let i = pos;
  while (i > 0 && (source[i - 1] === " " || source[i - 1] === "\t" || source[i - 1] === ">")) i--;
  return i > 0 && source[i - 1] !== "\n" ? "" : source.slice(i, pos);
}

export function applyContainerPrefix(words: string, linePrefixBeforeCut: string, containerPrefix: string): string {
  const lines = words.split("\n");
  if (lines.length <= 1) return words;
  const cont = linePrefixBeforeCut.length >= containerPrefix.length
    ? linePrefixBeforeCut
    : /^[ \t>]*$/.test(containerPrefix) ? containerPrefix : "";
  if (!cont) return words;
  const emptyCont = cont.trimEnd();
  return lines.map((line, i) => (i === 0 ? line : line ? cont + line : emptyCont)).join("\n");
}

export function extractFenceBody(source: string, block: Extract<Block, { kind: "code" }>, from: number, to: number, prefix: string): string {
  const inner = source.slice(from, to).split("\n").slice(1, block.closed ? -1 : undefined);
  if (!prefix) return inner.join("\n");
  return inner.map(line => (line.startsWith(prefix) ? line.slice(prefix.length) : line.replace(/^(?:[ \t]{0,3}>[ \t]?)+/, ""))).join("\n");
}

export function sortedSpansOverlap(spans: readonly Span[], from: number, to: number): boolean {
  if (spans.length === 0 || from >= to) return false;
  let lo = 0;
  let hi = spans.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (spans[mid]!.to <= from) lo = mid + 1;
    else hi = mid;
  }
  return lo < spans.length && spans[lo]!.from < to;
}

export function isWholeLine(source: string, from: number, to: number): { readonly from: number; readonly to: number } | null {
  let lineStart = from;
  while (lineStart > 0 && (source[lineStart - 1] === " " || source[lineStart - 1] === "\t")) lineStart--;
  if (lineStart > 0 && source[lineStart - 1] !== "\n") return null;
  let end = to;
  while (end < source.length && (source[end] === " " || source[end] === "\t")) end++;
  if (end < source.length && source[end] !== "\n") return null;
  if (end < source.length && source[end] === "\n") end++;
  return { from: lineStart, to: end };
}

export function expandBlockCut(source: string, tree: MarkdownTree, block: Block, from: number, to: number): { readonly from: number; readonly to: number } {
  let cutFrom = from;
  let cutTo = to;
  if (block.kind === "code" && !block.closed && tree.prefix(block).includes(">")) {
    const raw = source.slice(cutFrom, cutTo);
    let pos = 0;
    let first = true;
    while (pos <= raw.length) {
      const nl = raw.indexOf("\n", pos);
      const end = nl < 0 ? raw.length : nl;
      if (!first && !/^[ \t]*>/.test(raw.slice(pos, end))) {
        cutTo = cutFrom + Math.max(0, pos - 1);
        break;
      }
      first = false;
      if (nl < 0) break;
      pos = nl + 1;
    }
  }
  let lineStart = cutFrom;
  while (lineStart > 0 && (source[lineStart - 1] === " " || source[lineStart - 1] === "\t" || source[lineStart - 1] === ">")) lineStart--;
  if (lineStart === 0 || source[lineStart - 1] === "\n") cutFrom = lineStart;
  let end = cutTo;
  while (end < source.length && (source[end] === " " || source[end] === "\t")) end++;
  if (end < source.length && source[end] === "\n") cutTo = end + 1;
  else if (end === source.length) cutTo = end;
  return { from: cutFrom, to: cutTo };
}

export function findLinkDefColon(raw: string): number {
  let i = 0;
  while (i < raw.length && raw[i] !== "[") i++;
  if (i >= raw.length) return -1;
  i++;
  while (i < raw.length) {
    if (raw[i] === "\\") { i += 2; continue; }
    if (raw[i] === "]" && raw[i + 1] === ":") return i;
    i++;
  }
  return -1;
}

export function extractRawDestSpan(source: string, openParen: number, closeParen: number): { readonly raw: string; readonly end: number } {
  let start = openParen + 1;
  while (start < closeParen && isWs(source[start])) start++;
  if (start < closeParen && source[start] === "<") {
    const gt = source.indexOf(">", start + 1);
    if (gt > start && gt < closeParen) return { raw: source.slice(start, gt + 1), end: gt + 1 };
  }
  let end = start;
  let depth = 0;
  while (end < closeParen) {
    const ch = source[end]!;
    if (ch === "\\") { end += 2; continue; }
    if (ch === "(") depth++;
    else if (ch === ")") { if (depth > 0) depth--; else break; }
    else if (isWs(ch) && depth === 0) break;
    end++;
  }
  return { raw: source.slice(start, end), end };
}

export function isProtectedBlock(block: Block): boolean {
  if (block.kind === "formula") return true;
  if (block.kind !== "code") return false;
  if (block.fence === null) return true;
  const lang = block.info.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  return !QUERY_LANGS.has(lang) && lang !== "orbit" && !lang.startsWith("orbit-");
}

export function collectFuturePctInfo(source: string, tree: MarkdownTree): { readonly unpaired: readonly number[]; readonly closedStarts: readonly number[] } {
  const unpaired: number[] = [];
  const closedStarts: number[] = [];
  const fmTo = tree.properties ? tree.properties.to : 0;
  for (const block of tree.blocks()) {
    const loc = tree.locate(block);
    if (loc.from < fmTo) continue;
    if (block.kind === "comment") {
      if (source.startsWith("%%", loc.from)) closedStarts.push(loc.from);
      continue;
    }
    if (block.kind === "html") {
      let pos = loc.from;
      while (pos < loc.to) {
        const nextHtml = source.indexOf("<!--", pos);
        const nextPct = source.indexOf("%%", pos);
        const isHtml = nextHtml >= 0 && nextHtml < loc.to && (nextPct < 0 || nextPct >= loc.to || nextHtml < nextPct);
        if (isHtml) {
          const close = source.indexOf("-->", nextHtml + 4);
          pos = close < 0 || close + 3 > loc.to ? loc.to : close + 3;
          continue;
        }
        if (nextPct < 0 || nextPct >= loc.to) break;
        const closePct = source.indexOf("%%", nextPct + 2);
        if (closePct >= 0 && closePct + 2 <= loc.to) {
          closedStarts.push(nextPct);
          pos = closePct + 2;
        } else {
          unpaired.push(nextPct);
          pos = nextPct + 2;
        }
      }
      continue;
    }
    if (isProtectedBlock(block) || block.kind === "properties" || block.kind === "linkDefinition") continue;
    if (block.kind === "paragraph" || block.kind === "heading" || block.kind === "cell" || block.kind === "callout") {
      const ownSlice = source.slice(loc.own.from, loc.own.to);
      const rel = block.kind === "heading" || block.kind === "callout" ? (block.title ? ownSlice.indexOf(block.title) : -1) : 0;
      const start = block.kind === "heading" || block.kind === "callout" ? (rel >= 0 ? loc.own.from + rel : -1) : loc.from;
      const end = block.kind === "callout" ? loc.own.to : loc.to;
      if (start < 0 || start >= end) continue;
      const protectedSpans: Span[] = [];
      for (const tok of tree.inline(block)) {
        if (tok.kind === "comment" && source.startsWith("%%", tok.from)) {
          closedStarts.push(tok.from);
          protectedSpans.push(tok);
        } else if (tok.kind === "code" || tok.kind === "formula" || tok.kind === "comment" || tok.kind === "address") {
          protectedSpans.push(tok);
        }
      }
      protectedSpans.sort((a, b) => a.from - b.from || a.to - b.to);
      let pos = start;
      while (pos < end) {
        const idx = source.indexOf("%%", pos);
        if (idx < 0 || idx >= end) break;
        if (!sortedSpansOverlap(protectedSpans, idx, idx + 2)) unpaired.push(idx);
        pos = idx + 2;
      }
    }
  }
  return { unpaired, closedStarts };
}

export function extractHeading(tree: MarkdownTree): (Span & { readonly words: string }) | null {
  for (const root of tree.roots) {
    if (root.kind === "heading" && root.level === 1) {
      const loc = tree.locate(root);
      return { from: loc.from, to: loc.to, words: tree.plainText(root).trim() };
    }
  }
  return null;
}

export function extractAddresses(text: string, tree: MarkdownTree): readonly string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (raw: string) => {
    const clean = raw.replace(/[\u0000-\u001f\u007f]/g, "").trim();
    if (!clean || !WEB_SCHEME.test(clean) || /\s/.test(clean) || seen.has(clean)) return;
    seen.add(clean);
    out.push(clean);
  };
  const limits: HtmlLimits = { noDoubleQuote: Infinity, noSingleQuote: Infinity, noCloseTag: new Map() };
  const scanHtmlAddresses = (from: number, to: number) => {
    let pos = from;
    while (pos < to) {
      const idx = text.indexOf("<", pos);
      if (idx < 0 || idx >= to) break;
      const tag = htmlTagAt(text, idx, to, limits);
      if (!tag) { pos = idx + 1; continue; }
      if (!tag.close && !tag.selfClosing && (tag.name === "code" || tag.name === "pre")) {
        const closer = findCloseTag(text, tag.name, tag.end, to, limits);
        pos = closer ? closer.end : to;
        continue;
      }
      if (!tag.close) {
        for (const attr of tag.attrs) {
          if (attr.name === "srcset") {
            for (const part of attr.value.split(",")) {
              const url = part.trim().split(/\s+/)[0] ?? "";
              if (url) add(url);
            }
          } else if ((URL_ATTRS as readonly string[]).includes(attr.name)) {
            add(attr.value);
          }
        }
      }
      pos = tag.end;
    }
  };
  if (tree.properties) {
    const webInText = /(?:https?|ftps?):\/\/[^\s<>)"'`\]]+|(?:mailto|tel|doi):[^\s<>)"'`\]]+/gi;
    for (const m of text.slice(tree.properties.body.from, tree.properties.body.to).matchAll(webInText)) add(m[0]);
  }
  for (const block of tree.blocks()) {
    if (block.kind === "properties" || block.kind === "code" || block.kind === "formula" || block.kind === "comment") continue;
    const loc = tree.locate(block);
    if (block.kind === "linkDefinition") { add(block.address); continue; }
    if (block.kind === "html") { scanHtmlAddresses(loc.from, loc.to); continue; }
    if (block.kind === "paragraph" || block.kind === "heading" || block.kind === "cell" || block.kind === "callout") {
      const protectedSpans: Span[] = [];
      for (const tok of tree.inline(block)) {
        if (tok.kind === "code" || tok.kind === "formula" || tok.kind === "comment") protectedSpans.push(tok);
        else if (tok.kind === "link" || tok.kind === "address") add(tok.address);
      }
      const ownSlice = block.kind === "callout" ? text.slice(loc.own.from, loc.own.to) : "";
      const rel = block.kind === "callout" && block.title ? ownSlice.indexOf(block.title) : -1;
      const start = block.kind === "callout" ? (rel >= 0 ? loc.own.from + rel : loc.own.to) : loc.from;
      const end = block.kind === "callout" ? loc.own.to : loc.to;
      if (start >= 0 && start < end && text.indexOf("<", start) >= 0) {
        let cur = start;
        for (const p of protectedSpans) {
          if (p.from > cur) scanHtmlAddresses(cur, Math.min(p.from, end));
          cur = Math.max(cur, p.to);
        }
        if (cur < end) scanHtmlAddresses(cur, end);
      }
    }
  }
  return out;
}
