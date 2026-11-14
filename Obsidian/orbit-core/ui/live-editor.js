"use strict";
// Obsidian-like Markdown composer. Prefers the host's own embedded Markdown editor (Live
// Preview, the approach of the Kanban plugin); every internal step is feature-detected.
// Fallback: an auto-growing textarea with a debounced native MarkdownRenderer preview.
const obsidian = require("obsidian");
const { liveMarkdown } = require("../markdown/safe-markdown");
const { t } = require("../runtime/i18n");

const PREVIEW_DELAY = 150;
const editorClasses = new WeakMap();
const platform = () => { try { return obsidian.Platform || {}; } catch { return {}; } };
// Display-only shortcut hint; the key handling below accepts Cmd or Ctrl.
const SUBMIT_SHORTCUT = platform().isMacOS ? "⌘ ↵" : "Ctrl ↵";
const pathOf = sourcePath => { try { return (typeof sourcePath === "function" ? sourcePath() : sourcePath) || ""; } catch { return ""; } };

// The md embed creates its editor lazily; the grandparent prototype of its edit mode is the
// reusable MarkdownEditor class. Cached per app; null means "use the fallback".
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
  try { probe?.unload?.(); } catch { /* The detached probe holds no visible state. */ }
  editorClasses.set(app, found);
  return found;
}

// Shadows global hotkeys for Mod+Enter/Escape while the editor has focus, so they reach the
// editor's own handlers (Obsidian dispatches hotkeys on window keydown capture).
function keyScope(app, el) {
  const Scope = obsidian.Scope, keymap = app?.keymap;
  if (typeof Scope !== "function" || typeof keymap?.pushScope !== "function") return () => {};
  let scope, pushed = false;
  try { scope = new Scope(app.scope); scope.register(["Mod"], "Enter", () => true); scope.register([], "Escape", () => true); }
  catch { return () => {}; }
  const pop = () => { if (!pushed) return; pushed = false; try { keymap.popScope(scope); } catch { /* Already removed. */ } };
  el.addEventListener("focusin", () => { if (pushed) return; try { keymap.pushScope(scope); pushed = true; } catch { /* Keep defaults. */ } });
  el.addEventListener("focusout", event => { if (!event.relatedTarget || !el.contains(event.relatedTarget)) pop(); });
  return pop;
}

// Base look, injected once per document so every host (dialogs, embedded cards) gets the same
// editor look even when standalone stylesheets are absent. The editor grows with its text up to
// --orbit-live-editor-max (options.maxHeight), then scrolls.
const CSS = `
.orbit-live-editor { min-width: 0; border: 1px solid var(--background-modifier-border); border-radius: 8px; background: var(--background-primary); transition: border-color 120ms ease, box-shadow 120ms ease; }
.orbit-live-editor:focus-within { border-color: var(--interactive-accent); box-shadow: 0 0 0 2px hsla(var(--interactive-accent-hsl), .16); }
.orbit-live-editor .markdown-source-view.mod-cm6 { height: auto; background: transparent; }
.orbit-live-editor .markdown-source-view.mod-cm6 .cm-editor { height: auto; min-height: var(--orbit-live-editor-min, 4.5em); max-height: var(--orbit-live-editor-max, min(45vh, 360px)); background: transparent; }
.orbit-live-editor .markdown-source-view.mod-cm6 .cm-scroller { padding: 7px 10px; overflow: auto; font-size: 14px; line-height: 1.55; }
.orbit-live-editor .markdown-source-view.mod-cm6 .cm-sizer { max-width: none; min-height: 0 !important; margin: 0 !important; padding: 0 !important; }
.orbit-live-editor .markdown-source-view.mod-cm6 .cm-contentContainer { min-height: 0; }
.orbit-live-editor .markdown-source-view.mod-cm6 .cm-content { min-height: calc(var(--orbit-live-editor-min, 4.5em) - 1.5em); padding: 0; }
.orbit-live-editor :is(.inline-title, .metadata-container, .embedded-backlinks, .cm-gutters) { display: none; }
.orbit-live-editor-input { display: block; box-sizing: border-box; width: 100%; min-height: var(--orbit-live-editor-min, 4.5em); max-height: var(--orbit-live-editor-max, 45vh); padding: 7px 10px; border: 0; border-radius: 8px; box-shadow: none; background: transparent; overflow-y: auto; resize: none; font-family: var(--font-text); font-size: 14px; line-height: 1.55; }
.orbit-live-editor-input:is(:focus, :focus-visible) { outline: none; box-shadow: none; }
.orbit-live-editor-preview { padding: 7px 10px; border-top: 1px dashed var(--background-modifier-border); overflow-wrap: anywhere; font-size: 13px; }
.orbit-live-editor.is-disabled { opacity: .6; pointer-events: none; }
@media (prefers-reduced-motion: reduce) { .orbit-live-editor { transition: none; } }
`;
const LIVE_FACET_KEY = Symbol.for("orbit.liveEditorFacet");
function getLiveEditorFacet() {
  if (globalThis[LIVE_FACET_KEY]) return globalThis[LIVE_FACET_KEY];
  try {
    const cm = require("@codemirror/state");
    if (typeof cm?.Facet?.define === "function") {
      globalThis[LIVE_FACET_KEY] = cm.Facet.define({ combine: values => values.some(Boolean) });
      return globalThis[LIVE_FACET_KEY];
    }
  } catch { /* @codemirror/state absent in stub hosts. */ }
  return null;
}

