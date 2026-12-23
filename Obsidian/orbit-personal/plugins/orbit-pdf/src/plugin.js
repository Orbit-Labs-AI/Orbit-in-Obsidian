"use strict";
const obs = require("obsidian");
const { Plugin, PluginSettingTab, Setting, Notice, MarkdownView, TFile, TFolder, debounce } = obs;
const fs = require("fs"), path = require("path");
const { t, configureI18n, registerCatalogs } = require("../../../../orbit-core/runtime/i18n");
const { readPluginData, savePluginData, SETTINGS_NOT_SAVED } = require("../../../../orbit-core/runtime/plugin-data");
const { releaseKitStyles } = require("../../../../orbit-core/ui/kit-styles");
const { closeOverlays } = require("../../../../orbit-core/ui/floating");
const P = require("./print-document");

registerCatalogs([
  () => require("../../../../orbit-core/locales/personal/common"),
  () => require("../../../../orbit-core/locales/personal/ui-dialogs"),
  () => require("../../../../orbit-core/locales/personal/pdf"),
  () => require("./catalog"),
]);

const cleanName = s => `${s}`.replace(/[\\/:*?"<>|]/g, " ").trim() || "export";
const titleOf = (fsList, title) => title || (fsList.length === 1 ? fsList[0].basename : t("{n} notes", { n: fsList.length }));
const settingsFrom = data => Object.fromEntries(Object.entries(P.DEFAULT_SETTINGS).map(([k, v]) => [k, typeof data?.[k] === typeof v ? data[k] : v]));
const resolveLang = app => {
  for (const id of ["orbit-personal", "orbit-identity"]) {
    const v = app?.plugins?.plugins?.[id]?.settings?.language;
    if (typeof v === "string" && v && v !== "auto") return v;
    }
  try { const v = globalThis.window?.localStorage?.getItem?.("language"); if (v) return v; } catch {}
  return (obs.moment || globalThis.moment)?.locale?.() || "zh-CN";
};

class PdfSettingsTab extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    const p = this.plugin, el = this.containerEl, sv = debounce(() => { void p.saveSettings(); }, 400, true);
    el.empty(); el.addClass("op-set");
    new Setting(el).setName(t("Replace Obsidian's own export"))
      .setDesc(t("Export to PDF in a note's menu, in the File menu and in the command list opens Orbit PDF. When off, those open Obsidian's export and Orbit PDF has a menu entry of its own."))
      .addToggle(c => c.setValue(p.settings.replaceBuiltin).onChange(v => { p.settings.replaceBuiltin = v; sv(); }));
    const css = new Setting(el).setName(t("Extra CSS for the PDF")).setDesc(t("Added after all other styles. It applies to exported files only, never to the app."));
    css.settingEl.addClass("op-css");
    css.addTextArea(a => { a.inputEl.rows = 6; a.inputEl.spellcheck = false; a.setValue(p.settings.customCss).onChange(v => { p.settings.customCss = v; sv(); }); });
    el.createEl("p", { cls: "op-snote", text: t("Paper, content, header, footer and fonts are chosen in the export dialog. The dialog remembers what you used last.") });
  }
}

