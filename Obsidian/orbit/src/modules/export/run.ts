import type {
  ExportHostAdapter,
  ExportNoteRef,
  PdfPrintOptions,
} from "../../platform/export-adapter.ts";
import type { WordHostAdapter } from "../../platform/word-adapter.ts";
import { parse } from "../../shared/markdown/parser.ts";
import type {
  Still,
  StillDocument,
  StillFootnote,
  StillImageData,
  StillRasterKind,
  StillRun,
} from "../../shared/still.ts";
import { fromNote, type ExportOmission, type ExportOmissionKind, type NoteExportWays } from "./note.ts";
import { parsePageRange } from "./pdf/layout.ts";
import { cleanName } from "./pdf/settings.ts";
import type { WordExportResult, WordExportWarning } from "./word/index.ts";

export type ExportFormat = "pdf" | "docx" | "markdown";
export type ExportMultiMode = "merge" | "separate";
export type ExportRefusalCode = "no-printing" | "no-note" | "bad-range" | "unsupported-format" | "cancelled";

export class ExportRefusalError extends Error {
  readonly code: ExportRefusalCode;
  readonly bilingual: { readonly zh: string; readonly en: string };

  constructor(code: ExportRefusalCode, bilingual: { readonly zh: string; readonly en: string }, useZh = true) {
    super(useZh ? bilingual.zh : bilingual.en);
    this.name = "ExportRefusalError";
    this.code = code;
    this.bilingual = bilingual;
  }
}

export interface ExportRunInput {
  readonly files: readonly (string | ExportNoteRef)[];
  readonly format: ExportFormat;
  readonly theme?: string;
  readonly multiMode?: ExportMultiMode;
  readonly pageRange?: string;
  readonly destination?: string;
  readonly openAfter?: boolean;
  readonly title?: string;
}

export interface ExportRunProgress {
  readonly done: number;
  readonly total: number;
  readonly current: string;
  readonly stage: "freeze" | "render" | "write";
}

export interface ExportRunOutput {
  readonly written: readonly string[];
  readonly pages?: number;
  readonly bytes: number;
  readonly omissions: readonly ExportOmission[];
  readonly warnings: readonly WordExportWarning[];
}

export interface WordInspectionStats {
  readonly notes: number;
  readonly headings: number;
  readonly tables: number;
  readonly formulas: number;
  readonly pictures: number;
  readonly footnotes: number;
}

export interface WordInspectionResult {
  readonly doc: StillDocument;
  readonly omissions: readonly ExportOmission[];
  readonly stats: WordInspectionStats;
}

export interface PdfRunTarget {
  exportToBytes(
    input: string | ExportNoteRef | readonly (string | ExportNoteRef)[],
    overrides?: Partial<PdfPrintOptions>,
    title?: string,
  ): Promise<Uint8Array>;
  exportFile(
    input: string | ExportNoteRef | readonly (string | ExportNoteRef)[],
    target: string,
    overrides?: Partial<PdfPrintOptions>,
    title?: string,
  ): Promise<{ readonly path: string; readonly size: number }>;
  exportSeparately(
    files: readonly ExportNoteRef[],
    settings: PdfPrintOptions,
    folder: string,
    options?: { onProgress?: (index: number, total: number) => void; stopped?: () => boolean },
  ): Promise<{ count: number; failed: { file: ExportNoteRef; error: unknown }[] }>;
  readonly settings: PdfPrintOptions;
}

export interface ExportRunDeps {
  readonly adapter: ExportHostAdapter;
  readonly wordAdapter: WordHostAdapter;
  readonly pdf?: PdfRunTarget;
  readonly onProgress?: (progress: ExportRunProgress) => void;
  readonly signal?: AbortSignal;
  readonly rememberDir?: (dir: string) => Promise<void>;
  readonly lastDir?: string;
}

