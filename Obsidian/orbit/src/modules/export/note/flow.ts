import type { Block, MarkdownTree, Span } from "../../../shared/markdown/tree.ts";
import {
  isStillCellObject,
  stillRunsToPlain,
  stillTextToPlain,
  stillTextToRuns,
  type Still,
  type StillImageData,
  type StillLanguage,
  type StillRun,
  type StillTableData,
} from "../../../shared/still.ts";
import { TEXT_PART_RE, decodeEntities, type HtmlMark } from "../html.ts";

export type TextMarks = { readonly [mark in HtmlMark]?: true };

export type EmbedPiece = {
  readonly is: "embed";
  readonly name: string;
  readonly blocks: readonly Still[];
};

export type Flow = StillRun | EmbedPiece;

export type PlacedPicture = {
  readonly data: StillImageData;
  readonly width: number;
  readonly height: number;
  readonly says: string;
  readonly caption?: string;
};

export type LinkDef = {
  readonly address: string;
  readonly title: string | null;
};


export const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|bmp|webp|svg)$/i;
export const ORBIT_COMMENT_RE = /^<!--[ \t]*orbit-(?:id|container-id|task):[\s\S]*?-->$/i;
export const JOINED_CHAR_RE = /[\u3000-\u30FF\u3400-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/;
export const CJK_CHAR_RE = /[\u3400-\u9FFF\uF900-\uFAFF\u3040-\u30FF\uAC00-\uD7AF]/;
export const ATX_HEADING_RE = /^(?: {0,3}| {1,3}\t[ \t]*)(#{1,6})(?:[ \t]+|$)/;
export const CALLOUT_HEAD_RE = /^(?: {0,3}| {1,3}\t[ \t]*)> ?\[!([^\]\s]+)\]([+-]?)(?:[ \t]+|$)/;
export const EXTERNAL_URL_RE = /^(?:https?:\/\/|mailto:)/i;
export const SAFE_SCHEME_RE = /^(?:https?:|mailto:|#)/i;
export const PRIVATE_SCHEME_RE = /^(?:obsidian:|file:)/i;
export const WIKILINK_IN_PROPERTY_RE = /!?\[\[([^\]|#]*)#?([^\]|]*)(?:\|([^\]]*))?\]\]/g;
export const STANDALONE_ID_RE = /^[ \t]*\^[A-Za-z0-9-]+[ \t]*$/;

function unquoteYamlScalar(raw: string): string {
  const s = raw.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    return s.slice(1, -1).replace(/\\(["\\])/g, "$1").replace(/\\n/g, "\n");
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1).replaceAll("''", "'");
  }
  return s;
}

export function parseSimpleProperties(tree: MarkdownTree): Record<string, unknown> {
  const props = tree.properties;
  if (!props) return {};
  const result: Record<string, unknown> = {};
  for (const item of props.keys) {
    const rawBlock = tree.text.slice(item.from, item.to);
    const colon = rawBlock.indexOf(":");
    if (colon < 0) continue;
    const after = rawBlock.slice(colon + 1);
    const lines = after.split(/\r\n?|\n/);
    const first = lines[0]?.trim() ?? "";
    if (first.startsWith("[") && first.endsWith("]")) {
      const inner = first.slice(1, -1).trim();
      result[item.key] = inner
        ? inner.split(",").map(part => unquoteYamlScalar(part)).filter(Boolean)
        : [];
      continue;
    }
    if (first.length > 0) {
      result[item.key] = unquoteYamlScalar(first);
      continue;
    }
    const listItems: string[] = [];
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i]!.trim();
      if (line.startsWith("- ")) {
        const val = unquoteYamlScalar(line.slice(2));
        if (val) listItems.push(val);
      }
    }
    if (listItems.length > 0) {
      result[item.key] = listItems;
    }
  }
  return result;
}

export function asString(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value
      .replace(WIKILINK_IN_PROPERTY_RE, (_, target: string, part: string, alias?: string) => alias ?? (stripVaultPath(target) || part))
      .trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return undefined;
}

export function asStringList(value: unknown): string[] | undefined {
  if (Array.isArray(value)) {
    const items = value.map(asString).filter((v): v is string => Boolean(v));
    return items.length > 0 ? items : undefined;
  }
  const single = asString(value);
  if (!single) return undefined;
  return [single];
}

export function noteLanguage(text: string, stated?: unknown): StillLanguage {
  const explicit = asString(stated);
  if (explicit) return explicit;
  let cjk = 0;
  let latin = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (CJK_CHAR_RE.test(ch)) cjk++;
    else if ((ch >= "A" && ch <= "Z") || (ch >= "a" && ch <= "z")) latin++;
  }
  if (cjk === 0) return "en-US";
  if (latin === 0) return "zh-CN";
  return cjk * 5 >= latin || cjk >= 24 ? "zh-CN" : "en-US";
}

export function normalizeAnchorKey(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, " ");
}

export function stripVaultPath(target: string): string {
  const clean = target.replace(/\.md$/i, "").trim();
  const slash = Math.max(clean.lastIndexOf("/"), clean.lastIndexOf("\\"));
  return slash >= 0 ? clean.slice(slash + 1) : clean;
}

export function pictureName(target: string): string {
  return stripVaultPath(target).replace(IMAGE_EXT_RE, "");
}

export function privateAddressName(address: string): string {
  const file = /[?&](?:file|path)=([^&#]*)/i.exec(address)?.[1] ?? (/^file:/i.test(address) ? address : "");
  return stripVaultPath(decodeUriSafe(file));
}

export function decodeUriSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parseImageSizeToken(token: string): { width?: number; height?: number } | null {
  const m = /^(\d{1,5})(?:x(\d{1,5}))?$/i.exec(token.trim());
  if (!m) return null;
  const width = Number.parseInt(m[1]!, 10);
  if (!Number.isFinite(width) || width <= 0) return null;
  if (m[2]) {
    const height = Number.parseInt(m[2], 10);
    if (Number.isFinite(height) && height > 0) return { width, height };
  }
  return { width };
}

export function parsePictureAlias(raw: string | null): { alt: string; width?: number; height?: number } {
  if (!raw) return { alt: "" };
  const parts = raw.split("|").map(p => p.trim());
  const last = parts.at(-1) ?? "";
  const dims = parseImageSizeToken(last);
  if (dims) {
    const alt = parts.slice(0, -1).join(" | ").trim();
    return {
      alt,
      ...(dims.width !== undefined ? { width: dims.width } : {}),
      ...(dims.height !== undefined ? { height: dims.height } : {}),
    };
  }
  return { alt: raw.trim() };
}

export function scalePictureDimensions(
  naturalW: number,
  naturalH: number,
  requestedW?: number,
  requestedH?: number,
): { width: number; height: number } {
  const baseW = Number.isFinite(naturalW) && naturalW > 0 ? naturalW : 400;
  const baseH = Number.isFinite(naturalH) && naturalH > 0 ? naturalH : 240;
  if (requestedW && requestedH) return { width: requestedW, height: requestedH };
  if (requestedW) return { width: requestedW, height: Math.max(1, Math.round((baseH * requestedW) / baseW)) };
  if (requestedH) return { width: Math.max(1, Math.round((baseW * requestedH) / baseH)), height: requestedH };
  return { width: baseW, height: baseH };
}

export function computeTitleBase(tree: MarkdownTree, block: Block): number {
  const loc = tree.locate(block);
  if (block.kind === "heading") {
    if (block.setext) {
      const firstLine = tree.text.slice(loc.from, loc.own.to);
      return loc.from + (firstLine.length - firstLine.trimStart().length);
    }
    const raw = tree.text.slice(loc.from, loc.to);
    const m = ATX_HEADING_RE.exec(raw);
    if (!m) return loc.from;
    const after = raw.slice(m[0].length);
    let pad = 0;
    while (pad < after.length && (after[pad] === " " || after[pad] === "\t")) pad++;
    return loc.from + m[0].length + pad;
  }
  if (block.kind === "callout") {
    const firstLine = tree.text.slice(loc.own.from, loc.own.to);
    const m = CALLOUT_HEAD_RE.exec(firstLine);
    return m ? loc.own.from + m[0].length : loc.own.from;
  }
  return loc.from;
}

export function computeLinePrefixSkips(tree: MarkdownTree, block: Block): Span[] {
  if (block.kind !== "paragraph") return [];
  const loc = tree.locate(block);
  const raw = tree.text.slice(loc.from, loc.to);
  if (!raw.includes("\n") && !raw.includes("\r")) return [];
  const clean = tree.source(block);
  if (raw === clean) return [];

  const rawLines: { start: number; text: string }[] = [];
  const nl = /\r\n?|\n/g;
  let pos = 0;
  for (let m; (m = nl.exec(raw)); ) {
    rawLines.push({ start: pos, text: raw.slice(pos, m.index) });
    pos = nl.lastIndex;
  }
  rawLines.push({ start: pos, text: raw.slice(pos) });

  const cleanLines = clean.split(/\r\n?|\n/);
  const skips: Span[] = [];
  const count = Math.min(rawLines.length, cleanLines.length);
  for (let i = 1; i < count; i++) {
    const rl = rawLines[i]!;
    const cl = cleanLines[i]!;
    const diff = rl.text.length - cl.length;
    if (diff > 0) {
      skips.push({ from: loc.from + rl.start, to: loc.from + rl.start + diff });
    }
  }
  return skips;
}

function sameMarks(a: Extract<StillRun, { is: "text" }>, b: Extract<StillRun, { is: "text" }>): boolean {
  return (
    Boolean(a.bold) === Boolean(b.bold) &&
    Boolean(a.italic) === Boolean(b.italic) &&
    Boolean(a.code) === Boolean(b.code) &&
    a.highlight === b.highlight &&
    Boolean(a.struck) === Boolean(b.struck) &&
    Boolean(a.underline) === Boolean(b.underline) &&
    Boolean(a.sup) === Boolean(b.sup) &&
    Boolean(a.sub) === Boolean(b.sub)
  );
}

function edgeChar(piece: Flow | undefined, side: "first" | "last"): string {
  if (piece?.is === "text") return piece.text.trim().at(side === "first" ? 0 : -1) ?? "";
  if (piece?.is === "link") return edgeChar(piece.runs.at(side === "first" ? 0 : -1), side);
  return "";
}

function joinSoftLines(flow: readonly Flow[]): Flow[] {
  return flow.map((piece, index) => {
    if (piece.is !== "text" || !piece.text.includes("\n")) return piece;
    const text = piece.text.replace(/[ \t]*\n[ \t\n]*/g, (gap, offset: number) => {
      const before = piece.text[offset - 1] ?? edgeChar(flow[index - 1], "last");
      const after = piece.text[offset + gap.length] ?? edgeChar(flow[index + 1], "first");
      return !before || !after || (JOINED_CHAR_RE.test(before) && JOINED_CHAR_RE.test(after)) ? "" : " ";
    });
    return { ...piece, text };
  });
}

function mergeText(flow: readonly Flow[]): Flow[] {
  const out: Flow[] = [];
  for (const piece of flow) {
    const prev = out.at(-1);
    if (piece.is === "text" && !piece.text) continue;
    if (piece.is === "text" && prev?.is === "text" && sameMarks(prev, piece)) {
      out[out.length - 1] = { ...prev, text: prev.text + piece.text };
    } else {
      out.push(piece);
    }
  }
  return out;
}

export function tidyFlow(flow: readonly Flow[]): Flow[] {
  const pieces = joinSoftLines(mergeText(flow));
  const endsLine = (piece: Flow | undefined) => piece === undefined || piece.is === "break" || piece.is === "embed";
  return mergeText(pieces.map((piece, index) => {
    if (piece.is !== "text" || piece.code) return piece;
    let text = piece.text;
    if (index > 0 && endsLine(pieces[index - 1])) text = text.replace(/^[ \t]+/, "");
    if (index < pieces.length - 1 && endsLine(pieces[index + 1])) text = text.replace(/[ \t]+$/, "");
    return { ...piece, text };
  }));
}

export function trimLine(runs: readonly StillRun[]): StillRun[] {
  let list = [...runs];
  for (const [at, edge] of [[0, /^[ \t]+/], [-1, /[ \t]+$/]] as const) {
    for (let run = list.at(at); run; run = list.at(at)) {
      const text: string = run.is === "text" ? run.text.replace(edge, "") : "";
      if (run.is !== "break" && run.is !== "text") break;
      list = at === 0 ? list.slice(1) : list.slice(0, -1);
      if (run.is === "break" || !text) continue;
      list.splice(at === 0 ? 0 : list.length, 0, { ...run, text });
      break;
    }
  }
  return list;
}

export function splitFlow(flow: readonly Flow[]): (EmbedPiece | StillRun[])[] {
  const parts: (EmbedPiece | StillRun[])[] = [];
  let line: StillRun[] = [];
  const endLine = () => {
    const trimmed = trimLine(line);
    if (trimmed.length > 0) parts.push(trimmed);
    line = [];
  };
  for (const piece of flow) {
    if (piece.is === "embed") {
      endLine();
      parts.push(piece);
    } else {
      line.push(piece);
    }
  }
  endLine();
  return parts;
}

export function splitTitle(flow: readonly Flow[]): { readonly title: StillRun[]; readonly below: Still[] } {
  const embeds = flow.filter(piece => piece.is === "embed");
  const title = trimLine(flow.filter(piece => piece.is !== "embed"));
  const name = title.length === 0 ? embeds[0]?.name : undefined;
  return { title: name ? [{ is: "text", text: name }] : title, below: embeds.flatMap(piece => piece.blocks) };
}

export function flowToRuns(flow: readonly Flow[]): StillRun[] {
  const lines = splitFlow(flow).map(part => (Array.isArray(part) ? part : blocksToRuns(part.blocks)));
  return joinLines(lines);
}

function joinLines(lines: readonly (readonly StillRun[])[], between: StillRun = { is: "break" }): StillRun[] {
  return lines.filter(line => line.length > 0).flatMap((line, index) => (index > 0 ? [between, ...line] : [...line]));
}

export function markRuns(runs: readonly StillRun[], mark: "bold" | "struck"): StillRun[] {
  return runs.map(run =>
    run.is === "text" ? { ...run, [mark]: true } : run.is === "link" ? { ...run, runs: markRuns(run.runs, mark) } : run,
  );
}

function tableToRuns(table: StillTableData): StillRun[] {
  const rows = [table.head, ...table.rows].map(row =>
    joinLines(row.map(cell => stillTextToRuns(isStillCellObject(cell) ? cell.content : cell)), { is: "text", text: " | " }),
  );
  return joinLines([...rows, stillTextToRuns(table.caption ?? "")]);
}

function blocksToRuns(blocks: readonly Still[]): StillRun[] {
  return joinLines(blocks.map((block): StillRun[] => {
    switch (block.is) {
      case "title":
        return markRuns(stillTextToRuns(block.text), "bold");
      case "heading":
        return markRuns(stillTextToRuns(block.content), "bold");
      case "paragraph":
        return [...stillTextToRuns(block.content)];
      case "table":
        return tableToRuns(block);
      case "list":
        return joinLines(block.items.map((item, index) => {
          const number = item.number ?? (block.start ?? 1) + index;
          const lead = item.ticked !== undefined ? (item.ticked ? "☑ " : "☐ ") : block.ordered ? number + ". " : "• ";
          return joinLines([[{ is: "text", text: lead }, ...stillTextToRuns(item.content)], blocksToRuns(item.blocks ?? [])]);
        }));
      case "numbers":
        return joinLines(block.items.map(item => stillTextToRuns([item.value, item.label, item.aside].filter(Boolean).join(" "))));
      case "quote":
        return joinLines([blocksToRuns(block.blocks), stillTextToRuns(block.attribution ?? "")]);
      case "callout":
        return joinLines([markRuns(stillTextToRuns(block.title ?? ""), "bold"), blocksToRuns(block.blocks)]);
      case "code":
        return joinLines(block.code.split("\n").map(line => (line ? [{ is: "text", text: line, code: true }] : [])));
      case "math":
        return [{ is: "math", latex: block.latex }];
      case "picture":
        return joinLines([
          [{ is: "picture", data: block.data, says: block.says, widthPx: block.widthPx, heightPx: block.heightPx }],
          stillTextToRuns(block.caption ?? ""),
          block.table ? tableToRuns(block.table) : [],
        ]);
      case "state":
        return [{ is: "text", text: [block.label, block.value, block.asOf].filter(Boolean).join(" ") }];
      case "group":
        return joinLines([stillTextToRuns([block.label, block.state].filter(Boolean).join(" ")), blocksToRuns(block.blocks)]);
      case "rule":
      case "page-break":
        return [];
      default:
        return block satisfies never;
    }
  }));
}

export function makeTextRun(text: string, marks: TextMarks): StillRun {
  return {
    is: "text",
    text,
    ...(marks.bold ? { bold: true } : {}),
    ...(marks.italic ? { italic: true } : {}),
    ...(marks.code ? { code: true } : {}),
    ...(marks.highlight ? { highlight: true } : {}),
    ...(marks.struck ? { struck: true } : {}),
    ...(marks.underline ? { underline: true } : {}),
    ...(marks.sup ? { sup: true } : {}),
    ...(marks.sub ? { sub: true } : {}),
  };
}

export function pushText(raw: string, marks: TextMarks, strictLineBreaks: boolean, out: Flow[]): void {
  let text = "";
  const emit = () => {
    if (text) out.push(makeTextRun(text, marks));
    text = "";
  };
  let cursor = 0;
  for (const match of raw.matchAll(TEXT_PART_RE)) {
    text += raw.slice(cursor, match.index);
    cursor = match.index + match[0].length;
    if (match[1]) {
      text += match[1];
    } else if (match[0].startsWith("&")) {
      text += decodeEntities(match[0]);
    } else if (strictLineBreaks && !match[0].startsWith("\\") && !/ {2}$/.test(raw.slice(0, match.index))) {
      text += "\n";
    } else {
      emit();
      out.push({ is: "break" });
    }
  }
  text += raw.slice(cursor);
  emit();
}

export function codeSpanContent(raw: string): string {
  let width = 0;
  while (width < raw.length && raw[width] === "`") width++;
  const inner = raw.slice(width, raw.length - width).replace(/\r\n?|\n/g, " ");
  if (inner.length >= 2 && inner.startsWith(" ") && inner.endsWith(" ") && /[^ ]/.test(inner)) {
    return inner.slice(1, -1);
  }
  return inner;
}

export function formulaSpanContent(raw: string): string {
  if (raw.startsWith("$$") && raw.endsWith("$$") && raw.length >= 4) return raw.slice(2, -2).trim();
  if (raw.startsWith("$") && raw.endsWith("$") && raw.length >= 2) return raw.slice(1, -1).trim();
  return raw.trim();
}

export function codeBlockBody(tree: MarkdownTree, block: Extract<Block, { kind: "code" }>): string {
  const src = tree.source(block).replace(/\r\n?/g, "\n");
  if (block.fence) {
    const lines = src.split("\n");
    return lines.slice(1, block.closed ? -1 : undefined).join("\n");
  }
  return src
    .split("\n")
    .map(line => (line.startsWith("\t") ? line.slice(1) : line.startsWith("    ") ? line.slice(4) : line))
    .join("\n");
}

export function formulaBlockBody(tree: MarkdownTree, block: Block): string {
  const src = tree.source(block).replace(/\r\n?/g, "\n").trim();
  let body = src;
  if (body.startsWith("$$")) body = body.slice(2);
  if (body.endsWith("$$")) body = body.slice(0, -2);
  return body.trim();
}

export function collectLinkDefinitions(tree: MarkdownTree): Map<string, LinkDef> {
  const defs = new Map<string, LinkDef>();
  for (const block of tree.blocks()) {
    if (block.kind === "linkDefinition") {
      const key = block.label.trim().toLowerCase();
      if (!defs.has(key)) defs.set(key, { address: block.address, title: block.title });
    }
  }
  return defs;
}

export function collectFootnoteDefinitions(tree: MarkdownTree): Map<string, Extract<Block, { kind: "footnote" }>> {
  const defs = new Map<string, Extract<Block, { kind: "footnote" }>>();
  for (const block of tree.blocks()) {
    if (block.kind === "footnote" && !defs.has(block.label)) {
      defs.set(block.label, block);
    }
  }
  return defs;
}
