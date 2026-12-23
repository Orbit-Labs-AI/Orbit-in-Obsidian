"use strict";
const obsidian = require("obsidian");
const { liveMarkdown } = require("../markdown/safe-markdown");
const ensureKitStyles = (doc, layer) => require("./kit-styles-runtime").ensureKitStyles(doc, layer);
const { listenBook, docOf } = require("./ui-kit");
const { composingKey } = require("./composition");

const PREVIEW_DELAY = 150;
const editorClasses = new WeakMap();
const SUBMIT_SHORTCUT = (() => { try { return obsidian.Platform?.isMacOS ? "⌘ ↵" : "Ctrl ↵"; } catch { return "Ctrl ↵"; } })();
const pathOf = s => { try { return (typeof s === "function" ? s() : s) || ""; } catch { return ""; } };
const FOCUSABLE = "a[href], button:not([disabled]), input:not([disabled]):not([type='hidden']), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1']), [contenteditable='true']";
const LIVE_FACET_KEY = Symbol.for("orbit.liveEditorFacet");

function markdownEditorClass(app) {
  if (!app || typeof app !== "object") return null;
  const cached = editorClasses.get(app);
  if (cached) return cached;
  let found = null, probe = null;
  try {
    const create = app.embedRegistry?.embedByExtension?.md, doc = app.workspace?.containerEl?.ownerDocument || globalThis.document;
    if (typeof create === "function" && typeof doc?.createElement === "function") {
      probe = create({ app, containerEl: doc.createElement("div"), state: {} }, null, "");
      probe.load?.(); probe.editable = true; probe.showEditor?.();
      const mode = probe.editMode, cand = mode && Object.getPrototypeOf(Object.getPrototypeOf(mode))?.constructor;
      if (typeof cand === "function" && ["set", "buildLocalExtensions", "destroy"].every(m => typeof cand.prototype?.[m] === "function")) found = cand;
    }
  } catch { found = null; }
  try { probe?.unload?.(); } catch {}
  if (found) editorClasses.set(app, found);
  return found;
}

function keyScope(app, el) {
  const Scope = obsidian.Scope, km = app?.keymap;
  if (typeof Scope !== "function" || typeof km?.pushScope !== "function") return () => {};
  let scope, pushed = false;
  try { scope = new Scope(app.scope); scope.register(["Mod"], "Enter", () => true); scope.register([], "Escape", () => true); } catch { return () => {}; }
  const pop = () => { if (!pushed) return; pushed = false; try { km.popScope(scope); } catch {} };
  const book = listenBook(), win = docOf(el)?.defaultView;
  book.add(el, "focusin", () => { if (pushed) return; try { km.pushScope(scope); pushed = true; } catch {} });
  book.add(el, "focusout", e => { if (!e.relatedTarget || !el.contains(e.relatedTarget)) pop(); });
  if (win) { book.add(win, "pagehide", pop); book.add(win, "unload", pop); }
  return () => { pop(); book.clear(); };
}

function getLiveEditorFacet() {
  if (globalThis[LIVE_FACET_KEY]) return globalThis[LIVE_FACET_KEY];
  try {
    const cm = require("@codemirror/state");
    if (typeof cm?.Facet?.define === "function") return (globalThis[LIVE_FACET_KEY] = cm.Facet.define({ combine: v => v.some(Boolean) }));
  } catch {}
  return null;
}

function container(parent, opts, kind) {
  ensureKitStyles(parent, "base");
  const el = parent.ownerDocument.createElement("div");
  el.className = `orbit-live-editor ${kind} ${opts.className || ""}`.trim();
  if (opts.maxHeight) el.style.setProperty("--orbit-live-editor-max", opts.maxHeight);
  if (opts.minHeight) el.style.setProperty("--orbit-live-editor-min", opts.minHeight);
  parent.appendChild(el);
  return el;
}

function moveFocus(from, back) {
  const doc = from?.ownerDocument;
  if (!doc) return false;
  const scope = from.closest(".modal, .orbit-ui-overlay, .popover, .workspace-leaf-content") || doc.body;
  const all = [...scope.querySelectorAll(FOCUSABLE)].filter(n => n === from || (n.getClientRects().length > 0 && !n.closest("[inert]") && !from.contains(n)));
  const at = all.indexOf(from), next = all[at + (back ? -1 : 1)];
  if (at < 0 || !next) return false;
  next.focus();
  return true;
}