const REFUSALS: Readonly<Record<ExportRefusalCode, { readonly zh: string; readonly en: string }>> = {
  "no-printing": {
    zh: "这台设备不支持 PDF 打印导出，可改用 Word 文档。",
    en: "PDF printing is unavailable on this device; choose Word document instead.",
  },
  "no-note": {
    zh: "列表中存在找不到的笔记。",
    en: "One or more selected notes do not exist.",
  },
  "bad-range": {
    zh: "页码范围格式不正确。",
    en: "Invalid page range syntax.",
  },
  "unsupported-format": {
    zh: "暂不支持该导出格式，当前请选择 PDF 或 Word 文档。",
    en: "This export format is not supported yet; choose PDF or Word document.",
  },
  cancelled: {
    zh: "导出已取消。",
    en: "Export was cancelled.",
  },
};

function isZhLang(lang: string): boolean {
  const n = lang.trim().toLowerCase();
  return n === "zh" || n.startsWith("zh-");
}

function checkAborted(signal: AbortSignal | undefined, zh: boolean): void {
  if (signal?.aborted) {
    throw new ExportRefusalError("cancelled", REFUSALS.cancelled, zh);
  }
}

export function detectImageKind(target: string, bytes: Uint8Array): StillRasterKind | "svg" | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpg";
  }
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return "gif";
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return "bmp";
  }
  const lower = target.toLowerCase();
  if (lower.endsWith(".svg")) return "svg";
  if (lower.endsWith(".png")) return "png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "jpg";
  if (lower.endsWith(".gif")) return "gif";
  if (lower.endsWith(".bmp")) return "bmp";
  const head = new TextDecoder("utf-8").decode(bytes.subarray(0, 256)).trimStart();
  if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) return "svg";
  return null;
}