function cssHash(value) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function ensureStyles(doc) {
  if (!doc?.head) return;
  const hash = cssHash(CSS);
  let style = doc.getElementById("orbit-live-editor-style");
  if (style) {
    if (style.dataset.orbitHash !== hash) {
      style.textContent = CSS;
      style.dataset.orbitHash = hash;
    }
    return;
  }
  style = doc.createElement("style");
  style.id = "orbit-live-editor-style";
  style.dataset.orbitHash = hash;
  style.textContent = CSS;
  // First in <head>, so plugin stylesheets that style the editor further still win.
  doc.head.insertBefore(style, doc.head.firstChild);
}

function container(parent, options, kind) {
  ensureStyles(parent.ownerDocument);
  const el = parent.ownerDocument.createElement("div");
  el.className = `orbit-live-editor ${kind} ${options.className || ""}`.trim();
  if (options.maxHeight) el.style.setProperty("--orbit-live-editor-max", options.maxHeight);
  if (options.minHeight) el.style.setProperty("--orbit-live-editor-min", options.minHeight);
  parent.appendChild(el); return el;
}
// Escape that a popup inside the editor already used (the link or @ suggestion, which Obsidian handles on window
// capture and prevents) must not also close the surrounding form or dialog.
function watchEscape(el) {
  let used = false;
  el.addEventListener("keydown", event => { if (event.key === "Escape") used = event.defaultPrevented; }, true);
  return () => { const value = used; used = false; return value; };
}

function nativeEditor(app, parent, options, Base, comp) {
  // Host externals: never bundle a second CodeMirror; load lazily so stub hosts never need it.
  const { keymap, placeholder } = require("@codemirror/view");
  const { Prec } = require("@codemirror/state");
  const el = container(parent, options, "is-native");
  let silent = false, finished = false, editor = null, popScope = () => {}, savedEditor = null;
  const editorHost = { app, orbitLiveEditor: true, file: null, getMode: () => "source", onMarkdownScroll() {}, syncScroll() {}, onMarkdownFold() {}, applyScope() {}, getHoverSource: () => "editor", get path() { return pathOf(options.sourcePath); } };
  // The suggestion picker serves a file-less composer only while it is the workspace's active editor. Claim saves the
  // previous activeEditor and release restores it cleanly when focus leaves, the editor disables, or it tears down.
  const claim = () => {
    try {
      if (finished || !app.workspace || app.workspace.activeEditor === editorHost) return;
      if (app.workspace.activeEditor && !app.workspace.activeEditor.orbitLiveEditor) savedEditor = app.workspace.activeEditor;
      app.workspace.activeEditor = editorHost;
    } catch { /* Read-only host field. */ }
  };
  const release = () => {
    try {
      if (app.workspace?.activeEditor === editorHost) {
        const restore = savedEditor && savedEditor._loaded !== false ? savedEditor : null;
        app.workspace.activeEditor = restore;
      }
      savedEditor = null;
    } catch { /* Read-only host field. */ }
  };
  const finish = () => {
    if (finished) return; finished = true; popScope();
    release();
    try { editor?.destroy(); } catch { /* Partially constructed editor. */ }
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
      ])));
      return extensions;
    }
    onunload() { super.onunload(); finish(); }
  }
  try {
    editor = new OrbitLiveEditor(app, el, editorHost);
    editorHost.editMode = editor; editorHost.editor = editor.editor;
    // Real-time rendering regardless of the vault's default editing mode.
    try { editor.sourceMode = false; } catch { /* Keep the host default. */ }
    comp.addChild(editor);
    silent = true; try { editor.set(options.value || "", true); } finally { silent = false; }
    popScope = keyScope(app, el);
    el.addEventListener("focusin", claim);
    el.addEventListener("focusout", event => {
      if (event.relatedTarget && el.contains(event.relatedTarget)) return;
      release();
    });
  } catch (error) {
    try { if (editor) comp.removeChild(editor); } catch { /* Fall through to cleanup. */ }
    finish(); throw error;
  }
  const api = {
    el, native: true, input: editor.cm?.contentDOM || el, preview: null, release,
    focus() { try { editor.focus(); } catch { editor.cm?.focus?.(); } },
    getValue: () => editor.cm.state.doc.toString(),
    setValue(text) { silent = true; try { editor.set(String(text ?? "")); } finally { silent = false; } },
    refreshPreview() { /* Live Preview renders in place. */ },
    layout() { try { editor.cm?.requestMeasure?.(); } catch { /* Detached. */ } },
    hasFocus: () => Boolean(editor.cm?.hasFocus),
    get composing() { return Boolean(editor.cm?.composing); },
    destroy() { if (finished) return; try { comp.removeChild(editor); } catch { /* Component already unloaded. */ } finish(); },
  };
  return api;
}

