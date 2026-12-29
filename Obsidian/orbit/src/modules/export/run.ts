import type { DesktopExportFiles, ExportHostAdapter, ExportNoteRef, PdfMultiMode } from "../../platform/export-adapter.ts";
import type { WordHostAdapter } from "../../platform/word-adapter.ts";
import type { NoteExportWays } from "./note.ts";
import { taken, type Taken } from "../../shared/outgoing.ts";
import { exportFolderPath } from "./markdown/look.ts";
import type { MakeBundle, MarkdownChoices, MarkdownPlace } from "./markdown/parts.ts";
import type { ExportOmission, ExportOmissionKind } from "./note/omissions.ts";
import { parsePageRange } from "./pdf/layout.ts";
import type { ExportPdfModule } from "./pdf/module.ts";
import { inspectNotesForWord, mergeOmissions, renderStillToWordBytes } from "./prepare-word.ts";
import { defaultPaperForLanguage, type WordExportWarning } from "../../shared/word-export.ts";

export { describeWarnings, inspectNotesForWord, type Drawings, type WordInspectionResult } from "./prepare-word.ts";

export type ExportFormat = "pdf" | "docx" | "markdown";
export type ExportRefusalCode = "no-printing" | "no-note" | "bad-range" | "unsupported-format" | "word-in-use" | "cancelled";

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
  readonly multiMode?: PdfMultiMode;
  readonly pageRange?: string;
  readonly destination?: string;
  readonly openAfter?: boolean;
  readonly title?: string;
  readonly markdown?: Partial<MarkdownChoices>;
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

export interface ExportRunDeps {
  readonly orbit?: NoteExportWays["orbit"];
  readonly language: "zh" | "en";
  readonly adapter: ExportHostAdapter;
  readonly wordAdapter: WordHostAdapter;
  readonly pdf: Pick<ExportPdfModule, "exportFile" | "exportSeparately" | "settings"> & Partial<Pick<ExportPdfModule, "exportNative">>;
  readonly onProgress?: (progress: ExportRunProgress) => void;
  readonly signal?: AbortSignal;
  readonly rememberDir?: (dir: string) => Promise<void>;
  readonly lastDir?: string;
  /** The East Asian fonts of this device, which a Word file may name. */
  readonly fonts?: ReadonlySet<string>;
  readonly markdown?: { readonly bundle: MakeBundle; readonly place?: MarkdownPlace };
}

const REFUSALS: Readonly<Record<ExportRefusalCode, { readonly zh: string; readonly en: string }>> = {
  "no-printing": {
    zh: "这台设备不支持 PDF 打印导出，可改用 Word 或 Markdown。",
    en: "PDF printing is unavailable on this device; choose Word or Markdown instead.",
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
    zh: "暂不支持该导出格式，当前请选择 PDF、Word 或 Markdown。",
    en: "This export format is not supported yet; choose PDF, Word or Markdown.",
  },
  "word-in-use": {
    zh: "文件可能正在 Word 中打开。请关闭文件或换个名称保存。",
    en: "The file may be open in Word. Close it or choose another name.",
  },
  cancelled: {
    zh: "导出已取消。",
    en: "Export was canceled.",
  },
};

function omissionKind(kind: Taken): ExportOmissionKind {
  switch (kind) {
    case "property": return "properties";
    case "comment": case "review": return "comment";
    case "block-id": return "block-id";
    case "orbit-mark": case "card-mark": case "mention": return "orbit-mark";
    case "vault-link": case "local-address": return "vault-link";
    case "attachment": return "picture-missing";
    case "embed": return "embed-missing";
    case "query": case "live-block": return "orbit-block-fallback";
  }
}

