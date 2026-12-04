"use strict";

const { t } = require("../runtime/i18n");
const { nextFrame, reportUncaught } = require("../runtime/frame");
const { normalized } = require("../collab/comment-anchor");
const { BLOCK_LABELS, BLOCK_ICONS } = require("./block-labels");
const { chip } = require("../ui/controls");
const pick = require("./structure-pick");

const structures = () => require("../collab/structure");
const readingMarks = () => require("./reading-selection");
const BOM = String.fromCharCode(0xfeff);
const KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter", "Escape", "Home", "End"]);
const STAND_OFF_X = 10, STAND_OFF_Y = 4, LABEL_GAP = 6, EDGE = 2;
const FOREIGN = ".orbit-comments-margin, .orbit-comments-popover, .orbit-comment-selection, .orbit-comments-structure-label, .orbit-ui-overlay";

function node(parent, tag, className, text) {
  const el = parent.ownerDocument.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  parent.appendChild(el);
  return el;
}

function describe(block) {
  if (!block) return "";
  const kind = t(BLOCK_LABELS[block.kind] || "Paragraph"), extent = structures().extentOf(block);
  const where = [...(block.headings || []), ...(block.kind === "heading" ? [block.title] : [])].join(" › ");
  const lines = extent.endLine > extent.line ? t("Lines {from}–{to}", { from: extent.line + 1, to: extent.endLine + 1 }) : t("Line {line}", { line: extent.line + 1 });
  return [kind, where, lines].filter(Boolean).join(" · ");
}

function describeSpan(structure, span) {
  if (!span) return "";
  const single = pick.exactBlock(structure, span);
  if (single) return describe(single);
  const count = Math.max(2, pick.spanBlocks(structure, span).length);
  const lines = span.endLine > span.line ? t("Lines {from}–{to}", { from: span.line + 1, to: span.endLine + 1 }) : t("Line {line}", { line: span.line + 1 });
  return [t("{count} structures", { count }), lines].join(" · ");
}

