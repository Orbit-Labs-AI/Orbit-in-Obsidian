import type {
  ExportCommandHandle,
  ExportFolderRef,
  ExportHostAdapter,
  ExportMenuHandle,
  ExportNoteRef,
  ExportRibbonHandle,
  PdfPrintOptions,
  PdfSettings,
} from "../../platform/export-adapter.ts";
import type { Orbit, Stop } from "../../kernel/index.ts";
import type { WordHostAdapter } from "../../platform/word-adapter.ts";
import { followChoices, takeOverChoices } from "./choices.ts";
import {
  ExportDialogController,
  type ExportDialogFormat,
  type ExportDialogOwner,
  type ExportDialogWordSupport,
} from "./pdf/dialog.ts";
import { createTranslator, type TranslateFn } from "./pdf/i18n.ts";
import { ExportPdfModule, type ExportFileResult, type ExportNoteInput } from "./pdf/module.ts";
import { cleanName } from "./pdf/settings.ts";
import {
  describeWarnings,
  inspectNotesForWord,
  runExportOperation,
  type ExportRunInput,
  type ExportRunOutput,
  type ExportRunProgress,
} from "./run.ts";

export class ExportModule {
  readonly adapter: ExportHostAdapter;
  readonly wordAdapter: WordHostAdapter;
  readonly pdf: ExportPdfModule;
  readonly t: TranslateFn;
  readonly dialogs = new Set<ExportDialogController>();
  unloaded = false;
  private disposers: (() => void)[] = [];
  private localizedCommands: { handle: ExportCommandHandle; key: string }[] = [];
  private mobileRibbon: ExportRibbonHandle | null = null;
  private following: Stop | undefined;

  constructor(adapter: ExportHostAdapter, wordAdapter: WordHostAdapter) {
    this.adapter = adapter;
    this.wordAdapter = wordAdapter;
    this.pdf = new ExportPdfModule(adapter);
    this.t = createTranslator(() => adapter.getLanguage());
  }

  availableFormats(): readonly ExportDialogFormat[] {
    return this.adapter.availability().available ? ["pdf", "docx"] : ["docx"];
  }

  private dialogOwner(): ExportDialogOwner {
    const pdfAvailable = this.adapter.availability().available;
    const wordSupport: ExportDialogWordSupport = {
      pdfAvailable,
      canOpenAfterExport: !this.wordAdapter.isMobile,
      inspect: async (files, title) => {
        const res = await inspectNotesForWord(files, this.adapter, this.wordAdapter, title, { renderDiagrams: false });
        const docTitle = res.doc.meta.title ?? title;
        const base = cleanName(docTitle);
        return {
          title: docTitle,
          language: res.doc.meta.language ?? "zh-CN",
          fileName: base + ".docx",
          stats: res.stats,
          omissions: res.omissions,
        };
      },
      exportNotes: async opts => {
        const res = await this.run(
          {
            files: opts.files,
            format: "docx",
            title: opts.title,
            multiMode: opts.multiMode,
            openAfter: opts.openAfterExport,
          },
          {
            ...(opts.signal ? { signal: opts.signal } : {}),
            ...(opts.onProgress ? { onProgress: p => opts.onProgress!(p.done, p.total) } : {}),
          },
        );
        return { written: res.written, bytes: res.bytes, omissions: res.omissions, remarks: describeWarnings(res.warnings) };
      },
    };

    return {
      adapter: this.adapter,
      engineHost: this.pdf.engineHost,
      dialogs: this.dialogs,
      settings: this.pdf.settings,
      t: this.t,
      word: wordSupport,
      rememberSettings: (next, dir) => this.pdf.rememberSettings(next, dir),
      exportSeparately: (files, settings, folder, options) => this.pdf.exportSeparately(files, settings, folder, options),
      createDocument: (files, title) => this.pdf.createDocument(files, title),
    };
  }

  private titleOf(files: readonly ExportNoteRef[], title?: string): string {
    if (title) return title;
    return files.length === 1 ? files[0]!.basename : this.t("{n} notes", { n: files.length });
  }

