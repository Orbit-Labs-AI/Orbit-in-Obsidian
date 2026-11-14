"use strict";

// Opens a note at a target and flashes it: the one navigation every Orbit surface uses (Notify rows, Board cards, comment
// threads, decisions). A target is found again by content when the note changed after it was recorded, so a position
// follows its text (R7). Lines are 0-based and offsets refer to the LF-normalized text without a BOM (excerpt.normalize),
// like CodeMirror lines minus one and Obsidian's eState line.
//
// Content keys let a record find its text again without storing the text: `lineKey(line)` and `blockKey(lines)` are
// short SHA-256 digests of the text with Orbit markers removed and all whitespace runs collapsed, so indentation, trailing
// spaces, re-wrapped markers and moves never change them, while any edit of the words does.
const { createHash } = require("node:crypto");
const { normalize, lineStarts, lineAt, blocks, widenLines } = require("./excerpt");
const { t } = require("../runtime/i18n");

const FLASH_MS = 1800, STYLE_ID = "orbit-reveal-style", FLASH = "orbit-reveal-flash";
// The highlight of a document change: longer, in green, lines and words (changes.js).
const CHANGE_MS = 6000, CHANGE = "orbit-change-flash";
const MARKERS = /(?:^|\s)\^orbit-[A-Za-z0-9-]+(?=\s*$)|<!--\s*orbit-[\s\S]*?-->/g;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const KEY = /^[0-9a-f]{16}$/;

// Normalized line text, the shape both keys hash; blank lines and marker-only lines give "".
const keyText = line => String(line ?? "").replace(MARKERS, " ").replace(/\s+/g, " ").trim();
const hash = text => createHash("sha256").update(text).digest("hex").slice(0, 16);
function lineKey(line) { const text = keyText(line); return text ? hash(text) : ""; }
// A block key covers several lines (an array, or text split at line breaks); blank lines inside do not count.
function blockKey(lines) {
  const list = Array.isArray(lines) ? lines : String(lines ?? "").split("\n");
  const text = list.map(keyText).filter(Boolean).join("\n");
  return text ? hash(text) : "";
}
// The keys of lines start..end (inclusive) of a note: the first line's key and the key of the widened block.
function contentKeys(text, start, end = start) {
  const source = normalize(text), lines = source.split("\n");
  if (!Number.isInteger(start) || start < 0 || start >= lines.length) return {};
  const span = widenLines(source, start, Math.min(Math.max(end, start), lines.length - 1));
  let first = start; while (first < lines.length - 1 && !keyText(lines[first]) && first < (span?.end ?? start)) first++;
  const result = {}, line = lineKey(lines[first]), block = span ? blockKey(lines.slice(span.start, span.end + 1)) : "";
  if (line) result.lineKey = line;
  if (block) result.blockKey = block;
  return result;
}

const integer = value => Number.isSafeInteger(value) && value >= 0;
const nearest = (hits, line) => hits.length ? hits.reduce((best, hit) => Math.abs(hit - line) < Math.abs(best - line) ? hit : best) : null;
const sameQuote = (a, b) => a === b || normalize(a).replace(/\s+/g, " ").trim() === normalize(b).replace(/\s+/g, " ").trim();
// The first line of the note body: past front matter and blank lines.
function topLine(lines) {
  let start = 0;
  if (lines[0] === "---") { let end = 1; while (end < lines.length && lines[end] !== "---" && lines[end] !== "...") end++; if (end < lines.length) start = end + 1; }
  while (start < lines.length - 1 && !lines[start].trim()) start++;
  return start;
}

