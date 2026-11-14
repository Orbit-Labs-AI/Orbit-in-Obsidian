"use strict";
// The export dialog, on the kit's dialog skeleton: the finished PDF on the left, as it will be saved, and the options on
// the right. Every change of an option lays the note out again in the hidden print window and prints a new preview; the
// note itself is rendered once. The page range belongs to one export and is not remembered.
const { Modal, Notice, debounce } = require("obsidian");
const fs = require("fs");
const os = require("os");
const nodePath = require("path");
const kit = require("../../../core/ui-kit");
const { t } = require("../../../core/i18n");
const { DEFAULT_SETTINGS, PLUGIN_KEYS, sleep, parsePageRange, settingsKey } = require("./model");
const { PrintDocument } = require("./print-document");
const { PdfPreview } = require("./preview");
const { buildOptions } = require("./options");

let dialogSerial = 0;

class ExportDialog extends Modal {
  constructor(plugin, files, title) {
    super(plugin.app);
    this.plugin = plugin;
    this.files = files;
    this.title = title;
    this.s = Object.assign({}, plugin.settings);
    this.job = null;
    this.preview = null;
    this.tmpDir = null;
    this.busy = false;
    this.again = false;
    this.closed = false;
    this.last = null; // { path, key, size }: the preview file and the settings it was printed with
    this.counter = 0;
    this.pageRange = ""; // what the person typed
    this.pageCount = 0;
    this.info = null;
    this.schedule = debounce(() => this.refresh(), 350, true);
  }

  onOpen() {
    this.plugin.dialogs.add(this);
    this.modalEl.classList.add("orbit-ui-modal", "orbit-pdf-dialog");
    this.contentEl.classList.add("orbit-pdf-modal");

    const hero = kit.el(this.contentEl, "header", "orbit-ui-modal-hero orbit-pdf-hero");
    const heading = kit.el(hero, "h2", "orbit-pdf-title", t("Export to PDF"));
    heading.id = `orbit-pdf-dialog-title-${++dialogSerial}`;
    kit.el(hero, "div", "orbit-pdf-subtitle", this.title);
    // Named by its visible heading: Obsidian shows an aria-label on the dialog as a hover tooltip.
    this.modalEl.removeAttribute("aria-label");
    this.modalEl.setAttribute("aria-labelledby", heading.id);

    this.statusEl = kit.el(this.contentEl, "div", "orbit-ui-banner orbit-pdf-status");
    this.statusEl.setAttribute("role", "status");
    this.statusEl.dataset.tone = "error";
    this.statusEl.hidden = true;

    const body = kit.el(this.contentEl, "div", "orbit-pdf-body");
    const pane = kit.el(body, "div", "orbit-pdf-preview-pane");
    const bar = kit.el(pane, "div", "orbit-pdf-preview-bar");
    this.metaEl = kit.el(bar, "span", "orbit-pdf-meta");
    kit.el(bar, "span", "orbit-ui-spacer");
    this.rangeEl = kit.el(bar, "span", "orbit-pdf-meta orbit-pdf-range-text");
    this.allPagesButton = kit.button(bar, { label: t("All pages"), variant: "quiet", size: "small", onClick: () => this.setRange("") });
    this.allPagesButton.hidden = true;
    this.previewEl = kit.el(pane, "div", "orbit-pdf-preview-scroll");
    this.loadingEl = kit.el(this.previewEl, "div", "orbit-pdf-loading");
    kit.spinner(this.loadingEl);
    this.loadingText = kit.el(this.loadingEl, "span", "", t("Rendering the note…"));

    this.sideEl = kit.el(body, "div", "orbit-pdf-side");
    this.drawOptions();

    const footer = kit.el(this.contentEl, "footer", "orbit-ui-modal-footer orbit-pdf-footer");
    kit.button(footer, { label: t("Reset the options"), variant: "quiet", onClick: () => this.reset() });
    kit.el(footer, "span", "orbit-ui-spacer");
    kit.button(footer, { label: t("Cancel"), onClick: () => this.close() });
    this.exportButton = kit.button(footer, { label: t("Export"), icon: "file-down", variant: "primary", onClick: () => this.doExport() });
    // Cmd/Ctrl+Enter exports. Key names are identifiers, not interface text (single quotes).
    this.scope.register(['Mod'], 'Enter', () => { if (!this.exportButton.disabled) void this.doExport(); return false; });

    this.preview = new PdfPreview(this.previewEl, {
      onPageClick: (page, event) => this.pickPage(page, event.shiftKey),
      label: page => t("Page {n}", { n: page }),
    });
    void this.start();
  }