export function readImageDimensions(kind: StillRasterKind | "svg", bytes: Uint8Array): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (kind === "png" && bytes.length >= 24) {
    const w = view.getUint32(16, false);
    const h = view.getUint32(20, false);
    if (w > 0 && h > 0) return { width: w, height: h };
  }
  if (kind === "gif" && bytes.length >= 10) {
    const w = view.getUint16(6, true);
    const h = view.getUint16(8, true);
    if (w > 0 && h > 0) return { width: w, height: h };
  }
  if (kind === "bmp" && bytes.length >= 26) {
    const w = view.getInt32(18, true);
    const h = Math.abs(view.getInt32(22, true));
    if (w > 0 && h > 0) return { width: w, height: h };
  }
  if (kind === "jpg" && bytes.length >= 4) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) {
        i++;
        continue;
      }
      while (i < bytes.length && bytes[i] === 0xff) i++;
      if (i >= bytes.length) break;
      const marker = bytes[i++]!;
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (i + 2 > bytes.length) break;
      const segLen = view.getUint16(i, false);
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        if (i + 7 < bytes.length) {
          const h = view.getUint16(i + 3, false);
          const w = view.getUint16(i + 5, false);
          if (w > 0 && h > 0) return { width: w, height: h };
        }
        break;
      }
      if (segLen < 2) break;
      i += segLen;
    }
  }
  if (kind === "svg") {
    const text = new TextDecoder("utf-8").decode(bytes);
    const vb = /viewBox=["']\s*([\d.eE+-]+)[,\s]+([\d.eE+-]+)[,\s]+([\d.eE+-]+)[,\s]+([\d.eE+-]+)\s*["']/i.exec(text);
    const wAttr = /\bwidth=["']\s*([\d.]+)/i.exec(text);
    const hAttr = /\bheight=["']\s*([\d.]+)/i.exec(text);
    const w = wAttr ? Number.parseFloat(wAttr[1]!) : vb ? Number.parseFloat(vb[3]!) : 0;
    const h = hAttr ? Number.parseFloat(hAttr[1]!) : vb ? Number.parseFloat(vb[4]!) : 0;
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      return { width: Math.round(w), height: Math.round(h) };
    }
  }
  return { width: 480, height: 300 };
}

export function buildNoteWays(
  note: ExportNoteRef,
  adapter: ExportHostAdapter,
  wordAdapter: WordHostAdapter,
  options?: { readonly renderDiagrams?: boolean },
): NoteExportWays {
  const renderDiagrams = options?.renderDiagrams ?? true;
  return {
    path: note.path,
    title: note.basename,
    today: () => adapter.formatDateNow().date,
    parseProperties: yaml => adapter.parseFrontmatter("---\n" + yaml + "\n---\n"),
    note: async ref => {
      const targetPath = adapter.resolveLink(ref.target, note.path);
      if (!targetPath) return null;
      const targetNote = adapter.getNoteByPath(targetPath);
      if (!targetNote) return null;
      const md = await adapter.readNoteMarkdown(targetNote);
      return {
        key: targetNote.path,
        title: targetNote.basename,
        tree: parse(md),
      };
    },
    picture: async ref => {
      const resolvedPath = adapter.resolveLink(ref.target, note.path) ?? ref.target;
      const bytes = await wordAdapter.readBinaryAsset(resolvedPath);
      if (!bytes || bytes.byteLength === 0) return null;
      const kind = detectImageKind(resolvedPath, bytes);
      if (!kind) return null;
      const dims = readImageDimensions(kind, bytes);
      if (kind === "svg") {
        const svg = new TextDecoder("utf-8").decode(bytes);
        const png = renderDiagrams && wordAdapter.rasterizeSvg
          ? await wordAdapter.rasterizeSvg(svg, dims.width, dims.height)
          : null;
        const data: StillImageData = png
          ? { kind: "svg", svg, fallback: { kind: "png", bytes: png } }
          : { kind: "svg", svg };
        return { data, width: dims.width, height: dims.height, says: ref.alt || ref.target };
      }
      return {
        data: { kind, bytes },
        width: dims.width,
        height: dims.height,
        says: ref.alt || ref.target,
      };
    },
    ...(wordAdapter.renderMermaid
      ? {
          mermaid: async (source: string) => {
            if (!renderDiagrams) {
              return {
                data: { kind: "svg", svg: "<svg xmlns='http://www.w3.org/2000/svg' width='480' height='240'></svg>" },
                width: 480,
                height: 240,
                says: "Mermaid diagram",
              };
            }
            const rendered = await wordAdapter.renderMermaid!(source, note.path);
            if (!rendered) return null;
            const svgNeedsRaster = /var\(\s*--|<foreignObject\b/i.test(rendered.svg);
            const data: StillImageData = rendered.png
              ? svgNeedsRaster
                ? { kind: "png", bytes: rendered.png }
                : { kind: "svg", svg: rendered.svg, fallback: { kind: "png", bytes: rendered.png } }
              : { kind: "svg", svg: rendered.svg };
            return {
              data,
              width: rendered.width,
              height: rendered.height,
              says: "Mermaid diagram",
            };
          },
        }
      : {}),
  };
}

function prefixRunsFootnotes(runs: readonly StillRun[], prefix: string): StillRun[] {
  return runs.map(run => {
    if (run.is === "footnote") return { ...run, id: prefix + run.id };
    if (run.is === "link") {
      return {
        ...run,
        ...(run.internal ? { to: prefix + run.to } : {}),
        runs: prefixRunsFootnotes(run.runs, prefix),
      };
    }
    return run;
  });
}

function prefixStillIds(blocks: readonly Still[], prefix: string): Still[] {
  const prefixText = (text: string | readonly StillRun[]): string | readonly StillRun[] =>
    typeof text === "string" ? text : prefixRunsFootnotes(text, prefix);

  return blocks.map(blk => {
    const withId = blk.id ? { id: prefix + blk.id } : {};
    if (blk.is === "heading" || blk.is === "paragraph") {
      return {
        ...blk,
        ...withId,
        content: prefixText(blk.content),
      };
    }
    if (blk.is === "list") {
      return {
        ...blk,
        ...withId,
        items: blk.items.map(it => ({
          ...it,
          ...(it.id ? { id: prefix + it.id } : {}),
          content: prefixText(it.content),
          ...(it.blocks ? { blocks: prefixStillIds(it.blocks, prefix) } : {}),
        })),
      };
    }
    if (blk.is === "quote") {
      return { ...blk, ...withId, blocks: prefixStillIds(blk.blocks, prefix) };
    }
    if (blk.is === "callout") {
      return {
        ...blk,
        ...withId,
        ...(blk.title && typeof blk.title !== "string" ? { title: prefixRunsFootnotes(blk.title, prefix) } : {}),
        blocks: prefixStillIds(blk.blocks, prefix),
      };
    }
    if (blk.is === "group") {
      return { ...blk, ...withId, blocks: prefixStillIds(blk.blocks, prefix) };
    }
    return blk.id ? { ...blk, ...withId } : blk;
  });
}

export function mergeStillDocuments(docs: readonly StillDocument[], title?: string): StillDocument {
  if (docs.length === 0) return { meta: { ...(title ? { title } : {}) }, blocks: [] };
  if (docs.length === 1) return docs[0]!;

  const blocks: Still[] = [];
  const footnotes: StillFootnote[] = [];

  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i]!;
    const prefix = "n" + (i + 1) + "-";
    if (i > 0) blocks.push({ is: "page-break" });
    if (doc.meta.title) {
      blocks.push({ is: "heading", level: 1, content: doc.meta.title, id: prefix + "title" });
    }
    blocks.push(...prefixStillIds(doc.blocks, prefix));
    for (const fn of doc.footnotes ?? []) {
      footnotes.push({
        id: prefix + fn.id,
        blocks: prefixStillIds(fn.blocks, prefix),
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
  const byKind = new Map<ExportOmissionKind, { count: number; samples: string[]; message: { zh: string; en: string } }>();
  for (const list of lists) {
    for (const item of list) {
      const existing = byKind.get(item.kind);
      if (!existing) {
        byKind.set(item.kind, {
          count: item.count,
          samples: [...item.samples],
          message: item.message,
        });
      } else {
        existing.count += item.count;
        for (const s of item.samples) {
          if (existing.samples.length < 5 && !existing.samples.includes(s)) existing.samples.push(s);
        }
        existing.message = {
          zh: existing.message.zh.replace(/（\d+/, "（" + existing.count),
          en: existing.message.en.replace(/\(\d+/, "(" + existing.count),
        };
      }
    }
  }
  return Array.from(byKind.entries()).map(([kind, v]) => ({
    kind,
    count: v.count,
    message: v.message,
    samples: v.samples,
  }));
}

function countStillStats(doc: StillDocument, notes: number): WordInspectionStats {
  let headings = 0;
  let tables = 0;
  let formulas = 0;
  let pictures = 0;

  const walkRuns = (runs: readonly StillRun[]) => {
    for (const r of runs) {
      if (r.is === "math") formulas++;
      else if (r.is === "picture") pictures++;
      else if (r.is === "link") walkRuns(r.runs);
    }
  };

  const walk = (blocks: readonly Still[]) => {
    for (const b of blocks) {
      if (b.is === "heading") {
        headings++;
        if (typeof b.content !== "string") walkRuns(b.content);
      } else if (b.is === "paragraph") {
        if (typeof b.content !== "string") walkRuns(b.content);
      } else if (b.is === "table") {
        tables++;
      } else if (b.is === "math") {
        formulas++;
      } else if (b.is === "picture") {
        pictures++;
      } else if (b.is === "list") {
        for (const it of b.items) {
          if (typeof it.content !== "string") walkRuns(it.content);
          if (it.blocks) walk(it.blocks);
        }
      } else if (b.is === "quote" || b.is === "callout" || b.is === "group") {
        walk(b.blocks);
      }
    }
  };

  walk(doc.blocks);
  return {
    notes,
    headings,
    tables,
    formulas,
    pictures,
    footnotes: doc.footnotes?.length ?? 0,
  };
}

export async function inspectNotesForWord(
  files: readonly ExportNoteRef[],
  adapter: ExportHostAdapter,
  wordAdapter: WordHostAdapter,
  title?: string,
  options?: { readonly renderDiagrams?: boolean },
): Promise<WordInspectionResult> {
  const docs: StillDocument[] = [];
  const omissionLists: (readonly ExportOmission[])[] = [];

  for (const file of files) {
    const md = await adapter.readNoteMarkdown(file);
    const ways = buildNoteWays(file, adapter, wordAdapter, options);
    const result = await fromNote(parse(md), ways);
    docs.push(result.doc);
    omissionLists.push(result.omissions);
  }

  const doc = mergeStillDocuments(docs, title);
  const omissions = mergeOmissions(omissionLists);
  return {
    doc,
    omissions,
    stats: countStillStats(doc, files.length),
  };
}

export async function renderStillToWordBytes(doc: StillDocument): Promise<WordExportResult> {
  const { exportWord, mergeTheme, themeForLanguage } = await import("./word/index.ts");
  const base = themeForLanguage(doc.meta.language);
  const theme = mergeTheme(base, {
    cover: { enabled: false },
    contents: { enabled: false },
    headerFooter: {
      differentFirstPage: false,
    },
  });
  return exportWord(doc, { theme });
}

function resolveInputNotes(
  input: readonly (string | ExportNoteRef)[],
  adapter: ExportHostAdapter,
  zh: boolean,
): ExportNoteRef[] {
  if (input.length === 0) {
    throw new ExportRefusalError("no-note", REFUSALS["no-note"], zh);
  }
  const out: ExportNoteRef[] = [];
  for (const item of input) {
    const note = typeof item === "string" ? adapter.getNoteByPath(item) : item;
    if (!note || note.kind !== "note" || note.extension !== "md") {
      throw new ExportRefusalError("no-note", REFUSALS["no-note"], zh);
    }
    out.push(note);
  }
  return out;
}

export async function runExportOperation(
  input: ExportRunInput,
  deps: ExportRunDeps,
): Promise<ExportRunOutput> {
  const { adapter, wordAdapter, pdf, onProgress, signal } = deps;
  const zh = isZhLang(adapter.getLanguage());
  checkAborted(signal, zh);

  const notes = resolveInputNotes(input.files, adapter, zh);
  const multiMode: ExportMultiMode = notes.length > 1 ? (input.multiMode ?? "merge") : "merge";

  if (input.format === "markdown") {
    throw new ExportRefusalError("unsupported-format", REFUSALS["unsupported-format"], zh);
  }

  if (input.format === "pdf") {
    if (!adapter.availability().available || !pdf) {
      throw new ExportRefusalError("no-printing", REFUSALS["no-printing"], zh);
    }
    if (input.pageRange) {
      const checked = parsePageRange(input.pageRange, 100_000);
      if (!checked.ok) {
        throw new ExportRefusalError("bad-range", REFUSALS["bad-range"], zh);
      }
    }
    const desktop = await adapter.desktop();
    if (!desktop) {
      throw new ExportRefusalError("no-printing", REFUSALS["no-printing"], zh);
    }
    const title = input.title ?? (notes.length === 1 ? notes[0]!.basename : notes.length + " notes");
    if (multiMode === "separate") {
      const dir = input.destination ?? (await desktop.pickFolder(deps.lastDir || undefined));
      if (!dir) return { written: [], bytes: 0, omissions: [], warnings: [] };
      const res = await pdf.exportSeparately(notes, pdf.settings, dir, {
        stopped: () => Boolean(signal?.aborted),
        onProgress: (done, total) => onProgress?.({ done, total, current: notes[done - 1]?.path ?? "", stage: "write" }),
      });
      if (input.openAfter && res.count > 0) desktop.openPath(dir);
      return { written: res.count > 0 ? [dir] : [], bytes: 0, omissions: [], warnings: [] };
    }
    onProgress?.({ done: 0, total: notes.length, current: notes[0]!.path, stage: "render" });
    const target = input.destination ?? (await desktop.pickSavePath(title, deps.lastDir || undefined));
    if (!target) return { written: [], bytes: 0, omissions: [], warnings: [] };
    const opts: Partial<PdfPrintOptions> = input.pageRange ? { pageRange: input.pageRange } : {};
    const written = await pdf.exportFile(notes, target, opts, title);
    await deps.rememberDir?.(desktop.dirnamePath(written.path));
    onProgress?.({ done: notes.length, total: notes.length, current: notes.at(-1)!.path, stage: "write" });
    if (input.openAfter) desktop.openPath(written.path);
    return { written: [written.path], bytes: written.size, omissions: [], warnings: [] };
  }

  const title = input.title ?? (notes.length === 1 ? notes[0]!.basename : notes.length + " notes");
  const desktop = await wordAdapter.desktop();

  if (multiMode === "separate") {
    const writtenPaths: string[] = [];
    let totalBytes = 0;
    const allOmissions: (readonly ExportOmission[])[] = [];
    const allWarnings: WordExportWarning[] = [];

    let folder: string | null = null;
    const taken = new Set<string>();
    const keyOf = (name: string) => name.normalize("NFC").toLowerCase();

    if (desktop) {
      folder = input.destination ?? (await desktop.pickWordFolder(deps.lastDir || undefined));
      if (!folder) return { written: [], bytes: 0, omissions: [], warnings: [] };
      folder = desktop.normalizePath(folder);
      await deps.rememberDir?.(folder);
      for (const name of await desktop.listDirNames(folder)) taken.add(keyOf(name));
    }

    for (let i = 0; i < notes.length; i++) {
      checkAborted(signal, zh);
      const note = notes[i]!;
      onProgress?.({ done: i, total: notes.length, current: note.path, stage: "freeze" });
      const inspected = await inspectNotesForWord([note], adapter, wordAdapter, note.basename);
      allOmissions.push(inspected.omissions);
      checkAborted(signal, zh);

      onProgress?.({ done: i, total: notes.length, current: note.path, stage: "render" });
      const exported = await renderStillToWordBytes(inspected.doc);
      allWarnings.push(...exported.warnings);
      checkAborted(signal, zh);

      onProgress?.({ done: i, total: notes.length, current: note.path, stage: "write" });
      const base = cleanName(note.basename);
      if (desktop && folder) {
        let candidate = base + ".docx";
        for (let n = 2; taken.has(keyOf(candidate)); n++) candidate = base + " " + n + ".docx";
        const fullPath = desktop.joinPath(folder, candidate);
        await desktop.writeWordFile(fullPath, exported.bytes);
        taken.add(keyOf(candidate));
        writtenPaths.push(fullPath);
      } else {
        const savedPath = await wordAdapter.saveWordToVault(base, exported.bytes, input.destination);
        writtenPaths.push(savedPath);
      }
      totalBytes += exported.bytes.byteLength;
      onProgress?.({ done: i + 1, total: notes.length, current: note.path, stage: "write" });
    }

    if (desktop && folder && input.openAfter && writtenPaths.length > 0) {
      desktop.openWordPath(folder);
    }

    return {
      written: writtenPaths,
      bytes: totalBytes,
      omissions: mergeOmissions(allOmissions),
      warnings: allWarnings,
    };
  }

  onProgress?.({ done: 0, total: notes.length, current: notes[0]!.path, stage: "freeze" });
  const inspected = await inspectNotesForWord(notes, adapter, wordAdapter, title);
  checkAborted(signal, zh);

  let targetPath: string | null = null;
  if (desktop) {
    targetPath = input.destination ?? (await desktop.pickWordSavePath(title, deps.lastDir || undefined));
    if (!targetPath) {
      return { written: [], bytes: 0, omissions: inspected.omissions, warnings: [] };
    }
    await deps.rememberDir?.(desktop.dirnamePath(targetPath));
  }

  onProgress?.({ done: 0, total: notes.length, current: notes[0]!.path, stage: "render" });
  const exported = await renderStillToWordBytes(inspected.doc);
  checkAborted(signal, zh);

  onProgress?.({ done: notes.length, total: notes.length, current: notes.at(-1)!.path, stage: "write" });
  let savedPath: string;
  if (desktop && targetPath) {
    await desktop.writeWordFile(targetPath, exported.bytes);
    savedPath = targetPath;
    if (input.openAfter) desktop.openWordPath(savedPath);
  } else {
    savedPath = await wordAdapter.saveWordToVault(title, exported.bytes, input.destination);
  }

  return {
    written: [savedPath],
    bytes: exported.bytes.byteLength,
    omissions: inspected.omissions,
    warnings: exported.warnings,
  };
}
