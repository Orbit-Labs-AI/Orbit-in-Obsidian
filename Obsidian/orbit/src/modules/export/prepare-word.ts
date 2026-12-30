import { canExportSource, canIncludeExportTarget, exportPathPrivacy, fileRegister, teamPrivateExportWords, type ExportPrivacy, type FileRegister } from "../../contracts/document.ts";
import type { Context, Item, Speaker } from "../../kernel/index.ts";
import { noNote } from "./markdown/bundle.ts";
import type { ExportHostAdapter, ExportNoteRef, PdfRenderHost } from "../../platform/export-adapter.ts";
import type { WordHostAdapter } from "../../platform/word-adapter.ts";
import { parse } from "../../shared/markdown/parser.ts";
import type { Still, StillDocument, StillFootnote, StillImageData } from "../../shared/still.ts";
import type { StillPaperSize } from "../../shared/still-theme.ts";
import { detectImageKind, readImageDimensions } from "./image-size.ts";
import { describeOmission, fromNote, type ExportOmission, type ExportOmissionKind, type NoteExportWays } from "./note.ts";
import { walkStill } from "./still-walk.ts";
import type { WordExportResult, WordExportWarning, WordExportWarningCode } from "../../shared/word-export.ts";

/** What a look at the document makes only once its place is on the sheet, by the data that stands there until then. */
export type Drawings = ReadonlyMap<StillImageData, () => Promise<Still>>;

export function protectExports(context: Context, turn: Speaker, adapter: ExportHostAdapter): ExportHostAdapter {
  let current: Item<Record<string, never>, FileRegister> | undefined;
  const look = context.look(turn);
  context.defer(context.items(fileRegister, ([item]) => { current = item; }));
  const scopeOf = (path: string): ExportPrivacy => exportPathPrivacy(context.workspace, path, current?.code, look);
  const shared = (path: string) => {
    if (context.signal.aborted || turn.signal.aborted) return false;
    return canExportSource(context.workspace, path, scopeOf(path), look.readPrivate());
  };
  const sharedTarget = (path: string) => {
    if (context.signal.aborted || turn.signal.aborted) return false;
    return canIncludeExportTarget(path, scopeOf(path));
  };
  const privateNote = (path: string) => shared(path) && scopeOf(path) === "private";
  const rootRefusalWords = (path: string) => teamPrivateExportWords(context.workspace, path, scopeOf(path), look.readPrivate());
  return {
    ...adapter, shared, sharedTarget, privateNote, rootRefusalWords,
    async readNoteMarkdown(note) {
      if (!shared(note.path)) noNote(rootRefusalWords(note.path));
      const text = await adapter.readNoteMarkdown(note);
      if (!shared(note.path)) noNote(rootRefusalWords(note.path));
      return text;
    },
  };
}

export class ExportSources {
  readonly #roots = new Map<string, boolean>();
  readonly #paths = new Set<string>();
  readonly #host: PdfRenderHost;

  constructor(host: PdfRenderHost) {
    this.#host = host;
  }

  canInclude(path: string): boolean {
    const allowed = this.#host.sharedTarget ?? this.#host.shared;
    return !allowed || allowed(path);
  }