// Resolves a target against the note text: { from, to, line, endLine, range, exact, found } where `range` says the
// target is a character range (flashed as marked text) and not whole lines; `found` names the rule that matched.
function resolveTarget(text, target = {}) {
  const source = normalize(text), lines = source.split("\n"), starts = lineStarts(source), last = lines.length - 1;
  const hint = integer(target.line) ? Math.min(target.line, last) : integer(target.from) && target.from <= source.length ? lineAt(starts, target.from) : 0;
  const span = (lineFrom, lineTo, found, exact) => {
    const widened = widenLines(source, lineFrom, lineTo) || { start: lineFrom, end: lineTo };
    const start = Math.min(widened.start, lineFrom), end = Math.max(widened.end, lineTo);
    return { from: starts[start], to: starts[end] + lines[end].length, line: start, endLine: end, range: false, exact, found };
  };
  const ranged = (from, to, found, exact) => ({ from, to, line: lineAt(starts, from), endLine: lineAt(starts, Math.max(from, to - 1)), range: true, exact, found });
  const length = integer(target.endLine) && integer(target.line) && target.endLine >= target.line ? target.endLine - target.line : 0;
  const quote = typeof target.quote === "string" && target.quote.trim() ? normalize(target.quote) : "";

  // 1. Offsets, proven by the quote when one is given.
  // An empty range (a whole-page anchor) is no position: the rules below place it.
  if (integer(target.from) && integer(target.to) && target.to > target.from && target.to <= source.length) {
    if (!quote || sameQuote(source.slice(target.from, target.to), quote)) return ranged(target.from, target.to, "range", true);
  }
  // 2. A block ID at a line end.
  const blockId = typeof target.blockId === "string" ? target.blockId.replace(/^\^/, "").trim() : "";
  if (blockId && /^[A-Za-z0-9-]+$/.test(blockId)) {
    const pattern = new RegExp(`(?:^|\\s)\\^${blockId}\\s*$`), hits = lines.map((line, index) => pattern.test(line) ? index : -1).filter(index => index >= 0);
    const hit = nearest(hits, hint);
    if (hit !== null) return span(hit, hit, "blockId", hits.length === 1 && (!integer(target.line) || hit === target.line));
  }
  // 3. Content keys: the line key names the line; the block key confirms it or, alone, names the block.
  const wantLine = typeof target.lineKey === "string" && KEY.test(target.lineKey) ? target.lineKey : "";
  const wantBlock = typeof target.blockKey === "string" && KEY.test(target.blockKey) ? target.blockKey : "";
  if (wantLine || wantBlock) {
    const list = blocks(source), blockOf = new Map(), blockHits = [];
    for (const block of list) {
      if (!wantBlock) break;
      if (blockKey(lines.slice(block.start, block.end + 1)) === wantBlock) blockHits.push(block);
    }
    // A widened block can span several parsed blocks (an item and its continuation); try the pairs too when needed.
    if (wantBlock && !blockHits.length) for (let index = 0; index + 1 < list.length; index++) {
      const a = list[index], b = list[index + 1];
      if (blockKey(lines.slice(a.start, b.end + 1)) === wantBlock) blockHits.push({ start: a.start, end: b.end });
    }
    for (const block of blockHits) for (let line = block.start; line <= block.end; line++) blockOf.set(line, block);
    if (wantLine) {
      const hits = lines.map((line, index) => lineKey(line) === wantLine ? index : -1).filter(index => index >= 0);
      const inBlock = hits.filter(index => blockOf.has(index)), hit = nearest(inBlock.length ? inBlock : hits, hint);
      if (hit !== null) {
        const block = blockOf.get(hit), exact = hit === target.line && (!wantBlock || Boolean(block));
        return block ? span(hit, Math.max(hit, block.end), "key", exact) : span(hit, hit + Math.min(length, last - hit), "key", exact);
      }
    }
    if (blockHits.length) {
      const hit = blockHits.reduce((best, block) => Math.abs(block.start - hint) < Math.abs(best.start - hint) ? block : best);
      return span(hit.start, hit.end, "key", hit.start === target.line);
    }
  }
  // 4. The quoted text, unique or nearest to the hint.
  if (quote) {
    const hits = []; for (let at = source.indexOf(quote); at >= 0 && hits.length < 500; at = source.indexOf(quote, at + 1)) hits.push(at);
    if (hits.length) {
      const at = hits.reduce((best, hit) => Math.abs(lineAt(starts, hit) - hint) < Math.abs(lineAt(starts, best) - hint) ? hit : best);
      return ranged(at, at + quote.length, "quote", false);
    }
  }
  // 5. The recorded line (clamped), unless it is blank; 6. a heading; 7. the top of the note.
  const contentGiven = Boolean(quote || wantLine || wantBlock || blockId);
  if (integer(target.line)) {
    let line = Math.min(target.line, last);
    while (line < last && !lines[line].trim()) line++;
    while (line > 0 && !lines[line].trim()) line--;
    if (lines[line].trim()) return span(line, Math.min(last, Math.max(line, line + length)), "line", !contentGiven && line === target.line);
  }
  const heading = typeof target.heading === "string" ? target.heading.replace(/^#+\s*/, "").trim() : "";
  if (heading) {
    const hit = lines.findIndex(line => { const match = HEADING.exec(line); return match && match[2].replace(MARKERS, "").trim() === heading; });
    if (hit >= 0) return span(hit, hit, "heading", !contentGiven);
  }
  const top = topLine(lines);
  return span(top, top, "top", false);
}

// The flash style, once per document (popout windows have their own).
function ensureStyle(doc) {
  // A bundle from before the change highlight may have added the style first: its copy lacks the change rules.
  const existing = doc?.getElementById?.(STYLE_ID);
  if (!doc || (existing && existing.textContent.includes(CHANGE))) return;
  existing?.remove?.();
  const style = doc.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `@keyframes orbit-reveal-fade {
  0%, 35% { background-color: color-mix(in srgb, var(--interactive-accent) 26%, transparent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--interactive-accent) 45%, transparent); }
  100% { background-color: transparent; box-shadow: 0 0 0 2px transparent; }
}
.${FLASH} { animation: orbit-reveal-fade var(--orbit-reveal-ms, ${FLASH_MS}ms) ease-out forwards; border-radius: var(--radius-s, 4px); }
.cm-line.${FLASH} { border-radius: 0; }
/* Document changes (changes.js): what another member added or changed, in green, for a few seconds. */
@keyframes orbit-change-fade {
  0%, 40% { background-color: rgba(var(--color-green-rgb, 8, 185, 78), .26); }
  100% { background-color: transparent; }
}
.${CHANGE} { animation: orbit-change-fade var(--orbit-reveal-ms, ${CHANGE_MS}ms) ease-out forwards; border-radius: 3px; }
.cm-line.${CHANGE} { border-radius: 0; box-shadow: inset 2px 0 0 rgba(var(--color-green-rgb, 8, 185, 78), .7); }
.${CHANGE}.is-word { background-color: rgba(var(--color-green-rgb, 8, 185, 78), .34); animation-name: orbit-change-word; }
@keyframes orbit-change-word {
  0%, 50% { background-color: rgba(var(--color-green-rgb, 8, 185, 78), .4); }
  100% { background-color: transparent; }
}
@media (prefers-reduced-motion: reduce) {
  .${CHANGE}, .${CHANGE}.is-word { animation: none; background-color: rgba(var(--color-green-rgb, 8, 185, 78), .22); }
  .${FLASH} { animation: none; background-color: color-mix(in srgb, var(--interactive-accent) 20%, transparent); outline: 2px solid var(--interactive-accent); outline-offset: 1px; }
  .cm-line.${FLASH} { outline: none; }
}`;
  (doc.head || doc.documentElement)?.appendChild(style);
}

// Flashes an element (row, card, comment): scrolls it into view and adds the shared flash class for flashMs.
function flashElement(element, { flashMs = FLASH_MS, scroll = true, block = "center", className = FLASH } = {}) {
  if (!element?.classList) return false;
  ensureStyle(element.ownerDocument);
  try { if (scroll) element.scrollIntoView?.({ block, behavior: "auto" }); } catch { /* Detached element. */ }
  element.classList.remove(className);
  void element.offsetWidth; // Restart the animation when the same element flashes twice.
  element.style?.setProperty?.("--orbit-reveal-ms", `${flashMs}ms`);
  element.classList.add(className);
  clearTimeout(element.__orbitRevealTimer);
  element.__orbitRevealTimer = setTimeout(() => { element.classList.remove(className); element.style?.removeProperty?.("--orbit-reveal-ms"); }, flashMs);
  return true;
}

// CodeMirror flash: one StateField per bundle, installed into a view on first use through StateEffect.appendConfig.
// The CodeMirror modules are Obsidian's host copies; requiring them lazily keeps this module loadable in Node.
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
function flashEditor(cm, { from, to, line, endLine, range }, flashMs, center = true) {
  const kit = flashKit(), doc = cm.state.doc, shift = doc.length && doc.sliceString(0, 1) === "﻿" ? 1 : 0;
  ensureStyle(cm.dom?.ownerDocument);
  if (!kit.installed.has(cm)) {
    if (cm.state.field(kit.field, false) === undefined) cm.dispatch({ effects: kit.StateEffect.appendConfig.of(kit.field) });
    kit.installed.add(cm);
  }
  const clamp = value => Math.max(0, Math.min(doc.length, value + shift));
  const decorations = [], first = Math.min(doc.lines, line + 1), lastLine = Math.min(doc.lines, endLine + 1);
  const style = { attributes: { style: `--orbit-reveal-ms: ${flashMs}ms` } };
  if (range && to > from) decorations.push(kit.Decoration.mark({ class: FLASH, ...style }).range(clamp(from), clamp(to)));
  else for (let number = first; number <= lastLine; number++) decorations.push(kit.Decoration.line({ class: FLASH, ...style }).range(doc.line(number).from));
  const anchor = clamp(range ? from : doc.line(first).from);
  const effects = [kit.set.of(kit.Decoration.set(decorations, true))];
  if (center) effects.push(kit.EditorView.scrollIntoView(anchor, { y: "center" }));
  cm.dispatch({ effects });
  // Rendered blocks (tables, math, embeds) replace their lines in Live Preview; flash their widgets too.
  const win = cm.dom?.ownerDocument?.defaultView || globalThis;
  win.requestAnimationFrame?.(() => {
    for (const widget of cm.contentDOM?.querySelectorAll?.(".cm-embed-block, .cm-table-widget, .math-block, .cm-callout") || []) {
      let pos = -1; try { pos = cm.posAtDOM(widget); } catch { continue; }
      if (pos >= clamp(range ? from : doc.line(first).from) && pos <= clamp(range ? to : doc.line(lastLine).to)) flashElement(widget, { flashMs, scroll: false });
    }
  });
  clearTimeout(cm.__orbitRevealTimer);
  cm.__orbitRevealTimer = setTimeout(() => { try { cm.dispatch({ effects: kit.set.of(kit.Decoration.none) }); } catch { /* Destroyed editor. */ } }, flashMs);
}

// Change highlights in Source and Live Preview: whole lines ({ lines: [0-based] }) and word ranges ({ marks: [{ line,
// from, to }] with columns in that line), fading over flashMs; the first one is scrolled into the middle. Returns how many
// decorations were placed.
function flashChanges(cm, { lines = [], marks = [] } = {}, flashMs = CHANGE_MS, center = true) {
  const kit = flashKit(), doc = cm.state.doc, shift = doc.length && doc.sliceString(0, 1) === "\uFEFF" ? 1 : 0;
  ensureStyle(cm.dom?.ownerDocument);
  if (!kit.installed.has(cm)) {
    if (cm.state.field(kit.field, false) === undefined) cm.dispatch({ effects: kit.StateEffect.appendConfig.of(kit.field) });
    kit.installed.add(cm);
  }
  const style = { attributes: { style: `--orbit-reveal-ms: ${flashMs}ms` } }, decorations = [], starts = [];
  for (const line of new Set(lines)) {
    if (!Number.isInteger(line) || line < 0 || line >= doc.lines) continue;
    const from = doc.line(line + 1).from;
    decorations.push(kit.Decoration.line({ class: CHANGE, ...style }).range(from)); starts.push(from);
  }
  for (const mark of marks) {
    if (!Number.isInteger(mark?.line) || mark.line < 0 || mark.line >= doc.lines) continue;
    const info = doc.line(mark.line + 1), lead = mark.line === 0 ? shift : 0;
    const from = Math.min(info.to, info.from + lead + mark.from), to = Math.min(info.to, info.from + lead + mark.to);
    if (to > from) { decorations.push(kit.Decoration.mark({ class: `${CHANGE} is-word`, ...style }).range(from, to)); starts.push(from); }
  }
  if (!decorations.length) return 0;
  const effects = [kit.set.of(kit.Decoration.set(decorations, true))];
  if (center) effects.push(kit.EditorView.scrollIntoView(Math.min(...starts), { y: "center" }));
  cm.dispatch({ effects });
  clearTimeout(cm.__orbitRevealTimer);
  cm.__orbitRevealTimer = setTimeout(() => { try { cm.dispatch({ effects: kit.set.of(kit.Decoration.none) }); } catch { /* Destroyed editor. */ } }, flashMs);
  return decorations.length;
}
// Change highlights in Reading view: the rendered sections that hold any of the lines (0-based), the first one scrolled
// into view. Sections render lazily, so the first line is scrolled to first and the rest are found as they appear.
async function flashSections(view, lines, flashMs = CHANGE_MS) {
  const wanted = [...new Set(lines)].filter(Number.isInteger).sort((a, b) => a - b);
  if (!wanted.length) return 0;
  const win = view.containerEl?.ownerDocument?.defaultView || globalThis;
  const frame = () => new Promise(resolve => (win.requestAnimationFrame ? win.requestAnimationFrame(() => resolve()) : setTimeout(resolve, 16)));
  try { view.previewMode?.applyScroll?.(wanted[0]); } catch { /* Older hosts scroll through eState only. */ }
  ensureStyle(view.containerEl?.ownerDocument);
  const started = Date.now(), done = new Set();
  let first = true;
  while (Date.now() - started < 1000) {
    await frame();
    for (const section of view.previewMode?.renderer?.sections || []) {
      const span = sectionLines(section), el = section?.el;
      if (!span || !el || done.has(el) || !el.isConnected || !el.offsetHeight || !wanted.some(line => line >= span.start && line <= span.end)) continue;
      done.add(el);
      flashElement(el, { flashMs, scroll: first, block: "center", className: CHANGE }); first = false;
    }
    if (done.size && Date.now() - started > 300) break;
  }
  return done.size;
}
// A rendered section's lines: hosts expose lineStart/lineEnd or start/end positions ({ line }), depending on the version.
const sectionLines = section => {
  const start = Number.isInteger(section?.lineStart) ? section.lineStart : section?.start?.line, end = Number.isInteger(section?.lineEnd) ? section.lineEnd : section?.end?.line;
  return Number.isInteger(start) ? { start, end: Number.isInteger(end) ? end : start } : null;
};
// Reading view: the rendered sections that cover the lines, once lazy rendering made them exist (at most about a second).
async function flashPreview(view, { line, endLine }, flashMs) {
  const win = view.containerEl?.ownerDocument?.defaultView || globalThis;
  const frame = () => new Promise(resolve => (win.requestAnimationFrame ? win.requestAnimationFrame(() => resolve()) : setTimeout(resolve, 16)));
  try { view.previewMode?.applyScroll?.(line); } catch { /* Older hosts scroll through eState only. */ }
  const started = Date.now();
  let sections = [];
  while (Date.now() - started < 1000) {
    await frame();
    const all = (view.previewMode?.renderer?.sections || []).map(section => ({ el: section?.el, lines: sectionLines(section) })).filter(section => section.el && section.lines);
    sections = all.filter(section => section.lines.end >= line && section.lines.start <= endLine && section.el.isConnected && section.el.offsetHeight > 0);
    if (sections.length) break;
    if (Date.now() - started > 600 && all.length) {
      // The nearest rendered section stands in for one that never appeared.
      const shown = all.filter(section => section.el.isConnected && section.el.offsetHeight > 0);
      const best = shown.reduce((pick, section) => !pick || Math.abs(section.lines.start - line) < Math.abs(pick.lines.start - line) ? section : pick, null);
      if (best) { sections = [best]; break; }
    }
  }
  sections.forEach((section, index) => flashElement(section.el, { flashMs, scroll: index === 0, block: "center" }));
  return sections.length > 0;
}

// Where a note opens (0.1.0). `newLeaf` takes a mode: falsy or "reuse" (a leaf that shows the note, else the most recent
// main-area Markdown or empty leaf unless pinned, else a new tab), "current" (that most recent leaf even when another
// tab shows the note; a new tab when it is pinned), true or "tab" (a new tab), "split" or "window". A leaf that shows the
// note counts also while it is a deferred background tab that has not loaded yet; leaves in the main area come first.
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
// The mode of one click: a modifier click (Cmd/Ctrl, with Alt for a split and Shift for a window: Obsidian's Keymap) or
// a middle click opens apart whatever the setting; otherwise the member's setting ("reuse", "current" or "tab").
function clickMode(event, setting = "reuse") {
  if (event && event.button === 1) return "tab";
  let mod = false;
  try { mod = event ? require("obsidian").Keymap?.isModEvent?.(event) : false; } catch { mod = false; }
  if (mod) return mod === true ? "tab" : MODES.has(mod) ? mod : "tab";
  return MODES.has(setting) ? setting : "reuse";
}
// openPlace(app, target, { mode, event, ...options }): the one way a surface opens a place in a note by a click, in the
// leaf that clickMode(event, mode) names; target and options as revealInNote's.
function openPlace(app, target, { mode = "reuse", event = null, ...options } = {}) {
  return revealInNote(app, target, { ...options, newLeaf: clickMode(event, mode) });
}

// Folded headings and collapsed callouts that hide lines line..endLine are opened first, so the flash can be seen.
function unfoldEditor(cm, from, to) {
  try {
    const { foldedRanges, unfoldEffect } = require("@codemirror/language"), effects = [];
    foldedRanges(cm.state).between(0, cm.state.doc.length, (start, end) => { if (start <= to && end >= from) effects.push(unfoldEffect.of({ from: start, to: end })); });
    if (effects.length) cm.dispatch({ effects });
  } catch { /* A host without the fold API. */ }
  expandCallouts(cm.contentDOM, element => { try { const pos = cm.posAtDOM(element); return pos >= from - 1 && pos <= to; } catch { return false; } });
}
// A collapsed callout in Live Preview or Reading view: a click on its title opens it, as the member's own click would.
function expandCallouts(root, within) {
  for (const callout of root?.querySelectorAll?.(".callout.is-collapsed") || []) {
    if (!within(callout)) continue;
    try { callout.querySelector(".callout-title")?.click(); } catch { /* Decoration only. */ }
  }
}
// Reading view: when the line's section is hidden (zero height) under a folded heading, the nearest folded heading above
// it opens through its own fold toggle; a collapsed callout that holds the line opens too.
function unfoldPreview(view, line) {
  const sections = (view.previewMode?.renderer?.sections || []).map(section => ({ el: section?.el, span: sectionLines(section) })).filter(item => item.el && item.span);
  const own = sections.find(item => item.span.start <= line && item.span.end >= line);
  if (own && !own.el.offsetHeight) {
    const folded = sections.filter(item => item.span.start < line && item.el.offsetHeight > 0 && item.el.querySelector?.(".is-collapsed .heading-collapse-indicator, .heading-collapse-indicator.is-collapsed")).at(-1);
    try { folded?.el.querySelector(".heading-collapse-indicator")?.click(); } catch { /* Decoration only. */ }
  }
  if (own) expandCallouts(own.el, () => true);
}
const nextFrame = win => new Promise(resolve => (win?.requestAnimationFrame ? win.requestAnimationFrame(() => resolve()) : setTimeout(resolve, 16)));
// Whether the document position is inside the editor's visible area.
function inView(cm, pos) {
  try { const at = cm.coordsAtPos(pos), box = cm.scrollDOM.getBoundingClientRect(); return Boolean(at) && at.top >= box.top && at.bottom <= box.bottom; } catch { return true; }
}

// Opens `path` and lands on the target in the leaf leafFor picks (`newLeaf`, above). Opens what hides the target (a
// folded heading, a collapsed callout), scrolls it into the vertical middle, flashes it, checks one frame later that it
// is still in view (Obsidian's own scroll to the opened line may land later) and resolves
// { ok: true, from, to, exact, line, endLine, found } (offsets in LF-normalized text; lines 0-based; exact=false when found
// again by content or fell back; found is "range" | "blockId" | "key" | "quote" | "line" | "heading" | "top"). The leaf
// is the result's non-enumerable `leaf`. Throws Error(user-facing message) only when the file itself is unavailable.
async function revealInNote(app, { path, line, endLine, from, to, quote, lineKey: lineHash, blockKey: blockHash, blockId, heading, flash = true } = {},
  { flashMs = FLASH_MS, newLeaf = false, focus = true } = {}) {
  const file = typeof path === "string" && path ? app.vault.getAbstractFileByPath(path) : null;
  if (!file || file.children !== undefined || typeof file.extension !== "string") throw new Error(t("The note {path} is unavailable. It may have been moved or deleted.", { path: path || "?" }));
  const leaf = leafFor(app, file, newLeaf);
  try { await leaf.loadIfDeferred?.(); } catch { /* Opened below. */ }
  const already = leaf.view?.file?.path === file.path;
  // Resolve against the saved text first, to open Reading view at the right line; the editor text, which may hold unsaved
  // edits, decides the final place in Source and Live Preview.
  let text;
  try { text = await app.vault.cachedRead(file); } catch { throw new Error(t("The note {path} is unavailable. It may have been moved or deleted.", { path })); }
  const target = { line, endLine, from, to, quote, lineKey: lineHash, blockKey: blockHash, blockId, heading };
  let found = resolveTarget(text, target);
  if (!already) await leaf.openFile(file, { active: focus, eState: { line: found.line } });
  if (focus) { try { app.workspace.setActiveLeaf(leaf, { focus: true }); } catch { /* Older host signature. */ } }
  try { await app.workspace.revealLeaf?.(leaf); } catch { /* Revealing is cosmetic. */ }
  const view = leaf.view, mode = view?.getMode?.();
  if (mode === "source" && view.editor?.cm) {
    const cm = view.editor.cm, live = normalize(cm.state.doc.toString());
    if (live !== normalize(text)) found = resolveTarget(live, target);
    const span = () => { const doc = cm.state.doc, first = Math.min(doc.lines, found.line + 1), last = Math.min(doc.lines, found.endLine + 1); return [doc.line(first).from, doc.line(last).to]; };
    try { unfoldEditor(cm, ...span()); } catch { /* Nothing folded. */ }
    const scroll = () => cm.dispatch({ effects: flashKit().EditorView.scrollIntoView(Math.min(cm.state.doc.length, found.range ? found.from : span()[0]), { y: "center" }) });
    if (flash) flashEditor(cm, found, flashMs); else scroll();
    // A leaf that was just revealed or opened may not have its final size yet: one frame later, scroll again if needed.
    await nextFrame(cm.dom?.ownerDocument?.defaultView);
    try { if (!inView(cm, Math.min(cm.state.doc.length, found.range ? found.from : span()[0]))) scroll(); } catch { /* Destroyed editor. */ }
  } else if (mode === "preview") {
    if (already) { try { view.setEphemeralState?.({ line: found.line }); } catch { /* Scroll below. */ } }
    try { unfoldPreview(view, found.line); } catch { /* Nothing folded. */ }
    if (flash) await flashPreview(view, found, flashMs);
    else { try { view.previewMode?.applyScroll?.(found.line); } catch { /* Opened at the line already. */ } }
  } else if (already) {
    try { view?.setEphemeralState?.({ line: found.line }); } catch { /* Unknown view: the note is open. */ }
  }
  const result = { ok: true, from: found.from, to: found.to, exact: found.exact, line: found.line, endLine: found.endLine, found: found.found };
  Object.defineProperty(result, "leaf", { value: leaf, enumerable: false });
  return result;
}

module.exports = { revealInNote, openPlace, clickMode, leafFor, flashElement, flashChanges, flashSections, resolveTarget, lineKey, blockKey, contentKeys, keyText, FLASH, CHANGE, CHANGE_MS };