  // The page range (it belongs to this export only), then the options that are remembered.
  drawOptions() {
    this.sideEl.replaceChildren();
    const pages = kit.el(this.sideEl, "div", "orbit-ui-field orbit-pdf-field orbit-pdf-range");
    kit.el(pages, "span", "orbit-ui-field-label", t("Pages to export"));
    const line = kit.el(pages, "div", "orbit-pdf-inline");
    this.rangeMode = kit.segmented(line, {
      options: [{ id: "all", label: t("All") }, { id: "range", label: t("Some pages") }], value: this.pageRange ? "range" : "all", label: t("Pages to export"),
      onChange: value => {
        this.rangeInput.hidden = value !== "range";
        this.rangeHelp.hidden = value !== "range";
        if (value === "all") this.setRange(""); else this.rangeInput.focus();
      },
    });
    this.rangeInput = kit.el(line, "input", "orbit-pdf-range-input");
    this.rangeInput.type = "text"; this.rangeInput.placeholder = "2-5, 8"; this.rangeInput.value = this.pageRange; this.rangeInput.hidden = !this.pageRange;
    this.rangeInput.setAttribute("aria-label", t("Pages to export"));
    this.rangeInput.addEventListener("input", () => { this.pageRange = this.rangeInput.value; this.updateRange(); });
    this.rangeHelp = kit.el(pages, "span", "orbit-ui-field-help", t("Type pages such as 2-5 or 1-3, 8. Or click a page in the preview to start there, and Shift-click a page to end there."));
    this.rangeHelp.hidden = !this.pageRange;

    const options = kit.el(this.sideEl, "div", "orbit-pdf-options");
    buildOptions(options, this.s, {
      multiple: this.files.length > 1,
      // A new theme needs a new rendering: diagrams and icons take their colors while they render.
      onChange: key => { if (key === "theme") void this.rebuild(); else this.schedule(); },
    });
  }

  reset() {
    const kept = {};
    for (const key of PLUGIN_KEYS) kept[key] = this.s[key];
    const themeChanged = this.s.theme !== DEFAULT_SETTINGS.theme;
    this.s = Object.assign({}, DEFAULT_SETTINGS, kept);
    this.pageRange = "";
    this.drawOptions();
    this.updateRange();
    if (themeChanged) void this.rebuild(); else this.schedule();
  }

  // A click in the preview sets the first page, Shift+click the last page.
  pickPage(page, toEnd) {
    const total = this.pageCount;
    if (!total) return;
    const current = parsePageRange(this.pageRange, total);
    let from = current.ok && current.ranges.length ? current.ranges[0][0] : 1;
    let to = current.ok && current.ranges.length ? current.ranges[current.ranges.length - 1][1] : total;
    if (toEnd) { to = page; if (from > to) from = 1; }
    else { from = page; if (to < from) to = total; }
    this.setRange(from === 1 && to === total ? "" : (from === to ? String(from) : `${from}-${to}`));
  }

  setRange(text) {
    this.pageRange = text;
    this.rangeInput.value = text;
    this.rangeInput.hidden = !text;
    this.rangeHelp.hidden = !text;
    this.rangeMode.set(text ? "range" : "all");
    this.updateRange();
  }

  // Marks the chosen pages in the preview and says above it what will be exported.
  updateRange() {
    const range = parsePageRange(this.pageRange, this.pageCount);
    this.rangeInput.classList.toggle("orbit-pdf-invalid", !range.ok);
    if (this.preview) {
      this.preview.setSelection(range.ok && range.ranges.length ? page => range.ranges.some(([from, to]) => page >= from && page <= to) : null);
    }
    this.showInfo();
    return range;
  }

