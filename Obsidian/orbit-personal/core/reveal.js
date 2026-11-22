"use strict";

const { normalize, widenLines } = require("./excerpt");
const { t } = require("../../orbit-core/runtime/i18n");

const FLASH_MS = 1800, STYLE_ID = "orbit-reveal-style", FLASH = "orbit-reveal-flash";

const integer = value => Number.isSafeInteger(value) && value >= 0;
function topLine(lines) {
  let start = 0;
  if (lines[0] === "---") { let end = 1; while (end < lines.length && lines[end] !== "---" && lines[end] !== "...") end++; if (end < lines.length) start = end + 1; }
  while (start < lines.length - 1 && !lines[start].trim()) start++;
  return start;
}
function resolveTarget(text, target = {}) {
  const source = normalize(text), lines = source.split("\n"), last = lines.length - 1;
  const span = (from, to, found, exact) => {
    const widened = widenLines(source, from, to) || { start: from, end: to };
    return { line: Math.min(widened.start, from), endLine: Math.max(widened.end, to), exact, found };
  };
  if (integer(target.line)) {
    const length = integer(target.endLine) && target.endLine >= target.line ? target.endLine - target.line : 0;
    let line = Math.min(target.line, last);
    while (line < last && !lines[line].trim()) line++;
    while (line > 0 && !lines[line].trim()) line--;
    if (lines[line].trim()) return span(line, Math.min(last, line + length), "line", line === target.line);
  }
  const top = topLine(lines);
  return span(top, top, "top", false);
}

function ensureStyle(doc) {
  if (!doc || doc.getElementById?.(STYLE_ID)) return;
  const style = doc.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `@keyframes orbit-reveal-fade {
  0%, 35% { background-color: color-mix(in srgb, var(--interactive-accent) 26%, transparent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--interactive-accent) 45%, transparent); }
  100% { background-color: transparent; box-shadow: 0 0 0 2px transparent; }
}
.${FLASH} { animation: orbit-reveal-fade var(--orbit-reveal-ms, ${FLASH_MS}ms) ease-out forwards; border-radius: var(--radius-s, 4px); }
.cm-line.${FLASH} { border-radius: 0; }
@media (prefers-reduced-motion: reduce) {
  .${FLASH} { animation: none; background-color: color-mix(in srgb, var(--interactive-accent) 20%, transparent); outline: 2px solid var(--interactive-accent); outline-offset: 1px; }
  .cm-line.${FLASH} { outline: none; }
}`;
  (doc.head || doc.documentElement)?.appendChild(style);
}

function flashElement(element, { flashMs = FLASH_MS, scroll = true, block = "center", className = FLASH } = {}) {
  if (!element?.classList) return false;
  ensureStyle(element.ownerDocument);
  try { if (scroll) element.scrollIntoView?.({ block, behavior: "auto" }); } catch {}
  element.classList.remove(className);
  void element.offsetWidth;
  element.style?.setProperty?.("--orbit-reveal-ms", `${flashMs}ms`);
  element.classList.add(className);
  clearTimeout(element.__orbitRevealTimer);
  element.__orbitRevealTimer = setTimeout(() => { element.classList.remove(className); element.style?.removeProperty?.("--orbit-reveal-ms"); }, flashMs);
  return true;
}