function fallbackEditor(app, parent, options, comp) {
  const doc = parent.ownerDocument, el = container(parent, options, "is-fallback");
  const input = doc.createElement("textarea");
  input.className = `orbit-live-editor-input ${options.inputClass || ""}`.trim();
  // No aria-label: Obsidian would show it as a hover tooltip over the text; the placeholder names it.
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
    catch { /* Stub hosts have no layout. */ }
  };
  // The renderer itself discards stale generations; this only limits how often it starts one.
  function render() {
    if (finished) return;
    clearTimeout(timer); timer = null;
    const text = input.value, visible = Boolean(text.trim());
    preview.hidden = !visible;
    if (!visible && !shown) return;
    shown = visible; void renderer.update(visible ? text : "");
  }
  // Leading edge for the first keystroke after a pause, then trailing debounce.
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

// options: { value, placeholder, sourcePath (string | () => string), component (loaded Component),
// onChange(text), onSubmit() (Mod+Enter), onEscape() (Escape, unless a popup inside the editor took it), className,
// inputClass, previewClass, rows, native, maxHeight / minHeight (CSS lengths; the editor grows up to maxHeight, then
// scrolls), autofocus }. The editor is disposed with `component` (a dialog's render component disposes it on close).
// Returns { el, native, input, preview, focus(), getValue(), setValue(text), refreshPreview(), layout(), hasFocus(),
// composing, disabled (get/set), destroy() }.
function createLiveEditor(app, parent, options = {}) {
  const comp = options.component || options.host;
  if (!comp || typeof comp.addChild !== "function") throw new Error("Missing component context for live editor.");
  const Base = options.native === false ? null : markdownEditorClass(app);
  let editor = null;
  if (Base) { try { editor = nativeEditor(app, parent, options, Base, comp); } catch { editor = null; } }
  editor ||= fallbackEditor(app, parent, options, comp);
  // A disabled editor keeps its text visible but takes no input (read-only dialogs, a save in progress).
  let disabled = false;
  Object.defineProperty(editor, "disabled", { configurable: true, get: () => disabled, set: next => {
    disabled = Boolean(next); editor.el.classList.toggle("is-disabled", disabled); editor.el.inert = disabled;
    if (disabled) editor.release?.();
    if (!editor.native) editor.input.disabled = disabled;
  } });
  comp.register?.(() => editor.destroy());
  if (options.autofocus) {
    const win = parent.ownerDocument.defaultView || globalThis;
    (win.requestAnimationFrame || (callback => setTimeout(callback, 0)))(() => { if (editor.el.isConnected && !disabled) editor.focus(); });
  }
  return editor;
}
module.exports = { createLiveEditor, markdownEditorClass, getLiveEditorFacet, SUBMIT_SHORTCUT, PREVIEW_DELAY };
