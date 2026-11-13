"use strict";
// Text width: how wide notes are on this device, a default width, and a per-note override (the `editor-width` property).
// Inspired by Editor Width Slider by MugishoMp (MIT); written anew for the suite.
//
// One scale everywhere: 0–100, width = 700 px + value × 10 px (0 is Obsidian's readable line length, 100 is 1700 px).
// The width sets Obsidian's readable-line-length variables (--file-line-width, --line-width), so it shows only while
// "Readable line length" is on. Each device keeps its own value in Obsidian's local storage (screens differ); the default
// width and the slider's appearance are settings of the record service (data.json). While a device never moved its slider
// and the default width is 0, nothing is set at all, so turning the plugin on changes no layout. A note's own width
// applies to the panes that show it, so split panes with different notes each keep their width.

const { setIcon, Notice } = require("obsidian");
const { t } = require("../../../core/i18n");

const MIN = 0, MAX = 100, STEP = 5, BASE_PX = 700, STEP_PX = 10;
const VARIABLES = Object.freeze(["--file-line-width", "--line-width"]);
// The front matter key of a note's own width (the same key Editor Width Slider reads, so existing notes keep working).
const PROPERTY = "editor-width";
// This device's value in Obsidian's local storage for the vault: never in data.json, so it stays on this device.
const STORAGE_KEY = "orbit-personal-text-width";
const SLIDER_LENGTH = Object.freeze({ min: 60, max: 240 });
// Settings in the record service's data.json.
const DEFAULTS = Object.freeze({ textWidthSlider: true, textWidthDefault: 0, textWidthSliderLength: 100 });
const KEYS = Object.freeze(Object.keys(DEFAULTS));

const pixels = value => BASE_PX + value * STEP_PX;
const clamp = value => Math.min(MAX, Math.max(MIN, Math.round(value)));
// A width value from a stored value or a note property: a number or a numeric string from 0 to 100, rounded; null otherwise.
function widthValue(value) {
  if (typeof value === "string") {
    const text = value.trim();
    if (!/^\d{1,3}(?:\.\d+)?$/.test(text)) return null;
    value = Number(text);
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value < MIN || value > MAX) return null;
  return Math.round(value);
}
// Whether each text width setting is valid.
const VALID = Object.freeze({
  textWidthSlider: value => typeof value === "boolean",
  textWidthDefault: value => Number.isInteger(value) && value >= MIN && value <= MAX,
  textWidthSliderLength: value => Number.isInteger(value) && value >= SLIDER_LENGTH.min && value <= SLIDER_LENGTH.max,
});
// Whether the text width settings in a settings object are all valid.
function validSettings(settings) { return KEYS.every(key => VALID[key](settings?.[key])); }
// The text width settings of a settings object, each its default when it is missing or invalid.
function settingsFrom(settings) { return Object.fromEntries(KEYS.map(key => [key, VALID[key](settings?.[key]) ? settings[key] : DEFAULTS[key]])); }
function setWidth(el, value) { for (const name of VARIABLES) el.style.setProperty(name, `${pixels(value)}px`); }
function clearWidth(el) { for (const name of VARIABLES) el.style.removeProperty?.(name); }

class TextWidth {
  constructor(plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.disposed = false;
    this.started = false;
    this.timer = null;
    this.docs = new Set();   // documents whose body carries this device's width
    this.views = new Set();  // view containers that carry a note's own width
    this.device = widthValue(plugin.localValue(STORAGE_KEY));
    this.item = null;
  }

  get settings() {
    const settings = this.plugin.settings || {};
    return validSettings(settings) ? settings : DEFAULTS;
  }
  // This device's value: its own, else the default width.
  value() { return this.device ?? this.settings.textWidthDefault; }
  // Whether anything is set at all.
  active() { return this.device !== null || this.settings.textWidthDefault !== MIN; }

  // At load: the status-bar item and this device's width, before the first paint of the notes.
  load() {
    const doc = globalThis.document;
    if (doc?.body) this.docs.add(doc);
    this.createItem();
    this.applyDevice();
    this.render();
  }