  #rootAllowed(path: string, initialPrivate: boolean): boolean {
    return initialPrivate ? !this.#host.shared || this.#host.shared(path) : this.canInclude(path);
  }

  includeRoot(path: string) {
    const initialPrivate = this.#roots.get(path) ?? this.#host.privateNote?.(path) ?? false;
    if (!this.#rootAllowed(path, initialPrivate)) noNote(this.#host.rootRefusalWords?.(path));
    this.#roots.set(path, initialPrivate);
  }

  include(path: string) {
    if (!this.canInclude(path)) noNote();
    this.#paths.add(path);
  }

  readonly check = () => {
    for (const [path, initialPrivate] of this.#roots) if (!this.#rootAllowed(path, initialPrivate)) noNote(this.#host.rootRefusalWords?.(path));
    for (const path of this.#paths) if (!this.canInclude(path)) noNote();
  };

  async readRoot(note: ExportNoteRef) {
    this.includeRoot(note.path);
    const markdown = await this.#host.readNoteMarkdown(note);
    this.includeRoot(note.path);
    return markdown;
  }

  async read(note: ExportNoteRef) {
    this.include(note.path);
    const markdown = await this.#host.readNoteMarkdown(note);
    this.include(note.path);
    return markdown;
  }
}

export interface WordInspectionResult {
  readonly check: () => void;
  readonly doc: StillDocument;
  readonly later: Drawings;
  readonly omissions: readonly ExportOmission[];
}

interface WordOptions {
  readonly isLook?: boolean;
  readonly orbit?: NoteExportWays["orbit"];
}

function buildNoteWays(
  note: ExportNoteRef,
  adapter: ExportHostAdapter,
  wordAdapter: WordHostAdapter,
  sources: ExportSources,
  later?: Map<StillImageData, () => Promise<Still>>,
  options?: WordOptions,
): NoteExportWays {
  return {
    path: note.path,
    privateTarget: (target, from) => {
      const resolved = adapter.resolveLink(target, from);
      return Boolean(resolved && !sources.canInclude(resolved));
    },
    ...(options?.orbit ? { orbit: options.orbit } : {}),
    title: note.basename,
    strictLineBreaks: adapter.getVaultConfig("strictLineBreaks") === true,
    today: () => adapter.formatDateNow().date,
    note: async (ref, from) => {
      const targetPath = adapter.resolveLink(ref.target, from);
      if (!targetPath || !sources.canInclude(targetPath)) return null;
      const targetNote = adapter.getNoteByPath(targetPath);
      if (!targetNote) return null;
      const md = await sources.read(targetNote);
      return {
        key: targetNote.path,
        title: targetNote.basename,
        tree: parse(md),
      };
    },
    picture: async (ref, from) => {
      if (/^[a-z][a-z0-9+.-]*:/i.test(ref.target)) return null;
      const resolvedPath = adapter.resolveLink(ref.target, from);
      if (!resolvedPath || !sources.canInclude(resolvedPath)) return null;
      sources.include(resolvedPath);
      const bytes = await wordAdapter.readBinaryAsset(resolvedPath);
      sources.include(resolvedPath);
      if (!bytes || bytes.byteLength === 0) return null;
      const kind = detectImageKind(resolvedPath, bytes);
      if (!kind) return null;
      if (kind === "webp") {
        if (later) return { data: { kind: "png", bytes }, ...readImageDimensions(kind, bytes) };
        const drawn = await wordAdapter.pictureToPng?.(bytes, "image/webp");
        return drawn ? { data: { kind: "png", bytes: drawn.png }, width: drawn.width, height: drawn.height } : null;
      }
      const dims = readImageDimensions(kind, bytes);
      if (kind === "svg") {
        const svg = new TextDecoder("utf-8").decode(bytes);
        const png = !later && wordAdapter.rasterizeSvg
          ? await wordAdapter.rasterizeSvg(svg, dims.width, dims.height)
          : null;
        const data: StillImageData = png
          ? { kind: "svg", svg, fallback: { kind: "png", bytes: png } }
          : { kind: "svg", svg };
        return { data, width: dims.width, height: dims.height };
      }
      return {
        data: { kind, bytes },
        width: dims.width,
        height: dims.height,
      };
    },
    ...(wordAdapter.drawDiagram && {
      diagram: async (language: string, source: string) => {
        const drawn = await wordAdapter.drawDiagram!(language, source, note.path);
        return drawn && {
          data: { kind: "png", bytes: drawn.png },
          width: drawn.width,
          height: drawn.height,
          says: drawn.title || (adapter.paperLocale().startsWith("zh") ? "示意图" : "Diagram"),
        };
      },
    }),
    ...(later && {
      later: (draw: () => Promise<Still>): Still => {
        const data: StillImageData = { kind: "svg", svg: "" };
        later.set(data, draw);
        return { is: "picture", data, widthPx: 0, heightPx: 0, says: "" };
      },
    }),
  };
}

function mergeStillDocuments(docs: readonly StillDocument[], title?: string): StillDocument {
  if (docs.length === 0) return { meta: { ...(title ? { title } : {}) }, blocks: [] };
  if (docs.length === 1) return docs[0]!;

  const blocks: Still[] = [];
  const footnotes: StillFootnote[] = [];

  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i]!;
    const prefix = "n" + (i + 1) + "-";
    const id = (value: string) => prefix + value;
    if (i > 0) blocks.push({ is: "page-break" });
    if (doc.meta.title) {
      blocks.push({ is: "heading", level: 1, content: doc.meta.title, id: prefix + "title" });
    }
    blocks.push(...walkStill(doc.blocks, { id }));
    for (const fn of doc.footnotes ?? []) {
      footnotes.push({
        id: id(fn.id),
        blocks: walkStill(fn.blocks, { id }),
      });
    }
  }

  const first = docs[0]!;
  return {
    meta: {
      ...(title ? { title } : first.meta.title ? { title: first.meta.title } : {}),
      ...(first.meta.author ? { author: first.meta.author } : {}),
      ...(first.meta.date ? { date: first.meta.date } : {}),
      ...(first.meta.language ? { language: first.meta.language } : {}),
    },
    blocks,
    ...(footnotes.length > 0 ? { footnotes } : {}),
  };
}

