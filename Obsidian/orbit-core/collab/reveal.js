"use strict";

const { createHash } = require("node:crypto");
const { normalize, lineAt, noteModel, startsOf, blocksOf, widenModelLines } = require("./excerpt");
const { FLASH_MS, CHANGE_MS, FLASH, CHANGE, FLASH_DURATION_PROPERTY, FLASH_TIMER_PROPERTY, ensureFlashStyle, flashElement } = require("./flash");
const { t } = require("../runtime/i18n");

const SECTION_WAIT_MS = 1000, SECTION_SETTLE_MS = 300, SECTION_FALLBACK_MS = 600;
const MARKERS = /(?:^|\s)\^orbit-[A-Za-z0-9-]+(?=\s*$)|<!--\s*orbit-[\s\S]*?-->/g;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const KEY = /^[0-9a-f]{16}$/;
const MODES = new Set(["reuse", "current", "tab", "split", "window"]);
const SHARED_FLASH_KEY = Symbol.for("orbit.revealFlash.v1");
const FLASH_CLEAR_PROPERTY = Symbol.for("orbit.revealFlashClear.v1");

const keyText = line => String(line ?? "").replace(MARKERS, " ").replace(/\s+/g, " ").trim();
const hash = text => createHash("sha256").update(text).digest("hex").slice(0, 16);
const lineKey = line => { const s = keyText(line); return s ? hash(s) : ""; };
const blockKey = lines => { const s = (Array.isArray(lines) ? lines : String(lines ?? "").split("\n")).map(keyText).filter(Boolean).join("\n"); return s ? hash(s) : ""; };
const integer = v => Number.isSafeInteger(v) && v >= 0;
const nearest = (hits, line) => (hits.length ? hits.reduce((best, h) => (Math.abs(h - line) < Math.abs(best - line) ? h : best)) : null);
const sameQuote = (a, b) => a === b || normalize(a).replace(/\s+/g, " ").trim() === normalize(b).replace(/\s+/g, " ").trim();

function contentKeys(text, start, end = start) {
  const model = noteModel(text), lines = model.lines;
  if (!Number.isInteger(start) || start < 0 || start >= lines.length) return {};
  const span = widenModelLines(model, start, Math.min(Math.max(end, start), lines.length - 1));
  let first = start;
  while (first < lines.length - 1 && !keyText(lines[first]) && first < (span?.end ?? start)) first++;
  const result = {}, line = lineKey(lines[first]), block = span ? blockKey(lines.slice(span.start, span.end + 1)) : "";
  if (line) result.lineKey = line;
  if (block) result.blockKey = block;
  return result;
}

function topLine(lines) {
  let start = 0;
  if (lines[0] === "---") { let end = 1; while (end < lines.length && lines[end] !== "---" && lines[end] !== "...") end++; if (end < lines.length) start = end + 1; }
  while (start < lines.length - 1 && !lines[start].trim()) start++;
  return start;
}

const modelKeys = new WeakMap();
const keysOf = m => { let k = modelKeys.get(m); if (!k) modelKeys.set(m, (k = { lines: new Map(), spans: new Map() })); return k; };
const lineKeyAt = (m, i) => { const { lines } = keysOf(m); if (!lines.has(i)) lines.set(i, lineKey(m.lines[i])); return lines.get(i); };
const spanKeyOf = (m, s, e) => { const { spans } = keysOf(m), id = `${s}:${e}`; if (!spans.has(id)) spans.set(id, blockKey(m.lines.slice(s, e + 1))); return spans.get(id); };