function nativeEditor(app, parent, opts, Base, comp) {
  const { keymap, placeholder } = require("@codemirror/view"), { Prec } = require("@codemirror/state");
  const el = container(parent, opts, "is-native"), book = listenBook();
  let silent = false, finished = false, editor = null, dropScope = () => {}, savedEditor = null, escUsed = false;
  const noop = () => {};
  const host = {
    app, orbitLiveEditor: true, file: null,
    getMode: () => "source", getHoverSource: () => "editor",
    onMarkdownScroll: noop, syncScroll: noop, onMarkdownFold: noop, applyScope: noop,
    get path() { return pathOf(opts.sourcePath); },
  };
  const claim = () => {
    try {
      if (finished || !app.workspace || app.workspace.activeEditor === host) return;
      if (app.workspace.activeEditor && !app.workspace.activeEditor.orbitLiveEditor) savedEditor = app.workspace.activeEditor;
      app.workspace.activeEditor = host;
    } catch {}
  };
  const release = () => {
    try {
      if (app.workspace?.activeEditor === host) app.workspace.activeEditor = savedEditor && savedEditor._loaded !== false ? savedEditor : null;
      savedEditor = null;
    } catch {}
  };
  const finish = () => {
    if (finished) return;
    finished = true; book.clear(); dropScope(); release();
    try { editor?.destroy(); } catch {}
    el.remove();
  };
  book.add(el, "keydown", e => { if (e.key === "Escape") escUsed = e.defaultPrevented; }, true);
  const key = (cb, esc = false) => view => {
    if (!cb || view?.composing) return false;
    if (esc) { const u = escUsed; escUsed = false; if (u) return false; }
    cb();
    return true;
  };
  class OrbitLiveEditor extends Base {
    onUpdate(update, changed) {
      super.onUpdate(update, changed);
      if (update?.docChanged && this.cm?.hasFocus) claim();
      if (changed && !silent) opts.onChange?.(this.cm.state.doc.toString());
    }
    buildLocalExtensions() {
      const ext = super.buildLocalExtensions(), facet = getLiveEditorFacet();
      if (facet) ext.push(facet.of(true));
      if (opts.placeholder && placeholder) ext.push(placeholder(opts.placeholder));
      ext.push(Prec.highest(keymap.of([
        { key: "Mod-Enter", run: key(opts.onSubmit), preventDefault: true, stopPropagation: true },
        { key: "Escape", run: key(opts.onEscape, true), preventDefault: true, stopPropagation: true },
        { key: "Tab", run: v => moveFocus(v.contentDOM, false), preventDefault: true },
        { key: "Shift-Tab", run: v => moveFocus(v.contentDOM, true), preventDefault: true },
      ])));
      return ext;
    }
    onunload() { super.onunload(); finish(); }
  }
  try {
    editor = new OrbitLiveEditor(app, el, host);
    host.editMode = editor; host.editor = editor.editor;
    try { editor.sourceMode = false; } catch {}
    comp.addChild(editor);
    silent = true; try { editor.set(opts.value || "", true); } finally { silent = false; }
    dropScope = keyScope(app, el);
    book.add(el, "focusin", claim);
    book.add(el, "focusout", e => { if (!e.relatedTarget || !el.contains(e.relatedTarget)) release(); });
  } catch (err) {
    try { if (editor) comp.removeChild(editor); } catch {}
    finish(); throw err;
  }
  return {
    el, native: true, input: editor.cm?.contentDOM || el, preview: null, release,
    focus() { try { editor.focus(); } catch { editor.cm?.focus?.(); } },
    getValue: () => editor.cm.state.doc.toString(),
    setValue(text) { silent = true; try { editor.set(String(text ?? "")); } finally { silent = false; } },
    refreshPreview() {},
    layout() { try { editor.cm?.requestMeasure?.(); } catch {} },
    hasFocus: () => Boolean(editor.cm?.hasFocus),
    get composing() { return Boolean(editor.cm?.composing); },
    destroy() { if (finished) return; try { comp.removeChild(editor); } catch {} finish(); },
  };
}

