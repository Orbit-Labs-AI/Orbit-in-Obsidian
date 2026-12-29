import type {
  Block,
  Heading,
  Inline,
  MarkdownTree,
  Mark,
  Span,
} from "../../shared/markdown/tree.ts";
import {
  isStillCellObject,
  stillRunsToPlain,
  stillTextToPlain,
  stillTextToRuns,
  type Still,
  type StillAlign,
  type StillCell,
  type StillDocument,
  type StillFootnote,
  type StillImageData,
  type StillLanguage,
  type StillListItem,
  type StillMeta,
  type StillRun,
  type StillTableData,
  type StillText,
} from "../../shared/still.ts";
import {
  TEXT_PART_RE,
  closingTag,
  decodeEntities,
  dropsContent,
  htmlMark,
  losesNothing,
  scanHtml,
  startsLine,
  type HtmlMark,
  type HtmlPiece,
  type HtmlTag,
} from "./html.ts";
import { placeFor } from "../../shared/markdown/place.ts";
import { walkStill } from "./still-walk.ts";

export type ExportOmissionKind =
  | "properties"
  | "comment"
  | "html-comment"
  | "block-id"
  | "orbit-mark"
  | "vault-link"
  | "embed-missing"
  | "embed-cycle"
  | "embed-depth"
  | "picture-missing"
  | "mermaid-fallback"
  | "orbit-block-fallback"
  | "footnote-unused"
  | "html-omitted";

export interface ExportOmission {
  readonly kind: ExportOmissionKind;
  readonly count: number;
  readonly message: { readonly zh: string; readonly en: string };
  readonly samples: readonly string[];
}

export interface NoteEmbedTarget {
  readonly target: string;
  readonly heading: string | null;
  readonly block: string | null;
  readonly alias: string | null;
}

export interface ResolvedNoteEmbed {
  readonly key: string;
  readonly title?: string;
  readonly tree: MarkdownTree;
}

export interface ResolvedPicture {
  readonly data: StillImageData;
  readonly width: number;
  readonly height: number;
  readonly says?: string;
}

export interface ResolvedMermaid {
  readonly data: StillImageData;
  readonly width: number;
  readonly height: number;
  readonly says?: string;
}

export interface NoteExportWays {
  readonly path?: string;
  readonly title?: string;
  readonly language?: StillLanguage;
  readonly today?: () => string;
  readonly parseProperties?: (yaml: string) => Record<string, unknown> | null;
  readonly maxEmbedDepth?: number;
  readonly strictLineBreaks?: boolean;
  readonly note?: (
    ref: NoteEmbedTarget, from: string,
  ) => ResolvedNoteEmbed | null | undefined | Promise<ResolvedNoteEmbed | null | undefined>;
  readonly picture?: (ref: {
    readonly target: string;
    readonly alt: string;
    readonly width?: number;
    readonly height?: number;
  }) => ResolvedPicture | null | undefined | Promise<ResolvedPicture | null | undefined>;
  readonly mermaid?: (
    source: string,
  ) => ResolvedMermaid | null | undefined | Promise<ResolvedMermaid | null | undefined>;
  readonly orbit?: (spec: {
    readonly file: string;
    readonly at: string;
    readonly info: string;
    readonly source: string;
  }) => readonly Still[] | Still | null | undefined | Promise<readonly Still[] | Still | null | undefined>;
}

export interface FromNoteResult {
  readonly doc: StillDocument;
  readonly omissions: readonly ExportOmission[];
}

type TextMarks = { readonly [mark in HtmlMark]?: true };

type EmbedPiece = {
  readonly is: "embed";
  readonly name: string;
  readonly blocks: readonly Still[];
};

type Flow = StillRun | EmbedPiece;

type PlacedPicture = {
  readonly data: StillImageData;
  readonly width: number;
  readonly height: number;
  readonly says: string;
  readonly caption?: string;
};

type LinkDef = {
  readonly address: string;
  readonly title: string | null;
};

type OmissionEntry = {
  count: number;
  samples: string[];
};

