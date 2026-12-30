import type { NativePdfRequest } from "../../../contracts/services.ts";
import type { ExportOmission } from "../note/omissions.ts";
import type { ExportChoices, ExportDialogMemory, ExportHostAdapter, ExportNoteRef, MarkdownMemory, PdfPrintOptions, PdfSettings } from "../../../platform/export-adapter.ts";
import { MOBILE_PAPER_CHOICES } from "../options.ts";
import { PrintDocument, type PdfEngineHost, type RenderedPageInput } from "./engine.ts";
import { createTranslator } from "./i18n.ts";
import { defaultPaperForLanguage } from "../../../shared/word-themes.ts";
import { DEFAULT_SETTINGS, applyObsidianPdfExportConfig, settingsFrom } from "./settings.ts";

export async function printRenderedPageToBytes(
  pages: RenderedPageInput | readonly RenderedPageInput[],
  options: PdfPrintOptions,
  host: PdfEngineHost,
): Promise<Uint8Array> {
  const list = Array.isArray(pages) ? (pages as readonly RenderedPageInput[]) : [pages as RenderedPageInput];
  if (!list.length) throw new Error("There are no notes to export.");
  const title = list.length === 1 ? list[0]!.title : host.t("{n} notes", { n: list.length });
  const job = new PrintDocument(host, list, title);
  try {
    await job.build(options);
    await job.apply(options);
    return await job.printToBytes(options);
  } finally {
    job.destroy();
  }
}

export interface ExportFileResult {
  readonly path: string;
  readonly size: number;
  readonly omissions?: readonly ExportOmission[];
}

export type ExportNoteInput = string | { readonly path: string };

/** What this device remembers of the last export. */
export interface ExportMemory {
  read(): Record<string, unknown> | null;
  write(options: ExportDialogMemory): Promise<unknown>;
}

const CLOSED = "The print window could not be opened.";

export class ExportPdfModule {
  readonly adapter: ExportHostAdapter;
  readonly cssCache = new Map<string, string | null>();
  readonly activeJobs = new Set<PrintDocument>();
  readonly engineHost: PdfEngineHost;
  settings: PdfSettings = { ...DEFAULT_SETTINGS };
  markdown: MarkdownMemory = { reader: "github", as: "folder" };
  cssVersion = 0;
  unloaded = false;
  readonly #memory: ExportMemory;
  readonly #language: () => "zh" | "en";
  #choices: ExportChoices = { replaceBuiltin: DEFAULT_SETTINGS.replaceBuiltin, customCss: DEFAULT_SETTINGS.customCss };
  #documentFactory: ((files: readonly ExportNoteRef[], title: string) => PrintDocument) | null = null;

  constructor(adapter: ExportHostAdapter, memory: ExportMemory, language: () => "zh" | "en") {
    this.#language = language;
    this.adapter = adapter;
    this.#memory = memory;
    this.settings = { ...DEFAULT_SETTINGS, pageSize: defaultPaperForLanguage(adapter.paperLocale()) };
    this.engineHost = {
      ...adapter,
      cssCache: this.cssCache,
      getCssVersion: () => this.cssVersion,
      t: createTranslator(language),
    };
  }

  setDocumentFactory(factory: ((files: readonly ExportNoteRef[], title: string) => PrintDocument) | null): void {
    this.#documentFactory = factory;
  }

  createDocument(files: readonly ExportNoteRef[], title: string): PrintDocument {
    return this.#documentFactory ? this.#documentFactory(files, title) : new PrintDocument(this.engineHost, files, title);
  }

  /** The themes have changed: styles that were read before no longer count. */
  restyled(): void {
    this.cssCache.clear();
    this.cssVersion++;
  }

  #check(job?: PrintDocument): void {
    const can = this.adapter.availability();
    if (!can.available) throw new Error(can.reason[this.#language()]);
    if (this.unloaded || job?.destroyed) throw new Error(CLOSED);
  }

  async exportToBytes(input: ExportNoteInput | readonly ExportNoteInput[], overrides?: Partial<PdfPrintOptions>, title?: string): Promise<Uint8Array> {
    const { bytes, check } = await this.#render(input, overrides, title);
    check?.();
    return bytes;
  }

  async #render(input: ExportNoteInput | readonly ExportNoteInput[], overrides?: Partial<PdfPrintOptions>, title?: string) {
    this.#check();
    const files = [input].flat().flatMap(one => this.adapter.getNoteByPath(typeof one === "string" ? one : (one as { readonly path: string }).path) ?? []);
    if (!files.length) throw new Error("There are no notes to export.");
    const options: PdfPrintOptions = { ...this.settings, ...overrides };
    const job = this.createDocument(files, title || (files.length === 1 ? files[0]!.basename : this.engineHost.t("{n} notes", { n: files.length })));
    this.activeJobs.add(job);
    try {
      await job.build(options);
      this.#check(job);
      await job.apply(options);
      this.#check(job);
      const bytes = await job.printToBytes(options);
      this.#check(job);
      return { bytes, check: job.checkSources, omissions: job.omissions };
    } finally {
      this.activeJobs.delete(job);
      job.destroy();
    }
  }

