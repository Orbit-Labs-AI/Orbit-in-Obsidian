"use strict";

const { setIcon, Notice } = require("obsidian");
const { t } = require("../runtime/i18n");
const { frameBatched } = require("../runtime/schedule");

const MIN = 0, MAX = 100, STEP = 5, BASE_PX = 700, STEP_PX = 10;
const VARIABLES = Object.freeze(["--file-line-width", "--line-width"]);
const PROPERTY = "editor-width";
const STORAGE_KEY = "orbit-text-width";
const SLIDER_LENGTH = Object.freeze({ min: 60, max: 240 });
const DEFAULTS = Object.freeze({ textWidthSlider: true, textWidthDefault: 0, textWidthSliderLength: 100 });
const KEYS = Object.freeze(Object.keys(DEFAULTS));

const pixels = value => BASE_PX + value * STEP_PX;
const clamp = value => Math.min(MAX, Math.max(MIN, Math.round(value)));
function widthValue(value) {
  if (typeof value === "string") {
    const text = value.trim();
    if (!/^\d{1,3}(?:\.\d+)?$/.test(text)) return null;
    value = Number(text);
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value < MIN || value > MAX) return null;
  return Math.round(value);
}
function validSettings(settings) {
  const length = settings?.textWidthSliderLength, fallback = settings?.textWidthDefault;
  return typeof settings?.textWidthSlider === "boolean"
    && Number.isInteger(fallback) && fallback >= MIN && fallback <= MAX
    && Number.isInteger(length) && length >= SLIDER_LENGTH.min && length <= SLIDER_LENGTH.max;
}
function setWidth(el, value) { for (const name of VARIABLES) el.style.setProperty(name, `${pixels(value)}px`); }
function clearWidth(el) { for (const name of VARIABLES) el.style.removeProperty?.(name); }