function fallbackEditor(app, parent, opts, comp) {
  const doc = parent.ownerDocument, el = container(parent, opts, "is-fallback"), book = listenBook();
  const input = doc.createElement("textarea");
  input.className = `orbit-live-editor-input ${opts.inputClass || ""}`.trim();
  input.rows = opts.rows || 3; input.value = opts.value || ""; input.placeholder = opts.placeholder || "";
  el.appendChild(input);
  const preview = doc.createElement("div");
  preview.className = `orbit-live-editor-preview markdown-rendered ${opts.previewClass || ""}`.trim();
  el.appendChild(preview);
  const renderer = liveMarkdown(app, comp, preview, opts.sourcePath ?? "", { ensureStyles: ensureKitStyles }), dropScope = keyScope(app, el);
  let timer = null, lastInput = 0, composing = false, shown = false, finished = false;
  const grow = () => { try { input.style.height = "auto"; const h = input.scrollHeight; if (Number.isFinite(h) && h > 0) input.style.height = `${h + 2}px`; } catch {} };
  function render() {
    if (finished) return;
    clearTimeout(timer); timer = null;
    const text = input.value, vis = Boolean(text.trim());
    preview.hidden = !vis;
    if (!vis && !shown) return;
    shown = vis; void renderer.update(vis ? text : "");
  }
  function schedule() {
    const now = Date.now();
    if (!timer && now - lastInput >= PREVIEW_DELAY) { lastInput = now; render(); return; }
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; lastInput = Date.now(); render(); }, PREVIEW_DELAY);
  }
  book.add(input, "input", () => { grow(); opts.onChange?.(input.value); schedule(); });
  book.add(input, "compositionstart", () => { composing = true; });
  book.add(input, "compositionend", () => { composing = false; });
  book.add(input, "keydown", e => {
    if (composing || composingKey(e)) return;
    const sub = e.key === "Enter" && (e.metaKey || e.ctrlKey) && opts.onSubmit;
    const esc = e.key === "Escape" && opts.onEscape && !e.defaultPrevented;
    if (!sub && !esc) return;
    e.preventDefault(); e.stopPropagation?.();
    (sub ? opts.onSubmit : opts.onEscape)();
  });
  preview.hidden = true; grow();
  if (input.value.trim()) render();
  return {
    el, native: false, input, preview,
    focus(fOpts = { preventScroll: true }) { input.focus(fOpts); },
    getValue: () => input.value,
    setValue(text) { input.value = String(text ?? ""); grow(); render(); },
    refreshPreview: render, layout: grow,
    hasFocus: () => doc.activeElement === input,
    get composing() { return composing; },
    destroy() { if (finished) return; finished = true; clearTimeout(timer); book.clear(); renderer.dispose(); dropScope(); el.remove(); },
  };
}

function createLiveEditor(app, parent, opts = {}) {
  const comp = opts.component || opts.host || opts.owner;
  if (!comp || typeof comp.addChild !== "function") throw new Error("Missing component context for live editor.");
  const Base = opts.native === false ? null : markdownEditorClass(app);
  let editor = null;
  if (Base) { try { editor = nativeEditor(app, parent, opts, Base, comp); } catch { editor = null; } }
  editor ||= fallbackEditor(app, parent, opts, comp);
  let disabled = false;
  Object.defineProperty(editor, "disabled", {
    configurable: true,
    get: () => disabled,
    set: next => {
      disabled = Boolean(next); editor.el.classList.toggle("is-disabled", disabled); editor.el.inert = disabled;
      if (disabled) editor.release?.();
      if (!editor.native) editor.input.disabled = disabled;
    },
  });
  comp.register?.(() => editor.destroy());
  if (opts.autofocus) {
    const cancel = require("../runtime/frame").nextFrame(parent.ownerDocument.defaultView || globalThis, () => { if (editor.el.isConnected && !disabled) editor.focus(); });
    comp.register?.(cancel);
  }
  return editor;
}

module.exports = { createLiveEditor, getLiveEditorFacet, SUBMIT_SHORTCUT };