module.exports = class OrbitPdfPlugin extends Plugin {
  async onload() {
    configureI18n(() => resolveLang(this.app));
    Object.defineProperty(this, "internals", { enumerable: false, get: () => P });
    Object.assign(this, { cssCache: new Map(), cssVersion: 0, dialogs: new Set(), localized: [], unloaded: false });
    const closeDialogs = () => { for (const d of [...this.dialogs]) d.close(); };
    this.register(closeDialogs);
    this.registerDomEvent(window, "pagehide", closeDialogs);
    await this.loadSettings();
    if (this.unloaded) return;
    this.addSettingTab(this.settingTab = new PdfSettingsTab(this.app, this));
    this.patchBuiltinExport();
    this.ribbonEl = this.addRibbonIcon?.("lucide-file-down", t("Export to PDF"), () => {
      const f = this.currentNote(); if (f) this.openDialog([f]); else new Notice(t("There are no notes to export."));
    }) || null;
    for (const [id, key, run] of [["export", "Export the current note to PDF", f => this.openDialog([f])], ["quick-export",
      "Export the current note to PDF with the last options", f => { void this.quickExport(f); }]]) {
      const lbl = t(key), a = this.addCommand({ id, name: lbl, checkCallback: ch => { const f = this.currentNote(); return Boolean(f) && (ch || run(f), true); } });
      if (a && typeof a.name === "string" && a.name.endsWith(lbl)) this.localized.push([a, a.name.slice(0, a.name.length - lbl.length), key]);
    }
    const ws = this.app.workspace, add = (m, title, run) => m.addItem(i => i.setSection("action").setTitle(title).setIcon("lucide-file-down").onClick(run));
    this.registerEvent(ws.on("css-change", () => { this.cssCache.clear(); this.cssVersion++; }));
    for (const e of ["orbit-language:changed", "orbit-personal:loaded"]) this.registerEvent(ws.on(e, () => this.relabel()));
    this.registerEvent(ws.on("file-menu", (m, f, src, leaf) => {
      if (f instanceof TFolder) return add(m, t("Export the folder to PDF…"), () => this.openDialog(this.notesIn(f), f.isRoot() ? this.app.vault.getName() : f.name));
      if (!(f instanceof TFile) || f.extension !== "md") return;
      const inNote = leaf?.view instanceof MarkdownView && ["more-options", "tab-header", "sidebar-context-menu"].includes(src);
      if (!(inNote && this.builtinPatched && this.settings.replaceBuiltin)) add(m, inNote ? t("Export to PDF with Orbit…") : t("Export to PDF…"), () => this.openDialog([f]));
    }));
    this.registerEvent(ws.on("files-menu", (m, list) => {
      const ns = new Set();
      for (const f of list) if (f instanceof TFile && f.extension === "md") ns.add(f);
      else if (f instanceof TFolder) for (const n of this.notesIn(f)) ns.add(n);
      if (ns.size) add(m, t("Export {n} notes to PDF…", { n: ns.size }), () => this.openDialog([...ns]));
    }));
  }

  relabel() {
    for (const [c, pfx, key] of this.localized || []) c.name = `${pfx}${t(key)}`;
    if (this.ribbonEl) {
      const tip = t("Export to PDF");
      this.ribbonEl.setAttribute?.("aria-label", tip);
      obs.setTooltip?.(this.ribbonEl, tip);
      }
    this.redrawSettings();
  }

  redrawSettings() { if (this.settingTab && (this.settingTab.containerEl?.isConnected || this.app?.setting?.activeTab === this.settingTab)) this.settingTab.display(); }

  patchBuiltinExport() {
    const pr = MarkdownView.prototype, orig = pr.printToPdf, p = this;
    if (!(this.builtinPatched = typeof orig === "function")) return;
    const rep = function () {
      return !p.unloaded && p.settings.replaceBuiltin && this.file ? (p.openDialog([this.file]), undefined) : orig.apply(this, arguments);
      };
    pr.printToPdf = rep;
    this.register(() => { if (pr.printToPdf === rep) pr.printToPdf = orig; });
  }

  currentNote() { return this.app.workspace.getActiveViewOfType(MarkdownView)?.file || null; }

  notesIn(folder) {
    const out = [], walk = x => {
      if (x instanceof TFile) {
        if (x.extension === "md") out.push(x);
      } else if (x instanceof TFolder) for (const c of x.children) walk(c);
      };
    walk(folder);
    return out.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
  }

  openDialog(files, title) {
    if (!files?.length) return new Notice(t("There are no notes to export."));
    new (require("./dialog").ExportDialog)(this, files, titleOf(files, title)).open();
  }

  async exportFile(input, target, overrides, title) {
    const files = (Array.isArray(input) ? input : [input]).map(x => (typeof x === "string"
      ? this.app.vault.getAbstractFileByPath(x) : x)).filter(x => x instanceof TFile && x.extension === "md");
    if (!files.length) throw new Error("There are no notes to export.");
    const s = { ...this.settings, ...overrides }, job = new P.PrintDocument(this, files, titleOf(files, title));
    try { await job.build(s); await job.apply(s); return { path: target, size: await job.print(target, s, false) }; }
    finally { job.destroy(); }
  }

  async quickExport(file) {
    try {
      const dst = await this.pickSavePath(file.basename); if (!dst) return;
      await this.exportFile(file, dst); await this.rememberSettings(null, path.dirname(dst));
      new Notice(t("PDF saved: {path}", { path: dst }));
      if (this.settings.openAfterExport) this.openPath(dst);
    } catch (e) {
      console.error("Orbit PDF", e);
      new Notice(t("The PDF could not be made: {error}", { error: e?.message ? t(e.message) : `${e}` })); }
  }

  async exportSeparately(files, s, folder, { onProgress, stopped } = {}) {
    const dir = path.normalize(`${folder ?? ""}`);
    if (!path.isAbsolute(dir)) throw new Error("The folder dialog is not available.");
    const key = name => name.normalize("NFC").toLowerCase(), taken = new Set((await fs.promises.readdir(dir)).map(key)), failed = []; let count = 0;
    for (let i = 0; i < files.length && !stopped?.(); i++) {
      onProgress?.(i + 1, files.length);
      const base = cleanName(files[i].basename); let nm = `${base}.pdf`;
      for (let n = 2; taken.has(key(nm)); n++) nm = `${base} ${n}.pdf`;
      try { await this.exportFile(files[i], path.join(dir, nm), s); taken.add(key(nm)); count++; }
      catch (error) { console.error("Orbit PDF", error); failed.push({ file: files[i], error }); }
    }
    return { count, failed };
  }

  async pick(isSave, base) {
    const r = require("electron").remote || null;
    if (!r) throw new Error(isSave ? "The save dialog is not available." : "The folder dialog is not available.");
    const over = window.activeWindow?.electronWindow || r.getCurrentWindow();
    const dir = this.settings.lastDir && fs.existsSync(this.settings.lastDir) ? this.settings.lastDir : undefined;
    if (isSave) {
      const nm = `${cleanName(base)}.pdf`, res = await r.dialog.showSaveDialog(over, { defaultPath: dir ? path.join(dir, nm) : nm,
        filters: [{ name: "PDF", extensions: ["pdf"] }], properties: ["showOverwriteConfirmation", "createDirectory"] });
      return res.canceled || !res.filePath ? null : (/\.pdf$/i.test(res.filePath) ? res.filePath : `${res.filePath}.pdf`);
    }
    const res = await r.dialog.showOpenDialog(over, { defaultPath: dir, properties: ["openDirectory", "createDirectory"] });
    return res.canceled || !res.filePaths?.length ? null : res.filePaths[0];
  }
  pickSavePath(base) { return this.pick(true, base); }
  pickFolder() { return this.pick(false); }
  openPath(dst) { try { require("electron").shell.openPath(dst); } catch (e) { console.error("Orbit PDF", e); } }

  async rememberSettings(s, dir) {
    if (s) for (const k in P.DEFAULT_SETTINGS) if (!P.PLUGIN_KEYS.includes(k) && s[k] !== undefined) this.settings[k] = s[k];
    if (dir) this.settings.lastDir = dir;
    if (!this.settingsUnreadable) await this.saveSettings();
  }

  async loadSettings() {
    const { state, data } = await readPluginData(this), s = this.settings = settingsFrom(data);
    this.settingsUnreadable = state === "unreadable";
    if (state !== "missing") return;
    try {
      const b = this.app.vault.getConfig("pdfExportSettings"); if (!b || typeof b !== "object") return;
      if (P.PAPER[b.pageSize]) s.pageSize = b.pageSize;
      if (typeof b.landscape === "boolean") s.landscape = b.landscape;
      if (typeof b.includeName === "boolean") s.includeTitle = b.includeName;
      if (Number.isFinite(b.downscalePercent)) s.scale = P.clamp(b.downscalePercent, 30, 200);
      if (b.margin === "1" || b.margin === "2") s.margin = b.margin === "1" ? "none" : "narrow";
    } catch {}
  }

  async saveSettings() {
    try {
      if (await savePluginData(this, this.settings) === "changed") return await this.onExternalSettingsChange();
      this.settingsUnreadable = false;
    } catch (e) { new Notice(t(e?.code === SETTINGS_NOT_SAVED ? e.message : "The settings were not saved: the settings file could not be written.")); }
  }

  async onExternalSettingsChange() {
    const { state, data } = await readPluginData(this);
    if (this.unloaded) return;
    this.settingsUnreadable = state === "unreadable";
    if (state !== "ok") return;
    this.settings = settingsFrom(data);
    this.redrawSettings();
  }

  onunload() {
    this.unloaded = true;
    this.cssCache?.clear();
    closeOverlays(this);
    releaseKitStyles(this);
  }
};
