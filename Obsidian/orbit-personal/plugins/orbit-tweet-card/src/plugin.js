"use strict";
const { Plugin, MarkdownView, Notice } = require("obsidian");
const { Decoration, ViewPlugin, WidgetType } = require("@codemirror/view");
const { RangeSetBuilder, StateEffect } = require("@codemirror/state");
const { requestRefusal } = require("../../../../orbit-core/runtime/request-errors");
const { formatPastedUrl, parseCardLine, splitLabelWidth, switchLineMode, resizeCardLine, clampWidth } = require("./links");
const { CardStore, isOffline, setOffline } = require("./store");
const { copyOf, renderCard } = require("./render");
const refreshEffect = StateEffect.define();
class CardWidget extends WidgetType {
  constructor(plugin, parsed) { super(); this.plugin = plugin; this.parsed = parsed; this.epoch = plugin.epoch; }
  eq(o) { return o.parsed.url === this.parsed.url && o.parsed.width === this.parsed.width && o.epoch === this.epoch; }
  toDOM(view) {
    const h = (view.dom?.ownerDocument || globalThis.document).createElement("div");
    h.className = "orbit-card-host orbit-card-host--editor";
    this.plugin.mount(h, this.parsed.url, this.parsed.width, w => this.plugin.commitResize(view, h, w));
    return h;
    }
}
function buildDecorations(plugin, view) {
  const b = new RangeSetBuilder(), { state } = view;
  for (const { from, to } of view.visibleRanges) for (let pos = from; pos <= to;) {
    const line = state.doc.lineAt(pos); pos = line.to + 1;
    const p = parseCardLine(line.text); if (!p || !p.isCard) continue;
    if (!state.selection.ranges.some(r => r.from <= line.to && r.to >= line.from)) b.add(line.from + p.start, line.from + p.end, Decoration.replace({}));
    b.add(line.to, line.to, Decoration.widget({ widget: new CardWidget(plugin, p), side: 1 }));
  }
  return b.finish();
}
const liveExtension = plugin => ViewPlugin.fromClass(class {
  constructor(v) { this.decorations = buildDecorations(plugin, v); }
  update(u) { if (u.docChanged || u.viewportChanged || u.selectionSet
    || u.transactions.some(tr => tr.effects.some(e => e.is(refreshEffect)))) this.decorations = buildDecorations(plugin, u.view);
  }
}, { decorations: v => v.decorations });
class OrbitCardsPlugin extends Plugin {
  async onload() {
    this.unloaded = false; this.epoch = 0;
    const dir = this.manifest?.dir || ".obsidian/plugins/orbit-tweet-card";
    this.store = new CardStore({ adapter: this.app?.vault?.adapter, cachePath: `${dir}/cache.json` });
    await this.store.loadFromDisk(); if (this.unloaded) return;
    this.api = Object.freeze({ version: 1, request: req => this.handleRequest(req), offline: () => isOffline(this.app) });
    this.registerEditorExtension(liveExtension(this));
    this.registerMarkdownPostProcessor(el => this.renderReading(el));
    this.registerEvent(this.app.workspace.on("editor-paste", (evt, ed) => this.onPaste(evt, ed)));
    this.registerEvent(this.app.workspace.on("editor-menu", (menu,
      ed) => { const c = ed?.getCursor?.(); if (c && parseCardLine(ed.getLine(c.line))) menu.addItem(i => i.setTitle(copyOf(this.lang()).switchCard).onClick(() => this.switchAtCursor(ed))); }));
    for (const e of ["orbit-language:changed", "orbit-personal:loaded"]) this.registerEvent(this.app.workspace.on(e, () => { if (!this.unloaded) this.refreshAll(false); }));
    const c = copyOf(this.lang());
    this.addCommand({ id: "switch-card-link", name: c.switchCard, editorCallback: ed => this.switchAtCursor(ed) });
    this.addCommand({ id: "refresh-cards", name: c.refresh, callback: () => this.refreshAll(true) });
    this.addCommand({ id: "toggle-offline", name: c.toggleOffline, callback: () => { const on = setOffline(this.app,
      !isOffline(this.app)); new Notice(`${c.toggleOffline}: ${on ? "ON" : "OFF"}`); this.refreshAll(false); } });
  }
  onunload() {
    this.unloaded = true;
    for (const io of this.ios || []) { try { io.disconnect(); } catch {} }
    this.ios?.clear?.();
    void this.store?.saveToDisk();
  }
  lang() { return /^en/i.test(String(this.app?.plugins?.plugins?.["orbit-personal"]?.settings?.language || "")) ? "en" : "zh"; }
  projectsApi() { return this.app?.plugins?.plugins?.["orbit-projects"]?.api || null; }
  onPaste(evt, editor) {
    const text = evt?.clipboardData?.getData?.("text/plain") || "", cur = editor?.getCursor?.();
    if (!cur || !text.trim()) return;
    const formatted = formatPastedUrl(text, { emptyLine: editor.getLine(cur.line).trim() === "" && !editor.getSelection?.() });
    if (!formatted) return;
    evt.preventDefault?.(); editor.replaceSelection(formatted);
  }
  switchAtCursor(editor) {
    const cur = editor?.getCursor?.(), next = cur ? switchLineMode(editor.getLine(cur.line)) : null;
    if (!next) return false;
    editor.setLine(cur.line, next.line);
    return true;
    }
  commitResize(view, host, width) {
    try {
      const line = view.state.doc.lineAt(view.posAtDOM(host)), next = resizeCardLine(line.text, width);
      if (next) view.dispatch({ changes: { from: line.from, to: line.to, insert: next.line } });
    } catch {
  } }
  mount(host, url, width, onResize) {
    const lang = this.lang(), offline = isOffline(this.app), hit = this.store.peek(url);
    renderCard(host, hit, { url, width, lang, onResize, onRetry: () => this.loadInto(host, url, width, onResize, true) });
    if (hit && (hit.state !== "ok" || !hit.stale || offline)) return;
    const run = () => { if (!this.unloaded) void this.loadInto(host, url, width, onResize, false); };
    const IO = host.ownerDocument?.defaultView?.IntersectionObserver || globalThis.IntersectionObserver;
    if (typeof IO === "function") {
      this.ios ||= new Set();
      const io = new IO(es => {
        if (es.some(e => e.isIntersecting)) {
          io.disconnect();
          this.ios.delete(io);
          run();
        }
      });
      this.ios.add(io);
      io.observe(host);
    } else run();
  }
  async loadInto(host, url, width, onResize, force) {
    const res = await this.store.resolve(url, null, { offline: isOffline(this.app), force, projectsApi: this.projectsApi() });
    if (!this.unloaded) renderCard(host, res, { url, width, lang: this.lang(), onResize, onRetry: () => this.loadInto(host, url, width, onResize, true) });
  }
  renderReading(el) {
    for (const a of el.querySelectorAll?.("a.external-link") || []) {
      if ((a.getAttribute("title") || "").toLowerCase() !== "card") continue;
      const host = (a.ownerDocument || globalThis.document).createElement("div"); host.className = "orbit-card-host";
      a.replaceWith(host); this.mount(host, a.getAttribute("href") || "", splitLabelWidth(a.textContent || "").width, null);
    }
  }
  refreshAll(refetch) {
    if (refetch) {
      const v = this.app.workspace?.getActiveViewOfType?.(MarkdownView), u = [...String(v?.getViewData?.()
        || "").matchAll(/https?:\/\/[^\s<>()"]+/gi)].map(m => m[0]); if (u.length) void this.store.forget(u); }
    this.epoch++;
    this.app.workspace?.iterateAllLeaves?.(l => { l.view?.editor?.cm?.dispatch?.({ effects: refreshEffect.of(null) }); l.view?.previewMode?.rerender?.(true); });
  }
  async mutateNote(path, { line, url }, fn) {
    const file = this.app?.vault?.getAbstractFileByPath?.(String(path || ""));
    if (!file) throw requestRefusal(`Note not found: ${path}`, "NOT_FOUND");
    let out = null;
    await this.app.vault.process(file, raw => {
      const lines = raw.split("\n"), idx = Number.isInteger(line) && line >= 1 && line <= lines.length
        ? line - 1 : lines.findIndex(l => { const p = parseCardLine(l); return p && (!url || p.url === url); });
      const res = idx >= 0 ? fn(lines[idx]) : null; if (!res) return raw;
      lines[idx] = res.line; out = { ...res, line: idx + 1, path: file.path }; return lines.join("\n");
    });
    if (!out) throw requestRefusal("No matching card link found.", "NOT_FOUND");
    return out;
  }
  async handleRequest(req) {
    const op = String(req?.operation || ""), args = req?.args || req || {};
    if (op === "cards.switch") return this.mutateNote(args.path, args, l => switchLineMode(l, args.mode || null));
    if (op === "cards.resize") {
      if (!Number.isFinite(Number(args.width))) throw requestRefusal("cards.resize requires numeric width.", "INVALID_ARGUMENT");
      return this.mutateNote(args.path, args, l => resizeCardLine(l, clampWidth(args.width)));
      }
    if (op === "cards.refresh") {
      if (args.url) await this.store.forget([String(args.url)]);
      else if (args.path) {
        const f = this.app?.vault?.getAbstractFileByPath?.(String(args.path));
        if (!f) throw requestRefusal(`Note not found: ${args.path}`, "NOT_FOUND");
        await this.store.forget([...(await this.app.vault.cachedRead(f)).matchAll(/https?:\/\/[^\s<>()"]+/gi)].map(m => m[0])); }
      else this.refreshAll(true);
      return { ok: true, refreshed: true };
    }
    throw requestRefusal(`Unknown operation: ${op}`, "UNKNOWN_OPERATION");
  }
}
module.exports = OrbitCardsPlugin;
