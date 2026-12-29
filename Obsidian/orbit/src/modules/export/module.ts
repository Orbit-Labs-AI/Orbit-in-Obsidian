import type { ExportHostAdapter, ExportNoteRef, PdfDesktopBackend, PdfSettings } from "../../platform/export-adapter.ts";
import type { WordHostAdapter } from "../../platform/word-adapter.ts";
import { counted, toast, type Screens, type Words } from "../../ui/index.ts";
import type { NoteExportWays } from "./note.ts";
import { openSession } from "./dialog.ts";
import type { ShowMarkdown } from "./markdown/look.ts";
import type { MakeBundle, MarkdownPlace } from "./markdown/parts.ts";
import { fontChoices } from "./pdf/fonts.ts";
import { ExportPdfModule, type ExportMemory } from "./pdf/module.ts";
import { inspectNotesForWord, runExportOperation, type ExportRunInput, type ExportRunOutput, type ExportRunProgress, type WordInspectionResult } from "./run.ts";
import { notMade, sentToPdf, wasSaved, type Format } from "./session.ts";

export interface MarkdownRuntime {
  readonly bundle: MakeBundle;
  readonly place?: MarkdownPlace;
  readonly show?: ShowMarkdown;
}

/** Everything that exports: the dialog, the command without one, and what scripts call. */
export class ExportModule {
  readonly adapter: ExportHostAdapter;
  readonly orbit: NoteExportWays["orbit"];
  readonly wordAdapter: WordHostAdapter;
  readonly pdf: ExportPdfModule;
  readonly ui: Pick<Screens, "host" | "here">;
  readonly markdown: MarkdownRuntime | undefined;
  readonly dialogs = new Set<{ close(): void }>();

  constructor(adapter: Omit<ExportHostAdapter, "getLanguage">, wordAdapter: WordHostAdapter, ui: Pick<Screens, "host" | "here">, memory: ExportMemory, markdown?: MarkdownRuntime, orbit?: NoteExportWays["orbit"]) {
    this.orbit = orbit;
    this.adapter = { ...adapter, getLanguage: () => ui.host.language.peek() };
    this.wordAdapter = wordAdapter;
    this.ui = ui;
    this.pdf = new ExportPdfModule(this.adapter, memory);
    this.markdown = markdown;
  }

  get settings(): PdfSettings { return this.pdf.settings; }
  get canPrint(): boolean { return this.adapter.availability().available; }
  get isMobilePdf(): boolean {
    const can = this.adapter.availability();
    return can.available && can.mode === "mobile";
  }

  /** Each note once, those of a folder in the order of their names. */
  notesIn(paths: readonly string[]): readonly ExportNoteRef[] {
    const found = paths.flatMap(path => this.adapter.getNoteByPath(path) ?? this.adapter.listNotesInFolder(path));
    return [...new Map(found.map(note => [note.path, note])).values()];
  }

  /** `from` is the one note or folder that was chosen: a folder gives its name to the file. */
  open(files: readonly ExportNoteRef[], format?: Format, from = files[0]!.path): void {
    const folder = from === files[0]!.path ? null : from.split("/").at(-1) || this.adapter.getVaultName();
    const several = this.inLanguage(counted(files.length, "篇笔记", "note", "notes"));
    const initial: Format = !this.canPrint
      ? format === "md" ? "md" : "docx"
      : this.isMobilePdf && files.length > 1
        ? format ?? "docx"
        : format ?? "pdf";
    openSession(this, files, folder ?? (files.length === 1 ? files[0]!.basename : several), initial);
  }

  /** A PDF with the last options: it only asks where to save. */
  async quick(note: ExportNoteRef): Promise<void> {
    try {
      if (this.isMobilePdf) {
        await this.pdf.exportNative(note);
        if (this.pdf.unloaded) return;
        this.say(sentToPdf());
        return;
      }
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
    return inspectNotesForWord(files, this.adapter, this.wordAdapter, title, { isLook: true, orbit: this.orbit });
  }

  run(input: ExportRunInput, options: { readonly onProgress?: (progress: ExportRunProgress) => void; readonly signal?: AbortSignal } = {}): Promise<ExportRunOutput> {
    return runExportOperation(input, {
      orbit: this.orbit, adapter: this.adapter, wordAdapter: this.wordAdapter, pdf: this.pdf, lastDir: this.settings.lastDir,
      rememberDir: dir => this.pdf.rememberSettings(null, dir),
      fonts: new Set(fontChoices(true, this.ui.here.win.peek().document).map(([quoted]) => quoted.slice(1, -1))),
      ...this.markdown ? { markdown: this.markdown } : {}, ...options,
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
