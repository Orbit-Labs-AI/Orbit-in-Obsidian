"use strict";
const obsidian = require("obsidian");
const { liveMarkdown } = require("../markdown/safe-markdown");
const { ensureKitStyles } = require("./kit-styles");

const PREVIEW_DELAY = 150;
const editorClasses = new WeakMap();
const platform = () => { try { return obsidian.Platform || {}; } catch { return {}; } };
const SUBMIT_SHORTCUT = platform().isMacOS ? "⌘ ↵" : "Ctrl ↵";
const pathOf = sourcePath => { try { return (typeof sourcePath === "function" ? sourcePath() : sourcePath) || ""; } catch { return ""; } };

function markdownEditorClass(app) {
  if (!app || typeof app !== "object") return null;
  if (editorClasses.has(app)) return editorClasses.get(app);
  let found = null, probe = null;
  try {
    const create = app.embedRegistry?.embedByExtension?.md, doc = app.workspace?.containerEl?.ownerDocument || globalThis.document;
    if (typeof create === "function" && typeof doc?.createElement === "function") {
      probe = create({ app, containerEl: doc.createElement("div"), state: {} }, null, "");
      probe.load?.(); probe.editable = true; probe.showEditor?.();
      const mode = probe.editMode, base = mode && Object.getPrototypeOf(Object.getPrototypeOf(mode));
      const candidate = base?.constructor;
      if (typeof candidate === "function" && ["set", "buildLocalExtensions", "destroy"].every(name => typeof candidate.prototype?.[name] === "function")) found = candidate;
    }
  } catch { found = null; }
  try { probe?.unload?.(); } catch {}
  editorClasses.set(app, found);
  return found;
}

function keyScope(app, el) {
  const Scope = obsidian.Scope, keymap = app?.keymap;
  if (typeof Scope !== "function" || typeof keymap?.pushScope !== "function") return () => {};
  let scope, pushed = false;
  try { scope = new Scope(app.scope); scope.register(["Mod"], "Enter", () => true); scope.register([], "Escape", () => true); }
  catch { return () => {}; }
  const pop = () => { if (!pushed) return; pushed = false; try { keymap.popScope(scope); } catch {} };
  el.addEventListener("focusin", () => { if (pushed) return; try { keymap.pushScope(scope); pushed = true; } catch {} });
  el.addEventListener("focusout", event => { if (!event.relatedTarget || !el.contains(event.relatedTarget)) pop(); });
  return pop;
}

const LIVE_FACET_KEY = Symbol.for("orbit.liveEditorFacet");
function getLiveEditorFacet() {
  if (globalThis[LIVE_FACET_KEY]) return globalThis[LIVE_FACET_KEY];
  try {
    const cm = require("@codemirror/state");
    if (typeof cm?.Facet?.define === "function") {
      globalThis[LIVE_FACET_KEY] = cm.Facet.define({ combine: values => values.some(Boolean) });
      return globalThis[LIVE_FACET_KEY];
    }
  } catch {}
  return null;
}

function container(parent, options, kind) {
  ensureKitStyles(parent, "base");
  const el = parent.ownerDocument.createElement("div");
  el.className = `orbit-live-editor ${kind} ${options.className || ""}`.trim();
  if (options.maxHeight) el.style.setProperty("--orbit-live-editor-max", options.maxHeight);
  if (options.minHeight) el.style.setProperty("--orbit-live-editor-min", options.minHeight);
  parent.appendChild(el); return el;
}
const FOCUSABLE = "a[href], button:not([disabled]), input:not([disabled]):not([type='hidden']), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1']), [contenteditable='true']";
function moveFocus(from, backwards) {
  const doc = from?.ownerDocument;
  if (!doc) return false;
  const scope = from.closest(".modal, .orbit-ui-overlay, .popover, .workspace-leaf-content") || doc.body;
  const all = [...scope.querySelectorAll(FOCUSABLE)].filter(node => node === from || (node.getClientRects().length > 0 && !node.closest("[inert]") && !from.contains(node)));
  const at = all.indexOf(from);
  const next = all[at + (backwards ? -1 : 1)];
  if (at < 0 || !next) return false;
  next.focus();
  return true;
}
function watchEscape(el) {
  let used = false;
  el.addEventListener("keydown", event => { if (event.key === "Escape") used = event.defaultPrevented; }, true);
  return () => { const value = used; used = false; return value; };
}