class StructureMode {
  constructor(plugin, view, { onExit = () => {} } = {}) {
    this.plugin = plugin; this.view = view; this.file = view.file; this.path = view.file?.path || ""; this.onExit = onExit;
    this.reading = view.getMode?.() === "preview"; this.alive = true; this.listeners = []; this.frame = null; this.composing = false; this.drag = null;
    this.doc = view.containerEl.ownerDocument; this.win = this.doc.defaultView;
    const snapshot = this.reading ? plugin.sourceSnapshots?.get(this.path) : null;
    const raw = this.reading ? snapshot?.text : view.editor?.getValue?.();
    if (typeof raw !== "string" || (this.reading && snapshot.file !== this.file)) throw new Error(t("Comments are not available for this note: it is outside the shared workspace."));
    this.scroller = this.reading ? plugin.scrollerOf?.(view) || null : view.editor?.cm?.scrollDOM || null;
    if (!this.scroller) throw new Error(t("Open a Markdown note first."));
    this.useText(raw, snapshot);
    if (!pick.basicBlocks(this.parsed).length) throw new Error(t("This note has no structure to comment on yet."));
    this.span = null; this.hovered = null; this.drawn = new Map(); this.tag = null; this.tagKey = ""; this.labelWidth = 0;
    try { this.enter(view, plugin); }
    catch (error) { this.fail(error, "start"); throw error; }
  }
  enter(view, plugin) {
    let positioned = true;
    try { positioned = this.win.getComputedStyle(this.scroller).position !== "static"; } catch {}
    this.hostClasses = ["orbit-comments-structure-host", ...(positioned ? [] : ["is-static"])];
    this.scroller.classList.add(...this.hostClasses);
    this.layer = node(this.scroller, "div", "orbit-comments-structure-layer"); this.layer.setAttribute("aria-hidden", "true");
    this.box = node(this.layer, "div", "orbit-comments-structure-box is-selected"); this.box.hidden = true;
    this.hover = node(this.layer, "div", "orbit-comments-structure-box is-candidate"); this.hover.hidden = true;
    this.label = node(this.scroller, "div", "orbit-comments-structure-label"); this.label.setAttribute("aria-hidden", "true"); this.label.hidden = true;
    this.sink = node(view.containerEl, "div", "orbit-comments-structure-sink");
    this.sink.tabIndex = -1; this.sink.setAttribute("role", "application");
    this.sink.setAttribute("aria-roledescription", t("Structure selection"));
    this.sink.setAttribute("aria-label", t("Select structures to comment on. Arrow keys move, Shift with an arrow adds the next structure, Left selects the enclosing structure, Right the first one inside, Enter comments, Tab reaches the comment button, Escape leaves."));
    this.status = node(this.sink, "div", "orbit-comments-structure-status"); this.status.setAttribute("role", "status"); this.status.setAttribute("aria-live", "polite");
    this.doc.body.classList.add("orbit-comments-structure-mode");
    this.listen(this.win, "keydown", event => this.key(event), true);
    for (const type of ["pointerdown", "mousedown"]) this.listen(this.scroller, type, event => this.press(event), true);
    for (const type of ["click", "dblclick", "auxclick", "contextmenu"]) this.listen(this.scroller, type, event => this.swallow(event), true);
    this.listen(this.scroller, "pointermove", event => this.moved(event), { passive: true });
    this.listen(this.scroller, "pointerleave", () => { if (this.hovered && !this.drag) { this.hovered = null; this.schedule(); } }, { passive: true });
    this.listen(this.win, "resize", () => this.schedule(), { passive: true });
    const Observer = this.win.ResizeObserver;
    if (Observer) {
      this.resizer = new Observer(() => this.guard("resize", () => this.schedule()));
      this.resizer.observe(this.scroller);
      const inner = this.reading ? this.scroller.querySelector(".markdown-preview-sizer") : view.editor?.cm?.contentDOM;
      if (inner) this.resizer.observe(inner);
    }
    const Mutations = this.win.MutationObserver;
    if (this.reading && Mutations) {
      const sizer = this.scroller.querySelector(".markdown-preview-sizer") || this.scroller;
      this.mutations = new Mutations(() => this.guard("sections", () => this.schedule()));
      this.mutations.observe(sizer, { childList: true });
    }
    const workspace = plugin.app.workspace;
    for (const name of ["layout-change", "file-open"]) {
      const ref = workspace.on(name, () => this.guard(name, () => this.check()));
      this.listeners.push(() => workspace.offref(ref));
    }
    const start = this.startBlock();
    if (start) this.select(start, start, { reveal: false });
    this.sink.focus({ preventScroll: true });
  }
  listen(target, type, callback, options) {
    const guarded = event => this.guard(type, () => callback(event));
    target.addEventListener(type, guarded, options); this.listeners.push(() => target.removeEventListener(type, guarded, options));
  }
  guard(phase, run) {
    if (!this.alive) return undefined;
    try { return run(); } catch (error) { this.fail(error, phase); return undefined; }
  }
  fail(error, phase) {
    try { reportUncaught(this.win, error, "comments.structure-mode-failed", { phase: String(phase || "") }); } catch {}
    this.exit();
  }
  useText(raw, snapshot = this.snapshot) {
    this.raw = raw; this.snapshot = snapshot; this.text = normalized(raw);
    this.shift = !this.reading && raw.startsWith(BOM) ? 1 : 0;
    this.parsed = structures().parseStructure(this.text);
  }
  toolbar() { try { return this.plugin.toolbar(this.doc); } catch { return null; } }
  startBlock() {
    if (!this.reading) {
      const editor = this.view.editor, cursor = editor?.getCursor?.("from"), offset = cursor ? editor.posToOffset(cursor) - this.shift : 0;
      return pick.hitBlock(this.parsed, Math.max(0, offset)) || pick.stepBlock(this.parsed, null, 1);
    }
    const top = this.scroller.getBoundingClientRect().top;
    for (const entry of this.sections()) {
      const rect = entry.el.getBoundingClientRect();
      if (rect.bottom > top + 8) { const block = pick.hitLine(this.parsed, entry.info.lineStart); if (block) return block; }
    }
    return pick.stepBlock(this.parsed, null, 1);
  }
  sections() {
    const entries = [...(this.plugin.readingSections?.get(this.path) || [])].filter(entry => entry.el?.isConnected && this.scroller.contains(entry.el));
    return entries.sort((a, b) => a.info.lineStart - b.info.lineStart);
  }
  check() {
    if (!this.alive) return;
    const mode = this.view.getMode?.() === "preview";
    if (!this.view.containerEl.isConnected || this.view.file !== this.file || mode !== this.reading || !this.scroller.isConnected) { this.exit(); return; }
    this.schedule();
  }
  inside(event) {
    const target = event.target;
    if (!target || !this.scroller.contains(target) || target.closest?.(FOREIGN)) return false;
    if (target === this.scroller && Number.isFinite(event.offsetX) && event.offsetX >= this.scroller.clientWidth) return false;
    return true;
  }
  blockAt(event) {
    if (!this.reading) {
      const cm = this.view.editor?.cm;
      if (!cm?.posAtCoords) return null;
      const content = cm.contentDOM.getBoundingClientRect();
      if (event.clientY < content.top || event.clientY > content.bottom) return null;
      const pos = cm.posAtCoords({ x: event.clientX, y: event.clientY }, false);
      return Number.isInteger(pos) ? pick.hitBlock(this.parsed, Math.max(0, pos - this.shift)) : null;
    }
    const target = event.target, entry = this.sections().find(item => item.el.contains(target));
    if (!entry) return null;
    const li = target.closest?.("li");
    if (li && entry.el.contains(li)) {
      const items = this.parsed.blocks.filter(block => block.kind === "item" && block.line >= entry.info.lineStart && block.endLine <= entry.info.lineEnd);
      const found = items[[...entry.el.querySelectorAll("li")].indexOf(li)];
      if (found) return found;
    }
    return pick.hitLine(this.parsed, entry.info.lineStart);
  }
  swallow(event) {
    if (!this.alive || this.composing || !this.inside(event)) return;
    event.preventDefault(); event.stopPropagation();
    if (event.type === "click" && event.detail >= 2 && this.span && !this.drag) void this.comment();
  }
  press(event) {
    if (!this.alive || this.composing || !this.inside(event)) return;
    event.preventDefault(); event.stopPropagation();
    if (event.type !== "pointerdown" || event.button !== 0) return;
    this.focusSink();
    const block = this.blockAt(event);
    if (!block) return;
    const extend = Boolean(this.span) && (event.shiftKey || event.metaKey || event.ctrlKey);
    let anchor = block;
    if (extend) { anchor = this.span.anchor; this.select(anchor, block, { button: false }); }
    else if (!pick.covers(this.span, block)) this.select(block, block, { button: false });
    this.drag = { anchor, from: block, last: block, moved: false };
    const move = next => this.guard("pointermove", () => this.dragged(next)), up = () => this.guard("pointerup", () => this.dropped());
    this.win.addEventListener("pointermove", move, true); this.win.addEventListener("pointerup", up, true); this.win.addEventListener("pointercancel", up, true);
    this.drag.release = () => { this.win.removeEventListener("pointermove", move, true); this.win.removeEventListener("pointerup", up, true); this.win.removeEventListener("pointercancel", up, true); };
    this.doc.body.classList.add("orbit-comments-structure-dragging");
  }
  dragged(event) {
    const drag = this.drag;
    if (!drag || !this.alive) return;
    const block = this.blockAt(event);
    if (!block || block === drag.last) return;
    drag.last = block;
    if (block === drag.from && !drag.moved) return;
    drag.moved = true;
    this.select(drag.anchor, block, { button: false });
  }
  dropped() {
    const drag = this.drag;
    if (!drag) return;
    this.drag = null; drag.release?.();
    this.doc.body.classList.remove("orbit-comments-structure-dragging");
    if (this.alive) { this.focusSink(); this.showButton(); }
  }
  moved(event) {
    if (!this.alive || this.composing || this.drag || event.buttons || !this.inside(event)) return;
    const block = this.blockAt(event);
    if (!block || block === this.hovered) return;
    if (this.hovered && !pick.nestedIn(block, this.hovered) && pick.withinRect(this.clientRect(this.drawn.get(this.hover)), event.clientX, event.clientY)) return;
    this.hovered = block; this.schedule();
  }
  focusSink() { if (this.alive && this.doc.activeElement !== this.sink) this.sink.focus({ preventScroll: true }); }
  select(anchor, focus = anchor, { block = null, reveal = false, button = true } = {}) {
    if (!anchor || !this.alive) return;
    this.span = pick.spanOf(anchor, focus, block);
    this.status.textContent = describeSpan(this.parsed, this.span);
    this.schedule();
    if (button) this.showButton();
    if (reveal) this.reveal();
  }
  showButton() {
    const toolbar = this.toolbar();
    if (!toolbar) return;
    if (!this.alive || this.composing || this.drag || !this.span) { toolbar.hide(this); return; }
    const anchor = () => { if (!this.alive || this.box.hidden || !this.box.isConnected) return null; const rect = this.box.getBoundingClientRect(); return rect.width > 0 && rect.height > 0 ? rect : null; };
    anchor.ownerDocument = this.doc;
    toolbar.show({ source: this, path: this.path, anchor, title: this.status.textContent, activate: () => this.comment(), extra: { label: "Leave structure selection", icon: "x", alone: true, activate: () => this.exit() } });
  }
  reveal() {
    const span = this.span;
    if (!span) return;
    let vertical = null;
    try { vertical = this.verticalOf(span); } catch { vertical = null; }
    const top = this.scroller.scrollTop, bottom = top + this.scroller.clientHeight;
    if (vertical && vertical.top >= top + EDGE && vertical.bottom <= bottom - 2 * LABEL_GAP) return;
    if (!this.reading) { try { this.view.editor.scrollIntoView({ from: { line: span.line, ch: 0 }, to: { line: span.endLine, ch: 0 } }, true); } catch {} }
    else { try { this.view.previewMode?.applyScroll?.(span.line); } catch {} }
    this.schedule();
  }
  schedule() {
    if (this.frame !== null || !this.alive) return;
    this.frame = nextFrame(this.win, () => { this.frame = null; this.guard("place", () => this.place()); });
  }
  syncSnapshot() {
    if (!this.reading) return true;
    const next = this.plugin.sourceSnapshots?.get(this.path);
    if (!next || next === this.snapshot) return true;
    if (next.file !== this.file) return false;
    const before = this.span ? this.text.slice(this.span.from, this.span.to) : "";
    const changed = normalized(next.text) !== this.text;
    this.useText(next.text, next);
    if (!changed || !this.span) return true;
    const at = before ? this.text.indexOf(before) : -1, unique = at >= 0 && this.text.indexOf(before, at + 1) < 0;
    const span = unique ? pick.remapSpan(this.parsed, at, at + before.length) : null;
    this.span = span; this.hovered = null;
    if (!span) this.toolbar()?.hide(this);
    return true;
  }
  editorUpdate(cm, update) { this.guard("update", () => this.applyUpdate(cm, update)); }
  applyUpdate(cm, update) {
    if (!this.alive || this.reading || cm !== this.view.editor?.cm) return;
    if (update.docChanged) {
      const span = this.span, shift = this.shift, raw = cm.state.doc.toString();
      const from = span ? update.changes.mapPos(span.from + shift, 1) : 0, to = span ? update.changes.mapPos(span.to + shift, -1) : 0;
      this.useText(raw);
      this.hovered = null;
      if (span) {
        const next = pick.remapSpan(this.parsed, Math.max(0, from - this.shift), Math.max(0, to - this.shift));
        this.span = next;
        if (next) this.status.textContent = describeSpan(this.parsed, next);
        else this.toolbar()?.hide(this);
      }
    }
    if (update.docChanged || update.geometryChanged || update.heightChanged || update.viewportChanged) this.schedule();
  }
  column() {
    const scroller = this.scroller, box = scroller.getBoundingClientRect(), x = value => value - box.left + scroller.scrollLeft;
    const min = scroller.scrollLeft + EDGE, max = scroller.scrollLeft + scroller.clientWidth - EDGE;
    const target = this.reading ? scroller.querySelector(".markdown-preview-sizer") || scroller : this.view.editor.cm.contentDOM;
    const rect = target.getBoundingClientRect();
    let padLeft = 0, padRight = 0;
    try { const style = this.win.getComputedStyle(target); padLeft = parseFloat(style.paddingLeft) || 0; padRight = parseFloat(style.paddingRight) || 0; } catch {}
    let floor = min;
    if (!this.reading) {
      const gutters = this.view.editor.cm.dom.querySelector?.(".cm-gutters"), rectOfGutters = gutters?.getBoundingClientRect?.();
      if (rectOfGutters && rectOfGutters.width > 0) floor = Math.max(floor, x(rectOfGutters.right) + EDGE);
    }
    return { left: x(rect.left) + padLeft, right: x(rect.right) - padRight, min: floor, max };
  }
  verticalOf(span) {
    if (!span) return null;
    const scroller = this.scroller, box = scroller.getBoundingClientRect();
    if (!this.reading) {
      const cm = this.view.editor?.cm, doc = cm?.state?.doc;
      if (!doc) return null;
      const from = Math.min(doc.length, span.from + this.shift), to = Math.min(doc.length, Math.max(span.from, span.to) + this.shift);
      const offset = cm.documentTop - box.top + scroller.scrollTop, first = cm.lineBlockAt(from), last = cm.lineBlockAt(to);
      return { top: first.top + offset, bottom: last.bottom + offset };
    }
    const rects = this.readingRects(span);
    if (!rects.length) return null;
    return { top: Math.min(...rects.map(rect => rect.top)) - box.top + scroller.scrollTop, bottom: Math.max(...rects.map(rect => rect.bottom)) - box.top + scroller.scrollTop };
  }
  readingRects(span) {
    const out = [];
    for (const entry of this.sections()) {
      const { lineStart, lineEnd } = entry.info;
      if (lineEnd < span.line || lineStart > span.endLine) continue;
      if (lineStart >= span.line && lineEnd <= span.endLine) { out.push(entry.el.getBoundingClientRect()); continue; }
      const items = this.parsed.blocks.filter(block => block.kind === "item" && block.line >= lineStart && block.endLine <= lineEnd);
      const chosen = items.filter(block => block.line >= span.line && block.endLine <= span.endLine);
      if (chosen.length) {
        const nodes = [...entry.el.querySelectorAll("li")], rects = chosen.map(block => nodes[items.indexOf(block)]?.getBoundingClientRect()).filter(Boolean);
        if (rects.length) { out.push(...rects); continue; }
      }
      out.push(...(this.innerRects(entry, span) || [entry.el.getBoundingClientRect()]));
    }
    return out.filter(rect => rect.width > 0 || rect.height > 0);
  }
  innerRects(entry, extent) {
    const snapshot = this.snapshot;
    if (!snapshot) return null;
    try {
      const { sectionMap, sectionBounds, domRange } = readingMarks(), bounds = sectionBounds(snapshot, entry.info);
      if (extent.from <= bounds.from && extent.to >= bounds.to) return null;
      const ctx = sectionMap(entry, snapshot), mapping = ctx.renderMapping || ctx.mapping;
      if (!mapping) return null;
      const from = Math.max(extent.from, bounds.from), to = Math.min(extent.to, bounds.to);
      const mapped = typeof mapping.range === "function" ? mapping.range(from, to) : { from: Math.max(0, from - mapping.from), to: Math.min(mapping.length, to - mapping.from) };
      const range = mapped && mapped.to > mapped.from ? domRange(this.doc, ctx.nodes, mapped.from, mapped.to) : null;
      const rects = range ? [...range.getClientRects()].filter(rect => rect.width > 0 && rect.height > 0) : [];
      return rects.length ? rects : null;
    } catch { return null; }
  }
  frameOf(span, column) {
    const vertical = this.verticalOf(span);
    if (!vertical || !column) return null;
    const left = Math.max(column.min, column.left - STAND_OFF_X), right = Math.min(column.max, column.right + STAND_OFF_X);
    if (right - left < 8) return null;
    return { left, top: vertical.top - STAND_OFF_Y, width: right - left, height: Math.max(8, vertical.bottom - vertical.top + 2 * STAND_OFF_Y) };
  }
  draw(el, rect) {
    const key = rect ? [rect.left, rect.top, rect.width, rect.height].map(value => Math.round(value)).join(",") : "";
    if (this.drawn.get(el)?.key === key) return;
    this.drawn.set(el, rect ? { key, left: Math.round(rect.left), top: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) } : { key });
    el.hidden = !rect;
    if (!rect) return;
    el.style.transform = `translate(${Math.round(rect.left)}px, ${Math.round(rect.top)}px)`;
    el.style.width = `${Math.round(rect.width)}px`; el.style.height = `${Math.round(rect.height)}px`;
  }
  clientRect(drawn) {
    if (!drawn || !Number.isFinite(drawn.left)) return null;
    const box = this.scroller.getBoundingClientRect(), left = drawn.left - this.scroller.scrollLeft + box.left, top = drawn.top - this.scroller.scrollTop + box.top;
    return { left, top, right: left + drawn.width, bottom: top + drawn.height };
  }
  place() {
    if (!this.alive) return;
    if (!this.view.containerEl.isConnected || this.view.file !== this.file || !this.scroller.isConnected || !this.syncSnapshot()) { this.exit(); return; }
    const column = this.span || this.hovered ? this.column() : null;
    const frame = this.span ? this.frameOf(this.span, column) : null;
    const candidate = this.hovered && !this.composing && !pick.covers(this.span, this.hovered) ? this.frameOf(pick.spanOf(this.hovered), column) : null;
    this.draw(this.box, frame); this.draw(this.hover, candidate);
    this.placeLabel(frame, column);
    if (this.span && !this.composing && !this.drag) this.toolbar()?.schedulePlace?.();
  }
  drawTag(compact) {
    const span = this.span, single = span ? pick.exactBlock(this.parsed, span) : null;
    const text = single ? t(BLOCK_LABELS[single.kind] || "Paragraph") : t("{count} structures", { count: Math.max(2, pick.spanBlocks(this.parsed, span).length) });
    const icon = single ? BLOCK_ICONS[single.kind] || "pilcrow" : "layers", key = JSON.stringify([text, icon, compact]);
    if (this.tag && key === this.tagKey) return this.tag;
    this.tag?.remove();
    this.tag = chip(this.label, { text: compact ? "" : text, icon, tone: "accent", size: "s", title: text });
    this.tagKey = key; this.labelWidth = 0;
    return this.tag;
  }
  placeLabel(frame, column) {
    if (!frame || !column) { if (!this.label.hidden) this.label.hidden = true; this.drawn.delete(this.label); return; }
    if (this.label.hidden) this.label.hidden = false;
    const sizeKey = JSON.stringify([this.status.textContent, this.span?.from, this.span?.to]);
    if (this.sizes?.key !== sizeKey) {
      this.drawTag(false); const full = this.label.offsetWidth || 0;
      this.drawTag(true); const compact = this.label.offsetWidth || 0;
      this.sizes = { key: sizeKey, full, compact };
    }
    const spot = width => { const left = frame.left - LABEL_GAP - width, right = frame.left + frame.width + LABEL_GAP; return width && left >= column.min ? left : width && right + width <= column.max ? right : null; };
    let x = spot(this.sizes.full), compact = false;
    if (x === null) { x = spot(this.sizes.compact); compact = true; }
    if (x === null) { this.label.hidden = true; this.drawn.delete(this.label); return; }
    this.drawTag(compact);
    const key = `${Math.round(x)},${Math.round(frame.top)}`;
    if (this.drawn.get(this.label)?.key === key) return;
    this.drawn.set(this.label, { key });
    this.label.style.transform = `translate(${Math.round(x)}px, ${Math.round(frame.top)}px)`;
  }
  key(event) {
    if (!this.alive || event.isComposing) return;
    const active = this.doc.activeElement, mine = active === this.sink, onButton = Boolean(active?.closest?.(".orbit-comment-selection"));
    if (event.key === "Escape" && !this.composing && (mine || onButton)) { event.preventDefault(); event.stopPropagation(); this.exit(); return; }
    if (!mine || this.composing) return;
    if (event.key === "Tab" && !event.shiftKey && this.span) {
      const control = this.toolbar()?.control;
      if (control && !control.hidden) { event.preventDefault(); event.stopPropagation(); control.focus(); }
      return;
    }
    if (!KEYS.has(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    const span = this.span, focus = span?.focus || null;
    if (event.key === "Enter") { if (span) void this.comment(); return; }
    if (event.key === "Home") { const first = pick.stepBlock(this.parsed, null, 1); return this.select(first, first, { reveal: true }); }
    if (event.key === "End") { const last = pick.stepBlock(this.parsed, null, -1); return this.select(last, last, { reveal: true }); }
    if (event.key === "ArrowLeft") { const grown = pick.growSpan(this.parsed, span); if (grown) this.select(grown.anchor, grown.focus, { block: grown.block, reveal: true }); return; }
    if (event.key === "ArrowRight") { const inner = pick.shrinkSpan(this.parsed, span); if (inner) this.select(inner.anchor, inner.focus, { reveal: true }); return; }
    const next = pick.stepBlock(this.parsed, focus, event.key === "ArrowDown" ? 1 : -1);
    if (!next) return;
    if (event.shiftKey && span) this.select(span.anchor, next, { reveal: true });
    else this.select(next, next, { reveal: true });
  }
  async comment() {
    if (!this.alive || !this.span || this.composing) return false;
    const span = this.span, single = pick.exactBlock(this.parsed, span), mode = single ? "structure" : "text";
    const anchor = () => { if (!this.alive || this.box.hidden || !this.box.isConnected) return null; const rect = this.box.getBoundingClientRect(); return rect.width > 0 && rect.height > 0 ? rect : null; };
    anchor.ownerDocument = this.doc;
    const plugin = this.plugin, view = this.view, path = this.path, snapshot = this.snapshot, raw = this.raw, file = this.file;
    const element = this.reading ? this.sections().find(entry => entry.info.lineStart <= span.line && entry.info.lineEnd >= span.line)?.el || null : null;
    this.composing = true; this.hovered = null; this.toolbar()?.hide(this); this.schedule();
    const onEnd = () => this.exit();
    const ok = await plugin.run(() => this.reading ? plugin.captureReading(path, snapshot, span.from, span.to, anchor, element, mode, { onEnd })
      : plugin.captureOffsets(view, raw, span.from, span.to, anchor, { file, path }, mode, { onEnd }));
    if (!ok && this.alive) { this.composing = false; this.focusSink(); this.showButton(); this.schedule(); }
    return ok;
  }
  exit() {
    if (!this.alive) return;
    this.alive = false;
    if (typeof this.frame === "function") this.frame();
    this.frame = null;
    if (this.drag) { try { this.drag.release?.(); } catch {} this.drag = null; }
    for (const off of this.listeners) { try { off(); } catch {} }
    this.listeners.length = 0;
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
