import { noNotes } from "../../contracts/export.ts";
import type { ExportHostAdapter, ExportNoteRef, PdfDesktopBackend, PdfSettings } from "../../platform/export-adapter.ts";
import type { WordHostAdapter } from "../../platform/word-adapter.ts";
import { counted, toast, type Screens, type Words } from "../../ui/index.ts";
import { openSession } from "./dialog.ts";
import { ExportPdfModule, type ExportMemory } from "./pdf/module.ts";
import { inspectNotesForWord, runExportOperation, type ExportRunInput, type ExportRunOutput, type ExportRunProgress, type WordInspectionResult } from "./run.ts";
import { notMade, wasSaved, type Format } from "./session.ts";

/** Everything that exports: the dialog, the command without one, and what scripts call. */
export class ExportModule {
  readonly adapter: ExportHostAdapter;
  readonly wordAdapter: WordHostAdapter;
  readonly pdf: ExportPdfModule;
  readonly ui: Pick<Screens, "host" | "here">;
  readonly dialogs = new Set<{ close(): void }>();

  constructor(adapter: ExportHostAdapter, wordAdapter: WordHostAdapter, ui: Pick<Screens, "host" | "here">, memory: ExportMemory) {
    this.adapter = adapter;
    this.wordAdapter = wordAdapter;
    this.ui = ui;
    this.pdf = new ExportPdfModule(adapter, memory);
  }

  get settings(): PdfSettings { return this.pdf.settings; }
  get canPrint(): boolean { return this.adapter.availability().available; }

  /** Each note once, those of a folder in the order of their names. */
  notesIn(paths: readonly string[]): readonly ExportNoteRef[] {
    const found = paths.flatMap(path => this.adapter.getNoteByPath(path) ?? this.adapter.listNotesInFolder(path));
    return [...new Map(found.map(note => [note.path, note])).values()];
  }

  open(paths: readonly string[], format?: Format): void {
    const files = this.notesIn(paths), [only] = paths;
    if (!files.length) return this.say([noNotes.zh, noNotes.en]);
    const folder = paths.length === 1 && files[0]!.path !== only ? only!.split("/").at(-1) || this.adapter.getVaultName() : null;
    const [zh, en] = counted(files.length, "篇笔记", "note", "notes");
    openSession(this, files, folder ?? (files.length === 1 ? files[0]!.basename : this.inLanguage([zh, en])), this.canPrint ? format ?? "pdf" : "docx");
  }

  /** A PDF with the last options: it only asks where to save. */
  async quick(path: string): Promise<void> {
    const [note] = this.notesIn([path]);
    if (!note) return this.say([noNotes.zh, noNotes.en]);
    try {
      const desktop = await this.desktop(), target = await desktop.pickSavePath(note.basename, this.settings.lastDir || undefined);
      if (!target || this.pdf.unloaded) return;
      await this.pdf.exportFile(note, target);
      await this.pdf.rememberSettings(null, desktop.dirnamePath(target));
      if (this.pdf.unloaded) return;
      this.say(wasSaved(target));
      if (this.settings.openAfterExport) desktop.openPath(target);
    } catch (error) {
      if (this.pdf.unloaded) return;
      console.error(error);
      this.say(notMade(error), "crit");
    }
  }

  async desktop(): Promise<PdfDesktopBackend> {
    const desktop = await this.adapter.desktop();
    if (!desktop) throw new Error("The save dialog is not available.");
    return desktop;
  }

  inspect(files: readonly ExportNoteRef[], title: string): Promise<WordInspectionResult> {
    return inspectNotesForWord(files, this.adapter, this.wordAdapter, title, { renderDiagrams: false });
  }

  run(input: ExportRunInput, options: { readonly onProgress?: (progress: ExportRunProgress) => void; readonly signal?: AbortSignal } = {}): Promise<ExportRunOutput> {
    return runExportOperation(input, {
      adapter: this.adapter, wordAdapter: this.wordAdapter, pdf: this.pdf, lastDir: this.settings.lastDir,
      rememberDir: dir => this.pdf.rememberSettings(null, dir), ...options,
    });
  }

  inLanguage([zh, en]: Words): string { return this.ui.host.language.peek() === "zh" ? zh : en; }
  /** What needs a look stays until somebody closes it. */
  say(text: Words, tone?: "warn" | "crit"): void { toast(this.ui.here, { text, tone, lasting: tone === "warn" }); }

  stop(): void {
    for (const dialog of [...this.dialogs]) dialog.close();
    this.pdf.stop();
  }
}