  private resolveNotes(files: readonly ExportNoteInput[]): ExportNoteRef[] {
    const out: ExportNoteRef[] = [];
    for (const item of files) {
      let note: ExportNoteRef | null = null;
      if (this.adapter.resolveNote) {
        note = this.adapter.resolveNote(item);
      } else if (typeof item === "string") {
        note = this.adapter.getNoteByPath(item);
      } else if (item && typeof item === "object") {
        const candidate = item as { kind?: unknown; path?: unknown; basename?: unknown; extension?: unknown };
        if (candidate.kind === "note" && typeof candidate.path === "string" && typeof candidate.basename === "string" && candidate.extension === "md") {
          note = candidate as ExportNoteRef;
        } else if (typeof candidate.path === "string") {
          note = this.adapter.getNoteByPath(candidate.path)
            ?? (typeof candidate.basename === "string" && candidate.extension === "md"
              ? { kind: "note", path: candidate.path, basename: candidate.basename, extension: "md" }
              : null);
        }
      }
      if (note && note.kind === "note" && note.extension === "md") out.push(note);
    }
    return out;
  }

  openDialog(
    files: readonly ExportNoteInput[],
    options?: { readonly title?: string; readonly format?: ExportDialogFormat },
  ): ExportDialogController | null {
    const resolved = files?.length ? this.resolveNotes(files) : [];
    if (!resolved.length) {
      this.adapter.showNotice(this.t("There are no notes to export."));
      return null;
    }
    const pdfAvailable = this.adapter.availability().available;
    const format: ExportDialogFormat = pdfAvailable ? (options?.format ?? "pdf") : "docx";
    const dialog = new ExportDialogController(
      this.dialogOwner(),
      resolved,
      this.titleOf(resolved, options?.title),
      format,
    );
    dialog.open();
    return dialog;
  }

  async follow(orbit: Pick<Orbit, "me" | "report">): Promise<void> {
    if (!this.adapter.availability().available) return;
    this.following?.();
    this.following = followChoices(orbit.me, choices => this.pdf.choose(choices));
    await takeOverChoices(orbit.me, this.adapter).catch(error => orbit.report("export.settings", error));
  }

  async start(): Promise<void> {
    this.unloaded = false;
    const pdfAvailable = this.adapter.availability().available;

    const closeDialogs = () => {
      for (const dialog of Array.from(this.dialogs)) dialog.close();
    };
    this.adapter.registerCleanup(closeDialogs);
    this.disposers.push(this.adapter.onPageHide(closeDialogs));

    if (pdfAvailable) {
      this.pdf.openDialog = (files, title) => this.openDialog(files, { ...(title ? { title } : {}), format: "pdf" });
      await this.pdf.start();
      if (this.unloaded) {
        this.pdf.stop();
        return;
      }
      this.registerCommand("export.run", "Export the current note", note => {
        this.openDialog([note], { format: "pdf" });
      });
      this.registerCommand("export.run-word", "Export the current note to Word", note => {
        this.openDialog([note], { format: "docx" });
      });
    } else {
      await this.pdf.loadSettings();
      if (this.unloaded) return;
      this.mobileRibbon = this.adapter.addRibbonIcon("lucide-file-down", this.t("Export to Word"), () => {
        const note = this.adapter.getActiveNote();
        if (note) this.openDialog([note], { format: "docx" });
        else this.adapter.showNotice(this.t("There are no notes to export."));
      });
      this.registerCommand("export.run", "Export the current note to Word", note => {
        this.openDialog([note], { format: "docx" });
      });
      this.registerCommand("export.run-word", "Export the current note to Word", note => {
        this.openDialog([note], { format: "docx" });
      });
      this.disposers.push(
        this.adapter.onFileMenu((menu, target) => this.populateWordMenu(menu, target)),
      );
      this.disposers.push(
        this.adapter.onFilesMenu((menu, targets) => this.populateWordFilesMenu(menu, targets)),
      );
    }

    this.disposers.push(
      this.adapter.onLanguageChange(() => {
        this.relabel();
      }),
    );
  }