function resolveTarget(text, target = {}) {
  const model = noteModel(text), source = model.source, lines = model.lines, starts = startsOf(model), last = lines.length - 1;
  const hint = integer(target.line) ? Math.min(target.line, last) : integer(target.from) && target.from <= source.length ? lineAt(starts, target.from) : 0;
  const span = (lineFrom, lineTo, found, exact) => {
    const w = widenModelLines(model, lineFrom, lineTo) || { start: lineFrom, end: lineTo };
    const start = Math.min(w.start, lineFrom), end = Math.max(w.end, lineTo);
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
    const hits = lines.map((l, i) => { const s = l.trimEnd(); return s.endsWith(anchor) && (s.length === anchor.length || /\s/u.test(s[s.length - anchor.length - 1])) ? i : -1; }).filter(i => i >= 0);
    const hit = nearest(hits, hint);
    if (hit !== null) return span(hit, hit, "blockId", hits.length === 1 && (!integer(target.line) || hit === target.line));
  }
  const wantLine = typeof target.lineKey === "string" && KEY.test(target.lineKey) ? target.lineKey : "";
  const wantBlock = typeof target.blockKey === "string" && KEY.test(target.blockKey) ? target.blockKey : "";
  if (wantLine && integer(target.line) && target.line < lines.length && lineKeyAt(model, target.line) === wantLine) {
    const block = wantBlock ? blocksOf(model).find(b => b.start <= target.line && b.end >= target.line && spanKeyOf(model, b.start, b.end) === wantBlock) : null;
    if (!wantBlock || block) return block ? span(target.line, Math.max(target.line, block.end), "key", true) : span(target.line, target.line + Math.min(length, last - target.line), "key", true);
  }
  if (wantLine || wantBlock) {
    const list = blocksOf(model), blockOf = new Map(), blockHits = [];
    if (wantBlock) {
      for (const b of list) if (spanKeyOf(model, b.start, b.end) === wantBlock) blockHits.push(b);
      if (!blockHits.length) for (let i = 0; i + 1 < list.length; i++) if (spanKeyOf(model, list[i].start, list[i + 1].end) === wantBlock) blockHits.push({ start: list[i].start, end: list[i + 1].end });
      for (const b of blockHits) for (let l = b.start; l <= b.end; l++) blockOf.set(l, b);
    }
    if (wantLine) {
      const hits = lines.map((_, i) => (lineKeyAt(model, i) === wantLine ? i : -1)).filter(i => i >= 0);
      const inBlock = hits.filter(i => blockOf.has(i)), hit = nearest(inBlock.length ? inBlock : hits, hint);
      if (hit !== null) {
        const block = blockOf.get(hit), exact = hit === target.line && (!wantBlock || Boolean(block));
        return block ? span(hit, Math.max(hit, block.end), "key", exact) : span(hit, hit + Math.min(length, last - hit), "key", exact);
      }
    }
    if (blockHits.length) {
      const hit = blockHits.reduce((best, b) => (Math.abs(b.start - hint) < Math.abs(best.start - hint) ? b : best));
      return span(hit.start, hit.end, "key", hit.start === target.line);
    }
  }
  if (quote) {
    const hits = [];
    for (let at = source.indexOf(quote); at >= 0 && hits.length < 500; at = source.indexOf(quote, at + 1)) hits.push(at);
    if (hits.length) {
      const at = hits.reduce((best, h) => (Math.abs(lineAt(starts, h) - hint) < Math.abs(lineAt(starts, best) - hint) ? h : best));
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
    const hit = lines.findIndex(l => { const m = HEADING.exec(l); return m && m[2].replace(MARKERS, "").trim() === heading; });
    if (hit >= 0) return span(hit, hit, "heading", !contentGiven);
  }
  const top = topLine(lines);
  return span(top, top, "top", false);
}

function flashKit() {
  const { StateEffect, StateField } = require("@codemirror/state");
  const { EditorView, Decoration } = require("@codemirror/view");
  const shared = globalThis[SHARED_FLASH_KEY];
  if (shared && shared.StateField === StateField && shared.Decoration === Decoration) return shared;
  const set = StateEffect.define();
  const field = StateField.define({
    create: () => Decoration.none,
    update(value, tr) { value = value.map(tr.changes); for (const e of tr.effects) if (e.is(set)) value = e.value; return value; },
    provide: src => EditorView.decorations.from(src),
  });
  const kit = { set, field, EditorView, Decoration, StateEffect, StateField, installed: new WeakSet() };
  globalThis[SHARED_FLASH_KEY] = kit;
  return kit;
}

function ensureFlashInstalled(cm, kit) {
  ensureFlashStyle(cm.dom?.ownerDocument);
  if (!kit.installed.has(cm)) {
    if (cm.state.field(kit.field, false) === undefined) cm.dispatch({ effects: kit.StateEffect.appendConfig.of(kit.field) });
    kit.installed.add(cm);
  }
}

function clearFlashLater(cm, kit, flashMs) {
  clearTimeout(cm[FLASH_TIMER_PROPERTY]);
  if (cm[FLASH_CLEAR_PROPERTY] && cm[FLASH_CLEAR_PROPERTY].kit !== kit) {
    try { cm[FLASH_CLEAR_PROPERTY].clear(); } catch {}
  }
  const clear = () => { try { cm.dispatch({ effects: kit.set.of(kit.Decoration.none) }); } catch {} };
  cm[FLASH_CLEAR_PROPERTY] = { kit, clear };
  cm[FLASH_TIMER_PROPERTY] = setTimeout(() => { clear(); if (cm[FLASH_CLEAR_PROPERTY]?.clear === clear) cm[FLASH_CLEAR_PROPERTY] = null; }, flashMs);
}

function flashEditor(cm, { from, to, line, endLine, range }, flashMs, center = true) {
  const kit = flashKit(), doc = cm.state.doc, shift = doc.length && doc.sliceString(0, 1) === "\uFEFF" ? 1 : 0;
  ensureFlashInstalled(cm, kit);
  const clamp = v => Math.max(0, Math.min(doc.length, v + shift));
  const decorations = [], first = Math.min(doc.lines, line + 1), lastLine = Math.min(doc.lines, endLine + 1);
  const style = { attributes: { style: `${FLASH_DURATION_PROPERTY}: ${flashMs}ms` } };
  if (range && to > from) decorations.push(kit.Decoration.mark({ class: FLASH, ...style }).range(clamp(from), clamp(to)));
  else for (let n = first; n <= lastLine; n++) decorations.push(kit.Decoration.line({ class: FLASH, ...style }).range(doc.line(n).from));
  const effects = [kit.set.of(kit.Decoration.set(decorations, true))];
  if (center) effects.push(kit.EditorView.scrollIntoView(clamp(range ? from : doc.line(first).from), { y: "center" }));
  cm.dispatch({ effects });
  require("../runtime/frame").nextFrame(cm.dom?.ownerDocument?.defaultView || globalThis, () => {
    for (const w of cm.contentDOM?.querySelectorAll?.(".cm-embed-block, .cm-table-widget, .math-block, .cm-callout") || []) {
      let pos = -1; try { pos = cm.posAtDOM(w); } catch { continue; }
      if (pos >= clamp(range ? from : doc.line(first).from) && pos <= clamp(range ? to : doc.line(lastLine).to)) flashElement(w, { flashMs, scroll: false });
    }
  });
  clearFlashLater(cm, kit, flashMs);
}

function flashChanges(cm, { lines = [], marks = [] } = {}, flashMs = CHANGE_MS, center = true) {
  const kit = flashKit(), doc = cm.state.doc, shift = doc.length && doc.sliceString(0, 1) === "\uFEFF" ? 1 : 0;
  ensureFlashInstalled(cm, kit);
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
  const win = view.containerEl?.ownerDocument?.defaultView || globalThis, timing = windowTiming(win);
  return { hidden: hiddenWindow(win), now: timing.monotonicNow, frame: () => new Promise(r => timing.nextFrame(r)) };
}
const sectionLines = s => { const a = Number.isInteger(s?.lineStart) ? s.lineStart : s?.start?.line, b = Number.isInteger(s?.lineEnd) ? s.lineEnd : s?.end?.line; return Number.isInteger(a) ? { start: a, end: Number.isInteger(b) ? b : a } : null; };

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
    for (const s of view.previewMode?.renderer?.sections || []) {
      const span = sectionLines(s), el = s?.el;
      if (!span || !el || done.has(el) || !el.isConnected || !el.offsetHeight || !wanted.some(l => l >= span.start && l <= span.end)) continue;
      done.add(el); flashElement(el, { flashMs, scroll: first, block: "center", className: CHANGE }); first = false;
    }
    if (done.size && timing.now() - started > SECTION_SETTLE_MS) break;
  }
  return done.size;
}

