"use strict";

const { t } = require("../runtime/i18n");
const { nextFrame, reportUncaught } = require("../runtime/frame");
const { normalized } = require("../collab/comment-anchor");
const { BLOCK_LABELS, BLOCK_ICONS } = require("./block-labels");
const { chip } = require("../ui/controls");
const { node } = require("./comment-panel");
const pick = require("./structure-pick");

const structures = () => require("../collab/structure");
const readingMarks = () => require("./reading-selection");
const KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter", "Escape", "Home", "End"]);
const STAND_X = 10, STAND_Y = 4, LABEL_GAP = 6, EDGE = 2, COMPACT_CHIP = 24;
const FOREIGN = ".orbit-comments-margin, .orbit-comments-popover, .orbit-comment-selection, .orbit-comments-structure-label, .orbit-ui-overlay";

const lineRange = (a, b) => b > a ? t("Lines {from}–{to}", { from: a + 1, to: b + 1 }) : t("Line {line}", { line: a + 1 });
function describe(block) {
  if (!block) return "";
  const ext = structures().extentOf(block), where = [...(block.headings || []), ...(block.kind === "heading" ? [block.title] : [])].join(" › ");
  return [t(BLOCK_LABELS[block.kind] || "Paragraph"), where, lineRange(ext.line, ext.endLine)].filter(Boolean).join(" · ");
}
function describeSpan(st, span) {
  if (!span) return "";
  const single = pick.exactBlock(st, span);
  return single ? describe(single) : [t("{count} structures", { count: Math.max(2, pick.spanBlocks(st, span).length) }), lineRange(span.line, span.endLine)].join(" · ");
}
const ownListItems = el => [...el.querySelectorAll("li")].filter(li => { const nest = li.closest(".internal-embed, .callout"); return !nest || !el.contains(nest); });