  private registerCommand(id: string, key: string, run: (note: ExportNoteRef) => void): void {
    const handle = this.adapter.addCommand({
      id,
      name: this.t(key),
      check: checking => {
        const note = this.adapter.getActiveNote();
        if (!note) return false;
        if (!checking) run(note);
        return true;
      },
    });
    if (handle) this.localizedCommands.push({ handle, key });
  }

  private populateWordMenu(menu: ExportMenuHandle, target: ExportNoteRef | ExportFolderRef): void {
    if (target.kind === "note") {
      if (target.extension !== "md") return;
      menu.addItem({
        title: this.t("Export to Word…"),
        icon: "lucide-file-down",
        section: "action",
        onClick: () => {
          this.openDialog([target], { format: "docx" });
        },
      });
      return;
    }
    const notes = this.adapter.listNotesInFolder(target.path);
    if (!notes.length) return;
    menu.addItem({
      title: this.t("Export the folder…"),
      icon: "lucide-file-down",
      section: "action",
      onClick: () => {
        this.openDialog(notes, {
          title: target.isRoot ? this.adapter.getVaultName() : target.name,
          format: "docx",
        });
      },
    });
  }

  private populateWordFilesMenu(menu: ExportMenuHandle, targets: readonly (ExportNoteRef | ExportFolderRef)[]): void {
    const seen = new Set<string>();
    const notes: ExportNoteRef[] = [];
    for (const target of targets) {
      if (target.kind === "note") {
        if (target.extension === "md" && !seen.has(target.path)) {
          seen.add(target.path);
          notes.push(target);
        }
      } else {
        for (const note of this.adapter.listNotesInFolder(target.path)) {
          if (!seen.has(note.path)) {
            seen.add(note.path);
            notes.push(note);
          }
        }
      }
    }
    if (!notes.length) return;
    menu.addItem({
      title: this.t("Export {n} notes…", { n: notes.length }),
      icon: "lucide-file-down",
      section: "action",
      onClick: () => {
        this.openDialog(notes, { format: "docx" });
      },
    });
  }

  relabel(): void {
    if (this.mobileRibbon) this.mobileRibbon.setLabel(this.t("Export to Word"));
    for (const item of this.localizedCommands) {
      item.handle.setName(this.t(item.key));
    }
  }

  async run(
    input: ExportRunInput,
    options?: {
      readonly onProgress?: (progress: ExportRunProgress) => void;
      readonly signal?: AbortSignal;
    },
  ): Promise<ExportRunOutput> {
    return runExportOperation(input, {
      adapter: this.adapter,
      wordAdapter: this.wordAdapter,
      pdf: this.pdf,
      lastDir: this.pdf.settings.lastDir,
      rememberDir: dir => this.pdf.rememberSettings(null, dir),
      ...(options?.onProgress ? { onProgress: options.onProgress } : {}),
      ...(options?.signal ? { signal: options.signal } : {}),
    });
  }

  exportPdfBytes(
    input: string | ExportNoteRef | readonly (string | ExportNoteRef)[],
    overrides?: Partial<PdfPrintOptions>,
    title?: string,
  ): Promise<Uint8Array> {
    return this.pdf.exportToBytes(input, overrides, title);
  }

  exportPdfFile(
    input: string | ExportNoteRef | readonly (string | ExportNoteRef)[],
    target: string,
    overrides?: Partial<PdfPrintOptions>,
    title?: string,
  ): Promise<ExportFileResult> {
    return this.pdf.exportFile(input, target, overrides, title);
  }

  onExternalSettingsChange(): Promise<void> {
    return this.pdf.onExternalSettingsChange();
  }

  get settings(): PdfSettings {
    return this.pdf.settings;
  }

  stop(): void {
    this.unloaded = true;
    for (const dialog of Array.from(this.dialogs)) dialog.close();
    this.dialogs.clear();
    this.pdf.stop();
    while (this.disposers.length) {
      try {
        this.disposers.pop()?.();
      } catch {
      }
    }
    this.following?.();
    this.localizedCommands = [];
    this.mobileRibbon = null;
  }
}
