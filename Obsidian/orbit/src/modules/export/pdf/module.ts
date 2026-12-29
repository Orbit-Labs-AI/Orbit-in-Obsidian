import type { ExportChoices, ExportDialogMemory, ExportHostAdapter, ExportNoteRef, PdfPrintOptions, PdfSettings } from "../../../platform/export-adapter.ts";
import { PrintDocument, type PdfEngineHost } from "./engine.ts";
import { createTranslator } from "./i18n.ts";
import { DEFAULT_SETTINGS, applyObsidianPdfExportConfig, cleanName, settingsFrom } from "./settings.ts";

export interface ExportFileResult {
  readonly path: string;
  readonly size: number;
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
  cssVersion = 0;
  unloaded = false;
  readonly #memory: ExportMemory;
  #choices: ExportChoices = { replaceBuiltin: DEFAULT_SETTINGS.replaceBuiltin, customCss: DEFAULT_SETTINGS.customCss };
  #documentFactory: ((files: readonly ExportNoteRef[], title: string) => PrintDocument) | null = null;

  constructor(adapter: ExportHostAdapter, memory: ExportMemory) {
    this.adapter = adapter;
    this.#memory = memory;
    this.engineHost = {
      isMacOS: adapter.isMacOS,
      cssCache: this.cssCache,
      getCssVersion: () => this.cssVersion,
      desktop: () => adapter.desktop(),
      getVaultName: () => adapter.getVaultName(),
      getVaultConfig: key => adapter.getVaultConfig(key),
      readNoteMarkdown: note => adapter.readNoteMarkdown(note),
      getOpenNoteWidth: notePath => adapter.getOpenNoteWidth(notePath),
      createRenderLifetime: () => adapter.createRenderLifetime(),
      renderMarkdown: (md, container, sourcePath, lifetime) => adapter.renderMarkdown(md, container, sourcePath, lifetime),
      finishRenderMath: () => adapter.finishRenderMath(),
      parseFrontmatter: md => adapter.parseFrontmatter(md),
      parseLinktext: linktext => adapter.parseLinktext(linktext),
      resolveLink: (linkpath, sourcePath) => adapter.resolveLink(linkpath, sourcePath),
      getPropertyType: (key, value) => adapter.getPropertyType(key, value),
      setIcon: (el, icon) => adapter.setIcon(el, icon),
      formatDateNow: () => adapter.formatDateNow(),
      isAppDarkTheme: () => adapter.isAppDarkTheme(),
      t: createTranslator(() => adapter.getLanguage().startsWith("zh")),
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
    if (!can.available) throw new Error(this.adapter.getLanguage().startsWith("zh") ? can.reason.zh : can.reason.en);
    if (this.unloaded || job?.destroyed) throw new Error(CLOSED);
  }

  async exportToBytes(input: ExportNoteInput | readonly ExportNoteInput[], overrides?: Partial<PdfPrintOptions>, title?: string): Promise<Uint8Array> {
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
      const bytes = await job.printToBytes(options, false);
      this.#check(job);
      return bytes;
    } finally {
      this.activeJobs.delete(job);
      job.destroy();
    }
  }

  async exportFile(input: ExportNoteInput | readonly ExportNoteInput[], target: string, overrides?: Partial<PdfPrintOptions>, title?: string): Promise<ExportFileResult> {
    this.#check();
    const desktop = await this.adapter.desktop();
    if (!desktop) throw new Error(CLOSED);
    const bytes = await this.exportToBytes(input, overrides, title);
    this.#check();
    await desktop.writeFile(target, bytes);
    return { path: target, size: bytes.byteLength };
  }

  async exportSeparately(
    files: readonly ExportNoteRef[],
    settings: PdfSettings,
    folder: string,
    options?: { onProgress?: (index: number, total: number) => void; stopped?: () => boolean },
  ): Promise<{ count: number; failed: { file: ExportNoteRef; error: unknown }[] }> {
    const desktop = await this.adapter.desktop();
    if (!desktop) throw new Error("The folder dialog is not available.");
    const dir = desktop.normalizePath(String(folder ?? ""));
    if (!desktop.isAbsolutePath(dir)) throw new Error("The folder dialog is not available.");
    const keyOf = (name: string) => name.normalize("NFC").toLowerCase();
    const taken = new Set((await desktop.listDirNames(dir)).map(keyOf));
    const failed: { file: ExportNoteRef; error: unknown }[] = [];
    let count = 0;

    for (let i = 0; i < files.length && !this.unloaded && !options?.stopped?.(); i++) {
      const file = files[i]!;
      options?.onProgress?.(i + 1, files.length);
      const base = cleanName(file.basename);
      let candidate = base + ".pdf";
      for (let n = 2; taken.has(keyOf(candidate)); n++) candidate = base + " " + n + ".pdf";
      try {
        await this.exportFile(file, desktop.joinPath(dir, candidate), settings);
        taken.add(keyOf(candidate));
        count++;
      } catch (error) {
        console.error("Orbit PDF", error);
        failed.push({ file, error });
      }
    }
    return { count, failed };
  }

  async load(): Promise<void> {
    const own = this.#memory.read() ?? await this.adapter.readOldChoices(), found = settingsFrom(own);
    this.settings = { ...Object.keys(own).length ? found : applyObsidianPdfExportConfig(found, this.adapter.getVaultConfig("pdfExportSettings")), ...this.#choices };
  }

  async rememberSettings(next: PdfSettings | null, dir?: string): Promise<void> {
    if (this.unloaded) return;
    this.settings = { ...this.settings, ...next, ...this.#choices, lastDir: dir || this.settings.lastDir };
    const { replaceBuiltin: _replaceBuiltin, customCss: _customCss, ...memory } = this.settings;
    await this.#memory.write(memory);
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