function nativeEditor(app, parent, options, Base, comp) {
  const { keymap, placeholder } = require("@codemirror/view");
  const { Prec } = require("@codemirror/state");
  const el = container(parent, options, "is-native");
  let silent = false, finished = false, editor = null, popScope = () => {}, savedEditor = null;
  const editorHost = { app, orbitLiveEditor: true, file: null, getMode: () => "source", onMarkdownScroll() {}, syncScroll() {}, onMarkdownFold() {}, applyScope() {}, getHoverSource: () => "editor", get path() { return pathOf(options.sourcePath); } };
  const claim = () => {
    try {
      if (finished || !app.workspace || app.workspace.activeEditor === editorHost) return;
      if (app.workspace.activeEditor && !app.workspace.activeEditor.orbitLiveEditor) savedEditor = app.workspace.activeEditor;
      app.workspace.activeEditor = editorHost;
    } catch {}
  };
  const release = () => {
    try {
      if (app.workspace?.activeEditor === editorHost) {
        const restore = savedEditor && savedEditor._loaded !== false ? savedEditor : null;
        app.workspace.activeEditor = restore;
      }
      savedEditor = null;
    } catch {}
  };
  const finish = () => {
    if (finished) return; finished = true; popScope();
    release();
    try { editor?.destroy(); } catch {}
    el.remove();
  };
  const escapeUsed = watchEscape(el);
  const key = (callback, escape = false) => view => { if (!callback || view?.composing || (escape && escapeUsed())) return false; callback(); return true; };
  class OrbitLiveEditor extends Base {
    onUpdate(update, changed) {
      super.onUpdate(update, changed);
      if (update?.docChanged && this.cm?.hasFocus) claim();
      if (changed && !silent) options.onChange?.(this.cm.state.doc.toString());
    }
    buildLocalExtensions() {
      const extensions = super.buildLocalExtensions();
      const facet = getLiveEditorFacet();
      if (facet) extensions.push(facet.of(true));
      if (options.placeholder && placeholder) extensions.push(placeholder(options.placeholder));
      extensions.push(Prec.highest(keymap.of([
        { key: "Mod-Enter", run: key(options.onSubmit), preventDefault: true, stopPropagation: true },
        { key: "Escape", run: key(options.onEscape, true), preventDefault: true, stopPropagation: true },
        { key: "Tab", run: view => moveFocus(view.contentDOM, false), preventDefault: true },
        { key: "Shift-Tab", run: view => moveFocus(view.contentDOM, true), preventDefault: true },
      ])));
      return extensions;
    }
    onunload() { super.onunload(); finish(); }
  }
  try {
    editor = new OrbitLiveEditor(app, el, editorHost);
    editorHost.editMode = editor; editorHost.editor = editor.editor;
    try { editor.sourceMode = false; } catch {}
    comp.addChild(editor);
    silent = true; try { editor.set(options.value || "", true); } finally { silent = false; }
    popScope = keyScope(app, el);
    el.addEventListener("focusin", claim);
    el.addEventListener("focusout", event => {
      if (event.relatedTarget && el.contains(event.relatedTarget)) return;
      release();
    });
  } catch (error) {
    try { if (editor) comp.removeChild(editor); } catch {}
    finish(); throw error;
  }
  const api = {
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
  return api;
}

function fallbackEditor(app, parent, options, comp) {
  const doc = parent.ownerDocument, el = container(parent, options, "is-fallback");
  const input = doc.createElement("textarea");
  input.className = `orbit-live-editor-input ${options.inputClass || ""}`.trim();
  input.rows = options.rows || 3; input.value = options.value || ""; input.placeholder = options.placeholder || "";
  el.appendChild(input);
  const preview = doc.createElement("div");
  preview.className = `orbit-live-editor-preview markdown-rendered ${options.previewClass || ""}`.trim();
  el.appendChild(preview);
  const renderer = liveMarkdown(app, comp, preview, options.sourcePath ?? "");
  let timer = null, lastInput = 0, composing = false, shown = false, finished = false;
  const popScope = keyScope(app, el);
  const grow = () => {
    try { input.style.height = "auto"; const height = input.scrollHeight; if (Number.isFinite(height) && height > 0) input.style.height = `${height + 2}px`; }
    catch {}
  };
  function render() {
    if (finished) return;
    clearTimeout(timer); timer = null;
    const text = input.value, visible = Boolean(text.trim());
    preview.hidden = !visible;
    if (!visible && !shown) return;
    shown = visible; void renderer.update(visible ? text : "");
  }
  function schedule() {
    const now = Date.now();
    if (!timer && now - lastInput >= PREVIEW_DELAY) { lastInput = now; render(); return; }
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; lastInput = Date.now(); render(); }, PREVIEW_DELAY);
  }
  input.addEventListener("input", () => { grow(); options.onChange?.(input.value); schedule(); });
  input.addEventListener("compositionstart", () => { composing = true; });
  input.addEventListener("compositionend", () => { composing = false; });
  input.addEventListener("keydown", event => {
    if (composing || event.isComposing || event.keyCode === 229) return;
    const submit = event.key === "Enter" && (event.metaKey || event.ctrlKey) && options.onSubmit;
    const escape = event.key === "Escape" && options.onEscape && !event.defaultPrevented;
    if (!submit && !escape) return;
    event.preventDefault(); event.stopPropagation?.();
    (submit ? options.onSubmit : options.onEscape)();
  });
  preview.hidden = true; grow();
  if (input.value.trim()) render();
  return {
    el, native: false, input, preview,
    focus(focusOptions = { preventScroll: true }) { input.focus(focusOptions); },
    getValue: () => input.value,
    setValue(text) { input.value = String(text ?? ""); grow(); render(); },
    refreshPreview: render,
    layout: grow,
    hasFocus: () => doc.activeElement === input,
    get composing() { return composing; },
    destroy() { if (finished) return; finished = true; clearTimeout(timer); renderer.dispose(); popScope(); el.remove(); },
  };
}

function createLiveEditor(app, parent, options = {}) {
  const comp = options.component || options.host || options.owner;
  if (!comp || typeof comp.addChild !== "function") throw new Error("Missing component context for live editor.");
  const Base = options.native === false ? null : markdownEditorClass(app);
  let editor = null;
  if (Base) { try { editor = nativeEditor(app, parent, options, Base, comp); } catch { editor = null; } }
  editor ||= fallbackEditor(app, parent, options, comp);
  let disabled = false;
  Object.defineProperty(editor, "disabled", { configurable: true, get: () => disabled, set: next => {
    disabled = Boolean(next); editor.el.classList.toggle("is-disabled", disabled); editor.el.inert = disabled;
    if (disabled) editor.release?.();
    if (!editor.native) editor.input.disabled = disabled;
  } });
  comp.register?.(() => editor.destroy());
  if (options.autofocus) {
    const { nextFrame } = require("../runtime/frame");
    const cancelFocus = nextFrame(parent.ownerDocument.defaultView || globalThis, () => { if (editor.el.isConnected && !disabled) editor.focus(); });
    comp.register?.(cancelFocus);
  }
  return editor;
}
module.exports = { createLiveEditor, getLiveEditorFacet, SUBMIT_SHORTCUT };