class StructureMode {
  constructor(plugin, view, { onExit = () => {} } = {}) {
    this.plugin = plugin; this.view = view; this.file = view.file; this.path = view.file?.path || ""; this.onExit = onExit;
    this.reading = view.getMode?.() === "preview"; this.alive = true; this.listeners = []; this.frame = this.drag = this.span = this.hovered = this.tag = null;
    this.composing = false; this.drawn = new Map(); this.doc = view.containerEl.ownerDocument; this.win = this.doc.defaultView;
    const snap = this.reading ? plugin.sourceSnapshots?.get(this.path) : null, raw = this.reading ? snap?.text : view.editor?.getValue?.();
    if (typeof raw !== "string" || (this.reading && snap.file !== this.file)) throw new Error(t("Comments are not available for this note: it is outside the shared workspace."));
    this.scroller = this.reading ? plugin.scrollerOf?.(view) || null : view.editor?.cm?.scrollDOM || null;
    if (!this.scroller) throw new Error(t("Open a Markdown note first."));
    this.useText(raw, snap);
    if (!pick.basicBlocks(this.parsed).length) throw new Error(t("This note has no structure to comment on yet."));
    try { this.enter(view, plugin); } catch (e) { this.fail(e, "start"); throw e; }
  }
  enter(view, plugin) {
    let pos = true; try { pos = this.win.getComputedStyle(this.scroller).position !== "static"; } catch {}
    this.hostClasses = ["orbit-comments-structure-host", ...(pos ? [] : ["is-static"])];
    this.scroller.classList.add(...this.hostClasses);
    this.layer = node(this.scroller, "div", "orbit-comments-structure-layer"); this.layer.setAttribute("aria-hidden", "true");
    this.box = node(this.layer, "div", "orbit-comments-structure-box is-selected"); this.box.hidden = true;
    this.hover = node(this.layer, "div", "orbit-comments-structure-box is-candidate"); this.hover.hidden = true;
    this.label = node(this.scroller, "div", "orbit-comments-structure-label"); this.label.setAttribute("aria-hidden", "true"); this.label.hidden = true;
    this.sink = node(view.containerEl, "div", "orbit-comments-structure-sink");
    this.sink.tabIndex = -1; this.sink.setAttribute("role", "application"); this.sink.setAttribute("aria-roledescription", t("Structure selection"));
    this.sink.setAttribute("aria-label", t("Select structures to comment on. Arrow keys move, Shift with an arrow adds the next structure, Left selects the enclosing structure, Right the first one inside, Enter comments, Tab reaches the comment button, Escape leaves."));
    this.status = node(this.sink, "div", "orbit-comments-structure-status"); this.status.setAttribute("role", "status"); this.status.setAttribute("aria-live", "polite");
    this.doc.body.classList.add("orbit-comments-structure-mode");
    this.listen(this.win, "keydown", e => this.key(e), true);
    for (const ev of ["pointerdown", "mousedown"]) this.listen(this.scroller, ev, e => this.press(e), true);
    for (const ev of ["click", "dblclick", "auxclick", "contextmenu"]) this.listen(this.scroller, ev, e => this.swallow(e), true);
    this.listen(this.scroller, "pointermove", e => this.moved(e), { passive: true });
    this.listen(this.scroller, "pointerleave", () => { if (this.hovered && !this.drag) { this.hovered = null; this.schedule(); } }, { passive: true });
    this.listen(this.win, "resize", () => this.schedule(), { passive: true });
    if (this.win.ResizeObserver) {
      this.resizer = new this.win.ResizeObserver(() => this.guard("resize", () => this.schedule()));
      this.resizer.observe(this.scroller);
      const inner = this.reading ? this.scroller.querySelector(".markdown-preview-sizer") : view.editor?.cm?.contentDOM;
      if (inner) this.resizer.observe(inner);
    }
    if (this.reading && this.win.MutationObserver) {
      this.mutations = new this.win.MutationObserver(() => this.guard("sections", () => this.schedule()));
      this.mutations.observe(this.scroller.querySelector(".markdown-preview-sizer") || this.scroller, { childList: true });
    }
    for (const n of ["layout-change", "file-open"]) { const ref = plugin.app.workspace.on(n, () => this.guard(n, () => this.check())); this.listeners.push(() => plugin.app.workspace.offref(ref)); }
    const start = this.startBlock(); if (start) this.select(start, start, { reveal: false });
    this.sink.focus({ preventScroll: true });
  }
  listen(t, ev, cb, opts) { const g = e => this.guard(ev, () => cb(e)); t.addEventListener(ev, g, opts); this.listeners.push(() => t.removeEventListener(ev, g, opts)); }
  guard(phase, run) { if (!this.alive) return undefined; try { return run(); } catch (e) { this.fail(e, phase); return undefined; } }
  fail(e, phase) { try { reportUncaught(this.win, e, "comments.structure-mode-failed", { phase: String(phase || "") }); } catch {} this.exit(); }
  useText(raw, snap = this.snapshot) { this.raw = raw; this.snapshot = snap; this.text = normalized(raw); this.shift = !this.reading && raw.startsWith("\uFEFF") ? 1 : 0; this.parsed = structures().parseStructure(this.text); }
  toolbar() { try { return this.plugin.toolbar(this.doc); } catch { return null; } }
  startBlock() {
    if (!this.reading) { const ed = this.view.editor, c = ed?.getCursor?.("from"); return pick.hitBlock(this.parsed, Math.max(0, (c ? ed.posToOffset(c) : 0) - this.shift)) || pick.stepBlock(this.parsed, null, 1); }
    const top = this.scroller.getBoundingClientRect().top;
    for (const e of this.sections()) if (e.el.getBoundingClientRect().bottom > top + 8) { const b = pick.hitLine(this.parsed, e.info.lineStart); if (b) return b; }
    return pick.stepBlock(this.parsed, null, 1);
  }
  sections() { return [...(this.plugin.readingSections?.get(this.path) || [])].filter(e => e.el?.isConnected && this.scroller.contains(e.el)).sort((a, b) => a.info.lineStart - b.info.lineStart); }
  check() { if (!this.alive) return; if (!this.view.containerEl.isConnected || this.view.file !== this.file || (this.view.getMode?.() === "preview") !== this.reading || !this.scroller.isConnected) this.exit(); else this.schedule(); }
  inside(e) { const t = e.target; return Boolean(t && this.scroller.contains(t) && !t.closest?.(FOREIGN) && !(t === this.scroller && Number.isFinite(e.offsetX) && e.offsetX >= this.scroller.clientWidth)); }
  blockAt(e) {
    if (!this.reading) {
      const cm = this.view.editor?.cm; if (!cm?.posAtCoords) return null;
      const c = cm.contentDOM.getBoundingClientRect(); if (e.clientY < c.top || e.clientY > c.bottom) return null;
      const pos = cm.posAtCoords({ x: e.clientX, y: e.clientY }, false);
      return Number.isInteger(pos) ? pick.hitBlock(this.parsed, Math.max(0, pos - this.shift)) : null;
    }
    const target = e.target, entry = this.sections().find(x => x.el.contains(target)); if (!entry) return null;
    const li = target.closest?.("li");
    if (li && entry.el.contains(li)) {
      const items = this.parsed.blocks.filter(b => b.kind === "item" && b.line >= entry.info.lineStart && b.endLine <= entry.info.lineEnd), idx = ownListItems(entry.el).indexOf(li);
      if (idx >= 0 && items[idx]) return items[idx];
    }
    return pick.hitLine(this.parsed, entry.info.lineStart);
  }
  swallow(e) { if (this.alive && !this.composing && this.inside(e)) { e.preventDefault(); e.stopPropagation(); if (e.type === "click" && e.detail >= 2 && this.span && !this.drag) void this.comment(); } }
  press(e) {
    if (!this.alive || this.composing || !this.inside(e)) return;
    e.preventDefault(); e.stopPropagation(); if (e.type !== "pointerdown" || e.button !== 0) return;
    this.focusSink(); const block = this.blockAt(e); if (!block) return;
    const extend = Boolean(this.span) && (e.shiftKey || e.metaKey || e.ctrlKey);
    const anchor = extend ? this.span.anchor : block;
    if (extend) this.select(anchor, block, { button: false }); else if (!pick.covers(this.span, block)) this.select(block, block, { button: false });
    this.drag = { anchor, from: block, last: block, moved: false };
    const move = n => this.guard("pointermove", () => this.dragged(n)), up = () => this.guard("pointerup", () => this.dropped());
    const evs = [["pointermove", move], ["pointerup", up], ["pointercancel", up]];
    for (const [ev, fn] of evs) this.win.addEventListener(ev, fn, true);
    this.drag.release = () => { for (const [ev, fn] of evs) this.win.removeEventListener(ev, fn, true); };
    this.doc.body.classList.add("orbit-comments-structure-dragging");
  }
  dragged(e) { const d = this.drag; if (!d || !this.alive) return; const b = this.blockAt(e); if (!b || b === d.last) return; d.last = b; if (b !== d.from || d.moved) { d.moved = true; this.select(d.anchor, b, { button: false }); } }
  dropped() { const d = this.drag; if (!d) return; this.drag = null; d.release?.(); this.doc.body.classList.remove("orbit-comments-structure-dragging"); if (this.alive) { this.focusSink(); this.showButton(); } }
  moved(e) {
    if (!this.alive || this.composing || this.drag || e.buttons || !this.inside(e)) return;
    const b = this.blockAt(e); if (!b || b === this.hovered) return;
    if (this.hovered && !pick.nestedIn(b, this.hovered) && pick.withinRect(this.clientRect(this.drawn.get(this.hover)), e.clientX, e.clientY)) return;
    this.hovered = b; this.schedule();
  }
  focusSink() { if (this.alive && this.doc.activeElement !== this.sink) this.sink.focus({ preventScroll: true }); }
  select(anchor, focus = anchor, { block = null, reveal = false, button = true } = {}) {
    if (!anchor || !this.alive) return;
    this.span = pick.spanOf(anchor, focus, block); this.status.textContent = describeSpan(this.parsed, this.span);
    this.schedule(); if (button) this.showButton(); if (reveal) this.reveal();
  }
  boxAnchor() { const a = () => { if (!this.alive || this.box.hidden || !this.box.isConnected) return null; const r = this.box.getBoundingClientRect(); return r.width > 0 && r.height > 0 ? r : null; }; a.ownerDocument = this.doc; return a; }
  showButton() {
    const tb = this.toolbar(); if (!tb) return;
    if (!this.alive || this.composing || this.drag || !this.span) { tb.hide(this); return; }
    tb.show({ source: this, path: this.path, anchor: this.boxAnchor(), title: this.status.textContent, activate: () => this.comment(), extra: { label: "Leave structure selection", icon: "x", alone: true, activate: () => this.exit() } });
  }
  reveal() {
    const sp = this.span; if (!sp) return;
    let v = null; try { v = this.verticalOf(sp); } catch {}
    const top = this.scroller.scrollTop, bot = top + this.scroller.clientHeight;
    if (v && v.top >= top + EDGE && v.bottom <= bot - 2 * LABEL_GAP) return;
    try { this.reading ? this.view.previewMode?.applyScroll?.(sp.line) : this.view.editor.scrollIntoView({ from: { line: sp.line, ch: 0 }, to: { line: sp.endLine, ch: 0 } }, true); } catch {}
    this.schedule();
  }
  schedule() { if (this.frame === null && this.alive) this.frame = nextFrame(this.win, () => { this.frame = null; this.guard("place", () => this.place()); }); }
  syncSnapshot() {
    if (!this.reading) return true;
    const next = this.plugin.sourceSnapshots?.get(this.path); if (!next || next === this.snapshot) return true;
    if (next.file !== this.file) return false;
    const before = this.span ? this.text.slice(this.span.from, this.span.to) : "", changed = normalized(next.text) !== this.text;
    this.useText(next.text, next);
    if (!changed || !this.span) return true;
    const at = before ? this.text.indexOf(before) : -1, span = at >= 0 && this.text.indexOf(before, at + 1) < 0 ? pick.remapSpan(this.parsed, at, at + before.length) : null;
    this.span = span; this.hovered = null; if (!span) this.toolbar()?.hide(this); return true;
  }
  editorUpdate(cm, up) { this.guard("update", () => this.applyUpdate(cm, up)); }
  applyUpdate(cm, up) {
    if (!this.alive || this.reading || cm !== this.view.editor?.cm) return;
    if (up.docChanged) {
      const sp = this.span, sh = this.shift, from = sp ? up.changes.mapPos(sp.from + sh, 1) : 0, to = sp ? up.changes.mapPos(sp.to + sh, -1) : 0;
      this.useText(cm.state.doc.toString()); this.hovered = null;
      if (sp) { const next = pick.remapSpan(this.parsed, Math.max(0, from - this.shift), Math.max(0, to - this.shift)); this.span = next; if (next) this.status.textContent = describeSpan(this.parsed, next); else this.toolbar()?.hide(this); }
    }
    if (up.docChanged || up.geometryChanged || up.heightChanged || up.viewportChanged) this.schedule();
  }
  column() {
    const sc = this.scroller, box = sc.getBoundingClientRect(), x = v => v - box.left + sc.scrollLeft;
    const min = sc.scrollLeft + EDGE, max = sc.scrollLeft + sc.clientWidth - EDGE;
    const target = this.reading ? sc.querySelector(".markdown-preview-sizer") || sc : this.view.editor.cm.contentDOM, rect = target.getBoundingClientRect();
    let padL = 0, padR = 0; try { const s = this.win.getComputedStyle(target); padL = parseFloat(s.paddingLeft) || 0; padR = parseFloat(s.paddingRight) || 0; } catch {}
    let floor = min;
    if (!this.reading) { const g = this.view.editor.cm.dom.querySelector?.(".cm-gutters")?.getBoundingClientRect?.(); if (g?.width > 0) floor = Math.max(floor, x(g.right) + EDGE); }
    return { left: x(rect.left) + padL, right: x(rect.right) - padR, min: floor, max };
  }
  verticalOf(span) {
    if (!span) return null;
    const sc = this.scroller, box = sc.getBoundingClientRect();
    if (!this.reading) {
      const cm = this.view.editor?.cm, doc = cm?.state?.doc; if (!doc) return null;
      const from = Math.min(doc.length, span.from + this.shift), to = Math.min(doc.length, Math.max(span.from, span.to) + this.shift), off = cm.documentTop - box.top + sc.scrollTop;
      return { top: cm.lineBlockAt(from).top + off, bottom: cm.lineBlockAt(to).bottom + off };
    }
    const rects = this.readingRects(span);
    return rects.length ? { top: Math.min(...rects.map(r => r.top)) - box.top + sc.scrollTop, bottom: Math.max(...rects.map(r => r.bottom)) - box.top + sc.scrollTop } : null;
  }
  readingRects(span) {
    const out = [];
    for (const e of this.sections()) {
      const { lineStart, lineEnd } = e.info; if (lineEnd < span.line || lineStart > span.endLine) continue;
      if (lineStart >= span.line && lineEnd <= span.endLine) { out.push(e.el.getBoundingClientRect()); continue; }
      const items = this.parsed.blocks.filter(b => b.kind === "item" && b.line >= lineStart && b.endLine <= lineEnd), chosen = items.filter(b => b.line >= span.line && b.endLine <= span.endLine);
      if (chosen.length) { const lis = ownListItems(e.el), rects = chosen.map(b => lis[items.indexOf(b)]?.getBoundingClientRect()).filter(Boolean); if (rects.length) { out.push(...rects); continue; } }
      out.push(...(this.innerRects(e, span) || [e.el.getBoundingClientRect()]));
    }
    return out.filter(r => r.width > 0 || r.height > 0);
  }
  innerRects(entry, ext) {
    const snap = this.snapshot; if (!snap) return null;
    try {
      const { sectionMap, sectionBounds, domRange } = readingMarks(), b = sectionBounds(snap, entry.info);
      if (ext.from <= b.from && ext.to >= b.to) return null;
      const ctx = sectionMap(entry, snap), map = ctx.renderMapping || ctx.mapping; if (!map) return null;
      const from = Math.max(ext.from, b.from), to = Math.min(ext.to, b.to);
      const m = typeof map.range === "function" ? map.range(from, to) : { from: Math.max(0, from - map.from), to: Math.min(map.length, to - map.from) };
      const range = m && m.to > m.from ? domRange(this.doc, ctx.nodes, m.from, m.to) : null;
      const rects = range ? [...range.getClientRects()].filter(r => r.width > 0 && r.height > 0) : [];
      return rects.length ? rects : null;
    } catch { return null; }
  }
  frameOf(span, col) {
    const v = this.verticalOf(span); if (!v || !col) return null;
    const left = Math.max(col.min, col.left - STAND_X), right = Math.min(col.max, col.right + STAND_X);
    return right - left < 8 ? null : { left, top: v.top - STAND_Y, width: right - left, height: Math.max(8, v.bottom - v.top + 2 * STAND_Y) };
  }
  draw(el, rect) {
    const key = rect ? [rect.left, rect.top, rect.width, rect.height].map(Math.round).join(",") : "";
    if (this.drawn.get(el)?.key === key) return;
    this.drawn.set(el, rect ? { key, left: Math.round(rect.left), top: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) } : { key });
    el.hidden = !rect;
    if (rect) Object.assign(el.style, { transform: `translate(${Math.round(rect.left)}px, ${Math.round(rect.top)}px)`, width: `${Math.round(rect.width)}px`, height: `${Math.round(rect.height)}px` });
  }
  clientRect(d) {
    if (!d || !Number.isFinite(d.left)) return null;
    const box = this.scroller.getBoundingClientRect(), left = d.left - this.scroller.scrollLeft + box.left, top = d.top - this.scroller.scrollTop + box.top;
    return { left, top, right: left + d.width, bottom: top + d.height };
  }
  place() {
    if (!this.alive) return;
    if (!this.view.containerEl.isConnected || this.view.file !== this.file || !this.scroller.isConnected || !this.syncSnapshot()) { this.exit(); return; }
    const col = this.span || this.hovered ? this.column() : null, frame = this.span ? this.frameOf(this.span, col) : null;
    const cand = this.hovered && !this.composing && !pick.covers(this.span, this.hovered) ? this.frameOf(pick.spanOf(this.hovered), col) : null;
    this.draw(this.box, frame); this.draw(this.hover, cand); this.placeLabel(frame, col);
    if (this.span && !this.composing && !this.drag) this.toolbar()?.schedulePlace?.();
  }
  placeLabel(frame, col) {
    if (!frame || !col) { if (!this.label.hidden) this.label.hidden = true; this.drawn.delete(this.label); return; }
    if (this.label.hidden) this.label.hidden = false;
    const single = pick.exactBlock(this.parsed, this.span);
    const text = single ? t(BLOCK_LABELS[single.kind] || "Paragraph") : t("{count} structures", { count: Math.max(2, pick.spanBlocks(this.parsed, this.span).length) });
    const icon = single ? BLOCK_ICONS[single.kind] || "pilcrow" : "layers", baseKey = `${text}\0${icon}`;
    if (this.tagBase !== baseKey) {
      this.tag?.remove(); this.tag = chip(this.label, { text, icon, tone: "accent", size: "s", title: text });
      this.tagLabel = this.tag.querySelector(".orbit-ui-chip-label") || [...this.tag.childNodes].find(n => n.nodeType === 3) || null;
      this.tagBase = baseKey; this.tagCompact = false; this.sizes = { full: this.label.offsetWidth || 0, compact: COMPACT_CHIP };
    }
    const spot = w => { const l = frame.left - LABEL_GAP - w, r = frame.left + frame.width + LABEL_GAP; return w && l >= col.min ? l : w && r + w <= col.max ? r : null; };
    let x = spot(this.sizes.full), compact = false; if (x === null) { x = spot(this.sizes.compact); compact = true; }
    if (x === null) { this.label.hidden = true; this.drawn.delete(this.label); return; }
    if (compact !== this.tagCompact) { this.tagCompact = compact; if (this.tagLabel?.nodeType === 1) this.tagLabel.hidden = compact; else if (this.tagLabel) this.tagLabel.textContent = compact ? "" : text; }
    const key = `${Math.round(x)},${Math.round(frame.top)}`;
    if (this.drawn.get(this.label)?.key === key) return;
    this.drawn.set(this.label, { key }); this.label.style.transform = `translate(${Math.round(x)}px, ${Math.round(frame.top)}px)`;
  }
  key(e) {
    if (!this.alive || e.isComposing) return;
    const act = this.doc.activeElement, mine = act === this.sink, onBtn = Boolean(act?.closest?.(".orbit-comment-selection"));
    if (e.key === "Escape" && !this.composing && (mine || onBtn)) { e.preventDefault(); e.stopPropagation(); this.exit(); return; }
    if (!mine || this.composing) return;
    if (e.key === "Tab" && !e.shiftKey && this.span) { const c = this.toolbar()?.control; if (c && !c.hidden) { e.preventDefault(); e.stopPropagation(); c.focus(); } return; }
    if (!KEYS.has(e.key)) return;
    e.preventDefault(); e.stopPropagation();
    const sp = this.span;
    if (e.key === "Enter") { if (sp) void this.comment(); return; }
    if (e.key === "Home" || e.key === "End") { const b = pick.stepBlock(this.parsed, null, e.key === "Home" ? 1 : -1); return this.select(b, b, { reveal: true }); }
    if (e.key === "ArrowLeft") { const g = pick.growSpan(this.parsed, sp); if (g) this.select(g.anchor, g.focus, { block: g.block, reveal: true }); return; }
    if (e.key === "ArrowRight") { const s = pick.shrinkSpan(this.parsed, sp); if (s) this.select(s.anchor, s.focus, { reveal: true }); return; }
    const next = pick.stepBlock(this.parsed, sp?.focus || null, e.key === "ArrowDown" ? 1 : -1);
    if (next) this.select(e.shiftKey && sp ? sp.anchor : next, next, { reveal: true });
  }
  async comment() {
    if (!this.alive || !this.span || this.composing) return false;
    const sp = this.span, mode = pick.exactBlock(this.parsed, sp) ? "structure" : "text", anchor = this.boxAnchor();
    const el = this.reading ? this.sections().find(e => e.info.lineStart <= sp.line && e.info.lineEnd >= sp.line)?.el || null : null;
    this.composing = true; this.hovered = null; this.toolbar()?.hide(this); this.schedule();
    const onEnd = () => this.exit();
    const ok = await this.plugin.run(() => this.reading ? this.plugin.captureReading(this.path, this.snapshot, sp.from, sp.to, anchor, el, mode, { onEnd })
      : this.plugin.captureOffsets(this.view, this.raw, sp.from, sp.to, anchor, { file: this.file, path: this.path }, mode, { onEnd }));
    if (!ok && this.alive) { this.composing = false; this.focusSink(); this.showButton(); this.schedule(); }
    return ok;
  }
  exit() {
    if (!this.alive) return;
    this.alive = false; if (typeof this.frame === "function") this.frame(); this.frame = null;
    if (this.drag) { try { this.drag.release?.(); } catch {} this.drag = null; }
    for (const off of this.listeners.splice(0)) { try { off(); } catch {} }
    try { this.resizer?.disconnect(); this.mutations?.disconnect(); } catch {}
    const focused = Boolean(this.sink) && this.doc.activeElement === this.sink;
    try { this.toolbar()?.hide(this); } catch {}
    for (const el of [this.layer, this.label, this.sink]) { try { el?.remove(); } catch {} }
    try { if (this.hostClasses) this.scroller.classList.remove(...this.hostClasses); } catch {}
    try { this.doc.body.classList.remove("orbit-comments-structure-mode", "orbit-comments-structure-dragging"); } catch {}
    try { this.onExit(this); } catch {}
    if (focused && !this.reading) { try { this.view.editor?.focus?.(); } catch {} }
  }
}

module.exports = { StructureMode, describe, describeSpan };
