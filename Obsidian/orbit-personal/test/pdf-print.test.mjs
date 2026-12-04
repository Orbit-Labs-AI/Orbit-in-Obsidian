import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { requireWithObsidian, TFile } from "./helpers/obsidian.mjs";

const TURNS = 200;
const never = () => new Promise(() => {});
const turn = () => new Promise(resolve => setImmediate(resolve));

function printJob({ math }) {
  const calls = { finishRenderMath: 0 };
  globalThis.window = { setTimeout: callback => { setImmediate(callback); return 0; }, clearTimeout() {} };
  globalThis.MutationObserver = class { observe() {} disconnect() {} };
  const require = requireWithObsidian(import.meta.url, { finishRenderMath: () => { calls.finishRenderMath++; return never(); } });
  const { PrintDocument } = require("../plugins/orbit-pdf/src/print-document.js");
  const job = new PrintDocument({ app: {} }, [], "Note");
  const formula = { tagName: "SPAN", className: "math math-inline is-loaded" };
  job.root = {
    querySelectorAll: selector => (math && /mjx-container|\bspan\.math\b(?!:)/.test(selector) ? [formula] : []),
    querySelector: selector => (math && /mjx-container|\bspan\.math\b(?!:)/.test(selector) ? formula : null),
  };
  return { job, calls };
}

async function finishes(promise) {
  let done = false;
  promise.then(() => { done = true; }, () => { done = true; });
  for (let index = 0; index < TURNS && !done; index++) await turn();
  return done;
}

