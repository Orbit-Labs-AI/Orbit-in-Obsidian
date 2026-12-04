"use strict";
const { Plugin, Notice, MarkdownView, TFile, TFolder } = require("obsidian");
const fs = require("fs");
const nodePath = require("path");
const { t, configureI18n, registerCatalogs } = require("../../../../orbit-core/runtime/i18n");
const { releaseKitStyles } = require("../../../../orbit-core/ui/kit-styles");
const { PAPER, DEFAULT_SETTINGS, PLUGIN_KEYS, clamp, computeGeometry, parsePageRange } = require("./model");

registerCatalogs([
  require("../../../../orbit-core/locales/personal/common"),
  require("../../../../orbit-core/locales/personal/ui-dialogs"),
  require("../../../../orbit-core/locales/personal/pdf"),
]);

const sanitizeFileName = (basename) => String(basename).replace(/[\\/:*?"<>|]/g, " ").trim() || "export";
const sanitizeFolder = (folder) => {
  const directory = nodePath.normalize(String(folder ?? ""));
  if (!nodePath.isAbsolute(directory)) throw new Error("The folder dialog is not available.");
  return directory;
};

const printDocument = () => require("./print-document");
const exportDialog = () => require("./dialog");

module.exports = class OrbitPdfPlugin extends Plugin {
  async onload() {
    configureI18n(() => this.app.plugins?.plugins?.["orbit-personal"]?.settings?.language || "zh-CN");
    Object.defineProperty(this, "internals", {
      enumerable: false,
      get: () => {
        const { sheetCss, rewriteCssText } = require("./stylesheets");
        return { PrintDocument: printDocument().PrintDocument, computeGeometry, parsePageRange, sheetCss, rewriteCssText, cjkFallbackFonts: require("./fonts").cjkFallbackFonts };
      },
    });
    this.cssCache = new Map();
    this.dialogs = new Set();
    this.register(() => { for (const dialog of [...this.dialogs]) dialog.close(); });
    await this.loadSettings();
    const { PdfSettingsTab } = require("./settings-tab");
    this.addSettingTab(new PdfSettingsTab(this.app, this));
    this.patchBuiltinExport();

    this.addCommand({
      id: "export", name: t("Export the current note to PDF"),
      checkCallback: checking => { const file = this.currentNote(); if (!file) return false; if (!checking) this.openDialog([file]); return true; },
    });
    this.addCommand({
      id: "quick-export", name: t("Export the current note to PDF with the last options"),
      checkCallback: checking => { const file = this.currentNote(); if (!file) return false; if (!checking) void this.quickExport(file); return true; },
    });

    const entry = (menu, title, run) => menu.addItem(item => item.setSection("action").setTitle(title).setIcon("lucide-file-down").onClick(run));
    this.registerEvent(this.app.workspace.on("file-menu", (menu, file, source, leaf) => {
      if (file instanceof TFolder) { entry(menu, t("Export the folder to PDF…"), () => this.openDialog(this.notesIn(file), file.isRoot() ? this.app.vault.getName() : file.name)); return; }
      if (!(file instanceof TFile) || file.extension !== "md") return;
      const inNoteMenu = Boolean(leaf) && leaf.view instanceof MarkdownView && (source === "more-options" || source === "tab-header" || source === "sidebar-context-menu");
      if (inNoteMenu && this.builtinPatched && this.settings.replaceBuiltin && this.personalEnabled()) return;
      entry(menu, inNoteMenu ? t("Export to PDF with Orbit…") : t("Export to PDF…"), () => this.openDialog([file]));
    }));
    this.registerEvent(this.app.workspace.on("files-menu", (menu, files) => {
      const notes = new Set();
      for (const file of files) {
        if (file instanceof TFile && file.extension === "md") notes.add(file);
        else if (file instanceof TFolder) for (const note of this.notesIn(file)) notes.add(note);
      }
      if (notes.size) entry(menu, t("Export {n} notes to PDF…", { n: notes.size }), () => this.openDialog([...notes]));
    }));
  }

  personalEnabled() { return Boolean(this.app.plugins?.plugins?.["orbit-personal"]); }

  patchBuiltinExport() {
    const proto = MarkdownView.prototype, original = proto.printToPdf, plugin = this;
    this.builtinPatched = false;
    if (typeof original !== "function") return;
    const replacement = function () {
      if (plugin.settings.replaceBuiltin && this.file && plugin.personalEnabled()) { plugin.openDialog([this.file]); return undefined; }
      return original.apply(this, arguments);
    };
    proto.printToPdf = replacement;
    this.builtinPatched = true;
    this.register(() => { if (proto.printToPdf === replacement) proto.printToPdf = original; });
  }

  currentNote() {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    return view?.file || null;
  }

  notesIn(folder) {
    const notes = [];
    const walk = item => {
      if (item instanceof TFile) { if (item.extension === "md") notes.push(item); }
      else if (item instanceof TFolder) for (const child of item.children) walk(child);
    };
    walk(folder);
    return notes.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
  }

  openDialog(files, title) {
    if (!files?.length) { new Notice(t("There are no notes to export.")); return; }
    if (!this.personalEnabled()) { new Notice(t("Turn on Orbit in Obsidian Personal to use Orbit PDF.")); return; }
    new (exportDialog().ExportDialog)(this, files, title || (files.length === 1 ? files[0].basename : t("{n} notes", { n: files.length }))).open();
  }

  async exportFile(input, target, overrides, title) {
    const files = (Array.isArray(input) ? input : [input])
      .map(item => (typeof item === "string" ? this.app.vault.getAbstractFileByPath(item) : item))
      .filter(item => item instanceof TFile && item.extension === "md");
    if (!files.length) throw new Error("There are no notes to export.");
    const settings = Object.assign({}, this.settings, overrides || {});
    const job = new (printDocument().PrintDocument)(this, files, title || (files.length === 1 ? files[0].basename : t("{n} notes", { n: files.length })));
    try {
      await job.build(settings);
      await job.apply(settings);
      return { path: target, size: await job.print(target, settings, false) };
    } finally {
      job.destroy();
    }
  }

  async quickExport(file) {
    try {
      const target = await this.pickSavePath(file.basename);
      if (!target) return;
      await this.exportFile(file, target);
      await this.rememberSettings(null, nodePath.dirname(target));
      new Notice(t("PDF saved: {path}", { path: target }));
      if (this.settings.openAfterExport) this.openPath(target);
    } catch (error) {
      console.error("Orbit PDF", error);
      new Notice(t("The PDF could not be made: {error}", { error: error?.message ? t(error.message) : String(error) }));
    }
  }

  async exportSeparately(files, settings, folder, onProgress) {
    const used = new Set(), directory = sanitizeFolder(folder);
    let count = 0;
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      onProgress?.(i + 1, files.length);
      const base = sanitizeFileName(file.basename);
      let name = base;
      for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} ${n}`;
      used.add(name.toLowerCase());
      await this.exportFile(file, nodePath.join(directory, `${name}.pdf`), settings);
      count++;
    }
    return count;
  }

  remote() { return require("electron").remote || null; }

  async pickSavePath(basename) {
    const remote = this.remote();
    if (!remote) throw new Error("The save dialog is not available.");
    const name = sanitizeFileName(basename);
    const dir = this.settings.lastDir && fs.existsSync(this.settings.lastDir) ? this.settings.lastDir : "";
    const result = await remote.dialog.showSaveDialog(remote.getCurrentWindow(), {
      defaultPath: dir ? nodePath.join(dir, `${name}.pdf`) : `${name}.pdf`,
      filters: [{ name: "PDF", extensions: ["pdf"] }],
      properties: ["showOverwriteConfirmation", "createDirectory"],
    });
    if (result.canceled || !result.filePath) return null;
    return /\.pdf$/i.test(result.filePath) ? result.filePath : `${result.filePath}.pdf`;
  }

  async pickFolder() {
    const remote = this.remote();
    if (!remote) throw new Error("The folder dialog is not available.");
    const dir = this.settings.lastDir && fs.existsSync(this.settings.lastDir) ? this.settings.lastDir : undefined;
    const result = await remote.dialog.showOpenDialog(remote.getCurrentWindow(), { defaultPath: dir, properties: ["openDirectory", "createDirectory"] });
    return result.canceled || !result.filePaths?.length ? null : result.filePaths[0];
  }

  openPath(target) {
    try { require("electron").shell.openPath(target); } catch (error) { console.error("Orbit PDF", error); }
  }

  async rememberSettings(settings, dir) {
    if (settings) for (const key of Object.keys(DEFAULT_SETTINGS)) if (!PLUGIN_KEYS.includes(key) && settings[key] !== undefined) this.settings[key] = settings[key];
    if (dir) this.settings.lastDir = dir;
    await this.saveSettings();
  }

  async loadSettings() {
    const stored = await this.loadData();
    this.settings = Object.assign({}, DEFAULT_SETTINGS, stored || {});
    for (const key of Object.keys(this.settings)) if (!(key in DEFAULT_SETTINGS)) delete this.settings[key];
    if (stored) return;
    try {
      const builtin = this.app.vault.getConfig("pdfExportSettings");
      if (!builtin || typeof builtin !== "object") return;
      if (PAPER[builtin.pageSize]) this.settings.pageSize = builtin.pageSize;
      if (typeof builtin.landscape === "boolean") this.settings.landscape = builtin.landscape;
      if (typeof builtin.includeName === "boolean") this.settings.includeTitle = builtin.includeName;
      if (Number.isFinite(builtin.downscalePercent)) this.settings.scale = clamp(builtin.downscalePercent, 30, 200);
      if (builtin.margin === "1") this.settings.margin = "none"; else if (builtin.margin === "2") this.settings.margin = "narrow";
    } catch {}
  }

  async saveSettings() { await this.saveData(this.settings); }

  onunload() {
    require("../../../../orbit-core/ui/floating").closeOverlays(this);
    releaseKitStyles(this);
  }
};
