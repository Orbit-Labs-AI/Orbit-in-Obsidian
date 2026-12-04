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

const pixels = v => BASE_PX + v * STEP_PX;
const clamp = v => Math.min(MAX, Math.max(MIN, Math.round(v)));
const setWidth = (el, v) => { const px = `${pixels(v)}px`; for (const k of VARIABLES) el.style.setProperty(k, px); };
const clearWidth = el => { for (const k of VARIABLES) el.style.removeProperty?.(k); };

function widthValue(v) {
  if (typeof v === "string") {
    const s = v.trim();
    if (!/^\d{1,3}(?:\.\d+)?$/.test(s)) return null;
    v = Number(s);
  }
  return typeof v === "number" && Number.isFinite(v) && v >= MIN && v <= MAX ? Math.round(v) : null;
}

function validSettings(s) {
  const len = s?.textWidthSliderLength, def = s?.textWidthDefault;
  return typeof s?.textWidthSlider === "boolean"
    && Number.isInteger(def) && def >= MIN && def <= MAX
    && Number.isInteger(len) && len >= SLIDER_LENGTH.min && len <= SLIDER_LENGTH.max;
}

class TextWidth {
  constructor(plugin, opts = {}) {
    this.plugin = plugin; this.app = plugin.app;
    this.storageKey = String(opts?.storageKey || STORAGE_KEY);
    this.disposed = false; this.started = false; this.timer = null; this.item = null;
    this.cancels = []; this.docs = new Set(); this.views = new Set();
    this.device = widthValue(plugin.localValue(this.storageKey));
  }
  get settings() { const s = this.plugin.settings || {}; return validSettings(s) ? s : DEFAULTS; }
  value() { return this.device ?? this.settings.textWidthDefault; }
  active() { return this.device !== null || this.settings.textWidthDefault !== MIN; }

  load() {
    if (globalThis.document?.body) this.docs.add(globalThis.document);
    this.createItem(); this.applyDevice(); this.render();
  }

  trackSched(fn, winOf) {
    const sched = frameBatched(fn, winOf);
    this.cancels.push(() => sched.cancel());
    this.plugin.register?.(() => sched.cancel());
    return sched;
  }

  start() {
    if (this.disposed || this.started) return;
    this.started = true;
    const p = this.plugin, ws = this.app.workspace, queue = () => this.queue();
    for (const ev of ["file-open", "active-leaf-change", "layout-change", "window-open"]) p.registerEvent(ws.on(ev, queue));
    p.registerEvent(ws.on("window-close", w => { if (w?.doc) this.docs.delete(w.doc); }));
    p.registerEvent(ws.on("orbit-language:changed", () => this.render()));
    const sched = this.trackSched(queue, () => globalThis);
    if (typeof this.app.metadataCache?.on === "function") {
      p.registerEvent(this.app.metadataCache.on("changed", file => {
        if (!file) { sched(); return; }
        let open = ws.getActiveFile?.()?.path === file.path;
        if (!open) ws.iterateAllLeaves?.(l => { if (l?.view?.file?.path === file.path) open = true; });
        if (open) sched();
      }));
    }
    this.refresh();
  }

