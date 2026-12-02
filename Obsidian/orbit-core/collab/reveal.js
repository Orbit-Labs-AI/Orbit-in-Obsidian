"use strict";

const { createHash } = require("node:crypto");
const { normalize, lineAt, noteModel, startsOf, blocksOf, widenModelLines } = require("./excerpt");
const { FLASH_MS, CHANGE_MS, FLASH, CHANGE, FLASH_DURATION_PROPERTY, FLASH_TIMER_PROPERTY, ensureFlashStyle, flashElement } = require("./flash");
const { t } = require("../runtime/i18n");

const SECTION_WAIT_MS = 1000;
const SECTION_SETTLE_MS = 300;
const SECTION_FALLBACK_MS = 600;
const MARKERS = /(?:^|\s)\^orbit-[A-Za-z0-9-]+(?=\s*$)|<!--\s*orbit-[\s\S]*?-->/g;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const KEY = /^[0-9a-f]{16}$/;

const keyText = line => String(line ?? "").replace(MARKERS, " ").replace(/\s+/g, " ").trim();
const hash = text => createHash("sha256").update(text).digest("hex").slice(0, 16);
function lineKey(line) { const text = keyText(line); return text ? hash(text) : ""; }
function blockKey(lines) {
  const list = Array.isArray(lines) ? lines : String(lines ?? "").split("\n");
  const text = list.map(keyText).filter(Boolean).join("\n");
  return text ? hash(text) : "";
}
function contentKeys(text, start, end = start) {
  const model = noteModel(text), lines = model.lines;
  if (!Number.isInteger(start) || start < 0 || start >= lines.length) return {};
  const span = widenModelLines(model, start, Math.min(Math.max(end, start), lines.length - 1));
  let first = start; while (first < lines.length - 1 && !keyText(lines[first]) && first < (span?.end ?? start)) first++;
  const result = {}, line = lineKey(lines[first]), block = span ? blockKey(lines.slice(span.start, span.end + 1)) : "";
  if (line) result.lineKey = line;
  if (block) result.blockKey = block;
  return result;
}

const integer = value => Number.isSafeInteger(value) && value >= 0;
const nearest = (hits, line) => hits.length ? hits.reduce((best, hit) => Math.abs(hit - line) < Math.abs(best - line) ? hit : best) : null;
const sameQuote = (a, b) => a === b || normalize(a).replace(/\s+/g, " ").trim() === normalize(b).replace(/\s+/g, " ").trim();
function topLine(lines) {
  let start = 0;
  if (lines[0] === "---") { let end = 1; while (end < lines.length && lines[end] !== "---" && lines[end] !== "...") end++; if (end < lines.length) start = end + 1; }
  while (start < lines.length - 1 && !lines[start].trim()) start++;
  return start;
}

const modelKeys = new WeakMap();
function keysOf(model) {
  let keys = modelKeys.get(model);
  if (!keys) modelKeys.set(model, (keys = { lines: new Map(), spans: new Map() }));
  return keys;
}
function lineKeyAt(model, index) {
  const { lines } = keysOf(model);
  if (!lines.has(index)) lines.set(index, lineKey(model.lines[index]));
  return lines.get(index);
}
function spanKeyOf(model, start, end) {
  const { spans } = keysOf(model), id = `${start}:${end}`;
  if (!spans.has(id)) spans.set(id, blockKey(model.lines.slice(start, end + 1)));
  return spans.get(id);
}
function hintedLineInBlock(model, target, wantLine, wantBlock) {
  if (!wantLine || !integer(target.line) || target.line >= model.lines.length || lineKeyAt(model, target.line) !== wantLine) return null;
  if (!wantBlock) return { line: target.line, block: null };
  const block = blocksOf(model).find(item => item.start <= target.line && item.end >= target.line);
  return block && spanKeyOf(model, block.start, block.end) === wantBlock ? { line: target.line, block } : null;
}

