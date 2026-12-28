import type {
  Block,
  Heading,
  Inline,
  MarkdownTree,
  Mark,
  Span,
} from "../../shared/markdown/tree.ts";
import {
  stillRunsToPlain,
  stillTextToPlain,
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
  type StillText,
} from "../../shared/still.ts";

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
  readonly note?: (
    ref: NoteEmbedTarget,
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
    readonly info: string;
    readonly source: string;
  }) => readonly Still[] | Still | null | undefined | Promise<readonly Still[] | Still | null | undefined>;
}

export interface FromNoteResult {
  readonly doc: StillDocument;
  readonly omissions: readonly ExportOmission[];
}

type TextMarks = {
  readonly bold?: true;
  readonly italic?: true;
  readonly code?: true;
  readonly highlight?: true;
  readonly struck?: true;
  readonly underline?: true;
  readonly sup?: true;
  readonly sub?: true;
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
const HTML_COMMENT_RE = /^<!--[\s\S]*?-->$/;
const CJK_CHAR_RE = /[\u3400-\u9FFF\uF900-\uFAFF\u3040-\u30FF\uAC00-\uD7AF]/;
const ATX_HEADING_RE = /^(?: {0,3}| {1,3}\t[ \t]*)(#{1,6})(?:[ \t]+|$)/;
const CALLOUT_HEAD_RE = /^(?: {0,3}| {1,3}\t[ \t]*)> ?\[!([^\]\s]+)\]([+-]?)(?:[ \t]+|$)/;
const EXTERNAL_URL_RE = /^(?:https?:\/\/|mailto:)/i;
const SAFE_SCHEME_RE = /^(?:https?:|mailto:|#)/i;
const PRIVATE_SCHEME_RE = /^(?:obsidian:|file:)/i;
const STANDALONE_ID_RE = /^[ \t]*\^[A-Za-z0-9-]+[ \t]*$/;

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
    case "html-omitted":
      return {
        zh: `已省略原始 HTML 片段（${count} 处）`,
        en: `Raw HTML fragments omitted (${count})`,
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
    const out: ExportOmission[] = [];
    for (const [kind, entry] of this.map) {
      out.push({
        kind,
        count: entry.count,
        message: omissionMessage(kind, entry.count, entry.samples),
        samples: entry.samples,
      });
    }
    return out;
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
    const trimmed = value.trim();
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

function coalesceRuns(runs: readonly StillRun[]): StillRun[] {
  const out: StillRun[] = [];
  for (const run of runs) {
    if (run.is === "text") {
      if (run.text.length === 0) continue;
      const prev = out.at(-1);
      if (prev && prev.is === "text" && sameMarks(prev, run)) {
        out[out.length - 1] = { ...prev, text: prev.text + run.text };
        continue;
      }
    }
    out.push(run);
  }
  return out;
}

function trimEdgeSpaces(runs: readonly StillRun[]): StillRun[] {
  const list = coalesceRuns(runs);
  while (list.length > 0 && list[0]!.is === "text") {
    const t = list[0]!.text.replace(/^[ \t]+/, "");
    if (t.length === 0) list.shift();
    else {
      list[0] = { ...list[0]!, text: t };
      break;
    }
  }
  while (list.length > 0 && list.at(-1)!.is === "text") {
    const last = list.at(-1)! as Extract<StillRun, { is: "text" }>;
    const t = last.text.replace(/[ \t]+$/, "");
    if (t.length === 0) list.pop();
    else {
      list[list.length - 1] = { ...last, text: t };
      break;
    }
  }
  return list;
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

function unescapeInlineSegment(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (ch === "\\" && i + 1 < raw.length && /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/.test(raw[i + 1]!)) {
      out += raw[++i]!;
    } else {
      out += ch;
    }
  }
  return out;
}

function emitInlineTextWithHtml(
  raw: string,
  baseMarks: TextMarks,
  omissions: OmissionLog,
  out: StillRun[],
): void {
  if (!raw) return;
  const tagRe = /<!--[\s\S]*?-->|<br\s*\/?>|<(\/?)(u|sup|sub|mark|b|strong|i|em|del|s|code)(?:\s[^<>]*)?>/gi;
  let marks: TextMarks = { ...baseMarks };
  const stack: (keyof TextMarks)[] = [];
  let cursor = 0;

  const pushPlain = (segment: string) => {
    if (!segment) return;
    const normalized = segment.replace(/\r\n?/g, "\n");
    const lines = normalized.split("\n");
    for (let i = 0; i < lines.length; i++) {
      let line = lines[i]!;
      let hardBreak = false;
      if (i < lines.length - 1) {
        if (line.endsWith("\\") && !line.endsWith("\\\\")) {
          line = line.slice(0, -1);
          hardBreak = true;
        } else if (line.endsWith("  ")) {
          line = line.replace(/ +$/, "");
          hardBreak = true;
        }
      }
      const unescaped = unescapeInlineSegment(line);
      if (unescaped.length > 0) {
        out.push(makeTextRun(unescaped, marks));
      }
      if (i < lines.length - 1) {
        if (hardBreak) {
          out.push({ is: "break" });
        } else {
          const prevChar = unescaped.at(-1) ?? "";
          const nextChar = lines[i + 1]?.[0] ?? "";
          const bothCjk = CJK_CHAR_RE.test(prevChar) && CJK_CHAR_RE.test(nextChar);
          if (!bothCjk && prevChar !== " " && nextChar !== " ") {
            out.push(makeTextRun(" ", marks));
          }
        }
      }
    }
  };

  const tagToMark = (tag: string): keyof TextMarks => {
    switch (tag) {
      case "u":
        return "underline";
      case "sup":
        return "sup";
      case "sub":
        return "sub";
      case "mark":
        return "highlight";
      case "b":
      case "strong":
        return "bold";
      case "i":
      case "em":
        return "italic";
      case "del":
      case "s":
        return "struck";
      default:
        return "code";
    }
  };

  const rebuildMarks = (): TextMarks => {
    const next: Record<string, true> = {};
    for (const [k, v] of Object.entries(baseMarks)) {
      if (v) next[k] = true;
    }
    for (const m of stack) next[m] = true;
    return next as TextMarks;
  };

  for (let m; (m = tagRe.exec(raw)); ) {
    if (m.index > cursor) pushPlain(raw.slice(cursor, m.index));
    const full = m[0]!;
    if (full.startsWith("<!--")) {
      omissions.add(ORBIT_COMMENT_RE.test(full) ? "orbit-mark" : "html-comment");
    } else if (/^<br/i.test(full)) {
      out.push({ is: "break" });
    } else {
      const closing = m[1] === "/";
      const mark = tagToMark(m[2]!.toLowerCase());
      if (!closing) {
        stack.push(mark);
      } else {
        const idx = stack.lastIndexOf(mark);
        if (idx >= 0) stack.splice(idx, 1);
      }
      marks = rebuildMarks();
    }
    cursor = tagRe.lastIndex;
  }

  if (cursor < raw.length) pushPlain(raw.slice(cursor));
}

function codeSpanContent(raw: string): string {
  let width = 0;
  while (width < raw.length && raw[width] === "`") width++;
  const inner = raw.slice(width, raw.length - width);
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
  readonly referencedFootnotes: { id: string; block: Extract<Block, { kind: "footnote" }>; tree: MarkdownTree; linkDefs: Map<string, LinkDef>; anchors: Map<string, string>; fnPrefix: string }[];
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
  readonly tree: MarkdownTree;
  readonly linkDefs: Map<string, LinkDef>;
  readonly footnoteDefs: Map<string, Extract<Block, { kind: "footnote" }>>;
  readonly anchors: Map<string, string>;
  readonly headingIds: Map<Heading, string>;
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
): DocContext {
  const linkDefs = collectLinkDefinitions(tree);
  const footnoteDefs = collectFootnoteDefinitions(tree);
  const anchors = new Map<string, string>();
  const headingIds = new Map<Heading, string>();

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
    }
  }

  return { tree, linkDefs, footnoteDefs, anchors, headingIds, fnPrefix, depth, ancestors };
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

async function renderInlineRange(
  ctx: DocContext,
  state: ConverterState,
  rangeFrom: number,
  rangeTo: number,
  allTokens: readonly Inline[],
  hiddenSpans: readonly Span[],
  styledSpans: readonly StyledSpan[],
  baseMarks: TextMarks,
): Promise<{ runs: StillRun[]; embeddedBlocks: Still[] }> {
  const { tree } = ctx;
  const runs: StillRun[] = [];
  const embeddedBlocks: Still[] = [];

  const localHidden: Span[] = hiddenSpans
    .filter(s => s.to > rangeFrom && s.from < rangeTo)
    .map(s => ({ from: Math.max(rangeFrom, s.from), to: Math.min(rangeTo, s.to) }));

  const localStyled: StyledSpan[] = styledSpans.filter(s => s.to > rangeFrom && s.from < rangeTo);

  const atomic: Inline[] = [];
  const sorted = allTokens
    .filter(t => t.from >= rangeFrom && t.to <= rangeTo)
    .sort((a, b) => a.from - b.from || b.to - a.to);

  let coveredUntil = rangeFrom;
  for (const tok of sorted) {
    if (tok.kind === "emphasis" || tok.kind === "highlight") {
      const dl = delimiterLength(tok);
      const mark = markForInline(tok);
      if (dl > 0 && mark) {
        localHidden.push({ from: tok.from, to: tok.from + dl });
        localHidden.push({ from: tok.to - dl, to: tok.to });
        if (tok.from + dl < tok.to - dl) {
          localStyled.push({ from: tok.from + dl, to: tok.to - dl, mark });
        }
      }
      continue;
    }
    if (tok.from < coveredUntil) continue;
    atomic.push(tok);
    coveredUntil = tok.to;
  }

  const marksAt = (pos: number): TextMarks => {
    let changed = false;
    const merged: Record<string, true> = {};
    for (const [k, v] of Object.entries(baseMarks)) {
      if (v) merged[k] = true;
    }
    for (const s of localStyled) {
      if (pos >= s.from && pos < s.to && !merged[s.mark]) {
        merged[s.mark] = true;
        changed = true;
      }
    }
    return changed ? (merged as TextMarks) : baseMarks;
  };

  const emitGap = (gapFrom: number, gapTo: number) => {
    if (gapFrom >= gapTo) return;
    const cuts = new Set<number>([gapFrom, gapTo]);
    for (const h of localHidden) {
      if (h.from > gapFrom && h.from < gapTo) cuts.add(h.from);
      if (h.to > gapFrom && h.to < gapTo) cuts.add(h.to);
    }
    for (const s of localStyled) {
      if (s.from > gapFrom && s.from < gapTo) cuts.add(s.from);
      if (s.to > gapFrom && s.to < gapTo) cuts.add(s.to);
    }
    const points = Array.from(cuts).sort((a, b) => a - b);
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i]!;
      const b = points[i + 1]!;
      if (a >= b) continue;
      if (localHidden.some(h => a >= h.from && b <= h.to)) continue;
      const seg = tree.text.slice(a, b);
      emitInlineTextWithHtml(seg, marksAt(a), state.omissions, runs);
    }
  };

  let cursor = rangeFrom;
  for (const tok of atomic) {
    if (tok.from > cursor) emitGap(cursor, tok.from);
    const activeMarks = marksAt(tok.from);

    if (tok.kind === "comment") {
      const raw = tree.text.slice(tok.from, tok.to);
      if (ORBIT_COMMENT_RE.test(raw)) state.omissions.add("orbit-mark");
      else if (raw.startsWith("<!--")) state.omissions.add("html-comment");
      else state.omissions.add("comment");
    } else if (tok.kind === "code") {
      const raw = tree.text.slice(tok.from, tok.to);
      runs.push(makeTextRun(codeSpanContent(raw), { ...activeMarks, code: true }));
    } else if (tok.kind === "formula") {
      const raw = tree.text.slice(tok.from, tok.to);
      const latex = formulaSpanContent(raw);
      if (latex) runs.push({ is: "math", latex });
    } else if (tok.kind === "tag") {
      runs.push(makeTextRun("#" + tok.name, activeMarks));
    } else if (tok.kind === "address") {
      if (PRIVATE_SCHEME_RE.test(tok.address)) {
        state.omissions.add("vault-link", 1);
      } else {
        const href = tok.address.startsWith("www.") ? "https://" + tok.address : tok.address;
        runs.push({
          is: "link",
          to: href,
          runs: [makeTextRun(tok.address, activeMarks)],
        });
      }
    } else if (tok.kind === "footnote") {
      if (tok.inline) {
        const id = "inline-" + ++state.inlineFootnoteSerial;
        const innerFrom = tok.from + 2;
        const innerTo = tok.to - 1;
        const inner = await renderInlineRange(ctx, state, innerFrom, innerTo, allTokens, localHidden, localStyled, {});
        const fnRuns = trimEdgeSpaces(inner.runs);
        state.emittedFootnoteIds.add(id);
        state.footnotes.push({
          id,
          blocks: [{ is: "paragraph", runs: fnRuns.length > 0 ? fnRuns : [{ is: "text", text: tok.label }] }],
        });
        runs.push({ is: "footnote", id });
      } else {
        const fullId = ctx.fnPrefix + tok.label;
        const def = ctx.footnoteDefs.get(tok.label);
        if (def && !state.emittedFootnoteIds.has(fullId)) {
          state.emittedFootnoteIds.add(fullId);
          state.referencedFootnotes.push({
            id: fullId,
            block: def,
            tree: ctx.tree,
            linkDefs: ctx.linkDefs,
            anchors: ctx.anchors,
            fnPrefix: ctx.fnPrefix,
          });
        }
        runs.push({ is: "footnote", id: fullId });
      }
    } else if (tok.kind === "wikilink") {
      if (tok.embed) {
        const parsedAlias = parsePictureAlias(tok.alias);
        const isImageTarget = IMAGE_EXT_RE.test(tok.target);
        if (isImageTarget) {
          const pic = await resolvePicture(state, tok.target, parsedAlias.alt, parsedAlias.width, parsedAlias.height);
          if (pic) {
            runs.push({
              is: "picture",
              data: pic.data,
              width: pic.width,
              height: pic.height,
              says: pic.says,
            });
          }
        } else {
          const blocks = await resolveNoteEmbed(ctx, state, {
            target: tok.target,
            heading: tok.heading,
            block: tok.block,
            alias: tok.alias,
          });
          embeddedBlocks.push(...blocks);
        }
      } else if (!tok.target) {
        const anchorKey = tok.block ? "^" + tok.block : tok.heading ? normalizeAnchorKey(tok.heading) : "";
        const displayText = tok.alias ?? (tok.heading ?? (tok.block ? "^" + tok.block : ""));
        const resolvedId = anchorKey ? ctx.anchors.get(anchorKey) : undefined;
        if (resolvedId && displayText) {
          runs.push({
            is: "link",
            to: resolvedId,
            internal: true,
            runs: [makeTextRun(displayText, activeMarks)],
          });
        } else if (displayText) {
          runs.push(makeTextRun(displayText, activeMarks));
        }
      } else {
        const visible = tok.alias?.trim()
          ? tok.alias.trim()
          : tok.heading
            ? stripVaultPath(tok.target) + " > " + tok.heading
            : stripVaultPath(tok.target);
        state.omissions.add("vault-link", 1);
        if (visible) runs.push(makeTextRun(visible, activeMarks));
      }
    } else if (tok.kind === "link" || tok.kind === "reference") {
      let address: string | null = null;
      let title: string | null = null;
      let labelFrom = tok.from + (tok.embed ? 2 : 1);
      let labelTo = labelFrom + tok.label.length;

      if (tok.kind === "link") {
        address = tok.address;
        title = tok.title;
      } else {
        const def = ctx.linkDefs.get(tok.reference.trim().toLowerCase());
        if (def) {
          address = def.address;
          title = def.title;
        }
      }

      if (address === null) {
        runs.push(makeTextRun(tree.text.slice(tok.from, tok.to), activeMarks));
      } else if (tok.embed) {
        const parsedAlias = parsePictureAlias(tok.label);
        const target = decodeUriSafe(address);
        const pic = await resolvePicture(state, target, parsedAlias.alt, parsedAlias.width, parsedAlias.height);
        if (pic) {
          runs.push({
            is: "picture",
            data: pic.data,
            width: pic.width,
            height: pic.height,
            says: pic.says,
          });
        }
      } else {
        const inner = await renderInlineRange(ctx, state, labelFrom, labelTo, allTokens, localHidden, localStyled, activeMarks);
        const linkRuns = inner.runs.length > 0 ? inner.runs : [makeTextRun(tok.label || address, activeMarks)];
        if (address.startsWith("#")) {
          const anchorKey = normalizeAnchorKey(decodeUriSafe(address.slice(1)));
          const resolvedId = ctx.anchors.get(anchorKey);
          if (resolvedId) {
            runs.push({ is: "link", to: resolvedId, internal: true, runs: linkRuns });
          } else {
            runs.push(...linkRuns);
          }
        } else if (EXTERNAL_URL_RE.test(address)) {
          runs.push({
            is: "link",
            to: address,
            runs: linkRuns,
            ...(title ? { title } : {}),
          });
        } else if (SAFE_SCHEME_RE.test(address)) {
          runs.push({
            is: "link",
            to: address,
            runs: linkRuns,
            ...(title ? { title } : {}),
          });
        } else {
          state.omissions.add("vault-link", 1);
          runs.push(...linkRuns);
        }
      }
    }

    cursor = tok.to;
  }

  if (cursor < rangeTo) emitGap(cursor, rangeTo);
  return { runs: coalesceRuns(runs), embeddedBlocks };
}