  createItem() {
    const p = this.plugin, item = this.item = p.addStatusBarItem();
    item.addClass("orbit-text-width");
    setIcon(item.createSpan({ cls: "orbit-text-width-icon", attr: { "aria-hidden": "true" } }), "move-horizontal");
    const input = this.input = item.createEl("input", { cls: "orbit-text-width-slider slider", attr: { type: "range", min: String(MIN), max: String(MAX), step: "1", "data-tooltip-position": "top" } });
    input.type = "range";
    const badge = this.badge = item.createSpan({ cls: "orbit-text-width-value", attr: { role: "button", tabindex: "0", "data-tooltip-position": "top" } });
    const sched = this.trackSched(() => this.set(Number(input.value), false), () => input.ownerDocument?.defaultView || globalThis);
    p.registerDomEvent(input, "input", () => sched());
    p.registerDomEvent(input, "change", () => this.set(Number(input.value)));
    p.registerDomEvent(input, "dblclick", () => this.reset());
    p.registerDomEvent(badge, "click", () => this.reset());
    p.registerDomEvent(badge, "keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); this.reset(); } });
  }

  set(v, save = true) {
    if (this.disposed || !Number.isFinite(v)) return;
    this.device = clamp(v);
    if (save) this.plugin.saveLocalValue(this.storageKey, this.device);
    this.settingsChanged();
  }
  step(d) { this.set(this.value() + d); this.announce(); }
  reset() {
    if (this.disposed) return;
    this.device = null; this.plugin.saveLocalValue(this.storageKey, null);
    this.settingsChanged();
  }
  announce() {
    if (this.item && !this.item.hidden) return;
    const v = this.value();
    new Notice(t("Text width: {px} px ({value})", { px: pixels(v), value: v }), 2000);
  }
  settingsChanged() { if (!this.disposed) { this.applyDevice(); this.render(); } }

  applyDevice() {
    if (this.disposed) return;
    const on = this.active(), v = this.value();
    for (const doc of this.docs) {
      if (!doc.body?.style) { this.docs.delete(doc); continue; }
      if (on) setWidth(doc.body, v); else clearWidth(doc.body);
    }
  }

  noteValue(file) {
    return file?.extension === "md" ? widthValue(this.app.metadataCache?.getFileCache?.(file)?.frontmatter?.[PROPERTY]) : null;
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
      const v = this.noteValue(view.file);
      if (v !== null) next.set(el, v);
    }
    for (const el of this.views) if (!next.has(el)) clearWidth(el);
    for (const [el, v] of next) setWidth(el, v);
    this.views = new Set(next.keys());
    this.render();
  }

  render() {
    const item = this.item;
    if (!item || this.disposed) return;
    const s = this.settings, v = this.value(), fallback = s.textWidthDefault;
    item.hidden = !s.textWidthSlider;
    item.style.setProperty("--orbit-text-width-slider", `${s.textWidthSliderLength}px`);
    this.input.value = String(v);
    this.input.style.setProperty("--slider-fill-ratio", String((v - MIN) / (MAX - MIN)));
    const tip = typeof this.formatDefaultTip === "function"
      ? this.formatDefaultTip({ px: pixels(v), value: v, fallback })
      : t("Text width: {px} px ({value}). Click the number to go back to the default width ({fallback}).", { px: pixels(v), value: v, fallback });
    this.input.setAttribute("aria-label", tip);
    this.input.setAttribute("aria-valuetext", `${pixels(v)} px`);
    const note = this.noteValue(this.app.workspace.getActiveFile?.()), badge = this.badge;
    badge.setText(String(note ?? v));
    badge.dataset.source = note !== null ? "note" : this.device !== null ? "device" : (this.defaultSource || "default");
    badge.setAttribute("aria-label", note !== null
      ? (typeof this.formatNoteTip === "function"
        ? this.formatNoteTip({ px: pixels(note), value: note, property: PROPERTY, fallback })
        : t(
          "This note sets its own width: {px} px ({value}, {property}). The slider still sets this device's width for other notes; click the number to go back to the default width ({fallback}).",
          { px: pixels(note), value: note, property: PROPERTY, fallback },
        ))
      : tip);
  }

  dispose() {
    this.disposed = true;
    for (const c of this.cancels) c();
    this.cancels.length = 0;
    if (this.timer !== null) globalThis.clearTimeout(this.timer);
    this.timer = null;
    for (const doc of this.docs) if (doc.body?.style) clearWidth(doc.body);
    for (const el of this.views) clearWidth(el);
    this.docs.clear(); this.views.clear();
    this.item?.remove(); this.item = null;
  }
}

module.exports = { TextWidth, DEFAULTS, KEYS, MIN, MAX, STEP, PROPERTY, STORAGE_KEY, SLIDER_LENGTH, pixels, validSettings };
