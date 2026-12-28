import type {
  ExportAvailability,
  ExportCommandHandle,
  ExportFolderRef,
  ExportHostAdapter,
  ExportNoteRef,
  ExportRibbonHandle,
  PdfPrintOptions,
  PdfSettings,
} from "../../../platform/export-adapter.ts";
import { ExportDialogController } from "./dialog.ts";
import { PrintDocument, type PdfEngineHost } from "./engine.ts";
import { createTranslator, isZhLanguage, type TranslateFn } from "./i18n.ts";
import {
  DEFAULT_SETTINGS,
  PLUGIN_KEYS,
  applyObsidianPdfExportConfig,
  cleanName,
  settingsFrom,
} from "./settings.ts";

export interface ExportFileResult {
  readonly path: string;
  readonly size: number;
}

export type ExportNoteInput =
  | string
  | ExportNoteRef
  | { readonly path: string; readonly basename?: string; readonly extension?: string };

export class ExportPdfModule {
  readonly adapter: ExportHostAdapter;
  readonly t: TranslateFn;
  readonly cssCache = new Map<string, string | null>();
  readonly dialogs = new Set<ExportDialogController>();
  readonly activeJobs = new Set<PrintDocument>();
  readonly engineHost: PdfEngineHost;
  settings: PdfSettings = { ...DEFAULT_SETTINGS };
  cssVersion = 0;
  builtinPatched = false;
  settingsUnreadable = false;
  unloaded = false;
  private availabilityState: ExportAvailability;
  private ribbon: ExportRibbonHandle | null = null;
  private localizedCommands: { handle: ExportCommandHandle; key: string }[] = [];
  private settingsTab: { redraw(): void } | null = null;
  private disposers: (() => void)[] = [];
  private documentFactory: ((files: readonly ExportNoteRef[], title: string) => PrintDocument) | null = null;