describe("Orbit PDF's print window", () => {
  it("finishes a note without math although Obsidian's math stylesheet promise never settles", async () => {
    const { job, calls } = printJob({ math: false });
    assert.equal(await finishes(job.settle()), true);
    assert.equal(calls.finishRenderMath, 0);
  });

  it("waits a bounded time for the math stylesheet of a note with formulas", async () => {
    const { job, calls } = printJob({ math: true });
    assert.equal(await finishes(job.settle()), true);
    assert.equal(calls.finishRenderMath, 1);
  });

  it("handles open-ended page ranges such as 3- when page count is 0 and when total is known (HIGH-5)", async () => {
    const require = requireWithObsidian(import.meta.url);
    const { parsePageRange, PrintDocument } = require("../plugins/orbit-pdf/src/print-document.js");
    assert.deepEqual(parsePageRange("3-", 0), { ok: true, ranges: [[3, Infinity]], text: "3-", count: 0 });
    assert.deepEqual(parsePageRange("3-", 10), { ok: true, ranges: [[3, 10]], text: "3-10", count: 8 });
    assert.deepEqual(parsePageRange("1-", 5), { ok: true, ranges: [], text: "", count: 5 });
    assert.equal(parsePageRange("12-", 10).ok, false);

    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), "orbit-pdf-test-"));
    const outFile = path.join(tmp, "out.pdf");
    try {
      let sent = null;
      const ipcRenderer = {
        once(channel, fn) { this._fn = fn; },
        removeListener() {},
        send(channel, opts) { sent = opts; fs.writeFileSync(opts.filepath, "%PDF-1.4\n12345"); void this._fn(); },
      };
      const job = new PrintDocument({ app: {} }, [], "Note");
      job.root = { querySelectorAll: () => [] };
      job.geom = { scale: 1 };
      job.win = { require: () => ({ ipcRenderer }), close() {} };
      const size = await job.print(outFile, { pageRange: "3-", pageCount: 0, outline: false }, false);
      assert.ok(size > 0);
      assert.equal(sent.pageRanges, "3-");
    } finally {
      await fs.promises.rm(tmp, { recursive: true, force: true });
    }
  });

  it("runs standalone without orbit-personal, follows the language fallback chain, relabels live, and invalidates cssCache (OC-25, HIGH-6)", async () => {
    const listeners = new Map();
    const commands = [];
    const settingTabs = [];
    const tooltips = [];
    const ribbons = [];
    let activeNote = new TFile("Notes/Demo.md");
    let builtinCalls = 0;
    let openedDialogArgs = null;

    class MockMarkdownView {
      constructor(file) { this.file = file; }
      printToPdf() { builtinCalls++; }
    }
    class MockFolder {
      constructor(name, children = [], root = false) { this.name = name; this.path = name; this.children = children; this._root = root; }
      isRoot() { return this._root; }
    }
    class MockSetting {
      constructor() { this.settingEl = { addClass() {} }; }
      setName() { return this; }
      setDesc() { return this; }
      addToggle(fn) { fn({ setValue() { return this; }, onChange() { return this; } }); return this; }
      addTextArea(fn) { fn({ inputEl: {}, setValue() { return this; }, onChange() { return this; } }); return this; }
    }

    let lsLang = null;
    let momentLocale = "en";
    const prevWindow = globalThis.window;
    globalThis.window = {
      localStorage: { getItem: k => (k === "language" ? lsLang : null) },
      setTimeout,
      clearTimeout,
    };

    try {
      const require = requireWithObsidian(import.meta.url, {
        MarkdownView: MockMarkdownView,
        TFolder: MockFolder,
        Setting: MockSetting,
        setTooltip: (el, tip) => tooltips.push([el, tip]),
        moment: Object.assign(() => ({}), { locale: () => momentLocale }),
      });
      const OrbitPdfPlugin = require("../plugins/orbit-pdf/src/plugin.js");
      const { t } = require("../../orbit-core/runtime/i18n.js");
      const origPrintToPdf = MockMarkdownView.prototype.printToPdf;

      const app = {
        plugins: { plugins: {} },
        setting: { activeTab: null },
        vault: { getName: () => "SoloVault", getConfig: () => null },
        workspace: {
          on: (name, fn) => { (listeners.get(name) ?? listeners.set(name, []).get(name)).push(fn); return { name, fn }; },
          trigger: (name, ...args) => { for (const fn of listeners.get(name) || []) fn(...args); },
          getActiveViewOfType: () => (activeNote ? new MockMarkdownView(activeNote) : null),
        },
      };

      const plugin = new OrbitPdfPlugin(app, { id: "orbit-pdf", version: "0.0.9" });
      plugin.loadData = async () => null;
      plugin.saveData = async () => {};
      plugin.addSettingTab = tab => { tab.containerEl = { isConnected: true, empty() { this.cleared = (this.cleared || 0) + 1; }, addClass() {}, createEl() {} }; settingTabs.push(tab); };
      plugin.addRibbonIcon = (icon, title, cb) => { const el = { icon, attrs: new Map(), setAttribute(k, v) { this.attrs.set(k, v); }, cb }; ribbons.push(el); return el; };
      plugin.addCommand = cmd => { const full = { ...cmd, name: `Orbit PDF: ${cmd.name}` }; commands.push(full); return full; };
      plugin.openDialog = (files, title) => { openedDialogArgs = { files, title }; };

      await plugin.onload();

      assert.equal(ribbons.length, 1);
      assert.equal(ribbons[0].icon, "lucide-file-down");
      assert.equal(commands.length, 2);
      assert.equal(settingTabs.length, 1);
      assert.notEqual(MockMarkdownView.prototype.printToPdf, origPrintToPdf);

      new MockMarkdownView(activeNote).printToPdf();
      assert.equal(builtinCalls, 0);
      assert.deepEqual(openedDialogArgs.files, [activeNote]);

      const menuItems = [];
      const mkMenu = () => ({ addItem(fn) { const item = { setSection() { return this; }, setTitle(title) { this.title = title; return this; }, setIcon() { return this; }, onClick(cb) { this.cb = cb; return this; } }; fn(item); menuItems.push(item); } });
      app.workspace.trigger("file-menu", mkMenu(), new MockFolder("Docs", [activeNote]), "file-explorer", null);
      app.workspace.trigger("files-menu", mkMenu(), [activeNote]);
      assert.equal(menuItems.length, 2);

      assert.equal(t("Export to PDF"), "Export to PDF");
      lsLang = "zh-CN";
      assert.equal(t("Export to PDF"), "导出为 PDF");
      app.plugins.plugins["orbit-identity"] = { settings: { language: "en" } };
      assert.equal(t("Export to PDF"), "Export to PDF");
      app.plugins.plugins["orbit-personal"] = { settings: { language: "zh-CN" } };
      assert.equal(t("Export to PDF"), "导出为 PDF");
      lsLang = null;
      momentLocale = "";
      delete app.plugins.plugins["orbit-identity"];
      delete app.plugins.plugins["orbit-personal"];
      assert.equal(t("Export to PDF"), "导出为 PDF");

      app.plugins.plugins["orbit-personal"] = { settings: { language: "en" } };
      app.workspace.trigger("orbit-language:changed");
      assert.equal(commands[0].name, "Orbit PDF: Export the current note to PDF");
      assert.equal(ribbons[0].attrs.get("aria-label"), "Export to PDF");
      assert.ok(settingTabs[0].containerEl.cleared >= 1);

      app.plugins.plugins["orbit-personal"].settings.language = "zh-CN";
      app.workspace.trigger("orbit-language:changed");
      assert.equal(commands[0].name, "Orbit PDF: 将当前笔记导出为 PDF");
      assert.equal(ribbons[0].attrs.get("aria-label"), "导出为 PDF");
      assert.ok(tooltips.some(([, tip]) => tip === "导出为 PDF"));

      plugin.cssCache.set("app://theme.css", "body{}");
      const v0 = plugin.cssVersion;
      app.workspace.trigger("css-change");
      assert.equal(plugin.cssCache.size, 0);
      assert.equal(plugin.cssVersion, v0 + 1);

      plugin.cssCache.set("app://theme.css", "body{}");
      plugin.unload();
      plugin.onunload();
      assert.equal(plugin.cssCache.size, 0);
      assert.equal(MockMarkdownView.prototype.printToPdf, origPrintToPdf);
    } finally {
      globalThis.window = prevWindow;
    }
  });

  it("cleans up mkdtemp directory when ExportDialog closes mid-start and guards PrintDocument after destroy (HIGH-7)", async () => {
    const require = requireWithObsidian(import.meta.url);
    const { ExportDialog } = require("../plugins/orbit-pdf/src/dialog.js");
    const { PrintDocument, DEFAULT_SETTINGS } = require("../plugins/orbit-pdf/src/print-document.js");

    const origMkdtemp = fs.promises.mkdtemp;
    let createdDir = null;
    let releaseMkdtemp = null;
    fs.promises.mkdtemp = async prefix => {
      createdDir = await origMkdtemp(prefix);
      await new Promise(resolve => { releaseMkdtemp = resolve; });
      return createdDir;
    };

    try {
      const plugin = { app: {}, settings: { ...DEFAULT_SETTINGS }, dialogs: new Set() };
      const dialog = new ExportDialog(plugin, [new TFile("Notes/A.md")], "A");
      dialog.modalEl = { classList: { toggle() {}, add() {}, remove() {} } };
      dialog.contentEl = { replaceChildren() {} };
      dialog.ld = { isConnected: false };
      dialog.lt = {};
      dialog.eb = { disabled: false };
      dialog.st = { hidden: true };

      const starting = dialog.start();
      while (!releaseMkdtemp) await turn();
      assert.ok(fs.existsSync(createdDir));
      dialog.onClose();
      releaseMkdtemp();
      await starting;
      for (let i = 0; i < 20 && fs.existsSync(createdDir); i++) await turn();

      assert.equal(dialog.tmpDir, null);
      assert.equal(fs.existsSync(createdDir), false);
    } finally {
      fs.promises.mkdtemp = origMkdtemp;
      if (createdDir && fs.existsSync(createdDir)) await fs.promises.rm(createdDir, { recursive: true, force: true });
    }

    const job = new PrintDocument({ app: {} }, [], "Note");
    job.root = { querySelectorAll: () => [] };
    job.win = { close() {} };
    job.destroy();
    assert.equal(job.destroyed, true);
    assert.equal(job.root, null);
    await job.apply(DEFAULT_SETTINGS);
    await job.settle();
    await assert.rejects(() => job.print("/tmp/never.pdf", DEFAULT_SETTINGS, false));
  });
});