  showInfo() {
    const info = this.info;
    if (!info) return;
    const kb = info.size / 1024, weight = kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(kb))} KB`;
    const pages = info.pages === 1 ? t("1 page") : t("{n} pages", { n: info.pages });
    this.metaEl.textContent = `${pages} · ${Math.round(info.widthMm)} × ${Math.round(info.heightMm)} mm · ${weight}`;
    const range = parsePageRange(this.pageRange, info.pages);
    this.rangeEl.classList.toggle("is-error", !range.ok);
    this.rangeEl.textContent = !range.ok ? t("These pages are not in the document.")
      : range.ranges.length ? t("Exports {range} ({n} of {total})", { range: range.text, n: range.count, total: info.pages }) : "";
    this.allPagesButton.hidden = range.ok && !range.ranges.length;
  }

  setLoading(text) {
    if (this.loadingEl.isConnected) { this.loadingEl.hidden = !text; this.loadingText.textContent = text || ""; }
    this.modalEl.classList.toggle("is-updating", Boolean(text));
  }

  // One status line: what went wrong in an action the person started. Never a toast.
  fail(error) {
    console.error("Orbit PDF", error);
    const message = error?.message ? t(error.message, error.values || {}) : String(error);
    this.statusEl.textContent = t("The PDF could not be made: {error}", { error: message });
    this.statusEl.hidden = false;
    this.setLoading("");
  }

  async start() {
    this.setLoading(t("Rendering the note…"));
    this.exportButton.disabled = true;
    this.statusEl.hidden = true;
    try {
      if (!this.tmpDir) this.tmpDir = await fs.promises.mkdtemp(nodePath.join(os.tmpdir(), "orbit-pdf-"));
      const job = this.job = new PrintDocument(this.plugin, this.files, this.title);
      await job.build(this.s);
      if (this.closed || this.job !== job) { job.destroy(); return; }
      this.exportButton.disabled = false;
      await this.refresh();
    } catch (error) {
      this.fail(error);
    }
  }

  // Renders the notes again. Needed when the theme changes.
  async rebuild() {
    await this.waitIdle();
    if (this.closed) return;
    if (this.job) this.job.destroy();
    this.job = null;
    this.last = null;
    await this.start();
  }

  // Lays the document out with the current options and prints the preview file.
  async refresh() {
    if (this.closed || !this.job || !this.job.root) return;
    if (this.busy) { this.again = true; return; }
    this.busy = true;
    try {
      do {
        this.again = false;
        this.modalEl.classList.add("is-updating");
        const key = settingsKey(this.s), settings = Object.assign({}, this.s);
        await this.job.apply(settings);
        const file = nodePath.join(this.tmpDir, `preview-${++this.counter}.pdf`);
        const size = await this.job.print(file, settings, false);
        if (this.closed) return;
        const previous = this.last;
        this.last = { path: file, key, size };
        if (previous) fs.promises.unlink(previous.path).catch(() => {});
        const info = await this.preview.show(new Uint8Array(await fs.promises.readFile(file)));
        if (info) {
          this.loadingEl.remove();
          this.statusEl.hidden = true;
          this.info = Object.assign({ size }, info);
          this.pageCount = info.pages;
          this.updateRange();
        }
      } while (this.again && !this.closed);
    } catch (error) {
      if (!this.closed) this.fail(error);
    } finally {
      this.busy = false;
      this.modalEl.classList.remove("is-updating");
    }
  }

  async waitIdle() {
    while (this.busy) await sleep(60);
  }

  async doExport() {
    const plugin = this.plugin;
    if (!this.job || !this.job.root) return;
    const settings = Object.assign({}, this.s);
    const separate = this.files.length > 1 && settings.multiMode === "separate";
    await this.waitIdle(); // the page count must belong to the current options
    const range = parsePageRange(this.pageRange, this.pageCount);
    if (!range.ok) { this.rangeInput.focus(); return; }
    this.statusEl.hidden = true;
    let target;
    try {
      target = separate ? await plugin.pickFolder() : await plugin.pickSavePath(this.title);
    } catch (error) {
      this.fail(error);
      return;
    }
    if (!target) return;

    this.exportButton.disabled = true;
    this.exportButton.classList.add("is-loading");
    try {
      await plugin.rememberSettings(settings, separate ? target : nodePath.dirname(target));
      if (separate) {
        const count = await plugin.exportSeparately(this.files, settings, target, (i, n) => { this.metaEl.textContent = t("Exporting {i} of {n}…", { i, n }); });
        new Notice(t("{n} PDF files saved in {path}", { n: count, path: target }));
      } else {
        await this.waitIdle();
        if (!range.text && this.last && this.last.key === settingsKey(settings) && fs.existsSync(this.last.path)) {
          await fs.promises.copyFile(this.last.path, target); // the preview file is the result
        } else {
          this.busy = true;
          try {
            await this.job.apply(settings);
            await this.job.print(target, Object.assign({}, settings, { pageRange: range.text }), false);
          } finally {
            this.busy = false;
          }
        }
        new Notice(t("PDF saved: {path}", { path: target }));
      }
      if (settings.openAfterExport) plugin.openPath(target);
      this.close();
    } catch (error) {
      this.fail(error);
      this.exportButton.disabled = false;
      this.exportButton.classList.remove("is-loading");
    }
  }

  onClose() {
    this.closed = true;
    this.plugin.dialogs.delete(this);
    if (this.preview) this.preview.destroy();
    if (this.job) this.job.destroy();
    this.contentEl.replaceChildren();
    const dir = this.tmpDir;
    if (dir) fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = { ExportDialog };