  constructor(adapter: ExportHostAdapter) {
    this.adapter = adapter;
    this.t = createTranslator(() => adapter.getLanguage());
    this.availabilityState = adapter.availability();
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
      t: this.t,
    };
  }

  availability(): ExportAvailability {
    return this.availabilityState;
  }

  setDocumentFactory(factory: ((files: readonly ExportNoteRef[], title: string) => PrintDocument) | null): void {
    this.documentFactory = factory;
  }

  createDocument(files: readonly ExportNoteRef[], title: string): PrintDocument {
    return this.documentFactory ? this.documentFactory(files, title) : new PrintDocument(this.engineHost, files, title);
  }

  private unavailableMessage(): string {
    if (this.availabilityState.available) return "";
    return isZhLanguage(this.adapter.getLanguage())
      ? this.availabilityState.reason.zh
      : this.availabilityState.reason.en;
  }

  async start(): Promise<void> {
    this.unloaded = false;
    this.availabilityState = this.adapter.availability();
    if (!this.availabilityState.available) {
      return;
    }

    const closeActive = () => {
      this.closeActive();
    };
    this.adapter.registerCleanup(closeActive);
    this.disposers.push(this.adapter.onPageHide(closeActive));

    await this.loadSettings();
    if (this.unloaded) return;

    this.settingsTab = this.adapter.registerSettingsTab(containerEl => this.renderSettings(containerEl));

    const restoreBuiltin = this.adapter.patchBuiltinExport(note => {
      if (!this.unloaded && this.settings.replaceBuiltin) {
        this.openDialog([note]);
        return true;
      }
      return false;
    });
    this.builtinPatched = true;
    this.disposers.push(() => {
      restoreBuiltin();
      this.builtinPatched = false;
    });

    this.ribbon = this.adapter.addRibbonIcon("lucide-file-down", this.t("Export to PDF"), () => {
      const note = this.adapter.getActiveNote();
      if (note) this.openDialog([note]);
      else this.adapter.showNotice(this.t("There are no notes to export."));
    });

    const commandSpecs: readonly [id: string, key: string, run: (note: ExportNoteRef) => void][] = [
      ["export.run-pdf", "Export the current note to PDF", note => this.openDialog([note])],
      ["export.quick-pdf", "Export the current note to PDF with the last options", note => {
        void this.quickExport(note);
      }],
    ];
    for (const [id, key, run] of commandSpecs) {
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

    this.disposers.push(
      this.adapter.onCssChange(() => {
        this.cssCache.clear();
        this.cssVersion++;
      }),
    );

    this.disposers.push(
      this.adapter.onLanguageChange(() => {
        this.relabel();
      }),
    );

    this.disposers.push(
      this.adapter.onFileMenu((menu, target, source, inMarkdownView) => {
        if (target.kind === "folder") {
          menu.addItem({
            section: "action",
            icon: "lucide-file-down",
            title: this.t("Export the folder to PDF…"),
            onClick: () => {
              const title = target.isRoot ? this.adapter.getVaultName() : target.name;
              this.openDialog(this.adapter.listNotesInFolder(target.path), title);
            },
          });
          return;
        }
        if (target.extension !== "md") return;
        const inNoteMenu = inMarkdownView && ["more-options", "tab-header", "sidebar-context-menu"].includes(source);
        if (!(inNoteMenu && this.builtinPatched && this.settings.replaceBuiltin)) {
          menu.addItem({
            section: "action",
            icon: "lucide-file-down",
            title: inNoteMenu ? this.t("Export to PDF with Orbit…") : this.t("Export to PDF…"),
            onClick: () => this.openDialog([target]),
          });
        }
      }),
    );

    this.disposers.push(
      this.adapter.onFilesMenu((menu, targets) => {
        const seen = new Map<string, ExportNoteRef>();
        for (const target of targets) {
          if (target.kind === "note" && target.extension === "md") {
            seen.set(target.path, target);
          } else if (target.kind === "folder") {
            for (const note of this.adapter.listNotesInFolder(target.path)) {
              seen.set(note.path, note);
            }
          }
        }
        if (seen.size > 0) {
          menu.addItem({
            section: "action",
            icon: "lucide-file-down",
            title: this.t("Export {n} notes to PDF…", { n: seen.size }),
            onClick: () => this.openDialog(Array.from(seen.values())),
          });
        }
      }),
    );
  }

  relabel(): void {
    for (const item of this.localizedCommands) {
      item.handle.setName(this.t(item.key));
    }
    this.ribbon?.setLabel(this.t("Export to PDF"));
    this.settingsTab?.redraw();
  }

  private renderSettings(containerEl: HTMLElement): void {
    const doc = containerEl.ownerDocument;
    const saveDebounced = this.adapter.debounce(() => {
      void this.saveSettings();
    }, 400, true);
    containerEl.replaceChildren();
    containerEl.classList.add("op-set");

    const addItem = (name: string, desc: string, extraCls?: string): { settingEl: HTMLDivElement; controlEl: HTMLDivElement } => {
      const row = doc.createElement("div");
      row.className = "setting-item" + (extraCls ? " " + extraCls : "");
      const info = doc.createElement("div");
      info.className = "setting-item-info";
      const title = doc.createElement("div");
      title.className = "setting-item-name";
      title.textContent = name;
      const body = doc.createElement("div");
      body.className = "setting-item-description";
      body.textContent = desc;
      info.append(title, body);
      const controlEl = doc.createElement("div");
      controlEl.className = "setting-item-control";
      row.append(info, controlEl);
      containerEl.appendChild(row);
      return { settingEl: row, controlEl };
    };

    const toggleRow = addItem(
      this.t("Replace Obsidian's own export"),
      this.t("Export to PDF in a note's menu, in the File menu and in the command list opens Orbit PDF. When off, those open Obsidian's export and Orbit PDF has a menu entry of its own."),
    );
    const toggle = doc.createElement("input");
    toggle.type = "checkbox";
    toggle.checked = this.settings.replaceBuiltin;
    toggle.addEventListener("change", () => {
      this.settings.replaceBuiltin = toggle.checked;
      saveDebounced();
    });
    toggleRow.controlEl.appendChild(toggle);

    const cssRow = addItem(
      this.t("Extra CSS for the PDF"),
      this.t("Added after all other styles. It applies to exported files only, never to the app."),
      "op-css",
    );
    const textarea = doc.createElement("textarea");
    textarea.rows = 6;
    textarea.spellcheck = false;
    textarea.value = this.settings.customCss;
    textarea.addEventListener("input", () => {
      this.settings.customCss = textarea.value;
      saveDebounced();
    });
    cssRow.controlEl.appendChild(textarea);

    const note = doc.createElement("p");
    note.className = "op-snote";
    note.textContent = this.t("Paper, content, header, footer and fonts are chosen in the export dialog. The dialog remembers what you used last.");
    containerEl.appendChild(note);
  }

  private titleOf(files: readonly ExportNoteRef[], title?: string): string {
    if (title) return title;
    return files.length === 1 ? files[0]!.basename : this.t("{n} notes", { n: files.length });
  }

  private closeActive(): void {
    for (const dialog of Array.from(this.dialogs)) dialog.close();
    this.dialogs.clear();
    for (const job of Array.from(this.activeJobs)) job.destroy();
    this.activeJobs.clear();
  }

  openDialog(files: readonly ExportNoteInput[], title?: string): ExportDialogController | null {
    if (!this.availabilityState.available) {
      this.adapter.showNotice(this.unavailableMessage());
      return null;
    }
    const resolved = files?.length ? this.resolveNotes(files) : [];
    if (!resolved.length) {
      this.adapter.showNotice(this.t("There are no notes to export."));
      return null;
    }
    const dialog = new ExportDialogController(this, resolved, this.titleOf(resolved, title));
    dialog.open();
    return dialog;
  }

  private resolveSingleNote(item: unknown): ExportNoteRef | null {
    if (this.adapter.resolveNote) {
      return this.adapter.resolveNote(item);
    }
    if (typeof item === "string") return this.adapter.getNoteByPath(item);
    if (item && typeof item === "object") {
      const candidate = item as { kind?: unknown; path?: unknown; basename?: unknown; extension?: unknown };
      if (candidate.kind === "note" && typeof candidate.path === "string" && typeof candidate.basename === "string" && candidate.extension === "md") {
        return candidate as ExportNoteRef;
      }
      if (typeof candidate.path === "string") {
        const byPath = this.adapter.getNoteByPath(candidate.path);
        if (byPath) return byPath;
        if (typeof candidate.basename === "string" && candidate.extension === "md") {
          return { kind: "note", path: candidate.path, basename: candidate.basename, extension: "md" };
        }
      }
    }
    return null;
  }

  private resolveNotes(input: ExportNoteInput | readonly ExportNoteInput[]): ExportNoteRef[] {
    const rawList = Array.isArray(input) ? input : [input];
    const out: ExportNoteRef[] = [];
    for (const item of rawList) {
      const note = this.resolveSingleNote(item);
      if (note && note.kind === "note" && note.extension === "md") out.push(note);
    }
    return out;
  }

  async exportToBytes(
    input: ExportNoteInput | readonly ExportNoteInput[],
    overrides?: Partial<PdfPrintOptions>,
    title?: string,
  ): Promise<Uint8Array> {
    if (!this.availabilityState.available) {
      throw new Error(this.unavailableMessage());
    }
    if (this.unloaded) {
      throw new Error("The print window could not be opened.");
    }
    const files = this.resolveNotes(input);
    if (!files.length) throw new Error("There are no notes to export.");
    const options: PdfPrintOptions = { ...this.settings, ...overrides };
    const job = this.createDocument(files, this.titleOf(files, title));
    this.activeJobs.add(job);
    try {
      await job.build(options);
      if (this.unloaded || job.destroyed) throw new Error("The print window could not be opened.");
      await job.apply(options);
      if (this.unloaded || job.destroyed) throw new Error("The print window could not be opened.");
      const bytes = await job.printToBytes(options, false);
      if (this.unloaded || job.destroyed) throw new Error("The print window could not be opened.");
      return bytes;
    } finally {
      this.activeJobs.delete(job);
      job.destroy();
    }
  }

  async exportFile(
    input: ExportNoteInput | readonly ExportNoteInput[],
    target: string,
    overrides?: Partial<PdfPrintOptions>,
    title?: string,
  ): Promise<ExportFileResult> {
    if (!this.availabilityState.available) {
      throw new Error(this.unavailableMessage());
    }
    if (this.unloaded) {
      throw new Error("The print window could not be opened.");
    }
    const desktop = await this.adapter.desktop();
    if (!desktop) throw new Error(this.unavailableMessage());
    const bytes = await this.exportToBytes(input, overrides, title);
    if (this.unloaded) {
      throw new Error("The print window could not be opened.");
    }
    await desktop.writeFile(target, bytes);
    return { path: target, size: bytes.byteLength };
  }

  async quickExport(file: ExportNoteInput): Promise<void> {
    if (!this.availabilityState.available) {
      this.adapter.showNotice(this.unavailableMessage());
      return;
    }
    if (this.unloaded) return;
    const note = this.resolveSingleNote(file);
    if (!note) {
      this.adapter.showNotice(this.t("There are no notes to export."));
      return;
    }
    try {
      const desktop = await this.adapter.desktop();
      if (this.unloaded) return;
      if (!desktop) throw new Error("The save dialog is not available.");
      const dst = await desktop.pickSavePath(note.basename, this.settings.lastDir || undefined);
      if (!dst || this.unloaded) return;
      await this.exportFile(note, dst);
      if (this.unloaded) return;
      await this.rememberSettings(null, desktop.dirnamePath(dst));
      if (this.unloaded) return;
      this.adapter.showNotice(this.t("PDF saved: {path}", { path: dst }));
      if (this.settings.openAfterExport) desktop.openPath(dst);
    } catch (err) {
      if (this.unloaded) return;
      console.error("Orbit PDF", err);
      const message = err instanceof Error ? this.t(err.message) : String(err);
      this.adapter.showNotice(this.t("The PDF could not be made: {error}", { error: message }));
    }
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
      for (let n = 2; taken.has(keyOf(candidate)); n++) {
        candidate = base + " " + n + ".pdf";
      }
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

  async rememberSettings(next: PdfSettings | null, dir?: string): Promise<void> {
    if (this.unloaded) return;
    if (next) {
      for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof PdfSettings)[]) {
        if (!PLUGIN_KEYS.includes(key) && next[key] !== undefined) {
          (this.settings as unknown as Record<string, unknown>)[key] = next[key];
        }
      }
    }
    if (dir) this.settings.lastDir = dir;
    if (!this.settingsUnreadable) await this.saveSettings();
  }

  async loadSettings(): Promise<void> {
    const result = await this.adapter.loadSettings();
    let loaded = settingsFrom(result.data);
    this.settingsUnreadable = result.state === "unreadable";
    if (result.state === "missing") {
      loaded = applyObsidianPdfExportConfig(loaded, this.adapter.getVaultConfig("pdfExportSettings"));
    }
    this.settings = loaded;
  }

  async saveSettings(): Promise<void> {
    if (this.unloaded) return;
    try {
      const outcome = await this.adapter.saveSettings(this.settings);
      if (this.unloaded) return;
      if (outcome === "changed") {
        await this.onExternalSettingsChange();
        return;
      }
      this.settingsUnreadable = false;
    } catch (err) {
      if (this.unloaded) return;
      const msg = err instanceof Error && err.message
        ? this.t(err.message)
        : this.t("The settings were not saved: the settings file could not be written.");
      this.adapter.showNotice(msg);
    }
  }

  async onExternalSettingsChange(): Promise<void> {
    const result = await this.adapter.loadSettings();
    if (this.unloaded) return;
    this.settingsUnreadable = result.state === "unreadable";
    if (result.state !== "ok") return;
    this.settings = settingsFrom(result.data);
    this.settingsTab?.redraw();
  }

  stop(): void {
    this.unloaded = true;
    this.closeActive();
    while (this.disposers.length) {
      try {
        this.disposers.pop()?.();
      } catch {
      }
    }
    this.cssCache.clear();
    this.localizedCommands = [];
    this.ribbon = null;
    this.settingsTab = null;
  }
}

export type { ExportFolderRef };