  // At layout-ready: per-note widths follow the open notes and their properties.
  start() {
    if (this.disposed || this.started) return;
    this.started = true;
    const plugin = this.plugin, workspace = this.app.workspace, queue = () => this.queue();
    for (const name of ["file-open", "active-leaf-change", "layout-change", "window-open"]) plugin.registerEvent(workspace.on(name, queue));
    plugin.registerEvent(workspace.on("window-close", (win) => { if (win?.doc) this.docs.delete(win.doc); }));
    plugin.registerEvent(workspace.on("orbit-language:changed", () => this.render()));
    if (typeof this.app.metadataCache?.on === "function") plugin.registerEvent(this.app.metadataCache.on("changed", queue));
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
    // Sliding applies at once; the value is stored when the slider is released.
    plugin.registerDomEvent(input, "input", () => this.set(Number(input.value), false));
    plugin.registerDomEvent(input, "change", () => this.set(Number(input.value)));
    plugin.registerDomEvent(input, "dblclick", () => this.reset());
    plugin.registerDomEvent(badge, "click", () => this.reset());
    plugin.registerDomEvent(badge, "keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); this.reset(); }
    });
  }

  // Sets this device's value (clamped); `save` keeps it in local storage.
  set(value, save = true) {
    if (this.disposed || !Number.isFinite(value)) return;
    this.device = clamp(value);
    if (save) this.plugin.saveLocalValue(STORAGE_KEY, this.device);
    this.applyDevice();
    this.render();
  }
  step(delta) { this.set(this.value() + delta); this.announce(); }
  // Back to the default width: this device stores no value of its own, so a later change of the default reaches it.
  reset() {
    if (this.disposed) return;
    this.device = null;
    this.plugin.saveLocalValue(STORAGE_KEY, null);
    this.applyDevice();
    this.render();
  }
  // Commands say the new width when the status bar does not show it.
  announce() {
    if (this.item && !this.item.hidden) return;
    const value = this.value();
    new Notice(t("Text width: {px} px ({value})", { px: pixels(value), value }), 2000);
  }

  // The settings changed (in the settings tab, or data.json from another device).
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

  // A note's own width, or null.
  noteValue(file) {
    if (file?.extension !== "md") return null;
    return widthValue(this.app.metadataCache?.getFileCache?.(file)?.frontmatter?.[PROPERTY]);
  }

  queue() {
    if (this.disposed) return;
    if (this.timer !== null) globalThis.clearTimeout(this.timer);
    this.timer = globalThis.setTimeout(() => { this.timer = null; this.refresh(); }, 30);
  }

  // Puts each open note's own width on its pane and takes it off panes whose note has none.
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
    const tip = t("Text width: {px} px ({value}). Click the number to go back to the default width ({fallback}).", { px: pixels(value), value, fallback });
    this.input.setAttribute("aria-label", tip);
    this.input.setAttribute("aria-valuetext", `${pixels(value)} px`);
    const note = this.noteValue(this.app.workspace.getActiveFile?.());
    const shown = note ?? value, badge = this.badge;
    badge.setText(String(shown));
    badge.dataset.source = note !== null ? "note" : this.device !== null ? "device" : "default";
    badge.setAttribute("aria-label", note !== null
      ? t("This note sets its own width: {px} px ({value}, {property}). The slider still sets this device's width for other notes; click the number to go back to the default width ({fallback}).", { px: pixels(note), value: note, property: PROPERTY, fallback })
      : tip);
  }

  dispose() {
    this.disposed = true;
    if (this.timer !== null) globalThis.clearTimeout(this.timer);
    this.timer = null;
    for (const doc of this.docs) if (doc.body?.style) clearWidth(doc.body);
    for (const el of this.views) clearWidth(el);
    this.docs.clear(); this.views.clear();
    this.item?.remove();
    this.item = null;
  }
}

module.exports = { TextWidth, DEFAULTS, KEYS, MIN, MAX, STEP, BASE_PX, STEP_PX, PROPERTY, STORAGE_KEY, SLIDER_LENGTH, pixels, widthValue, validSettings, settingsFrom };