function resolveTarget(text, target = {}) {
  const model = noteModel(text), source = model.source, lines = model.lines, starts = startsOf(model), last = lines.length - 1;
  const hint = integer(target.line) ? Math.min(target.line, last) : integer(target.from) && target.from <= source.length ? lineAt(starts, target.from) : 0;
  const span = (lineFrom, lineTo, found, exact) => {
    const widened = widenModelLines(model, lineFrom, lineTo) || { start: lineFrom, end: lineTo };
    const start = Math.min(widened.start, lineFrom), end = Math.max(widened.end, lineTo);
    return { from: starts[start], to: starts[end] + lines[end].length, line: start, endLine: end, range: false, exact, found };
  };
  const ranged = (from, to, found, exact) => ({ from, to, line: lineAt(starts, from), endLine: lineAt(starts, Math.max(from, to - 1)), range: true, exact, found });
  const length = integer(target.endLine) && integer(target.line) && target.endLine >= target.line ? target.endLine - target.line : 0;
  const quote = typeof target.quote === "string" && target.quote.trim() ? normalize(target.quote) : "";

  if (integer(target.from) && integer(target.to) && target.to > target.from && target.to <= source.length) {
    if (!quote || sameQuote(source.slice(target.from, target.to), quote)) return ranged(target.from, target.to, "range", true);
  }
  const blockId = typeof target.blockId === "string" ? target.blockId.replace(/^\^/, "").trim() : "";
  if (blockId && /^[A-Za-z0-9-]+$/.test(blockId)) {
    const anchor = `^${blockId}`;
    const endsWithAnchor = line => {
      const text = line.trimEnd();
      return text.endsWith(anchor) && (text.length === anchor.length || /\s/u.test(text[text.length - anchor.length - 1]));
    };
    const hits = lines.map((line, index) => endsWithAnchor(line) ? index : -1).filter(index => index >= 0);
    const hit = nearest(hits, hint);
    if (hit !== null) return span(hit, hit, "blockId", hits.length === 1 && (!integer(target.line) || hit === target.line));
  }
  const wantLine = typeof target.lineKey === "string" && KEY.test(target.lineKey) ? target.lineKey : "";
  const wantBlock = typeof target.blockKey === "string" && KEY.test(target.blockKey) ? target.blockKey : "";
  const hinted = hintedLineInBlock(model, target, wantLine, wantBlock);
  if (hinted) return hinted.block ? span(hinted.line, Math.max(hinted.line, hinted.block.end), "key", true) : span(hinted.line, hinted.line + Math.min(length, last - hinted.line), "key", true);
  if (wantLine || wantBlock) {
    const list = blocksOf(model), blockOf = new Map(), blockHits = [];
    for (const block of list) {
      if (!wantBlock) break;
      if (spanKeyOf(model, block.start, block.end) === wantBlock) blockHits.push(block);
    }
    if (wantBlock && !blockHits.length) for (let index = 0; index + 1 < list.length; index++) {
      const a = list[index], b = list[index + 1];
      if (spanKeyOf(model, a.start, b.end) === wantBlock) blockHits.push({ start: a.start, end: b.end });
    }
    for (const block of blockHits) for (let line = block.start; line <= block.end; line++) blockOf.set(line, block);
    if (wantLine) {
      const hits = lines.map((line, index) => lineKeyAt(model, index) === wantLine ? index : -1).filter(index => index >= 0);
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
  if (quote) {
    const hits = []; for (let at = source.indexOf(quote); at >= 0 && hits.length < 500; at = source.indexOf(quote, at + 1)) hits.push(at);
    if (hits.length) {
      const at = hits.reduce((best, hit) => Math.abs(lineAt(starts, hit) - hint) < Math.abs(lineAt(starts, best) - hint) ? hit : best);
      return ranged(at, at + quote.length, "quote", false);
    }
  }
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
  const kit = flashKit(), doc = cm.state.doc, shift = doc.length && doc.sliceString(0, 1) === "\uFEFF" ? 1 : 0;
  ensureFlashStyle(cm.dom?.ownerDocument);
  if (!kit.installed.has(cm)) {
    if (cm.state.field(kit.field, false) === undefined) cm.dispatch({ effects: kit.StateEffect.appendConfig.of(kit.field) });
    kit.installed.add(cm);
  }
  const clamp = value => Math.max(0, Math.min(doc.length, value + shift));
  const decorations = [], first = Math.min(doc.lines, line + 1), lastLine = Math.min(doc.lines, endLine + 1);
  const style = { attributes: { style: `${FLASH_DURATION_PROPERTY}: ${flashMs}ms` } };
  if (range && to > from) decorations.push(kit.Decoration.mark({ class: FLASH, ...style }).range(clamp(from), clamp(to)));
  else for (let number = first; number <= lastLine; number++) decorations.push(kit.Decoration.line({ class: FLASH, ...style }).range(doc.line(number).from));
  const anchor = clamp(range ? from : doc.line(first).from);
  const effects = [kit.set.of(kit.Decoration.set(decorations, true))];
  if (center) effects.push(kit.EditorView.scrollIntoView(anchor, { y: "center" }));
  cm.dispatch({ effects });
  require("../runtime/frame").nextFrame(cm.dom?.ownerDocument?.defaultView || globalThis, () => {
    for (const widget of cm.contentDOM?.querySelectorAll?.(".cm-embed-block, .cm-table-widget, .math-block, .cm-callout") || []) {
      let pos = -1; try { pos = cm.posAtDOM(widget); } catch { continue; }
      if (pos >= clamp(range ? from : doc.line(first).from) && pos <= clamp(range ? to : doc.line(lastLine).to)) flashElement(widget, { flashMs, scroll: false });
    }
  });
  clearFlashLater(cm, kit, flashMs);
}

function clearFlashLater(cm, kit, flashMs) {
  clearTimeout(cm[FLASH_TIMER_PROPERTY]);
  cm[FLASH_TIMER_PROPERTY] = setTimeout(() => {
    try {
      cm.dispatch({ effects: kit.set.of(kit.Decoration.none) });
    } catch {}
  }, flashMs);
}

function flashChanges(cm, { lines = [], marks = [] } = {}, flashMs = CHANGE_MS, center = true) {
  const kit = flashKit(), doc = cm.state.doc, shift = doc.length && doc.sliceString(0, 1) === "\uFEFF" ? 1 : 0;
  ensureFlashStyle(cm.dom?.ownerDocument);
  if (!kit.installed.has(cm)) {
    if (cm.state.field(kit.field, false) === undefined) cm.dispatch({ effects: kit.StateEffect.appendConfig.of(kit.field) });
    kit.installed.add(cm);
  }
  const style = { attributes: { style: `${FLASH_DURATION_PROPERTY}: ${flashMs}ms` } }, decorations = [], starts = [];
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
  clearFlashLater(cm, kit, flashMs);
  return decorations.length;
}
function sectionTiming(view) {
  const { windowTiming, hiddenWindow } = require("../runtime/frame");
  const win = view.containerEl?.ownerDocument?.defaultView || globalThis;
  const timing = windowTiming(win);
  return { hidden: hiddenWindow(win), now: timing.monotonicNow, frame: () => new Promise(resolve => timing.nextFrame(resolve)) };
}

async function flashSections(view, lines, flashMs = CHANGE_MS) {
  const wanted = [...new Set(lines)].filter(Number.isInteger).sort((a, b) => a - b);
  if (!wanted.length) return 0;
  const timing = sectionTiming(view);
  try { view.previewMode?.applyScroll?.(wanted[0]); } catch {}
  if (timing.hidden) return 0;
  ensureFlashStyle(view.containerEl?.ownerDocument);
  const started = timing.now(), done = new Set();
  let first = true;
  while (timing.now() - started < SECTION_WAIT_MS) {
    await timing.frame();
    for (const section of view.previewMode?.renderer?.sections || []) {
      const span = sectionLines(section), el = section?.el;
      if (!span || !el || done.has(el) || !el.isConnected || !el.offsetHeight || !wanted.some(line => line >= span.start && line <= span.end)) continue;
      done.add(el);
      flashElement(el, { flashMs, scroll: first, block: "center", className: CHANGE }); first = false;
    }
    if (done.size && timing.now() - started > SECTION_SETTLE_MS) break;
  }
  return done.size;
}
const sectionLines = section => {
  const start = Number.isInteger(section?.lineStart) ? section.lineStart : section?.start?.line, end = Number.isInteger(section?.lineEnd) ? section.lineEnd : section?.end?.line;
  return Number.isInteger(start) ? { start, end: Number.isInteger(end) ? end : start } : null;
};
async function flashPreview(view, { line, endLine }, flashMs) {
  const timing = sectionTiming(view);
  try { view.previewMode?.applyScroll?.(line); } catch {}
  if (timing.hidden) return false;
  const started = timing.now();
  let sections = [];
  while (timing.now() - started < SECTION_WAIT_MS) {
    await timing.frame();
    const all = (view.previewMode?.renderer?.sections || []).map(section => ({ el: section?.el, lines: sectionLines(section) })).filter(section => section.el && section.lines);
    sections = all.filter(section => section.lines.end >= line && section.lines.start <= endLine && section.el.isConnected && section.el.offsetHeight > 0);
    if (sections.length) break;
    if (timing.now() - started > SECTION_FALLBACK_MS && all.length) {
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
const frameAfter = win => new Promise(resolve => require("../runtime/frame").nextFrame(win || globalThis, resolve));
function inView(cm, pos) {
  try { const at = cm.coordsAtPos(pos), box = cm.scrollDOM.getBoundingClientRect(); return Boolean(at) && at.top >= box.top && at.bottom <= box.bottom; } catch { return true; }
}

async function revealInNote(app, { path, line, endLine, from, to, quote, lineKey: lineHash, blockKey: blockHash, blockId, heading, flash = true } = {},
  { flashMs = FLASH_MS, newLeaf = false, focus = true } = {}) {
  const file = typeof path === "string" && path ? app.vault.getAbstractFileByPath(path) : null;
  if (!file || file.children !== undefined || typeof file.extension !== "string") throw new Error(t("The note {path} is unavailable. It may have been moved or deleted.", { path: path || "?" }));
  const leaf = leafFor(app, file, newLeaf);
  try { await leaf.loadIfDeferred?.(); } catch {}
  const already = leaf.view?.file?.path === file.path;
  let text;
  try { text = await app.vault.cachedRead(file); } catch { throw new Error(t("The note {path} is unavailable. It may have been moved or deleted.", { path })); }
  const target = { line, endLine, from, to, quote, lineKey: lineHash, blockKey: blockHash, blockId, heading };
  let found = resolveTarget(text, target);
  if (!already) await leaf.openFile(file, { active: focus, eState: { line: found.line } });
  if (focus) { try { app.workspace.setActiveLeaf(leaf, { focus: true }); } catch {} }
  try { await app.workspace.revealLeaf?.(leaf); } catch {}
  const view = leaf.view, mode = view?.getMode?.();
  if (mode === "source" && view.editor?.cm) {
    const cm = view.editor.cm, live = normalize(cm.state.doc.toString());
    if (live !== noteModel(text).source) found = resolveTarget(live, target);
    const span = () => { const doc = cm.state.doc, first = Math.min(doc.lines, found.line + 1), last = Math.min(doc.lines, found.endLine + 1); return [doc.line(first).from, doc.line(last).to]; };
    try { unfoldEditor(cm, ...span()); } catch {}
    const scroll = () => cm.dispatch({ effects: flashKit().EditorView.scrollIntoView(Math.min(cm.state.doc.length, found.range ? found.from : span()[0]), { y: "center" }) });
    if (flash) flashEditor(cm, found, flashMs); else scroll();
    await frameAfter(cm.dom?.ownerDocument?.defaultView);
    try { if (!inView(cm, Math.min(cm.state.doc.length, found.range ? found.from : span()[0]))) scroll(); } catch {}
  } else if (mode === "preview") {
    if (already) { try { view.setEphemeralState?.({ line: found.line }); } catch {} }
    try { unfoldPreview(view, found.line); } catch {}
    if (flash) await flashPreview(view, found, flashMs);
    else { try { view.previewMode?.applyScroll?.(found.line); } catch {} }
  } else if (already) {
    try { view?.setEphemeralState?.({ line: found.line }); } catch {}
  }
  const result = { ok: true, from: found.from, to: found.to, exact: found.exact, line: found.line, endLine: found.endLine, found: found.found };
  Object.defineProperty(result, "leaf", { value: leaf, enumerable: false });
  return result;
}

module.exports = { revealInNote, openPlace, clickMode, leafFor, flashElement, flashChanges, flashSections, resolveTarget, lineKey, blockKey, contentKeys, keyText, CHANGE_MS, SECTION_WAIT_MS };