let editorFlash = null;
function flashKit() {
  if (editorFlash) return editorFlash;
  const { StateEffect, StateField } = require("@codemirror/state");
  const { EditorView, Decoration } = require("@codemirror/view");
  const set = StateEffect.define();
  const field = StateField.define({
    create: () => Decoration.none,
    update(value, transaction) {
      value = value.map(transaction.changes);
      for (const effect of transaction.effects) if (effect.is(set)) value = effect.value;
      return value;
    },
    provide: source => EditorView.decorations.from(source),
  });
  editorFlash = { set, field, EditorView, Decoration, StateEffect, installed: new WeakSet() };
  return editorFlash;
}
function flashEditor(cm, { line, endLine }, flashMs, center = true) {
  const kit = flashKit(), doc = cm.state.doc;
  ensureStyle(cm.dom?.ownerDocument);
  if (!kit.installed.has(cm)) {
    if (cm.state.field(kit.field, false) === undefined) cm.dispatch({ effects: kit.StateEffect.appendConfig.of(kit.field) });
    kit.installed.add(cm);
  }
  const decorations = [], first = Math.min(doc.lines, line + 1), lastLine = Math.min(doc.lines, endLine + 1);
  const style = { attributes: { style: `--orbit-reveal-ms: ${flashMs}ms` } };
  for (let number = first; number <= lastLine; number++) decorations.push(kit.Decoration.line({ class: FLASH, ...style }).range(doc.line(number).from));
  const effects = [kit.set.of(kit.Decoration.set(decorations, true))];
  if (center) effects.push(kit.EditorView.scrollIntoView(doc.line(first).from, { y: "center" }));
  cm.dispatch({ effects });
  const win = cm.dom?.ownerDocument?.defaultView || globalThis;
  win.requestAnimationFrame?.(() => {
    for (const widget of cm.contentDOM?.querySelectorAll?.(".cm-embed-block, .cm-table-widget, .math-block, .cm-callout") || []) {
      let pos = -1; try { pos = cm.posAtDOM(widget); } catch { continue; }
      if (pos >= doc.line(first).from && pos <= doc.line(lastLine).to) flashElement(widget, { flashMs, scroll: false });
    }
  });
  clearTimeout(cm.__orbitRevealTimer);
  cm.__orbitRevealTimer = setTimeout(() => { try { cm.dispatch({ effects: kit.set.of(kit.Decoration.none) }); } catch {} }, flashMs);
}
const sectionLines = section => {
  const start = Number.isInteger(section?.lineStart) ? section.lineStart : section?.start?.line, end = Number.isInteger(section?.lineEnd) ? section.lineEnd : section?.end?.line;
  return Number.isInteger(start) ? { start, end: Number.isInteger(end) ? end : start } : null;
};
async function flashPreview(view, { line, endLine }, flashMs) {
  const win = view.containerEl?.ownerDocument?.defaultView || globalThis;
  const frame = () => new Promise(resolve => (win.requestAnimationFrame ? win.requestAnimationFrame(() => resolve()) : setTimeout(resolve, 16)));
  try { view.previewMode?.applyScroll?.(line); } catch {}
  const started = Date.now();
  let sections = [];
  while (Date.now() - started < 1000) {
    await frame();
    const all = (view.previewMode?.renderer?.sections || []).map(section => ({ el: section?.el, lines: sectionLines(section) })).filter(section => section.el && section.lines);
    sections = all.filter(section => section.lines.end >= line && section.lines.start <= endLine && section.el.isConnected && section.el.offsetHeight > 0);
    if (sections.length) break;
    if (Date.now() - started > 600 && all.length) {
      const shown = all.filter(section => section.el.isConnected && section.el.offsetHeight > 0);
      const best = shown.reduce((pick, section) => !pick || Math.abs(section.lines.start - line) < Math.abs(pick.lines.start - line) ? section : pick, null);
      if (best) { sections = [best]; break; }
    }
  }
  sections.forEach((section, index) => flashElement(section.el, { flashMs, scroll: index === 0, block: "center" }));
  return sections.length > 0;
}

const MODES = new Set(["reuse", "current", "tab", "split", "window"]);
function leafMode(newLeaf) { return newLeaf === true ? "tab" : MODES.has(newLeaf) ? newLeaf : "reuse"; }
function leafFor(app, file, newLeaf) {
  const workspace = app.workspace, mode = leafMode(newLeaf);
  if (mode === "reuse") {
    const showing = (workspace.getLeavesOfType?.("markdown") || []).filter(leaf => {
      if (leaf.view?.file?.path === file.path) return true;
      try { return leaf.getViewState?.()?.state?.file === file.path; } catch { return false; }
    });
    const main = showing.find(leaf => leaf.getRoot?.() === workspace.rootSplit);
    if (main || showing[0]) return main || showing[0];
  }
  if (mode === "reuse" || mode === "current") {
    const recent = workspace.getMostRecentLeaf?.(workspace.rootSplit) || workspace.getMostRecentLeaf?.();
    const type = recent?.view?.getViewType?.();
    const pinned = recent && (recent.pinned === true || recent.getViewState?.().pinned === true);
    if (recent && !pinned && recent.getRoot?.() === workspace.rootSplit && (mode === "current" || ["markdown", "empty"].includes(type))) return recent;
  }
  return workspace.getLeaf(mode === "split" || mode === "window" ? mode : "tab");
}
function clickMode(event, setting = "reuse") {
  if (event && event.button === 1) return "tab";
  let mod = false;
  try { mod = event ? require("obsidian").Keymap?.isModEvent?.(event) : false; } catch { mod = false; }
  if (mod) return mod === true ? "tab" : MODES.has(mod) ? mod : "tab";
  return MODES.has(setting) ? setting : "reuse";
}
function openPlace(app, target, { mode = "reuse", event = null, ...options } = {}) {
  return revealInNote(app, target, { ...options, newLeaf: clickMode(event, mode) });
}

