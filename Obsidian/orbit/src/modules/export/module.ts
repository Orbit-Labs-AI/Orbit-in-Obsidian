import type { ExportHostAdapter, ExportNoteRef, PdfDesktopBackend, PdfSettings } from "../../platform/export-adapter.ts";
import type { WordHostAdapter } from "../../platform/word-adapter.ts";
import { counted, toast, type Screens, type Words } from "../../ui/index.ts";
import { openSession } from "./dialog.ts";
import { fontChoices } from "./pdf/fonts.ts";
import { ExportPdfModule, type ExportMemory } from "./pdf/module.ts";
import { inspectNotesForWord, runExportOperation, type ExportRunInput, type ExportRunOutput, type ExportRunProgress, type WordInspectionResult } from "./run.ts";
import { notMade, wasSaved, type Format } from "./session.ts";

/** Everything that exports: the dialog, the command without one, and what scripts call. */
export class ExportModule {
  readonly adapter: ExportHostAdapter;
  readonly wordAdapter: WordHostAdapter;
  readonly pdf: ExportPdfModule;
  readonly ui: Pick<Screens, "host" | "here">;
  readonly #hold: (() => () => void) | undefined;
  readonly dialogs = new Set<{ close(): void }>();

  constructor(adapter: ExportHostAdapter, wordAdapter: WordHostAdapter, ui: Pick<Screens, "host" | "here">, memory: ExportMemory, hold?: () => () => void) {
    this.#hold = hold;
    this.adapter = adapter;
    this.wordAdapter = wordAdapter;
    this.ui = ui;
    this.pdf = new ExportPdfModule(this.adapter, memory, () => ui.host.language.peek());
  }

  get settings(): PdfSettings { return this.pdf.settings; }
  get canPrint(): boolean { return this.adapter.availability().available; }

  /** Each note once, those of a folder in the order of their names. */
  notesIn(paths: readonly string[]): readonly ExportNoteRef[] {
    const found = paths.flatMap(path => this.adapter.getNoteByPath(path) ?? this.adapter.listNotesInFolder(path));
    return [...new Map(found.map(note => [note.path, note])).values()];
  }

  /** `from` is the one note or folder that was chosen: a folder gives its name to the file. */
  open(files: readonly ExportNoteRef[], format?: Format, from = files[0]!.path): void {
    const folder = from === files[0]!.path ? null : from.split("/").at(-1) || this.adapter.getVaultName();
    const several = this.inLanguage(counted(files.length, "篇笔记", "note", "notes"));
    openSession(this, files, folder ?? (files.length === 1 ? files[0]!.basename : several), this.canPrint ? format ?? "pdf" : "docx");
  }

  async quick(note: ExportNoteRef): Promise<void> {
    const pdf = this.pdf;
    if (pdf.unloaded || !this.canPrint) return;
    const done = this.#hold?.();
    const settings = { ...this.settings };
    const job = pdf.createDocument([note], note.basename);
    pdf.activeJobs.add(job);
    try {
      await job.build(settings);
      if (job.destroyed || pdf.unloaded) return;
      if (settings.internalLinks !== "plain" && job.vaultLinks(false)) {
        this.open([note], "pdf");
        return;
      }
      await job.apply(settings);
      if (job.destroyed || pdf.unloaded) return;
      const desktop = await this.desktop(), target = await desktop.pickSavePath(note.basename, settings.lastDir || undefined);
      if (!target || job.destroyed || pdf.unloaded) return;
      const bytes = await job.printToBytes(settings);
      await job.checkSources?.();
      if (job.destroyed || pdf.unloaded) return;
      await desktop.writeFile(target, bytes);
      await pdf.rememberSettings(null, desktop.dirnamePath(target));
      if (pdf.unloaded) return;
      this.say(wasSaved(target));
      if (settings.openAfterExport) desktop.openPath(target);
    } catch (error) {
      if (pdf.unloaded) return;
      console.error(error);
      this.say(notMade(error), "crit");
    } finally {
      pdf.activeJobs.delete(job);
      job.destroy();
      done?.();
    }
  }

  async desktop(): Promise<PdfDesktopBackend> {
    const desktop = await this.adapter.desktop();
    if (!desktop) throw new Error("The save dialog is not available.");
    return desktop;
  }

  inspect(files: readonly ExportNoteRef[], title: string): Promise<WordInspectionResult> {
    return inspectNotesForWord(files, this.adapter, this.wordAdapter, title, { isLook: true });
  }

  async run(input: ExportRunInput, options: { readonly onProgress?: (progress: ExportRunProgress) => void; readonly signal?: AbortSignal } = {}): Promise<ExportRunOutput> {
    const done = this.#hold?.();
    try {
      return await runExportOperation(input, {
        adapter: this.adapter, wordAdapter: this.wordAdapter, pdf: this.pdf, language: this.ui.host.language.peek(), lastDir: this.settings.lastDir,
        rememberDir: dir => this.pdf.rememberSettings(null, dir),
        fonts: new Set(fontChoices(true, this.ui.here.win.peek().document).map(([quoted]) => quoted.slice(1, -1))), ...options,
      });
    } finally { done?.(); }
  }

  inLanguage([zh, en]: Words): string { return this.ui.host.language.peek() === "zh" ? zh : en; }
  /** What needs a look stays until somebody closes it. */
  say(text: Words, tone?: "warn" | "crit"): void { toast(this.ui.here, { text, tone, lasting: tone === "warn" }); }

  stop(): void {
    for (const dialog of [...this.dialogs]) dialog.close();
    this.pdf.stop();
  }
}