async function flashPreview(view, { line, endLine }, flashMs) {
  const timing = sectionTiming(view);
  try { view.previewMode?.applyScroll?.(line); } catch {}
  if (timing.hidden) return false;
  const started = timing.now();
  let sections = [];
  while (timing.now() - started < SECTION_WAIT_MS) {
    await timing.frame();
    const all = (view.previewMode?.renderer?.sections || []).map(s => ({ el: s?.el, lines: sectionLines(s) })).filter(s => s.el && s.lines);
    sections = all.filter(s => s.lines.end >= line && s.lines.start <= endLine && s.el.isConnected && s.el.offsetHeight > 0);
    if (sections.length) break;
    if (timing.now() - started > SECTION_FALLBACK_MS && all.length) {
      const best = all.filter(s => s.el.isConnected && s.el.offsetHeight > 0).reduce((p, s) => (!p || Math.abs(s.lines.start - line) < Math.abs(p.lines.start - line) ? s : p), null);
      if (best) { sections = [best]; break; }
    }
  }
  sections.forEach((s, i) => flashElement(s.el, { flashMs, scroll: i === 0, block: "center" }));
  return sections.length > 0;
}

const leafMode = n => (n === true ? "tab" : MODES.has(n) ? n : "reuse");
function leafFor(app, file, newLeaf) {
  const ws = app.workspace, mode = leafMode(newLeaf);
  if (mode === "reuse") {
    const showing = (ws.getLeavesOfType?.("markdown") || []).filter(l => l.view?.file?.path === file.path || (() => { try { return l.getViewState?.()?.state?.file === file.path; } catch { return false; } })());
    const main = showing.find(l => l.getRoot?.() === ws.rootSplit);
    if (main || showing[0]) return main || showing[0];
  }
  if (mode === "reuse" || mode === "current") {
    const recent = ws.getMostRecentLeaf?.(ws.rootSplit) || ws.getMostRecentLeaf?.();
    const type = recent?.view?.getViewType?.(), pinned = recent && (recent.pinned === true || recent.getViewState?.().pinned === true);
    if (recent && !pinned && recent.getRoot?.() === ws.rootSplit && (mode === "current" || ["markdown", "empty"].includes(type))) return recent;
  }
  return ws.getLeaf(mode === "split" || mode === "window" ? mode : "tab");
}
function clickMode(event, setting = "reuse") {
  if (event?.button === 1) return "tab";
  let mod = false;
  try { mod = event ? require("obsidian").Keymap?.isModEvent?.(event) : false; } catch {}
  if (mod) return mod === true ? "tab" : MODES.has(mod) ? mod : "tab";
  return MODES.has(setting) ? setting : "reuse";
}
const openPlace = (app, target, { mode = "reuse", event = null, ...opts } = {}) => revealInNote(app, target, { ...opts, newLeaf: clickMode(event, mode) });