function unfoldEditor(cm, from, to) {
  try {
    const { foldedRanges, unfoldEffect } = require("@codemirror/language"), effects = [];
    foldedRanges(cm.state).between(0, cm.state.doc.length, (start, end) => { if (start <= to && end >= from) effects.push(unfoldEffect.of({ from: start, to: end })); });
    if (effects.length) cm.dispatch({ effects });
  } catch {}
  expandCallouts(cm.contentDOM, element => { try { const pos = cm.posAtDOM(element); return pos >= from - 1 && pos <= to; } catch { return false; } });
}
function expandCallouts(root, within) {
  for (const callout of root?.querySelectorAll?.(".callout.is-collapsed") || []) {
    if (!within(callout)) continue;
    try { callout.querySelector(".callout-title")?.click(); } catch {}
  }
}
function unfoldPreview(view, line) {
  const sections = (view.previewMode?.renderer?.sections || []).map(section => ({ el: section?.el, span: sectionLines(section) })).filter(item => item.el && item.span);
  const own = sections.find(item => item.span.start <= line && item.span.end >= line);
  if (own && !own.el.offsetHeight) {
    const folded = sections.filter(item => item.span.start < line && item.el.offsetHeight > 0 && item.el.querySelector?.(".is-collapsed .heading-collapse-indicator, .heading-collapse-indicator.is-collapsed")).at(-1);
    try { folded?.el.querySelector(".heading-collapse-indicator")?.click(); } catch {}
  }
  if (own) expandCallouts(own.el, () => true);
}
const nextFrame = win => new Promise(resolve => (win?.requestAnimationFrame ? win.requestAnimationFrame(() => resolve()) : setTimeout(resolve, 16)));
function inView(cm, pos) {
  try { const at = cm.coordsAtPos(pos), box = cm.scrollDOM.getBoundingClientRect(); return Boolean(at) && at.top >= box.top && at.bottom <= box.bottom; } catch { return true; }
}

async function revealInNote(app, { path, line, endLine, flash = true } = {}, { flashMs = FLASH_MS, newLeaf = false, focus = true } = {}) {
  const file = typeof path === "string" && path ? app.vault.getAbstractFileByPath(path) : null;
  if (!file || file.children !== undefined || typeof file.extension !== "string") throw new Error(t("The note {path} is unavailable. It may have been moved or deleted.", { path: path || "?" }));
  const leaf = leafFor(app, file, newLeaf);
  try { await leaf.loadIfDeferred?.(); } catch {}
  const already = leaf.view?.file?.path === file.path;
  let text;
  try { text = await app.vault.cachedRead(file); } catch { throw new Error(t("The note {path} is unavailable. It may have been moved or deleted.", { path })); }
  const target = { line, endLine };
  let found = resolveTarget(text, target);
  if (!already) await leaf.openFile(file, { active: focus, eState: { line: found.line } });
  if (focus) { try { app.workspace.setActiveLeaf(leaf, { focus: true }); } catch {} }
  try { await app.workspace.revealLeaf?.(leaf); } catch {}
  const view = leaf.view, mode = view?.getMode?.();
  if (mode === "source" && view.editor?.cm) {
    const cm = view.editor.cm, live = normalize(cm.state.doc.toString());
    if (live !== normalize(text)) found = resolveTarget(live, target);
    const span = () => { const doc = cm.state.doc, first = Math.min(doc.lines, found.line + 1), last = Math.min(doc.lines, found.endLine + 1); return [doc.line(first).from, doc.line(last).to]; };
    try { unfoldEditor(cm, ...span()); } catch {}
    const scroll = () => cm.dispatch({ effects: flashKit().EditorView.scrollIntoView(Math.min(cm.state.doc.length, span()[0]), { y: "center" }) });
    if (flash) flashEditor(cm, found, flashMs); else scroll();
    await nextFrame(cm.dom?.ownerDocument?.defaultView);
    try { if (!inView(cm, Math.min(cm.state.doc.length, span()[0]))) scroll(); } catch {}
  } else if (mode === "preview") {
    if (already) { try { view.setEphemeralState?.({ line: found.line }); } catch {} }
    try { unfoldPreview(view, found.line); } catch {}
    if (flash) await flashPreview(view, found, flashMs);
    else { try { view.previewMode?.applyScroll?.(found.line); } catch {} }
  } else if (already) {
    try { view?.setEphemeralState?.({ line: found.line }); } catch {}
  }
  const result = { ok: true, exact: found.exact, line: found.line, endLine: found.endLine, found: found.found };
  Object.defineProperty(result, "leaf", { value: leaf, enumerable: false });
  return result;
}

module.exports = { revealInNote, openPlace, clickMode, flashElement };