async function resolvePicture(
  state: ConverterState,
  target: string,
  alt: string,
  width?: number,
  height?: number,
): Promise<{ data: StillImageData; width: number; height: number; says: string; caption?: string } | null> {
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
    const says = res.says || alt || stripVaultPath(target);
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

async function resolveNoteEmbed(
  ctx: DocContext,
  state: ConverterState,
  ref: NoteEmbedTarget,
): Promise<Still[]> {
  let resolved: ResolvedNoteEmbed | null | undefined;
  if (!ref.target) {
    const selfKey = (state.ways.path ?? "<self>") + "#" + (ref.heading ?? ref.block ?? "");
    resolved = { key: selfKey, tree: ctx.tree };
  } else if (state.ways.note) {
    try {
      resolved = await state.ways.note(ref);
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
  const childCtx = buildDocContext(resolved.tree, state, fnPrefix, ctx.depth + 1, nextAncestors);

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
    out.push(...(await convertBlock(childCtx, state, blk)));
  }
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
): Promise<{ runs: StillRun[]; embeddedBlocks: Still[] }> {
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
    for (const c of commentSpans) {
      const raw = ctx.tree.text.slice(c.from, c.to);
      if (ORBIT_COMMENT_RE.test(raw)) state.omissions.add("orbit-mark");
      else if (raw.startsWith("<!--")) state.omissions.add("html-comment");
      else state.omissions.add("comment");
    }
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
      if (!pic) return [];
      return [
        {
          is: "picture",
          data: pic.data,
          says: pic.says,
          width: pic.width,
          height: pic.height,
          ...(pic.caption ? { caption: pic.caption } : {}),
        },
      ];
    }
    return resolveNoteEmbed(ctx, state, {
      target: sole.target,
      heading: sole.heading,
      block: sole.block,
      alias: sole.alias,
    });
  }

  if ((sole.kind === "link" || sole.kind === "reference") && sole.embed) {
    let address: string | null = null;
    if (sole.kind === "link") address = sole.address;
    else address = ctx.linkDefs.get(sole.reference.trim().toLowerCase())?.address ?? null;
    if (address === null) return null;
    recordSkippedComments();
    const parsedAlias = parsePictureAlias(sole.label);
    const pic = await resolvePicture(state, decodeUriSafe(address), parsedAlias.alt, parsedAlias.width, parsedAlias.height);
    if (!pic) return [];
    return [
      {
        is: "picture",
        data: pic.data,
        says: pic.says,
        width: pic.width,
        height: pic.height,
        ...(pic.caption ? { caption: pic.caption } : {}),
      },
    ];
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

function attachHeadingId(
  level: 1 | 2 | 3 | 4 | 5 | 6,
  content: StillText,
  id: string | undefined,
): Extract<Still, { is: "heading" }> {
  return {
    is: "heading",
    level,
    content,
    ...(id ? { id } : {}),
  };
}

async function flattenList(
  ctx: DocContext,
  state: ConverterState,
  listBlock: Extract<Block, { kind: "list" }>,
  level: number,
  outBlocks: Still[],
  pendingItems: StillListItem[],
): Promise<void> {
  const flush = () => {
    if (pendingItems.length > 0) {
      const items = pendingItems.splice(0, pendingItems.length);
      outBlocks.push(makeStillList(items[0]!.ordered ?? listBlock.ordered, items));
    }
  };

  for (const child of listBlock.children) {
    if (child.kind !== "item") continue;
    recordBlockMarks(ctx.tree, child, state);
    const ticked = child.checkbox === null ? undefined : child.checkbox.toLowerCase() === "x";
    let emittedPrimary = false;

    for (let i = 0; i < child.children.length; i++) {
      const sub = child.children[i]!;
      if (!emittedPrimary && sub.kind === "paragraph") {
        const loc = ctx.tree.locate(sub);
        const { runs, embeddedBlocks } = await convertInlineBlock(ctx, state, sub, loc.from, loc.to);
        const cleaned = trimEdgeSpaces(runs);
        pendingItems.push({
          runs: cleaned.length > 0 ? cleaned : [{ is: "text", text: "" }],
          level,
          ordered: listBlock.ordered,
          ...(child.number !== null ? { number: child.number } : {}),
          ...(ticked !== undefined ? { ticked } : {}),
        });
        emittedPrimary = true;
        if (embeddedBlocks.length > 0) {
          flush();
          outBlocks.push(...embeddedBlocks);
        }
        continue;
      }
      if (sub.kind === "list") {
        if (!emittedPrimary) {
          pendingItems.push({
            text: "",
            level,
            ordered: listBlock.ordered,
            ...(child.number !== null ? { number: child.number } : {}),
            ...(ticked !== undefined ? { ticked } : {}),
          });
          emittedPrimary = true;
        }
        await flattenList(ctx, state, sub, level + 1, outBlocks, pendingItems);
        continue;
      }
      flush();
      outBlocks.push(...(await convertBlock(ctx, state, sub)));
    }

    if (!emittedPrimary) {
      pendingItems.push({
        text: "",
        level,
        ordered: listBlock.ordered,
        ...(child.number !== null ? { number: child.number } : {}),
        ...(ticked !== undefined ? { ticked } : {}),
      });
    }
  }

  if (level === 0) flush();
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
      const { runs } = await convertInlineBlock(ctx, state, block, titleBase, titleBase + block.title.length);
      const content = trimEdgeSpaces(runs);
      const level = Math.max(1, Math.min(6, block.level)) as 1 | 2 | 3 | 4 | 5 | 6;
      const id = ctx.headingIds.get(block);
      return [attachHeadingId(level, content.length > 0 ? content : block.title, id)];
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

      const { runs, embeddedBlocks } = await convertInlineBlock(ctx, state, block, loc.from, loc.to);
      const cleaned = trimEdgeSpaces(runs);
      const out: Still[] = [];
      if (cleaned.length > 0) out.push({ is: "paragraph", runs: cleaned });
      out.push(...embeddedBlocks);
      return out;
    }

    case "list": {
      const out: Still[] = [];
      await flattenList(ctx, state, block, 0, out, []);
      return out;
    }

    case "table": {
      const rows = block.children.filter((c): c is Extract<Block, { kind: "row" }> => c.kind === "row");
      if (rows.length === 0) return [];
      const headerRow = rows.find(r => r.header) ?? rows[0]!;
      const bodyRows = rows.filter(r => r !== headerRow);

      const convertRow = async (row: Extract<Block, { kind: "row" }>): Promise<StillCell[]> => {
        const cells = row.children.filter((c): c is Extract<Block, { kind: "cell" }> => c.kind === "cell");
        const out: StillCell[] = [];
        for (const cell of cells) {
          const loc = tree.locate(cell);
          const { runs } = await convertInlineBlock(ctx, state, cell, loc.from, loc.to);
          const cleaned = trimEdgeSpaces(runs);
          out.push(cleaned.length > 0 ? cleaned : "");
        }
        return out;
      };

      const head = await convertRow(headerRow);
      const convertedBody: StillCell[][] = [];
      for (const r of bodyRows) convertedBody.push(await convertRow(r));

      const colCount = Math.max(
        head.length,
        block.align.length,
        ...convertedBody.map(r => r.length),
      );
      if (colCount === 0) return [];

      while (head.length < colCount) head.push("");
      for (const r of convertedBody) {
        while (r.length < colCount) r.push("");
      }
      const align: StillAlign[] = Array.from({ length: colCount }, (_, i) => block.align[i] ?? "left");
      return [{ is: "table", head, align, rows: convertedBody }];
    }

    case "quote": {
      const blocks: Still[] = [];
      for (const child of block.children) {
        blocks.push(...(await convertBlock(ctx, state, child)));
      }
      return blocks.length > 0 ? [{ is: "quote", blocks }] : [];
    }

    case "callout": {
      const titleBase = computeTitleBase(tree, block);
      let title: StillText | undefined;
      if (block.title.length > 0) {
        const { runs } = await convertInlineBlock(ctx, state, block, titleBase, titleBase + block.title.length);
        const cleaned = trimEdgeSpaces(runs);
        if (cleaned.length > 0) title = cleaned;
      }
      const blocks: Still[] = [];
      for (const child of block.children) {
        blocks.push(...(await convertBlock(ctx, state, child)));
      }
      return [
        {
          is: "callout",
          kind: block.type,
          ...(title !== undefined ? { title } : {}),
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
                  width: drawn.width,
                  height: drawn.height,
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
            const frozen = await state.ways.orbit({ info, source: body });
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

    case "html": {
      const raw = tree.source(block).trim();
      if (ORBIT_COMMENT_RE.test(raw)) {
        state.omissions.add("orbit-mark");
        return [];
      }
      if (HTML_COMMENT_RE.test(raw)) {
        state.omissions.add("html-comment");
        return [];
      }
      if (/^<hr\s*\/?>$/i.test(raw)) {
        return [{ is: "rule" }];
      }
      const imgMatch = /^<img\s+([^>]+)\/?>$/i.exec(raw);
      if (imgMatch) {
        const attrs = imgMatch[1]!;
        const src = /src=["']([^"']+)["']/i.exec(attrs)?.[1];
        if (src) {
          const alt = /alt=["']([^"']*)["']/i.exec(attrs)?.[1] ?? "";
          const wRaw = /width=["']?(\d+)/i.exec(attrs)?.[1];
          const hRaw = /height=["']?(\d+)/i.exec(attrs)?.[1];
          const pic = await resolvePicture(
            state,
            decodeUriSafe(src),
            alt,
            wRaw ? Number.parseInt(wRaw, 10) : undefined,
            hRaw ? Number.parseInt(hRaw, 10) : undefined,
          );
          if (pic) {
            return [
              {
                is: "picture",
                data: pic.data,
                says: pic.says,
                width: pic.width,
                height: pic.height,
                ...(pic.caption ? { caption: pic.caption } : {}),
              },
            ];
          }
          return [];
        }
      }
      state.omissions.add("html-omitted");
      return [];
    }

    default:
      return [];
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
  const ctx = buildDocContext(tree, state, "", 0, rootAncestors);

  const blocks: Still[] = [];
  for (const root of tree.roots) {
    blocks.push(...(await convertBlock(ctx, state, root)));
  }

  for (const ref of state.referencedFootnotes) {
    const fnCtx: DocContext = {
      tree: ref.tree,
      linkDefs: ref.linkDefs,
      footnoteDefs: new Map(),
      anchors: ref.anchors,
      headingIds: new Map(),
      fnPrefix: ref.fnPrefix,
      depth: 0,
      ancestors: rootAncestors,
    };
    const fnBlocks: Still[] = [];
    for (const child of ref.block.children) {
      fnBlocks.push(...(await convertBlock(fnCtx, state, child)));
    }
    state.footnotes.push({
      id: ref.id,
      blocks: fnBlocks.length > 0 ? fnBlocks : [{ is: "text", text: "" }],
    });
  }

  const bodySample = blocks
    .map(b => {
      if (b.is === "heading") return stillTextToPlain(b.content);
      if (b.is === "paragraph") return stillRunsToPlain(b.runs);
      if (b.is === "text") return b.text;
      if (b.is === "list") return b.items.map(it => (it.runs ? stillRunsToPlain(it.runs) : it.text)).join(" ");
      return "";
    })
    .join(" ");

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