  async exportNative(input: ExportNoteInput, overrides?: Partial<PdfPrintOptions>, title?: string, signal?: AbortSignal): Promise<NativePdfRequest> {
    this.#check();
    const file = this.adapter.getNoteByPath(typeof input === "string" ? input : input.path);
    if (!file) throw new Error("There are no notes to export.");
    const mobile = await this.adapter.mobilePdf?.();
    if (!mobile) throw new Error(CLOSED);
    const raw: PdfPrintOptions = { ...this.settings, ...overrides };
    const options: PdfPrintOptions = {
      ...raw,
      pageSize: Object.hasOwn(MOBILE_PAPER_CHOICES, raw.pageSize) ? raw.pageSize : defaultPaperForLanguage(this.adapter.paperLocale()),
    };
    const job = this.createDocument([file], title || file.basename);
    this.activeJobs.add(job);
    try {
      await job.build(options);
      this.#check(job);
      await job.apply(options);
      this.#check(job);
      const req = await job.printToNative(options, signal);
      this.#check(job);
      return req;
    } finally {
      this.activeJobs.delete(job);
      job.destroy();
    }
  }

  async exportFile(input: ExportNoteInput | readonly ExportNoteInput[], target: string, overrides?: Partial<PdfPrintOptions>, title?: string): Promise<ExportFileResult> {
    this.#check();
    const desktop = await this.adapter.desktop();
    if (!desktop) throw new Error(CLOSED);
    const files = [input].flat().flatMap(one => this.adapter.getNoteByPath(typeof one === "string" ? one : one.path) ?? []);
    const privateCopy = files.some(file => this.adapter.privateNote?.(file.path));
    if (privateCopy) await desktop.checkPrivatePlace?.(target, "file");
    const { bytes, check, omissions } = await this.#render(input, overrides, title);
    this.#check();
    if (privateCopy) await desktop.checkPrivatePlace?.(target, "file");
    check?.();
    await desktop.writeFile(target, bytes);
    return { path: target, size: bytes.byteLength, omissions };
  }

  async exportSeparately(
    files: readonly ExportNoteRef[],
    settings: PdfSettings,
    folder: string,
    options?: { onProgress?: (index: number, total: number) => void; stopped?: () => boolean },
  ): Promise<{ count: number; failed: { file: ExportNoteRef; error: unknown }[]; omissions: readonly ExportOmission[] }> {
    const desktop = await this.adapter.desktop();
    if (!desktop) throw new Error("The folder dialog is not available.");
    if (files.some(file => this.adapter.privateNote?.(file.path))) await desktop.checkPrivatePlace?.(folder, "folder");
    const destination = await desktop.folder(folder);
    const failed: { file: ExportNoteRef; error: unknown }[] = [], omissions: ExportOmission[] = [];
    let count = 0;

    for (let i = 0; i < files.length && !this.unloaded && !options?.stopped?.(); i++) {
      const file = files[i]!;
      options?.onProgress?.(i + 1, files.length);
      try {
        const one = await this.exportFile(file, destination.reserve(file.basename, "pdf"), settings);
        if (one.omissions) omissions.push(...one.omissions);
        count++;
      } catch (error) {
        console.error("Orbit PDF", error);
        failed.push({ file, error });
      }
    }
    return { count, failed, omissions };
  }

  async load(): Promise<void> {
    const old = await this.adapter.readOldChoices(), own = this.#memory.read() ?? old;
    const remembered = { ...own };
    delete remembered.replaceBuiltin;
    delete remembered.customCss;
    const found = settingsFrom(remembered, defaultPaperForLanguage(this.adapter.paperLocale()));
    const personal = own.usePersonalVaultDefaults === true;
    const layout = personal || !Object.keys(own).length
      ? applyObsidianPdfExportConfig(found, this.adapter.getVaultConfig("pdfExportSettings"), personal)
      : found;
    this.settings = { ...layout, ...this.#choices };
    this.markdown = {
      reader: own.markdownReader === "plain" ? "plain" : "github",
      as: own.markdownAs === "archive" ? "archive" : "folder",
    };
  }

  async rememberSettings(next: PdfSettings | null, dir?: string, markdown?: Partial<MarkdownMemory>): Promise<void> {
    if (this.unloaded) return;
    this.settings = { ...this.settings, ...next, ...this.#choices, lastDir: dir || this.settings.lastDir };
    if (markdown) this.markdown = { ...this.markdown, ...markdown };
    const { replaceBuiltin: _replaceBuiltin, customCss: _customCss, ...memory } = this.settings;
    await this.#memory.write({ ...memory, markdownReader: this.markdown.reader, markdownAs: this.markdown.as });
  }

  choose(next: ExportChoices): void {
    this.#choices = next;
    this.settings = { ...this.settings, ...next };
  }

  stop(): void {
    this.unloaded = true;
    for (const job of [...this.activeJobs]) job.destroy();
    this.activeJobs.clear();
    this.cssCache.clear();
  }
}