class TextWidth {
  constructor(plugin, options = {}) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.storageKey = String(options?.storageKey || STORAGE_KEY);
    this.disposed = false;
    this.started = false;
    this.timer = null;
    this.cancels = [];
    this.docs = new Set();
    this.views = new Set();
    this.device = widthValue(plugin.localValue(this.storageKey));
    this.item = null;
  }

  get settings() {
    const settings = this.plugin.settings || {};
    return validSettings(settings) ? settings : DEFAULTS;
  }
  value() { return this.device ?? this.settings.textWidthDefault; }
  active() { return this.device !== null || this.settings.textWidthDefault !== MIN; }

  load() {
    const doc = globalThis.document;
    if (doc?.body) this.docs.add(doc);
    this.createItem();
    this.applyDevice();
    this.render();
  }

  start() {
    if (this.disposed || this.started) return;
    this.started = true;
    const plugin = this.plugin, workspace = this.app.workspace, queue = () => this.queue();
    for (const name of ["file-open", "active-leaf-change", "layout-change", "window-open"]) plugin.registerEvent(workspace.on(name, queue));
    plugin.registerEvent(workspace.on("window-close", (win) => { if (win?.doc) this.docs.delete(win.doc); }));
    plugin.registerEvent(workspace.on("orbit-language:changed", () => this.render()));
    const openPaths = () => {
      const paths = new Set();
      workspace.iterateAllLeaves?.(leaf => {
        const filePath = leaf?.view?.file?.path;
        if (filePath) paths.add(filePath);
      });
      return paths;
    };
    const scheduleQueue = frameBatched(() => queue(), () => globalThis);
    this.cancels.push(() => scheduleQueue.cancel());
    if (typeof plugin.register === "function") plugin.register(() => scheduleQueue.cancel());
    if (typeof this.app.metadataCache?.on === "function") {
      plugin.registerEvent(this.app.metadataCache.on("changed", file => {
        if (!file || openPaths().has(file.path)) scheduleQueue();
      }));
    }
    this.refresh();
  }

  createItem() {
    const plugin = this.plugin, item = plugin.addStatusBarItem();
    this.item = item;
    item.addClass("orbit-text-width");
    setIcon(item.createSpan({ cls: "orbit-text-width-icon", attr: { "aria-hidden": "true" } }), "move-horizontal");
    const input = this.input = item.createEl("input", { cls: "orbit-text-width-slider slider", attr: { type: "range", min: String(MIN), max: String(MAX), step: "1", "data-tooltip-position": "top" } });
    input.type = "range";
    const badge = this.badge = item.createSpan({ cls: "orbit-text-width-value", attr: { role: "button", tabindex: "0", "data-tooltip-position": "top" } });
    const scheduleInput = frameBatched(val => this.set(val, false), () => input.ownerDocument?.defaultView || globalThis);
    this.cancels.push(() => scheduleInput.cancel());
    if (typeof plugin.register === "function") plugin.register(() => scheduleInput.cancel());
    plugin.registerDomEvent(input, "input", () => scheduleInput(Number(input.value)));
    plugin.registerDomEvent(input, "change", () => this.set(Number(input.value)));
    plugin.registerDomEvent(input, "dblclick", () => this.reset());
    plugin.registerDomEvent(badge, "click", () => this.reset());
    plugin.registerDomEvent(badge, "keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); this.reset(); }
    });
  }

  set(value, save = true) {
    if (this.disposed || !Number.isFinite(value)) return;
    this.device = clamp(value);
    if (save) this.plugin.saveLocalValue(this.storageKey, this.device);
    this.applyDevice();
    this.render();
  }
  step(delta) { this.set(this.value() + delta); this.announce(); }
  reset() {
    if (this.disposed) return;
    this.device = null;
    this.plugin.saveLocalValue(this.storageKey, null);
    this.applyDevice();
    this.render();
  }
  announce() {
    if (this.item && !this.item.hidden) return;
    const value = this.value();
    new Notice(t("Text width: {px} px ({value})", { px: pixels(value), value }), 2000);
  }

  settingsChanged() { if (this.disposed) return; this.applyDevice(); this.render(); }

  applyDevice() {
    if (this.disposed) return;
    const active = this.active(), value = this.value();
    for (const doc of this.docs) {
      const body = doc.body;
      if (!body?.style) { this.docs.delete(doc); continue; }
      if (active) setWidth(body, value); else clearWidth(body);
    }
  }

  noteValue(file) {
    if (file?.extension !== "md") return null;
    return widthValue(this.app.metadataCache?.getFileCache?.(file)?.frontmatter?.[PROPERTY]);
  }

  queue() {
    if (this.disposed) return;
    if (this.timer !== null) globalThis.clearTimeout(this.timer);
    this.timer = globalThis.setTimeout(() => { this.timer = null; this.refresh(); }, 30);
  }

  refresh() {
    if (this.disposed) return;
    const next = new Map();
    for (const leaf of this.app.workspace.getLeavesOfType?.("markdown") || []) {
      const view = leaf?.view, el = view?.containerEl;
      if (!el?.style) continue;
      const doc = el.ownerDocument;
      if (doc?.body && !this.docs.has(doc)) { this.docs.add(doc); if (this.active()) setWidth(doc.body, this.value()); }
      const value = this.noteValue(view.file);
      if (value !== null) next.set(el, value);
    }
    for (const el of this.views) if (!next.has(el)) clearWidth(el);
    for (const [el, value] of next) setWidth(el, value);
    this.views = new Set(next.keys());
    this.render();
  }

  render() {
    const item = this.item;
    if (!item || this.disposed) return;
    const settings = this.settings, value = this.value(), fallback = settings.textWidthDefault;
    item.hidden = !settings.textWidthSlider;
    item.style.setProperty("--orbit-text-width-slider", `${settings.textWidthSliderLength}px`);
    this.input.value = String(value);
    this.input.style.setProperty("--slider-fill-ratio", String((value - MIN) / (MAX - MIN)));
    const tip = typeof this.formatDefaultTip === "function"
      ? this.formatDefaultTip({ px: pixels(value), value, fallback })
      : t("Text width: {px} px ({value}). Click the number to go back to the default width ({fallback}).", { px: pixels(value), value, fallback });
    this.input.setAttribute("aria-label", tip);
    this.input.setAttribute("aria-valuetext", `${pixels(value)} px`);
    const note = this.noteValue(this.app.workspace.getActiveFile?.());
    const shown = note ?? value, badge = this.badge;
    badge.setText(String(shown));
    badge.dataset.source = note !== null ? "note" : this.device !== null ? "device" : (this.defaultSource || "default");
    const noteTip = typeof this.formatNoteTip === "function"
      ? this.formatNoteTip({ px: pixels(note), value: note, property: PROPERTY, fallback })
      : t("This note sets its own width: {px} px ({value}, {property}). The slider still sets this device's width for other notes; click the number to go back to the default width ({fallback}).", { px: pixels(note), value: note, property: PROPERTY, fallback });
    badge.setAttribute("aria-label", note !== null ? noteTip : tip);
  }

  dispose() {
    this.disposed = true;
    for (const cancel of this.cancels) cancel();
    this.cancels.length = 0;
    if (this.timer !== null) globalThis.clearTimeout(this.timer);
    this.timer = null;
    for (const doc of this.docs) if (doc.body?.style) clearWidth(doc.body);
    for (const el of this.views) clearWidth(el);
    this.docs.clear(); this.views.clear();
    this.item?.remove();
    this.item = null;
  }
}

module.exports = { TextWidth, DEFAULTS, KEYS, MIN, MAX, STEP, BASE_PX, STEP_PX, PROPERTY, STORAGE_KEY, SLIDER_LENGTH, pixels, widthValue, validSettings };