const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|bmp|webp|svg)$/i;
const ORBIT_COMMENT_RE = /^<!--[ \t]*orbit-(?:id|container-id|task):[\s\S]*?-->$/i;
const JOINED_CHAR_RE = /[\u3000-\u30FF\u3400-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/;
const CJK_CHAR_RE = /[\u3400-\u9FFF\uF900-\uFAFF\u3040-\u30FF\uAC00-\uD7AF]/;
const ATX_HEADING_RE = /^(?: {0,3}| {1,3}\t[ \t]*)(#{1,6})(?:[ \t]+|$)/;
const CALLOUT_HEAD_RE = /^(?: {0,3}| {1,3}\t[ \t]*)> ?\[!([^\]\s]+)\]([+-]?)(?:[ \t]+|$)/;
const EXTERNAL_URL_RE = /^(?:https?:\/\/|mailto:)/i;
const SAFE_SCHEME_RE = /^(?:https?:|mailto:|#)/i;
const PRIVATE_SCHEME_RE = /^(?:obsidian:|file:)/i;
const WIKILINK_IN_PROPERTY_RE = /!?\[\[([^\]|#]*)#?([^\]|]*)(?:\|([^\]]*))?\]\]/g;
const STANDALONE_ID_RE = /^[ \t]*\^[A-Za-z0-9-]+[ \t]*$/;

export function describeOmission(kind: ExportOmissionKind, count: number, samples: readonly string[]): ExportOmission {
  return { kind, count, samples, message: omissionMessage(kind, count, samples) };
}

function omissionMessage(kind: ExportOmissionKind, count: number, samples: readonly string[]): { zh: string; en: string } {
  const sampleTail = samples.length > 0 ? "：" + samples.join("、") : "";
  const sampleTailEn = samples.length > 0 ? ": " + samples.join(", ") : "";
  switch (kind) {
    case "properties":
      return {
        zh: `已移除笔记属性（${count} 项）`,
        en: `Note properties omitted (${count} ${count === 1 ? "field" : "fields"})`,
      };
    case "comment":
      return {
        zh: `已移除笔记注释（${count} 处）`,
        en: `Obsidian comments omitted (${count})`,
      };
    case "html-comment":
      return {
        zh: `已移除 HTML 注释（${count} 处）`,
        en: `HTML comments omitted (${count})`,
      };
    case "block-id":
      return {
        zh: `已移除块引用标记 ^id（${count} 处）`,
        en: `Block IDs (^id) omitted (${count})`,
      };
    case "orbit-mark":
      return {
        zh: `已移除 Orbit 内部隐藏标记（${count} 处）`,
        en: `Hidden Orbit marks omitted (${count})`,
      };
    case "vault-link":
      return {
        zh: `已将指向库内其他笔记的链接转为纯文字（${count} 处）`,
        en: `Links to other notes converted to plain text (${count})`,
      };
    case "embed-missing":
      return {
        zh: `未能找到嵌入的笔记或片段（${count} 处）${sampleTail}`,
        en: `Embedded notes or sections could not be found (${count})${sampleTailEn}`,
      };
    case "embed-cycle":
      return {
        zh: `已跳过循环嵌入的笔记（${count} 处）${sampleTail}`,
        en: `Circular note embeds skipped (${count})${sampleTailEn}`,
      };
    case "embed-depth":
      return {
        zh: `已跳过超出嵌套层数限制的嵌入（${count} 处）${sampleTail}`,
        en: `Nested embeds beyond depth limit skipped (${count})${sampleTailEn}`,
      };
    case "picture-missing":
      return {
        zh: `未能读取图片（${count} 张）${sampleTail}`,
        en: `Pictures could not be loaded (${count})${sampleTailEn}`,
      };
    case "mermaid-fallback":
      return {
        zh: `Mermaid 图表无法渲染，已保留源码（${count} 处）`,
        en: `Mermaid diagrams could not be rendered and were kept as code (${count})`,
      };
    case "orbit-block-fallback":
      return {
        zh: `交互式 Orbit 块无法冻结，已省略（${count} 处）${sampleTail}`,
        en: `Interactive Orbit blocks could not be frozen and were omitted (${count})${sampleTailEn}`,
      };
    case "footnote-unused":
      return {
        zh: `没有正文引用的脚注未写入（${count} 条）${sampleTail}`,
        en: `Footnotes that nothing refers to were left out (${count})${sampleTailEn}`,
      };
    case "html-omitted":
      return {
        zh: `已省略原始 HTML 片段（${count} 处）${sampleTail}`,
        en: `Raw HTML fragments omitted (${count})${sampleTailEn}`,
      };
  }
}

class OmissionLog {
  private readonly map = new Map<ExportOmissionKind, OmissionEntry>();

  add(kind: ExportOmissionKind, amount = 1, sample?: string): void {
    if (amount <= 0) return;
    let entry = this.map.get(kind);
    if (!entry) {
      entry = { count: 0, samples: [] };
      this.map.set(kind, entry);
    }
    entry.count += amount;
    if (sample) {
      const cleaned = sample.trim().slice(0, 80);
      if (cleaned && entry.samples.length < 5 && !entry.samples.includes(cleaned)) {
        entry.samples.push(cleaned);
      }
    }
  }

  list(): readonly ExportOmission[] {
    return Array.from(this.map, ([kind, entry]) => describeOmission(kind, entry.count, entry.samples));
  }
}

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

function parseSimpleProperties(tree: MarkdownTree): Record<string, unknown> {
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

function asString(value: unknown): string | undefined {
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

function asStringList(value: unknown): string[] | undefined {
  if (Array.isArray(value)) {
    const items = value.map(asString).filter((v): v is string => Boolean(v));
    return items.length > 0 ? items : undefined;
  }
  const single = asString(value);
  if (!single) return undefined;
  return [single];
}

function detectLanguage(text: string): StillLanguage {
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

function normalizeAnchorKey(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, " ");
}

function stripVaultPath(target: string): string {
  const clean = target.replace(/\.md$/i, "").trim();
  const slash = Math.max(clean.lastIndexOf("/"), clean.lastIndexOf("\\"));
  return slash >= 0 ? clean.slice(slash + 1) : clean;
}

function pictureName(target: string): string {
  return stripVaultPath(target).replace(IMAGE_EXT_RE, "");
}

function privateAddressName(address: string): string {
  const file = /[?&](?:file|path)=([^&#]*)/i.exec(address)?.[1] ?? (/^file:/i.test(address) ? address : "");
  return stripVaultPath(decodeUriSafe(file));
}

function decodeUriSafe(value: string): string {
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

function parsePictureAlias(raw: string | null): { alt: string; width?: number; height?: number } {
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

function scalePictureDimensions(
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

function computeTitleBase(tree: MarkdownTree, block: Block): number {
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

function computeLinePrefixSkips(tree: MarkdownTree, block: Block): Span[] {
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

function tidyFlow(flow: readonly Flow[]): Flow[] {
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

function trimLine(runs: readonly StillRun[]): StillRun[] {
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

function splitFlow(flow: readonly Flow[]): (EmbedPiece | StillRun[])[] {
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

function splitTitle(flow: readonly Flow[]): { readonly title: StillRun[]; readonly below: Still[] } {
  const embeds = flow.filter(piece => piece.is === "embed");
  const title = trimLine(flow.filter(piece => piece.is !== "embed"));
  const name = title.length === 0 ? embeds[0]?.name : undefined;
  return { title: name ? [{ is: "text", text: name }] : title, below: embeds.flatMap(piece => piece.blocks) };
}

function flowToRuns(flow: readonly Flow[]): StillRun[] {
  const lines = splitFlow(flow).map(part => (Array.isArray(part) ? part : blocksToRuns(part.blocks)));
  return joinLines(lines);
}

function joinLines(lines: readonly (readonly StillRun[])[], between: StillRun = { is: "break" }): StillRun[] {
  return lines.filter(line => line.length > 0).flatMap((line, index) => (index > 0 ? [between, ...line] : [...line]));
}

function markRuns(runs: readonly StillRun[], mark: "bold" | "struck"): StillRun[] {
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

function makeTextRun(text: string, marks: TextMarks): StillRun {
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

function pushText(raw: string, marks: TextMarks, strictLineBreaks: boolean, out: Flow[]): void {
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

function codeSpanContent(raw: string): string {
  let width = 0;
  while (width < raw.length && raw[width] === "`") width++;
  const inner = raw.slice(width, raw.length - width).replace(/\r\n?|\n/g, " ");
  if (inner.length >= 2 && inner.startsWith(" ") && inner.endsWith(" ") && /[^ ]/.test(inner)) {
    return inner.slice(1, -1);
  }
  return inner;
}

function formulaSpanContent(raw: string): string {
  if (raw.startsWith("$$") && raw.endsWith("$$") && raw.length >= 4) return raw.slice(2, -2).trim();
  if (raw.startsWith("$") && raw.endsWith("$") && raw.length >= 2) return raw.slice(1, -1).trim();
  return raw.trim();
}

function codeBlockBody(tree: MarkdownTree, block: Extract<Block, { kind: "code" }>): string {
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

function formulaBlockBody(tree: MarkdownTree, block: Block): string {
  const src = tree.source(block).replace(/\r\n?/g, "\n").trim();
  let body = src;
  if (body.startsWith("$$")) body = body.slice(2);
  if (body.endsWith("$$")) body = body.slice(0, -2);
  return body.trim();
}

function collectLinkDefinitions(tree: MarkdownTree): Map<string, LinkDef> {
  const defs = new Map<string, LinkDef>();
  for (const block of tree.blocks()) {
    if (block.kind === "linkDefinition") {
      const key = block.label.trim().toLowerCase();
      if (!defs.has(key)) defs.set(key, { address: block.address, title: block.title });
    }
  }
  return defs;
}

function collectFootnoteDefinitions(tree: MarkdownTree): Map<string, Extract<Block, { kind: "footnote" }>> {
  const defs = new Map<string, Extract<Block, { kind: "footnote" }>>();
  for (const block of tree.blocks()) {
    if (block.kind === "footnote" && !defs.has(block.label)) {
      defs.set(block.label, block);
    }
  }
  return defs;
}

interface ConverterState {
  readonly ways: NoteExportWays;
  readonly omissions: OmissionLog;
  readonly maxEmbedDepth: number;
  readonly footnotes: StillFootnote[];
  readonly emittedFootnoteIds: Set<string>;
  readonly referencedFootnotes: { id: string; block: Extract<Block, { kind: "footnote" }>; file: string; tree: MarkdownTree; linkDefs: Map<string, LinkDef>; anchors: Map<string, string>; fnPrefix: string }[];
  inlineFootnoteSerial: number;
  headingSerial: number;
  embedSerial: number;
  readonly countedMarkOffsets: WeakMap<MarkdownTree, Set<number>>;
}

function recordBlockMarks(tree: MarkdownTree, block: Block, state: ConverterState): readonly Mark[] {
  const marks = tree.marks(block);
  if (marks.length === 0) return marks;
  let seen = state.countedMarkOffsets.get(tree);
  if (!seen) {
    seen = new Set<number>();
    state.countedMarkOffsets.set(tree, seen);
  }
  for (const m of marks) {
    if (seen.has(m.from)) continue;
    seen.add(m.from);
    if (m.kind === "id") state.omissions.add("block-id");
    else state.omissions.add("orbit-mark");
  }
  return marks;
}

interface DocContext {
  readonly file: string;
  readonly tree: MarkdownTree;
  readonly linkDefs: Map<string, LinkDef>;
  readonly footnoteDefs: Map<string, Extract<Block, { kind: "footnote" }>>;
  readonly anchors: Map<string, string>;
  readonly headingIds: Map<Heading, string>;
  readonly blockIds: Map<Block, string>;
  readonly fnPrefix: string;
  readonly depth: number;
  readonly ancestors: ReadonlySet<string>;
}

function buildDocContext(
  tree: MarkdownTree,
  state: ConverterState,
  fnPrefix: string,
  depth: number,
  ancestors: ReadonlySet<string>,
  file: string,
): DocContext {
  const linkDefs = collectLinkDefinitions(tree);
  const footnoteDefs = collectFootnoteDefinitions(tree);
  const anchors = new Map<string, string>();
  const headingIds = new Map<Heading, string>();
  const blockIds = new Map<Block, string>();

  for (const block of tree.blocks()) {
    if (block.kind === "heading") {
      const id = "h-" + ++state.headingSerial;
      headingIds.set(block, id);
      const plain = tree.plainText(block).trim();
      if (plain) {
        const key = normalizeAnchorKey(plain);
        if (!anchors.has(key)) anchors.set(key, id);
      }
      for (const mark of tree.marks(block)) {
        if (mark.kind === "id" && !anchors.has("^" + mark.value)) {
          anchors.set("^" + mark.value, id);
        }
      }
    } else {
      let id: string | undefined;
      for (const mark of tree.marks(block)) {
        if (mark.kind === "id") {
          if (!id) {
            id = "b-" + ++state.headingSerial;
            blockIds.set(block, id);
          }
          if (!anchors.has("^" + mark.value)) {
            anchors.set("^" + mark.value, id);
          }
        }
      }
    }
  }

  return { tree, file, linkDefs, footnoteDefs, anchors, headingIds, blockIds, fnPrefix, depth, ancestors };
}

function noteUnusedFootnotes(ctx: DocContext, state: ConverterState): void {
  for (const [label, block] of ctx.footnoteDefs) {
    if (state.emittedFootnoteIds.has(ctx.fnPrefix + label)) continue;
    state.omissions.add("footnote-unused", 1, ctx.tree.source(block).replace(/^\[\^[^\]]*\]:/, ""));
  }
}

function delimiterLength(tok: Inline): number {
  if (tok.kind === "highlight") return 2;
  if (tok.kind === "emphasis") return tok.style === "italic" ? 1 : 2;
  return 0;
}

function markForInline(tok: Inline): keyof TextMarks | null {
  if (tok.kind === "highlight") return "highlight";
  if (tok.kind === "emphasis") {
    if (tok.style === "bold") return "bold";
    if (tok.style === "italic") return "italic";
    return "struck";
  }
  return null;
}

type StyledSpan = { readonly from: number; readonly to: number; readonly mark: keyof TextMarks };

type Atom = Inline | HtmlPiece;

function atomsBetween(
  tree: MarkdownTree,
  tokens: readonly Inline[],
  from: number,
  to: number,
): { readonly atoms: readonly Atom[]; readonly marks: readonly Inline[] } {
  const isMark = (token: Inline) => token.kind === "emphasis" || token.kind === "highlight";
  const inside = tokens.filter(token => token.from >= from && token.to <= to);
  const pieces = scanHtml(tree.text.slice(from, to), "line").map(piece => ({ ...piece, from: piece.from + from, to: piece.to + from }));
  const candidates: Atom[] = [...inside.filter(token => !isMark(token)), ...pieces].sort((a, b) => a.from - b.from || b.to - a.to);

  const atoms: Atom[] = [];
  for (const atom of candidates) {
    if (atom.from >= (atoms.at(-1)?.to ?? from)) atoms.push(atom);
  }
  const tags = atoms.filter(atom => atom.kind === "tag" && "closing" in atom);
  const cutsTag = (at: number) => tags.some(tag => at >= tag.from && at < tag.to);
  return { atoms, marks: inside.filter(token => isMark(token) && !cutsTag(token.from) && !cutsTag(token.to - 1)) };
}

const isTag = (atom: Atom | undefined): atom is HtmlTag => atom?.kind === "tag" && "closing" in atom;

function tagSpans(atoms: readonly Atom[], end: number): StyledSpan[] {
  const spans: StyledSpan[] = [];
  const open: { readonly from: number; readonly mark: HtmlMark }[] = [];
  for (const tag of atoms.filter(isTag)) {
    const mark = htmlMark(tag.name);
    if (!mark) continue;
    if (!tag.closing) {
      open.push({ from: tag.to, mark });
      continue;
    }
    const index = open.map(item => item.mark).lastIndexOf(mark);
    if (index >= 0) spans.push({ ...open.splice(index, 1)[0]!, to: tag.from });
  }
  return [...spans, ...open.map(item => ({ ...item, to: end }))];
}

function noteComment(state: ConverterState, raw: string): void {
  state.omissions.add(ORBIT_COMMENT_RE.test(raw) ? "orbit-mark" : raw.startsWith("<!--") ? "html-comment" : "comment");
}

function linkRuns(
  ctx: DocContext,
  state: ConverterState,
  address: string,
  title: string | null,
  runs: readonly StillRun[],
): StillRun[] {
  if (address.startsWith("#")) {
    const to = ctx.anchors.get(normalizeAnchorKey(decodeUriSafe(address.slice(1))));
    return to ? [{ is: "link", to, internal: true, runs }] : [...runs];
  }
  if (SAFE_SCHEME_RE.test(address)) return [{ is: "link", to: address, runs, ...(title ? { title } : {}) }];
  state.omissions.add("vault-link");
  return [...runs];
}

function pictureRun(picture: PlacedPicture): Extract<StillRun, { is: "picture" }> {
  return { is: "picture", data: picture.data, widthPx: picture.width, heightPx: picture.height, says: picture.says };
}

function pictureBlock(picture: PlacedPicture): Still {
  return { ...pictureRun(picture), ...(picture.caption ? { caption: picture.caption } : {}) };
}

function resolveHtmlPicture(state: ConverterState, tag: HtmlTag): Promise<PlacedPicture | null> {
  const size = (name: string) => Number.parseInt(tag.attributes.get(name) ?? "", 10) || undefined;
  return resolvePicture(
    state,
    decodeUriSafe(tag.attributes.get("src") ?? ""),
    tag.attributes.get("alt") ?? "",
    size("width"),
    size("height"),
  );
}

async function renderInlineRange(
  ctx: DocContext,
  state: ConverterState,
  rangeFrom: number,
  rangeTo: number,
  allTokens: readonly Inline[],
  hiddenSpans: readonly Span[],
  styledSpans: readonly StyledSpan[],
  baseMarks: TextMarks,
): Promise<Flow[]> {
  const { tree } = ctx;
  const flow: Flow[] = [];
  const { atoms, marks } = atomsBetween(tree, allTokens, rangeFrom, rangeTo);

  const localHidden: Span[] = hiddenSpans
    .filter(s => s.to > rangeFrom && s.from < rangeTo)
    .map(s => ({ from: Math.max(rangeFrom, s.from), to: Math.min(rangeTo, s.to) }));
  const localStyled: StyledSpan[] = [
    ...styledSpans.filter(s => s.to > rangeFrom && s.from < rangeTo),
    ...tagSpans(atoms, rangeTo),
  ];

  for (const token of marks) {
    const width = delimiterLength(token);
    const mark = markForInline(token);
    if (width === 0 || !mark) continue;
    localHidden.push({ from: token.from, to: token.from + width }, { from: token.to - width, to: token.to });
    if (token.from + width < token.to - width) {
      localStyled.push({ from: token.from + width, to: token.to - width, mark });
    }
  }

  const marksAt = (pos: number): TextMarks => {
    const active = localStyled.filter(s => pos >= s.from && pos < s.to).map(s => [s.mark, true] as const);
    return { ...baseMarks, ...Object.fromEntries(active) };
  };

  const renderInside = async (from: number, to: number, base: TextMarks) =>
    flowToRuns(await renderInlineRange(ctx, state, from, to, allTokens, localHidden, localStyled, base));

  const emitGap = (gapFrom: number, gapTo: number) => {
    if (gapFrom >= gapTo) return;
    const cuts = new Set<number>([gapFrom, gapTo]);
    for (const span of [...localHidden, ...localStyled]) {
      for (const at of [span.from, span.to]) if (at > gapFrom && at < gapTo) cuts.add(at);
    }
    const points = Array.from(cuts).sort((a, b) => a - b);
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i]!;
      const b = points[i + 1]!;
      if (localHidden.some(h => a >= h.from && b <= h.to)) continue;
      pushText(tree.text.slice(a, b), marksAt(a), state.ways.strictLineBreaks ?? false, flow);
    }
  };

  const renderTag = async (tag: HtmlTag): Promise<number> => {
    const end = closingTag(atoms.filter(isTag), atoms.filter(isTag).indexOf(tag));
    if (tag.closing) {
      if (startsLine(tag.name)) startLine();
    } else if (tag.name === "br") {
      flow.push({ is: "break" });
    } else if (tag.name === "img") {
      const picture = await resolveHtmlPicture(state, tag);
      if (picture) flow.push(pictureRun(picture));
    } else if (tag.name === "a" && end && tag.attributes.has("href")) {
      const inner = await renderInside(tag.to, end.from, marksAt(tag.from));
      flow.push(...linkRuns(ctx, state, tag.attributes.get("href")!, tag.attributes.get("title") ?? null, inner));
      return end.to;
    } else if (startsLine(tag.name)) {
      startLine();
    } else if (!losesNothing(tag.name)) {
      const to = dropsContent(tag.name) && end ? end.to : tag.to;
      state.omissions.add("html-omitted", 1, tree.text.slice(tag.from, to));
      return to;
    }
    return tag.to;
  };

  const startLine = () => {
    if (flow.length > 0 && flow.at(-1)!.is !== "break") flow.push({ is: "break" });
  };

  const renderToken = async (tok: Inline): Promise<void> => {
    const activeMarks = marksAt(tok.from);
    const source = tree.text.slice(tok.from, tok.to);
    switch (tok.kind) {
      case "emphasis":
      case "highlight":
        return;
      case "comment":
        noteComment(state, source);
        return;
      case "code":
        flow.push(makeTextRun(codeSpanContent(source), { ...activeMarks, code: true }));
        return;
      case "formula": {
        const latex = formulaSpanContent(source);
        if (latex) flow.push({ is: "math", latex });
        return;
      }
      case "tag":
        flow.push(makeTextRun("#" + tok.name, activeMarks));
        return;
      case "address": {
        if (PRIVATE_SCHEME_RE.test(tok.address)) {
          state.omissions.add("vault-link");
          const name = privateAddressName(tok.address);
          if (name) flow.push(makeTextRun(name, activeMarks));
          return;
        }
        const to = tok.address.startsWith("www.") ? "https://" + tok.address : tok.address;
        flow.push({ is: "link", to, runs: [makeTextRun(tok.address, activeMarks)] });
        return;
      }
      case "footnote":
        flow.push(tok.inline ? await inlineFootnote(tok) : namedFootnote(tok, source, activeMarks));
        return;
      case "wikilink":
        await renderWikilink(tok, activeMarks);
        return;
      case "link":
        await renderLink(tok, tok.address, tok.title, activeMarks);
        return;
      case "reference": {
        const def = ctx.linkDefs.get(tok.reference.trim().toLowerCase());
        if (def) await renderLink(tok, def.address, def.title, activeMarks);
        else flow.push(makeTextRun(source, activeMarks));
        return;
      }
      default:
        return tok satisfies never;
    }
  };

  const inlineFootnote = async (tok: Extract<Inline, { kind: "footnote" }>): Promise<StillRun> => {
    const id = "inline-" + ++state.inlineFootnoteSerial;
    const inner = trimLine(await renderInside(tok.from + 2, tok.to - 1, {}));
    state.emittedFootnoteIds.add(id);
    state.footnotes.push({
      id,
      blocks: [{ is: "paragraph", content: inner.length > 0 ? inner : [{ is: "text", text: tok.label }] }],
    });
    return { is: "footnote", id };
  };

  const namedFootnote = (tok: Extract<Inline, { kind: "footnote" }>, source: string, activeMarks: TextMarks): StillRun => {
    const id = ctx.fnPrefix + tok.label;
    const def = ctx.footnoteDefs.get(tok.label);
    if (!def) return makeTextRun(source, activeMarks);
    if (!state.emittedFootnoteIds.has(id)) {
      state.emittedFootnoteIds.add(id);
      state.referencedFootnotes.push({
        id,
        block: def,
        file: ctx.file, tree: ctx.tree,
        linkDefs: ctx.linkDefs,
        anchors: ctx.anchors,
        fnPrefix: ctx.fnPrefix,
      });
    }
    return { is: "footnote", id };
  };

  const renderWikilink = async (tok: Extract<Inline, { kind: "wikilink" }>, activeMarks: TextMarks): Promise<void> => {
    if (tok.embed && IMAGE_EXT_RE.test(tok.target)) {
      const { alt, width, height } = parsePictureAlias(tok.alias);
      const picture = await resolvePicture(state, tok.target, alt, width, height);
      if (picture) flow.push(pictureRun(picture));
      return;
    }
    if (tok.embed) {
      flow.push({ is: "embed", name: embedName(tok), blocks: await resolveNoteEmbed(ctx, state, tok) });
      return;
    }
    if (!tok.target) {
      const anchorKey = tok.block ? "^" + tok.block : tok.heading ? normalizeAnchorKey(tok.heading) : "";
      const words = tok.alias ?? tok.heading ?? (tok.block ? "^" + tok.block : "");
      const to = anchorKey ? ctx.anchors.get(anchorKey) : undefined;
      if (!words) return;
      const run = makeTextRun(words, activeMarks);
      flow.push(to ? { is: "link", to, internal: true, runs: [run] } : run);
      return;
    }
    const name = stripVaultPath(tok.target);
    const words = tok.alias?.trim() || (tok.heading ? name + " > " + tok.heading : name);
    state.omissions.add("vault-link");
    if (words) flow.push(makeTextRun(words, activeMarks));
  };

  const renderLink = async (
    tok: Extract<Inline, { kind: "link" | "reference" }>,
    source: string,
    title: string | null,
    activeMarks: TextMarks,
  ): Promise<void> => {
    const address = decodeEntities(source);
    if (tok.embed) {
      const { alt, width, height } = parsePictureAlias(decodeEntities(tok.label));
      const picture = await resolvePicture(state, decodeUriSafe(address), alt, width, height);
      if (picture) flow.push(pictureRun(picture));
      return;
    }
    const labelFrom = tok.from + 1;
    const inner = await renderInside(labelFrom, labelFrom + tok.label.length, activeMarks);
    const fallback = EXTERNAL_URL_RE.test(address) ? address : stripVaultPath(decodeUriSafe(address));
    flow.push(...linkRuns(ctx, state, address, title, inner.length > 0 ? inner : [makeTextRun(fallback, activeMarks)]));
  };

  let cursor = rangeFrom;
  for (const atom of atoms) {
    if (atom.from < cursor) continue;
    emitGap(cursor, atom.from);
    cursor = atom.to;
    if (isTag(atom)) cursor = await renderTag(atom);
    else if (atom.kind === "html-comment") noteComment(state, tree.text.slice(atom.from, atom.to));
    else await renderToken(atom as Inline);
  }
  emitGap(cursor, rangeTo);
  return tidyFlow(flow);
}

const TITLE_LEVELS = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;

async function convertHtml(ctx: DocContext, state: ConverterState, raw: string): Promise<Still[]> {
  const out: Still[] = [];
  const pieces = scanHtml(raw, "block");
  const open: { readonly tag: HtmlTag; items: number }[] = [];
  const placed = new Map<StillRun, PlacedPicture>();
  let line: StillRun[] = [];
  let lead = "";
  let cells = 0;

  const innermost = (...names: readonly string[]) => open.filter(item => names.includes(item.tag.name)).at(-1);
  const endLine = () => {
    const content = trimLine(tidyFlow(line).filter(piece => piece.is !== "embed"));
    line = [];
    const first = content[0];
    if (!first) return;
    const level = TITLE_LEVELS.findIndex(name => innermost(name)) + 1;
    const picture = content.length === 1 ? placed.get(first) : undefined;
    const align = open.map(({ tag }) =>
      tag.name === "center" ? "center" : tag.attributes.get("align") ?? /text-align:\s*(\w+)/i.exec(tag.attributes.get("style") ?? "")?.[1],
    ).filter(value => value === "left" || value === "center" || value === "right").at(-1);
    if (picture) out.push(pictureBlock(picture));
    else if (level > 0) out.push({ is: "heading", level: level as 1 | 2 | 3 | 4 | 5 | 6, content });
    else out.push({ is: "paragraph", content, ...(align ? { align } : {}) });
  };
  const pushRuns = (runs: readonly StillRun[]) => {
    if (lead) line.push({ is: "text", text: lead });
    lead = "";
    const href = innermost("a")?.tag.attributes.get("href");
    line.push(...(href ? linkRuns(ctx, state, href, null, runs) : runs));
  };
  const pushWords = (words: string) => {
    const said = words.replace(/[ \t\r\n\f]+/g, " ");
    if (!said.trim() && line.length === 0) return;
    const marks = open.flatMap(({ tag }) => htmlMark(tag.name) ?? (tag.name === "summary" || tag.name === "th" ? "bold" : []));
    pushRuns([makeTextRun(decodeEntities(said), Object.fromEntries(marks.map(mark => [mark, true])))]);
  };

  let cursor = 0;
  for (const [index, piece] of pieces.entries()) {
    if (piece.from < cursor) continue;
    pushWords(raw.slice(cursor, piece.from));
    cursor = piece.to;
    if (piece.kind === "html-comment") {
      noteComment(state, raw.slice(piece.from, piece.to));
      continue;
    }
    if (startsLine(piece.name)) endLine();
    if (piece.closing) {
      const at = open.map(item => item.tag.name).lastIndexOf(piece.name);
      if (at >= 0) open.splice(at);
      continue;
    }
    const end = closingTag(pieces, index);
    if (piece.name === "br") {
      line.push({ is: "break" });
    } else if (piece.name === "hr") {
      endLine();
      out.push({ is: "rule" });
    } else if (piece.name === "img") {
      const picture = await resolveHtmlPicture(state, piece);
      if (!picture) continue;
      const run = pictureRun(picture);
      placed.set(run, picture);
      pushRuns([run]);
    } else if (piece.name === "pre") {
      cursor = end?.to ?? raw.length;
      const inner = raw.slice(piece.to, end?.from ?? raw.length);
      const words = scanHtml(inner, "block").reduceRight((text, tag) => text.slice(0, tag.from) + text.slice(tag.to), inner);
      out.push({ is: "code", code: decodeEntities(words).replace(/^\r?\n|\r?\n$/g, "") });
    } else if (dropsContent(piece.name)) {
      cursor = end?.to ?? raw.length;
      state.omissions.add("html-omitted", 1, raw.slice(piece.from, cursor));
    } else {
      if (!losesNothing(piece.name)) state.omissions.add("html-omitted", 1, raw.slice(piece.from, piece.to));
      if (piece.name === "tr") cells = 0;
      if ((piece.name === "td" || piece.name === "th") && cells++ > 0) line.push({ is: "text", text: " | " });
      const list = piece.name === "li" ? innermost("ol", "ul") : undefined;
      if (piece.name === "li") lead = list?.tag.name === "ol" ? ++list.items + ". " : "• ";
      open.push({ tag: piece, items: 0 });
    }
  }
  pushWords(raw.slice(cursor));
  endLine();
  return out;
}

async function resolvePicture(
  state: ConverterState,
  target: string,
  alt: string,
  width?: number,
  height?: number,
): Promise<PlacedPicture | null> {
  if (!state.ways.picture) {
    state.omissions.add("picture-missing", 1, stripVaultPath(target));
    return null;
  }
  try {
    const res = await state.ways.picture({
      target,
      alt,
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
    });
    if (!res) {
      state.omissions.add("picture-missing", 1, stripVaultPath(target));
      return null;
    }
    const scaled = scalePictureDimensions(res.width, res.height, width, height);
    const says = alt || res.says || pictureName(target);
    return {
      data: res.data,
      width: scaled.width,
      height: scaled.height,
      says,
      ...(alt ? { caption: alt } : {}),
    };
  } catch {
    state.omissions.add("picture-missing", 1, stripVaultPath(target));
    return null;
  }
}

function embedName(ref: NoteEmbedTarget): string {
  return ref.alias?.trim() || ref.heading || stripVaultPath(ref.target) || ref.block || "";
}

async function resolveNoteEmbed(
  ctx: DocContext,
  state: ConverterState,
  ref: NoteEmbedTarget,
): Promise<Still[]> {
  let resolved: ResolvedNoteEmbed | null | undefined;
  if (!ref.target) {
    const selfKey = (ctx.file || "<self>") + "#" + (ref.heading ?? ref.block ?? "");
    resolved = { key: selfKey, tree: ctx.tree };
  } else if (state.ways.note) {
    try {
      resolved = await state.ways.note(ref, ctx.file);
    } catch {
      resolved = null;
    }
  }

  if (!resolved) {
    if (ctx.depth >= state.maxEmbedDepth) {
      state.omissions.add("embed-depth", 1, ref.target ? stripVaultPath(ref.target) : ref.heading ?? ref.block ?? "");
    } else {
      state.omissions.add("embed-missing", 1, ref.target ? stripVaultPath(ref.target) : ref.heading ?? ref.block ?? "");
    }
    return [];
  }

  const embedKey = resolved.key + (ref.heading ? "#" + normalizeAnchorKey(ref.heading) : ref.block ? "#^" + ref.block : "");
  const noteKey = resolved.key;
  if (ctx.ancestors.has(embedKey) || (!ref.heading && !ref.block && ctx.ancestors.has(noteKey))) {
    state.omissions.add("embed-cycle", 1, stripVaultPath(ref.target || resolved.key));
    return [];
  }

  if (ctx.depth >= state.maxEmbedDepth) {
    state.omissions.add("embed-depth", 1, stripVaultPath(ref.target || resolved.key));
    return [];
  }

  const nextAncestors = new Set(ctx.ancestors);
  nextAncestors.add(embedKey);
  if (!ref.heading && !ref.block) nextAncestors.add(noteKey);

  const fnPrefix = "emb" + ++state.embedSerial + "-";
  const childCtx = buildDocContext(resolved.tree, state, fnPrefix, ctx.depth + 1, nextAncestors, ref.target ? resolved.key : ctx.file);

  let targetBlocks: readonly Block[];
  if (ref.heading) {
    const wanted = normalizeAnchorKey(ref.heading);
    let found: Heading | null = null;
    for (const blk of resolved.tree.blocks()) {
      if (blk.kind === "heading" && normalizeAnchorKey(resolved.tree.plainText(blk)) === wanted) {
        found = blk;
        break;
      }
    }
    if (!found) {
      state.omissions.add("embed-missing", 1, stripVaultPath(ref.target) + "#" + ref.heading);
      return [];
    }
    const sec = resolved.tree.section(found);
    targetBlocks = resolved.tree.roots.filter(r => {
      const loc = resolved.tree.locate(r);
      return loc.from >= sec.from && loc.to <= sec.to;
    });
  } else if (ref.block) {
    const matched = resolved.tree.named(ref.block);
    if (matched.length === 0) {
      state.omissions.add("embed-missing", 1, stripVaultPath(ref.target) + "#^" + ref.block);
      return [];
    }
    targetBlocks = matched;
  } else {
    targetBlocks = resolved.tree.roots.filter(b => b.kind !== "properties");
  }

  const out: Still[] = [];
  for (const blk of targetBlocks) {
    out.push(...(blk.kind === "footnote" ? await convertAll(childCtx, state, blk.children) : await convertBlock(childCtx, state, blk)));
  }
  if (!ref.heading && !ref.block) noteUnusedFootnotes(childCtx, state);
  return out;
}

function collectMarksInRange(tree: MarkdownTree, block: Block, state: ConverterState): Mark[] {
  const all: Mark[] = [...recordBlockMarks(tree, block, state)];
  let parent = tree.locate(block).parent;
  while (parent) {
    for (const m of recordBlockMarks(tree, parent, state)) all.push(m);
    parent = tree.locate(parent).parent;
  }
  return all;
}

function trailingMarkHideSpans(tree: MarkdownTree, rangeFrom: number, rangeTo: number, marks: readonly Mark[]): Span[] {
  const hidden: Span[] = [];
  for (const mark of marks) {
    if (mark.from >= rangeFrom && mark.to <= rangeTo) {
      let start = mark.from;
      while (start > rangeFrom && (tree.text[start - 1] === " " || tree.text[start - 1] === "\t")) start--;
      hidden.push({ from: start, to: mark.to });
    }
  }
  return hidden;
}

async function convertInlineBlock(
  ctx: DocContext,
  state: ConverterState,
  block: Block,
  rangeFrom: number,
  rangeTo: number,
): Promise<Flow[]> {
  const marks = collectMarksInRange(ctx.tree, block, state);
  const hidden = [
    ...computeLinePrefixSkips(ctx.tree, block),
    ...trailingMarkHideSpans(ctx.tree, rangeFrom, rangeTo, marks),
  ];
  const tokens = ctx.tree.inline(block);
  return renderInlineRange(ctx, state, rangeFrom, rangeTo, tokens, hidden, [], {});
}

async function tryStandaloneParagraphSpecial(
  ctx: DocContext,
  state: ConverterState,
  block: Block,
): Promise<Still[] | null> {
  const loc = ctx.tree.locate(block);
  const marks = collectMarksInRange(ctx.tree, block, state);
  const hidden = [
    ...computeLinePrefixSkips(ctx.tree, block),
    ...trailingMarkHideSpans(ctx.tree, loc.from, loc.to, marks),
  ];
  const tokens = ctx.tree.inline(block);

  const visibleTokens: Inline[] = [];
  const commentSpans: Span[] = [];
  for (const t of tokens) {
    if (t.kind === "comment") {
      commentSpans.push({ from: t.from, to: t.to });
    } else if (t.kind !== "emphasis" && t.kind !== "highlight") {
      visibleTokens.push(t);
    }
  }

  if (visibleTokens.length !== 1) return null;
  const sole = visibleTokens[0]!;
  const isOnlySole = (() => {
    const parts: string[] = [];
    let pos = loc.from;
    const allSkip = [...hidden, ...commentSpans, { from: sole.from, to: sole.to }].sort((a, b) => a.from - b.from);
    for (const s of allSkip) {
      if (s.from > pos) parts.push(ctx.tree.text.slice(pos, s.from));
      pos = Math.max(pos, s.to);
    }
    if (pos < loc.to) parts.push(ctx.tree.text.slice(pos, loc.to));
    return parts.join("").trim().length === 0;
  })();
  if (!isOnlySole) return null;

  const recordSkippedComments = () => {
    for (const c of commentSpans) noteComment(state, ctx.tree.text.slice(c.from, c.to));
  };

  if (sole.kind === "formula") {
    const raw = ctx.tree.text.slice(sole.from, sole.to);
    if (raw.startsWith("$$") && raw.endsWith("$$")) {
      recordSkippedComments();
      const latex = formulaSpanContent(raw);
      return latex ? [{ is: "math", latex }] : [];
    }
    return null;
  }

  if (sole.kind === "wikilink" && sole.embed) {
    recordSkippedComments();
    if (IMAGE_EXT_RE.test(sole.target)) {
      const parsedAlias = parsePictureAlias(sole.alias);
      const pic = await resolvePicture(state, sole.target, parsedAlias.alt, parsedAlias.width, parsedAlias.height);
      return pic ? [pictureBlock(pic)] : [];
    }
    return resolveNoteEmbed(ctx, state, sole);
  }

  if ((sole.kind === "link" || sole.kind === "reference") && sole.embed) {
    let address: string | null = null;
    if (sole.kind === "link") address = sole.address;
    else address = ctx.linkDefs.get(sole.reference.trim().toLowerCase())?.address ?? null;
    if (address === null) return null;
    recordSkippedComments();
    const { alt, width, height } = parsePictureAlias(decodeEntities(sole.label));
    const pic = await resolvePicture(state, decodeUriSafe(decodeEntities(address)), alt, width, height);
    return pic ? [pictureBlock(pic)] : [];
  }

  return null;
}

function makeStillList(ordered: boolean, items: readonly StillListItem[]): Extract<Still, { is: "list" }> {
  const firstNumber = items[0]?.number;
  return {
    is: "list",
    ordered,
    ...(ordered && firstNumber !== undefined && firstNumber !== 1 ? { start: firstNumber } : {}),
    items,
  };
}

async function convertAll(ctx: DocContext, state: ConverterState, blocks: readonly Block[]): Promise<Still[]> {
  const out: Still[] = [];
  for (const block of blocks) out.push(...(await convertBlock(ctx, state, block)));
  return out;
}

type ItemBlock = Extract<Block, { kind: "item" }>;

async function convertItems(ctx: DocContext, state: ConverterState, children: readonly ItemBlock[]): Promise<Extract<Still, { is: "list" }>> {
  const items: StillListItem[] = [];
  const ordered = children.some(child => child.number !== null);

  for (const child of children) {
    recordBlockMarks(ctx.tree, child, state);
    const cancelled = child.checkbox === "-";
    const ticked = child.checkbox === null || cancelled ? undefined : child.checkbox.toLowerCase() === "x";
    const itemId = ctx.blockIds.get(child);
    let content: StillText = "";
    let rest = child.children;
    const childBlocks: Still[] = [];

    const first = child.children[0];
    if (first?.kind === "paragraph") {
      const loc = ctx.tree.locate(first);
      const parts = splitFlow(await convertInlineBlock(ctx, state, first, loc.from, loc.to));
      const words = Array.isArray(parts[0]) ? parts.shift() : undefined;
      if (Array.isArray(words)) content = cancelled ? markRuns(words, "struck") : words;
      childBlocks.push(...partsToBlocks(parts));
      rest = child.children.slice(1);
    }
    childBlocks.push(...(await convertAll(ctx, state, rest)));

    items.push({
      content,
      ...(itemId ? { id: itemId } : {}),
      ...(childBlocks.length > 0 ? { blocks: childBlocks } : {}),
      ...(child.number !== null ? { number: child.number } : {}),
      ...(ticked !== undefined ? { ticked } : {}),
    });
  }

  return makeStillList(ordered, items);
}

function partsToBlocks(parts: readonly (EmbedPiece | StillRun[])[]): Still[] {
  return parts.flatMap(part => (Array.isArray(part) ? [{ is: "paragraph" as const, content: part }] : part.blocks));
}

async function convertTable(
  ctx: DocContext,
  state: ConverterState,
  table: Extract<Block, { kind: "table" }>,
  only?: Block,
): Promise<Still[]> {
  const rows = table.children.filter((c): c is Extract<Block, { kind: "row" }> => c.kind === "row");
  const headerRow = rows.find(r => r.header) ?? rows[0];
  if (!headerRow) return [];

  const convertRow = async (row: Block): Promise<StillCell[]> => {
    const out: StillCell[] = [];
    for (const cell of row.children) out.push(await convertCell(ctx, state, cell));
    return out;
  };

  const head = await convertRow(headerRow);
  const body: StillCell[][] = [];
  for (const row of rows) if (row !== headerRow && (!only || row === only)) body.push(await convertRow(row));

  const colCount = Math.max(head.length, table.align.length, ...body.map(r => r.length));
  if (colCount === 0) return [];
  for (const row of [head, ...body]) while (row.length < colCount) row.push("");
  const align: StillAlign[] = Array.from({ length: colCount }, (_, i) => table.align[i] ?? "left");
  const blockId = ctx.blockIds.get(table);
  return [{ is: "table", head, align, rows: body, ...(blockId ? { id: blockId } : {}) }];
}

async function convertCell(ctx: DocContext, state: ConverterState, cell: Block): Promise<StillText> {
  const loc = ctx.tree.locate(cell);
  const runs = trimLine(flowToRuns(await convertInlineBlock(ctx, state, cell, loc.from, loc.to)));
  return runs.length > 0 ? runs : "";
}

async function convertBlock(ctx: DocContext, state: ConverterState, block: Block): Promise<Still[]> {
  const { tree } = ctx;
  recordBlockMarks(tree, block, state);

  switch (block.kind) {
    case "properties":
    case "linkDefinition":
    case "footnote":
      return [];

    case "comment": {
      state.omissions.add("comment");
      return [];
    }

    case "rule":
      return [{ is: "rule" }];

    case "heading": {
      const titleBase = computeTitleBase(tree, block);
      const { title, below } = splitTitle(await convertInlineBlock(ctx, state, block, titleBase, titleBase + block.title.length));
      const level = Math.max(1, Math.min(6, block.level)) as 1 | 2 | 3 | 4 | 5 | 6;
      const id = ctx.headingIds.get(block);
      return title.length > 0 ? [{ is: "heading", level, content: title, ...(id ? { id } : {}) }, ...below] : below;
    }

    case "paragraph": {
      const loc = tree.locate(block);
      const rawTrim = tree.text.slice(loc.from, loc.to).trim();
      if (STANDALONE_ID_RE.test(rawTrim)) {
        state.omissions.add("block-id");
        return [];
      }
      const special = await tryStandaloneParagraphSpecial(ctx, state, block);
      if (special !== null) return special;

      const blocks = partsToBlocks(splitFlow(await convertInlineBlock(ctx, state, block, loc.from, loc.to)));
      const blockId = ctx.blockIds.get(block);
      const [first, ...rest] = blocks;
      return first && blockId ? [{ ...first, id: blockId }, ...rest] : blocks;
    }

    case "list": {
      const items = block.children.filter((child): child is ItemBlock => child.kind === "item");
      const list = await convertItems(ctx, state, items);
      const blockId = ctx.blockIds.get(block);
      return [blockId ? { ...list, id: blockId } : list];
    }

    case "item":
      return [await convertItems(ctx, state, [block])];

    case "table":
      return convertTable(ctx, state, block);

    case "row": {
      const table = tree.locate(block).parent;
      return table?.kind === "table" ? convertTable(ctx, state, table, block) : [];
    }

    case "cell":
      return [{ is: "paragraph", content: await convertCell(ctx, state, block) }];

    case "quote": {
      const blocks = await convertAll(ctx, state, block.children);
      return blocks.length > 0 ? [{ is: "quote", blocks }] : [];
    }

    case "callout": {
      const titleBase = computeTitleBase(tree, block);
      const { title, below } = splitTitle(
        block.title ? await convertInlineBlock(ctx, state, block, titleBase, titleBase + block.title.length) : [],
      );
      const blocks = [...below, ...(await convertAll(ctx, state, block.children))];
      return [
        {
          is: "callout",
          kind: block.type,
          ...(title.length > 0 ? { title } : {}),
          blocks,
          ...(block.fold === "-" ? { folded: true } : {}),
        },
      ];
    }

    case "code": {
      const body = codeBlockBody(tree, block);
      const info = block.info.trim();
      const lang = info.split(/\s+/)[0]?.toLowerCase() ?? "";

      if (lang === "mermaid") {
        if (state.ways.mermaid) {
          try {
            const drawn = await state.ways.mermaid(body);
            if (drawn) {
              return [
                {
                  is: "picture",
                  data: drawn.data,
                  widthPx: drawn.width,
                  heightPx: drawn.height,
                  says: drawn.says ?? "Mermaid diagram",
                },
              ];
            }
          } catch {
          }
        }
        state.omissions.add("mermaid-fallback");
        return [{ is: "code", code: body, language: "mermaid" }];
      }

      if (lang === "orbit" || lang.startsWith("orbit-")) {
        if (state.ways.orbit) {
          try {
            const frozen = await state.ways.orbit({ info, source: body, file: ctx.file, at: placeFor(ctx.tree, block) });
            if (frozen) {
              return Array.isArray(frozen) ? [...frozen] : [frozen as Still];
            }
          } catch {
          }
        }
        state.omissions.add("orbit-block-fallback", 1, info || "orbit");
        return [];
      }

      return [
        {
          is: "code",
          code: body,
          ...(lang ? { language: lang } : {}),
        },
      ];
    }

    case "formula": {
      const latex = formulaBlockBody(tree, block);
      return latex ? [{ is: "math", latex }] : [];
    }

    case "html":
      return convertHtml(ctx, state, tree.source(block));

    default:
      return block satisfies never;
  }
}

export async function fromNote(tree: MarkdownTree, ways: NoteExportWays = {}): Promise<FromNoteResult> {
  const omissions = new OmissionLog();
  let propMap: Record<string, unknown> = {};

  if (tree.properties) {
    const yamlBody = tree.text.slice(tree.properties.body.from, tree.properties.body.to);
    const custom = ways.parseProperties ? ways.parseProperties(yamlBody) : null;
    propMap = custom ?? parseSimpleProperties(tree);
    omissions.add("properties", Math.max(1, tree.properties.keys.length));
  }

  const state: ConverterState = {
    ways,
    omissions,
    maxEmbedDepth: ways.maxEmbedDepth ?? 4,
    footnotes: [],
    emittedFootnoteIds: new Set<string>(),
    referencedFootnotes: [],
    inlineFootnoteSerial: 0,
    headingSerial: 0,
    embedSerial: 0,
    countedMarkOffsets: new WeakMap<MarkdownTree, Set<number>>(),
  };

  const rootAncestors = new Set<string>();
  if (ways.path) rootAncestors.add(ways.path);
  const ctx = buildDocContext(tree, state, "", 0, rootAncestors, ways.path ?? "");

  const blocks = await convertAll(ctx, state, tree.roots);
  noteUnusedFootnotes(ctx, state);

  for (const ref of state.referencedFootnotes) {
    const fnCtx: DocContext = {
      file: ref.file, tree: ref.tree,
      linkDefs: ref.linkDefs,
      footnoteDefs: new Map(),
      anchors: ref.anchors,
      headingIds: new Map(),
      blockIds: new Map(),
      fnPrefix: ref.fnPrefix,
      depth: 0,
      ancestors: rootAncestors,
    };
    const fnBlocks = await convertAll(fnCtx, state, ref.block.children);
    state.footnotes.push({
      id: ref.id,
      blocks: fnBlocks.length > 0 ? fnBlocks : [{ is: "paragraph", content: "" }],
    });
  }

  let bodySample = "";
  walkStill(blocks, { run: run => { if (run.is === "text") bodySample += run.text + " "; } });

  const propLang = asString(propMap["language"] ?? propMap["lang"]);
  const titleFromProp = asString(propMap["title"]);
  const title = titleFromProp ?? ways.title;
  const language: StillLanguage = ways.language ?? propLang ?? detectLanguage((title ?? "") + " " + bodySample);
  const isZh = language.toLowerCase().startsWith("zh");

  const authorList = asStringList(propMap["author"] ?? propMap["authors"]);
  const author = authorList ? authorList.join(isZh ? "、" : ", ") : undefined;
  const date = asString(propMap["date"] ?? propMap["updated"] ?? propMap["created"]) ?? ways.today?.();
  const subtitle = asString(propMap["subtitle"]);
  const summary = asString(propMap["summary"] ?? propMap["description"] ?? propMap["abstract"]);
  const subject = asString(propMap["subject"]);
  const keywords = asStringList(propMap["keywords"]);

  if (title && blocks.length > 0) {
    const first = blocks[0]!;
    if (first.is === "heading" && first.level === 1 && normalizeAnchorKey(stillTextToPlain(first.content)) === normalizeAnchorKey(title)) {
      blocks.shift();
    }
  }

  const meta: StillMeta = {
    ...(title ? { title } : {}),
    ...(subtitle ? { subtitle } : {}),
    ...(author ? { author } : {}),
    ...(date ? { date } : {}),
    language,
    ...(subject ? { subject } : {}),
    ...(keywords ? { keywords } : {}),
    ...(summary ? { summary } : {}),
  };

  const doc: StillDocument = {
    meta,
    blocks,
    ...(state.footnotes.length > 0 ? { footnotes: state.footnotes } : {}),
  };

  return {
    doc,
    omissions: omissions.list(),
  };
}