function checkAborted(signal: AbortSignal | undefined, zh: boolean): void {
  if (signal?.aborted) {
    throw new ExportRefusalError("cancelled", REFUSALS.cancelled, zh);
  }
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

async function writeWord(
  desktop: DesktopExportFiles,
  target: string,
  bytes: Uint8Array,
  deps: ExportRunDeps,
  interactive: boolean,
  zh: boolean,
  checkSources: () => void,
  privateCopy: boolean,
): Promise<string | null> {
  const attempt = async (path: string) => {
    checkAborted(deps.signal, zh);
    if (privateCopy) await desktop.checkPrivatePlace?.(path, "file");
    try {
      checkSources();
      await desktop.writeFile(path, bytes);
      return true;
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      if (code !== "EBUSY" && code !== "EACCES" && code !== "EPERM") throw error;
      return false;
    }
  };
  if (await attempt(target)) return target;
  const busy = new ExportRefusalError("word-in-use", REFUSALS["word-in-use"], zh);
  if (!interactive) throw busy;
  checkAborted(deps.signal, zh);
  const name = target.split(/[\\/]/).at(-1)!.replace(/\.docx$/i, "");
  const next = await desktop.pickSavePath(name + " 2", desktop.dirnamePath(target), "docx", busy.message);
  if (!next) return null;
  if (privateCopy) await desktop.checkPrivatePlace?.(next, "file");
  if (next === target || !await attempt(next)) throw busy;
  await deps.rememberDir?.(desktop.dirnamePath(next));
  return next;
}

export async function runExportOperation(
  input: ExportRunInput,
  deps: ExportRunDeps,
): Promise<ExportRunOutput> {
  const { adapter, wordAdapter, pdf, onProgress, signal } = deps;
  const zh = deps.language === "zh";
  checkAborted(signal, zh);

  const notes = resolveInputNotes(input.files, adapter, zh);
  const title = input.title ?? (notes.length === 1 ? notes[0]!.basename : notes.length + " notes");
  const separate = notes.length > 1 && input.multiMode === "separate";

  if (input.format === "markdown") {
    const md = deps.markdown;
    if (!md?.bundle || !md.place) {
      throw new ExportRefusalError("unsupported-format", REFUSALS["unsupported-format"], zh);
    }
    const controller = new AbortController();
    const runSignal = signal ?? controller.signal;
    const as = wordAdapter.isMobile ? "archive" : (input.markdown?.as ?? "folder");
    const choices: MarkdownChoices = {
      reader: input.markdown?.reader ?? "github",
      as,
      several: input.markdown?.several ?? (separate ? "separate" : "merge"),
      properties: input.markdown?.properties ?? [],
      ...input.markdown?.includeEmbeds === false ? { includeEmbeds: false } : {},
    };
    const bundle = await md.bundle(notes, title, choices, {
      signal: runSignal,
      onProgress: (done, total) => onProgress?.({ done, total, current: notes[Math.min(done, notes.length) - 1]?.path ?? "", stage: "freeze" }),
    });
    checkAborted(signal, zh);
    const omissions = bundle.stays.map(({ kind, what }): ExportOmission => ({
      kind: omissionKind(kind),
      count: what.length,
      samples: what.filter(Boolean).slice(0, 5),
      message: { zh: `${taken[kind].zh}（${what.length} 项）`, en: `${taken[kind].en} (${what.length})` },
    }));
    const target = input.destination ?? await md.place.pick(bundle, as, deps.lastDir || "");
    checkAborted(signal, zh);
    if (!target) return { written: [], bytes: 0, omissions, warnings: [] };
    const written = await md.place.write(bundle, as, target, {
      signal: runSignal,
      onProgress: (done, total) => onProgress?.({ done, total, current: bundle.name, stage: "write" }),
    });
    const encoder = new TextEncoder();
    const bytes = bundle.texts.reduce((sum, entry) => sum + encoder.encode(entry.text).byteLength, 0)
      + bundle.files.reduce((sum, entry) => sum + entry.bytes, 0);
    if (!wordAdapter.isMobile && written.length) {
      const desktop = await adapter.desktop();
      if (desktop) {
        await deps.rememberDir?.(as === "archive" ? desktop.dirnamePath(target) : target);
        if (input.openAfter) desktop.openPath(as === "archive" ? written[0]! : exportFolderPath(target, written[0]!));
      }
    }
    return { written, bytes, omissions, warnings: [] };
  }

  if (input.format === "pdf") {
    const availability = adapter.availability();
    if (!availability.available) {
      throw new ExportRefusalError("no-printing", availability.reason, zh);
    }
    if (availability.mode === "mobile") {
      if (notes.length > 1) {
        throw new ExportRefusalError("no-printing", {
          zh: "移动端原生 PDF 每次仅支持导出单篇笔记，请改用 Word 文档。",
          en: "Mobile native PDF exports one note at a time; choose Word document for several notes.",
        }, zh);
      }
      if (input.pageRange) {
        throw new ExportRefusalError("bad-range", {
          zh: "移动端原生 PDF 暂不支持页码范围。",
          en: "Mobile native PDF does not support page ranges.",
        }, zh);
      }
      if (!pdf.exportNative) {
        throw new ExportRefusalError("no-printing", REFUSALS["no-printing"], zh);
      }
      onProgress?.({ done: 0, total: 1, current: notes[0]!.path, stage: "render" });
      const req = await pdf.exportNative(notes[0]!, undefined, title, signal);
      onProgress?.({ done: 1, total: 1, current: notes[0]!.path, stage: "write" });
      return { written: [], bytes: new TextEncoder().encode(req.html).byteLength, omissions: [], warnings: [] };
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
    const privateCopy = notes.some(item => adapter.privateNote?.(item.path));
    if (separate) {
      const dir = input.destination ?? (await desktop.pickFolder(deps.lastDir || undefined));
      if (!dir) return { written: [], bytes: 0, omissions: [], warnings: [] };
      if (privateCopy) await desktop.checkPrivatePlace?.(dir, "folder");
      const res = await pdf.exportSeparately(notes, pdf.settings, dir, {
        stopped: () => Boolean(signal?.aborted),
        onProgress: (done, total) => onProgress?.({ done, total, current: notes[done - 1]?.path ?? "", stage: "write" }),
      });
      if (input.openAfter && res.count > 0) desktop.openPath(dir);
      return { written: res.count > 0 ? [dir] : [], bytes: 0, omissions: res.omissions ?? [], warnings: [] };
    }
    onProgress?.({ done: 0, total: notes.length, current: notes[0]!.path, stage: "render" });
    const target = input.destination ?? (await desktop.pickSavePath(title, deps.lastDir || undefined));
    if (!target) return { written: [], bytes: 0, omissions: [], warnings: [] };
    if (privateCopy) await desktop.checkPrivatePlace?.(target, "file");
    const opts = input.pageRange ? { pageRange: input.pageRange } : {};
    const written = await pdf.exportFile(notes, target, opts, title);
    await deps.rememberDir?.(desktop.dirnamePath(written.path));
    onProgress?.({ done: notes.length, total: notes.length, current: notes.at(-1)!.path, stage: "write" });
    if (input.openAfter) desktop.openPath(written.path);
    return { written: [written.path], bytes: written.size, omissions: written.omissions ?? [], warnings: [] };
  }

  const desktop = wordAdapter.isMobile ? null : await adapter.desktop();
  if (!wordAdapter.isMobile && !desktop) throw new Error("The save dialog is not available.");
  const privateCopy = notes.some(item => adapter.privateNote?.(item.path));
  let folder;
  if (desktop && separate) {
    const dir = input.destination ?? await desktop.pickFolder(deps.lastDir || undefined);
    if (!dir) return { written: [], bytes: 0, omissions: [], warnings: [] };
    if (privateCopy) await desktop.checkPrivatePlace?.(dir, "folder");
    folder = await desktop.folder(dir);
    await deps.rememberDir?.(folder.path);
  }

  const written: string[] = [];
  const omissions: (readonly ExportOmission[])[] = [];
  const warnings: WordExportWarning[] = [];
  let bytes = 0;
  const groups = separate ? notes.map(note => [note]) : [notes];
  for (const [i, group] of groups.entries()) {
    const note = group[0]!;
    const name = separate ? note.basename : title;
    const progress = (stage: ExportRunProgress["stage"], done = i, current = note.path) => {
      onProgress?.({ done, total: notes.length, current, stage });
    };
    checkAborted(signal, zh);
    progress("freeze");
    const inspected = await inspectNotesForWord(group, adapter, wordAdapter, name, { orbit: deps.orbit });
    omissions.push(inspected.omissions);
    checkAborted(signal, zh);

    const groupPrivate = group.some(item => adapter.privateNote?.(item.path));
    let target: string | null = null;
    if (desktop && !folder) {
      target = input.destination ?? await desktop.pickSavePath(name, deps.lastDir || undefined, "docx");
      if (!target) return { written: [], bytes: 0, omissions: inspected.omissions, warnings: [] };
      if (groupPrivate) await desktop.checkPrivatePlace?.(target, "file");
      await deps.rememberDir?.(desktop.dirnamePath(target));
    }
    checkAborted(signal, zh);
    progress("render");
    const exported = await renderStillToWordBytes(
      inspected.doc,
      deps.fonts,
      defaultPaperForLanguage(adapter.paperLocale()),
      wordAdapter.renderWord,
      signal,
    );
    checkAborted(signal, zh);
    if (separate) progress("write");
    else progress("write", notes.length, notes.at(-1)!.path);

    if (folder) target = folder.reserve(name, "docx");
    inspected.check();
    const saved = desktop && target
      ? await writeWord(desktop, target, exported.bytes, deps, input.destination === undefined, zh, inspected.check, groupPrivate)
      : await wordAdapter.saveWordToVault(name, exported.bytes, input.destination, inspected.check, privateCopy);
    if (!saved) {
      if (separate) throw new ExportRefusalError("cancelled", REFUSALS.cancelled, zh);
      return { written: [], bytes: 0, omissions: inspected.omissions, warnings: [] };
    }
    if (saved !== target) folder?.remember(saved);
    written.push(saved);
    bytes += exported.bytes.byteLength;
    warnings.push(...exported.warnings);
    if (separate) progress("write", i + 1);
  }
  if (desktop && input.openAfter && written.length) desktop.openPath(folder?.path ?? written[0]!);
  return { written, bytes, omissions: separate ? mergeOmissions(omissions) : omissions[0]!, warnings };
}