export function mergeOmissions(lists: readonly (readonly ExportOmission[])[]): readonly ExportOmission[] {
  const byKind = new Map<ExportOmissionKind, { count: number; samples: string[] }>();
  for (const list of lists) {
    for (const item of list) {
      const existing = byKind.get(item.kind);
      if (!existing) {
        byKind.set(item.kind, {
          count: item.count,
          samples: [...item.samples],
        });
      } else {
        existing.count += item.count;
        for (const s of item.samples) {
          if (existing.samples.length < 5 && !existing.samples.includes(s)) existing.samples.push(s);
        }
      }
    }
  }
  return Array.from(byKind, ([kind, entry]) => describeOmission(kind, entry.count, entry.samples));
}

export async function inspectNotesForWord(
  files: readonly ExportNoteRef[],
  adapter: ExportHostAdapter,
  wordAdapter: WordHostAdapter,
  title?: string,
  options?: WordOptions,
): Promise<WordInspectionResult> {
  const sources = new ExportSources(adapter);
  const later = new Map<StillImageData, () => Promise<Still>>();
  const docs: StillDocument[] = [];
  const omissionLists: (readonly ExportOmission[])[] = [];

  for (const file of files) {
    const md = await sources.readRoot(file);
    const ways = buildNoteWays(file, adapter, wordAdapter, sources, options?.isLook ? later : undefined, options);
    const result = await fromNote(parse(md), ways);
    docs.push(result.doc);
    omissionLists.push(result.omissions);
  }

  const doc = mergeStillDocuments(docs, title);
  const omissions = mergeOmissions(omissionLists);
  sources.check();
  return {
    check: sources.check,
    doc,
    later,
    omissions,
  };
}

const WARNINGS: Readonly<Record<WordExportWarningCode, { readonly zh: string; readonly en: string } | null>> = {
  "math-fallback": { zh: "公式无法转换，保留为 LaTeX", en: "Formulas kept as LaTeX because Word can't show them" },
  "math-partial": { zh: "公式只有一部分能够转换", en: "Formulas converted only in part" },
  "invalid-url": { zh: "链接地址无效，只保留文字", en: "Links with an invalid address kept as text" },
  "missing-bookmark": { zh: "文档内链接找不到目标，只保留文字", en: "Links inside the document without a target kept as text" },
  "missing-footnote": { zh: "脚注标记找不到对应的脚注", en: "Footnote marks without a footnote" },
  "duplicate-footnote": { zh: "重复的脚注只保留第一条", en: "Duplicate footnotes skipped; only the first was kept" },
  "unsupported-in-footnote": { zh: "脚注中有 Word 不支持的内容", en: "Content in footnotes that Word doesn't support" },
  "svg-without-fallback": { zh: "SVG 图片在旧版 Word 中可能不显示", en: "SVG images that older versions of Word may not display" },
  "empty-image": { zh: "图片没有内容", en: "Images without content" },
  "invalid-image": { zh: "图片无法读取", en: "Images that could not be read" },
  "wide-table-scaled": null,
  "header-rowspan-ignored": { zh: "表头中的合并单元格已拆开", en: "Merged cells in table headers were split" },
  "table-cell-overflow": { zh: "表格的合并单元格已缩小", en: "Merged table cells were narrowed" },
  "unsupported-language-labels": null,
  "unknown-block": { zh: "有内容无法写入", en: "Content that could not be written" },
};

export function describeWarnings(warnings: readonly WordExportWarning[]): readonly { readonly zh: string; readonly en: string }[] {
  const groups = new Map<WordExportWarningCode, { count: number; readonly samples: Set<string> }>();
  for (const { code, detail } of warnings) {
    const group = groups.get(code) ?? { count: 0, samples: new Set<string>() };
    group.count++;
    if (detail && group.samples.size < 3) group.samples.add(detail.length > 60 ? detail.slice(0, 59) + "…" : detail);
    groups.set(code, group);
  }
  return Array.from(groups).flatMap(([code, { count, samples }]) => {
    const said = WARNINGS[code];
    const words = Array.from(samples);
    return said
      ? [{
          zh: said.zh + "（" + count + " 处）" + (words.length ? "：" + words.join("、") : ""),
          en: said.en + " (" + count + ")" + (words.length ? ": " + words.join(", ") : ""),
        }]
      : [];
  });
}

export async function renderStillToWordBytes(
  doc: StillDocument,
  availableFonts?: ReadonlySet<string>,
  paperSize?: StillPaperSize,
  renderWord?: WordHostAdapter["renderWord"],
  signal?: AbortSignal,
): Promise<WordExportResult> {
  if (!renderWord) throw new Error("Word export renderer is not available.");
  return renderWord(doc, availableFonts, paperSize, signal);
}