function expandCallouts(root, match) {
  for (const c of root?.querySelectorAll?.(".callout.is-collapsed") || []) { if (match(c)) try { c.querySelector(".callout-title")?.click(); } catch {} }
}
function unfoldEditor(cm, from, to) {
  try {
    const { foldedRanges, unfoldEffect } = require("@codemirror/language"), effects = [];
    foldedRanges(cm.state).between(0, cm.state.doc.length, (s, e) => { if (s <= to && e >= from) effects.push(unfoldEffect.of({ from: s, to: e })); });
    if (effects.length) cm.dispatch({ effects });
  } catch {}
  expandCallouts(cm.contentDOM, el => { try { const pos = cm.posAtDOM(el); return pos >= from - 1 && pos <= to; } catch { return false; } });
}
function unfoldPreview(view, line) {
  const sections = (view.previewMode?.renderer?.sections || []).map(s => ({ el: s?.el, span: sectionLines(s) })).filter(i => i.el && i.span);
  const own = sections.find(i => i.span.start <= line && i.span.end >= line);
  if (own && !own.el.offsetHeight) {
    const folded = sections.filter(i => i.span.start < line && i.el.offsetHeight > 0 && i.el.querySelector?.(".is-collapsed .heading-collapse-indicator, .heading-collapse-indicator.is-collapsed")).at(-1);
    try { folded?.el.querySelector(".heading-collapse-indicator")?.click(); } catch {}
  }
  if (own) expandCallouts(own.el, () => true);
}

async function revealInNote(app, { path, line, endLine, from, to, quote, lineKey: lineHash, blockKey: blockHash, blockId, heading, flash = true } = {}, { flashMs = FLASH_MS, newLeaf = false, focus = true } = {}) {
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
  if (focus) try { app.workspace.setActiveLeaf(leaf, { focus: true }); } catch {}
  try { await app.workspace.revealLeaf?.(leaf); } catch {}
  const view = leaf.view, mode = view?.getMode?.();
  if (mode === "source" && view.editor?.cm) {
    const cm = view.editor.cm, live = normalize(cm.state.doc.toString());
    if (live !== noteModel(text).source) found = resolveTarget(live, target);
    const span = () => { const d = cm.state.doc; return [d.line(Math.min(d.lines, found.line + 1)).from, d.line(Math.min(d.lines, found.endLine + 1)).to]; };
    try { unfoldEditor(cm, ...span()); } catch {}
    const pos = () => Math.min(cm.state.doc.length, found.range ? found.from : span()[0]);
    const scroll = () => cm.dispatch({ effects: flashKit().EditorView.scrollIntoView(pos(), { y: "center" }) });
    if (flash) flashEditor(cm, found, flashMs); else scroll();
    await new Promise(r => require("../runtime/frame").nextFrame(cm.dom?.ownerDocument?.defaultView || globalThis, r));
    try { const at = cm.coordsAtPos(pos()), box = cm.scrollDOM.getBoundingClientRect(); if (at && (at.top < box.top || at.bottom > box.bottom)) scroll(); } catch {}
  } else if (mode === "preview") {
    if (already) try { view.setEphemeralState?.({ line: found.line }); } catch {}
    try { unfoldPreview(view, found.line); } catch {}
    if (flash) await flashPreview(view, found, flashMs); else try { view.previewMode?.applyScroll?.(found.line); } catch {}
  } else if (already) try { view?.setEphemeralState?.({ line: found.line }); } catch {}
  const result = { ok: true, from: found.from, to: found.to, exact: found.exact, line: found.line, endLine: found.endLine, found: found.found };
  Object.defineProperty(result, "leaf", { value: leaf, enumerable: false });
  return result;
}

module.exports = { revealInNote, openPlace, clickMode, leafFor, flashElement, flashChanges, flashSections, resolveTarget, lineKey, blockKey, contentKeys, keyText, CHANGE_MS, SECTION_WAIT_MS };
