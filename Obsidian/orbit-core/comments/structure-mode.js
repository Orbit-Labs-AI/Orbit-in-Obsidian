"use strict";

const { t } = require("../runtime/i18n");
const { nextFrame, reportUncaught } = require("../runtime/frame");
const { composingKey } = require("../ui/composition");
const { normalized } = require("../collab/comment-anchor");
const { extentOf, parseStructure } = require("../collab/structure");
const { safe, node } = require("./comment-panel");

const chip = (...a) => require("../ui/controls").chip(...a);
const readingMarks = () => require("./reading-selection");

const BLOCK_LABELS = Object.freeze({
  paragraph: "Paragraph", list: "List", item: "List item", code: "Code block", math: "Formula",
  table: "Table", callout: "Callout", quote: "Quote", heading: "Section", embed: "Embed",
  footnote: "Footnote", html: "HTML block", rule: "Divider", comment: "Hidden comment", frontmatter: "Properties",
});
const BLOCK_ICONS = Object.freeze({
  paragraph: "pilcrow", list: "list", item: "list", code: "code", math: "sigma",
  table: "table", callout: "info", quote: "quote", heading: "heading", embed: "image",
  footnote: "footprints", html: "code", rule: "minus", comment: "eye-off", frontmatter: "list",
});
const BASIC_KINDS = Object.freeze(["paragraph", "heading", "item", "code", "math", "table", "callout", "quote", "embed", "footnote", "html", "rule", "comment"]);
const BASIC = new Set(BASIC_KINDS), OPAQUE = new Set(["code", "math", "html", "comment"]);
const KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter", "Escape", "Home", "End"]);
const HOVER_SLACK_PX = 6;
const FOREIGN = ".orbit-comments-margin, .orbit-comments-popover, .orbit-comment-selection, .orbit-comments-structure-label, .orbit-ui-overlay";

function lineAt(st, offset) {
  const s = st.starts;
  let lo = 0, hi = s.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (s[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

const basicBlocks = st => (st?.blocks || []).filter(b => BASIC.has(b.kind));

function blockOnLine(st, line) {
  const text = st.lines[line];
  if (text === undefined) return null;
  let found = null;
  for (const b of st.blocks) {
    if (b.line > line) break;
    if (BASIC.has(b.kind) && line >= b.line && line <= b.endLine) found = b;
  }
  return !found || text.trim() || OPAQUE.has(found.kind) ? found : null;
}

const hitBlock = (st, off) => (st?.blocks && Number.isFinite(off) ? blockOnLine(st, lineAt(st, Math.max(0, Math.min(Math.trunc(off), st.text.length)))) : null);
const hitLine = (st, line) => (st?.blocks && Number.isInteger(line) && line >= 0 && line < st.lines.length ? blockOnLine(st, line) : null);

function spanOf(anchor, focus = anchor, block = null) {
  if (!anchor) return null;
  const end = focus || anchor, a = extentOf(anchor), b = extentOf(end);
  return Object.freeze({
    anchor, focus: end, block: block || (anchor === end ? anchor : null),
    from: Math.min(a.from, b.from), to: Math.max(a.to, b.to),
    line: Math.min(a.line, b.line), endLine: Math.max(a.endLine, b.endLine),
  });
}

function nestedIn(inner, outer) {
  if (!inner || !outer || inner === outer) return false;
  const a = extentOf(inner), b = extentOf(outer);
  return a.from >= b.from && a.to <= b.to && (a.from > b.from || a.to < b.to);
}

const covers = (span, block) => {
  if (!span || !block) return false;
  const e = extentOf(block);
  return e.from >= span.from && e.to <= span.to;
};

const exactBlock = (st, span) => (!span ? null : span.block
  || (st?.blocks || []).find(b => b.kind !== "frontmatter" && extentOf(b).from === span.from && extentOf(b).to === span.to) || null);

function spanBlocks(st, span) {
  if (!span) return [];
  const out = [];
  for (const b of basicBlocks(st)) {
    const own = b.kind === "heading" ? { from: b.from, to: b.to } : extentOf(b);
    if (own.from < span.from || own.to > span.to) continue;
    const last = out.at(-1);
    if (!last || extentOf(last).from > own.from || own.to > extentOf(last).to) out.push(b);
  }
  return out;
}

function growSpan(st, span) {
  if (!span) return null;
  let best = null, size = Infinity;
  for (const b of st?.blocks || []) {
    if (b.kind === "frontmatter") continue;
    const e = extentOf(b);
    if (e.from > span.from || e.to < span.to || (e.from === span.from && e.to === span.to)) continue;
    if (e.to - e.from <= size) { best = b; size = e.to - e.from; }
  }
  if (span.block?.kind === "item" && !best) {
    const sameList = (st?.blocks || []).find(b => b.kind === "list" && b !== span.block && extentOf(b).from === span.from && extentOf(b).to === span.to);
    if (sameList) return spanOf(sameList, sameList, sameList);
  }
  return best ? spanOf(best, best, best) : null;
}

const shrinkSpan = (st, span) => {
  const first = span && basicBlocks(st).find(b => covers(span, b) && b !== span.block && (!span.block || b !== span.anchor));
  return first ? spanOf(first) : null;
};

function stepBlock(st, block, dir) {
  const list = basicBlocks(st);
  if (!list.length) return null;
  if (!block) return dir < 0 ? list.at(-1) : list[0];
  const idx = list.indexOf(block);
  if (idx >= 0) return list[idx + (dir < 0 ? -1 : 1)] || null;
  const ext = extentOf(block);
  if (dir < 0) { for (let i = list.length - 1; i >= 0; i--) if (list[i].from < ext.from) return list[i]; return null; }
  return list.find(x => x.from >= ext.to) || null;
}

const withinRect = (r, x, y, slack = HOVER_SLACK_PX) => Boolean(r) && x >= r.left - slack && x <= r.right + slack && y >= r.top - slack && y <= r.bottom + slack;

function remapSpan(st, from, to) {
  if (!st?.blocks || !Number.isFinite(from) || !Number.isFinite(to)) return null;
  const exact = to > from && st.blocks.find(b => b.kind !== "frontmatter" && extentOf(b).from === from && extentOf(b).to === to);
  if (exact) return spanOf(exact, exact, exact);
  const first = hitBlock(st, from) || basicBlocks(st).find(b => b.from >= from && b.from < Math.max(from + 1, to));
  if (!first) return null;
  const last = hitBlock(st, Math.max(from, to - 1)) || first;
  return spanOf(first, extentOf(last).from >= extentOf(first).from ? last : first);
}

const lineRange = (a, b) => (b > a ? t("Lines {from}–{to}", { from: a + 1, to: b + 1 }) : t("Line {line}", { line: a + 1 }));

function describe(block) {
  if (!block) return "";
  const ext = extentOf(block), where = [...(block.headings || []), ...(block.kind === "heading" ? [block.title] : [])].join(" › ");
  return [t(BLOCK_LABELS[block.kind] || "Paragraph"), where, lineRange(ext.line, ext.endLine)].filter(Boolean).join(" · ");
}

function describeSpan(st, span) {
  if (!span) return "";
  const single = exactBlock(st, span);
  return single ? describe(single) : [t("{count} structures", { count: Math.max(2, spanBlocks(st, span).length) }), lineRange(span.line, span.endLine)].join(" · ");
}

const ownListItems = el => [...el.querySelectorAll("li")].filter(li => { const nest = li.closest(".internal-embed, .callout"); return !nest || !el.contains(nest); });

class StructureMode {
  constructor(plugin, view, { onExit = () => {} } = {}) {
    Object.assign(this, {
      plugin, view, file: view.file, path: view.file?.path || "", onExit, reading: view.getMode?.() === "preview",
      alive: true, listeners: [], frame: null, drag: null, span: null, hovered: null, tag: null, composing: false, drawn: new Map(),
      doc: view.containerEl.ownerDocument, win: view.containerEl.ownerDocument.defaultView,
    });
    const snap = this.reading ? plugin.sourceSnapshots?.get(this.path) : null;
    const raw = this.reading ? snap?.text : view.editor?.getValue?.();
    if (typeof raw !== "string" || (this.reading && snap.file !== this.file)) {
      throw new Error(t("Comments are not available for this note: it is outside the shared workspace."));
    }
    this.scroller = this.reading ? plugin.scrollerOf?.(view) || null : view.editor?.cm?.scrollDOM || null;
    if (!this.scroller) throw new Error(t("Open a Markdown note first."));
    this.useText(raw, snap);
    if (!basicBlocks(this.parsed).length) throw new Error(t("This note has no structure to comment on yet."));
    try { this.enter(view, plugin); } catch (e) { this.fail(e, "start"); throw e; }
  }

  enter(view, plugin) {
    const pos = safe(() => this.win.getComputedStyle(this.scroller).position !== "static", true);
    this.hostClasses = ["orbit-comments-structure-host", ...(pos ? [] : ["is-static"])];
    this.scroller.classList.add(...this.hostClasses);
    this.layer = node(this.scroller, "div", "orbit-comments-structure-layer", { attrs: { "aria-hidden": "true" } });
    this.box = node(this.layer, "div", "orbit-comments-structure-box is-selected", { hidden: true });
    this.hover = node(this.layer, "div", "orbit-comments-structure-box is-candidate", { hidden: true });
    this.label = node(this.scroller, "div", "orbit-comments-structure-label", { hidden: true, attrs: { "aria-hidden": "true" } });
    const sinkLabel = "Select structures to comment on. Arrow keys move, Shift with an arrow adds the next structure,"
      + " Left selects the enclosing structure, Right the first one inside, Enter comments, Tab reaches the comment button, Escape leaves.";
    this.sink = node(view.containerEl, "div", "orbit-comments-structure-sink", {
      tabIndex: -1, role: "application", label: sinkLabel, attrs: { "aria-roledescription": t("Structure selection") },
    });
    this.status = node(this.sink, "div", "orbit-comments-structure-status", { role: "status", attrs: { "aria-live": "polite" } });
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
    if (this.reading) {
      const looks = plugin.readingRefresh ||= new Set(), look = () => this.guard("text", () => this.schedule());
      looks.add(look);
      this.listeners.push(() => looks.delete(look));
    }
    for (const n of ["layout-change", "file-open"]) {
      const ref = plugin.app.workspace.on(n, () => this.guard(n, () => this.check()));
      this.listeners.push(() => plugin.app.workspace.offref(ref));
    }
    const start = this.startBlock();
    if (start) this.select(start, start, { reveal: false });
    this.sink.focus({ preventScroll: true });
  }

  listen(target, ev, cb, opts) {
    const wrapped = e => this.guard(ev, () => cb(e));
    target.addEventListener(ev, wrapped, opts);
    this.listeners.push(() => target.removeEventListener(ev, wrapped, opts));
  }

  guard(phase, run) {
    if (!this.alive) return undefined;
    try { return run(); } catch (e) { this.fail(e, phase); return undefined; }
  }

  fail(e, phase) { safe(() => reportUncaught(this.win, e, "comments.structure-mode-failed", { phase: String(phase || "") })); this.exit(); }

  useText(raw, snap = this.snapshot) {
    this.raw = raw;
    this.snapshot = snap;
    this.text = normalized(raw);
    this.shift = !this.reading && raw.startsWith("\uFEFF") ? 1 : 0;
    this.parsed = parseStructure(this.text);
  }

  toolbar() { return safe(() => this.plugin.toolbar(this.doc)); }

  startBlock() {
    if (!this.reading) {
      const ed = this.view.editor, cur = ed?.getCursor?.("from");
      return hitBlock(this.parsed, Math.max(0, (cur ? ed.posToOffset(cur) : 0) - this.shift)) || stepBlock(this.parsed, null, 1);
    }
    const top = this.scroller.getBoundingClientRect().top;
    for (const e of this.sections()) if (e.el.getBoundingClientRect().bottom > top + 8) { const b = hitLine(this.parsed, e.info.lineStart); if (b) return b; }
    return stepBlock(this.parsed, null, 1);
  }

  sections() { return this.plugin.renderedSections(this.path, this.scroller, this.snapshot); }

  check() {
    if (!this.alive) return;
    if (!this.view.containerEl.isConnected || this.view.file !== this.file || (this.view.getMode?.() === "preview") !== this.reading || !this.scroller.isConnected) this.exit();
    else this.schedule();
  }

  inside(e) {
    const tgt = e.target;
    return Boolean(tgt && this.scroller.contains(tgt) && !tgt.closest?.(FOREIGN) && !(tgt === this.scroller && Number.isFinite(e.offsetX) && e.offsetX >= this.scroller.clientWidth));
  }

  blockAt(e) {
    if (!this.reading) {
      const cm = this.view.editor?.cm;
      if (!cm?.posAtCoords) return null;
      const c = cm.contentDOM.getBoundingClientRect();
      if (e.clientY < c.top || e.clientY > c.bottom) return null;
      const pos = cm.posAtCoords({ x: e.clientX, y: e.clientY }, false);
      return Number.isInteger(pos) ? hitBlock(this.parsed, Math.max(0, pos - this.shift)) : null;
    }
    const target = e.target, entry = this.sections().find(x => x.el.contains(target));
    if (!entry) return null;
    const li = target.closest?.("li");
    if (li && entry.el.contains(li)) {
      const items = this.parsed.blocks.filter(b => b.kind === "item" && b.line >= entry.info.lineStart && b.endLine <= entry.info.lineEnd);
      const idx = ownListItems(entry.el).indexOf(li);
      if (idx >= 0 && items[idx]) return items[idx];
    }
    return hitLine(this.parsed, entry.info.lineStart);
  }

  swallow(e) {
    if (!this.alive || this.composing || !this.inside(e)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "click" && e.detail >= 2 && this.span && !this.drag) void this.comment();
  }

  press(e) {
    if (!this.alive || this.composing || !this.inside(e)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.type !== "pointerdown" || e.button !== 0) return;
    this.focusSink();
    const block = this.blockAt(e);
    if (!block) return;
    const extend = Boolean(this.span) && (e.shiftKey || e.metaKey || e.ctrlKey), anchor = extend ? this.span.anchor : block;
    if (extend) this.select(anchor, block, { button: false });
    else if (!covers(this.span, block)) this.select(block, block, { button: false });
    this.drag = { anchor, from: block, last: block, moved: false };
    const move = n => this.guard("pointermove", () => this.dragged(n));
    const up = () => this.guard("pointerup", () => this.dropped());
    const evs = [["pointermove", move], ["pointerup", up], ["pointercancel", up]];
    for (const [ev, fn] of evs) this.win.addEventListener(ev, fn, true);
    this.drag.release = () => { for (const [ev, fn] of evs) this.win.removeEventListener(ev, fn, true); };
    this.doc.body.classList.add("orbit-comments-structure-dragging");
  }

  dragged(e) {
    const d = this.drag, b = d && this.alive ? this.blockAt(e) : null;
    if (!b || b === d.last) return;
    d.last = b;
    if (b !== d.from || d.moved) { d.moved = true; this.select(d.anchor, b, { button: false }); }
  }

  dropped() {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    d.release?.();
    this.doc.body.classList.remove("orbit-comments-structure-dragging");
    if (this.alive) { this.focusSink(); this.showButton(); }
  }

  moved(e) {
    if (!this.alive || this.composing || this.drag || e.buttons || !this.inside(e)) return;
    const b = this.blockAt(e);
    if (!b || b === this.hovered) return;
    if (this.hovered && !nestedIn(b, this.hovered) && withinRect(this.clientRect(this.drawn.get(this.hover)), e.clientX, e.clientY)) return;
    this.hovered = b;
    this.schedule();
  }

  focusSink() { if (this.alive && this.doc.activeElement !== this.sink) this.sink.focus({ preventScroll: true }); }

  select(anchor, focus = anchor, { block = null, reveal = false, button = true } = {}) {
    if (!anchor || !this.alive) return;
    this.span = spanOf(anchor, focus, block);
    this.status.textContent = describeSpan(this.parsed, this.span);
    this.schedule();
    if (button) this.showButton();
    if (reveal) this.reveal();
  }

  boxAnchor() {
    return Object.assign(() => {
      if (!this.alive || this.box.hidden || !this.box.isConnected) return null;
      const r = this.box.getBoundingClientRect();
      return r.width > 0 && r.height > 0 ? r : null;
    }, { ownerDocument: this.doc });
  }

  showButton() {
    const tb = this.toolbar();
    if (!tb) return;
    if (!this.alive || this.composing || this.drag || !this.span) { tb.hide(this); return; }
    tb.show({
      source: this, path: this.path, anchor: this.boxAnchor(), title: this.status.textContent,
      activate: () => this.comment(),
      extra: { label: "Leave structure selection", icon: "x", alone: true, activate: () => this.exit() },
    });
  }

  reveal() {
    const sp = this.span;
    if (!sp) return;
    const v = safe(() => this.verticalOf(sp)), top = this.scroller.scrollTop, bot = top + this.scroller.clientHeight;
    if (v && v.top >= top + 2 && v.bottom <= bot - 12) return;
    safe(() => (this.reading
      ? this.view.previewMode?.applyScroll?.(sp.line)
      : this.view.editor.scrollIntoView({ from: { line: sp.line, ch: 0 }, to: { line: sp.endLine, ch: 0 } }, true)));
    this.schedule();
  }

  schedule() {
    if (this.frame === null && this.alive) this.frame = nextFrame(this.win, () => { this.frame = null; this.guard("place", () => this.place()); });
  }

  syncSnapshot() {
    if (!this.reading) return true;
    const next = this.plugin.sourceSnapshots?.get(this.path);
    if (!next || next === this.snapshot) return true;
    if (next.file !== this.file) return false;
    const before = this.span ? this.text.slice(this.span.from, this.span.to) : "", changed = normalized(next.text) !== this.text;
    this.useText(next.text, next);
    if (!changed || !this.span) return true;
    const at = before ? this.text.indexOf(before) : -1;
    this.span = at >= 0 && this.text.indexOf(before, at + 1) < 0 ? remapSpan(this.parsed, at, at + before.length) : null;
    this.hovered = null;
    if (!this.span) this.toolbar()?.hide(this);
    return true;
  }

  editorUpdate(cm, up) { this.guard("update", () => this.applyUpdate(cm, up)); }

  applyUpdate(cm, up) {
    if (!this.alive || this.reading || cm !== this.view.editor?.cm) return;
    if (up.docChanged) {
      const sp = this.span, sh = this.shift;
      const from = sp ? up.changes.mapPos(sp.from + sh, 1) : 0, to = sp ? up.changes.mapPos(sp.to + sh, -1) : 0;
      this.useText(cm.state.doc.toString());
      this.hovered = null;
      if (sp) {
        this.span = remapSpan(this.parsed, Math.max(0, from - this.shift), Math.max(0, to - this.shift));
        if (this.span) this.status.textContent = describeSpan(this.parsed, this.span);
        else this.toolbar()?.hide(this);
      }
    }
    if (up.docChanged || up.geometryChanged || up.heightChanged || up.viewportChanged) this.schedule();
  }

  column() {
    const sc = this.scroller, box = sc.getBoundingClientRect(), x = v => v - box.left + sc.scrollLeft;
    const target = this.reading ? sc.querySelector(".markdown-preview-sizer") || sc : this.view.editor.cm.contentDOM;
    const rect = target.getBoundingClientRect();
    const s = safe(() => this.win.getComputedStyle(target));
    const padL = parseFloat(s?.paddingLeft) || 0, padR = parseFloat(s?.paddingRight) || 0;
    let floor = sc.scrollLeft + 2;
    if (!this.reading) {
      const g = this.view.editor.cm.dom.querySelector?.(".cm-gutters")?.getBoundingClientRect?.();
      if (g?.width > 0) floor = Math.max(floor, x(g.right) + 2);
    }
    return { left: x(rect.left) + padL, right: x(rect.right) - padR, min: floor, max: sc.scrollLeft + sc.clientWidth - 2 };
  }

  verticalOf(span) {
    if (!span) return null;
    const sc = this.scroller, box = sc.getBoundingClientRect();
    if (!this.reading) {
      const cm = this.view.editor?.cm, doc = cm?.state?.doc;
      if (!doc) return null;
      const from = Math.min(doc.length, span.from + this.shift), to = Math.min(doc.length, Math.max(span.from, span.to) + this.shift);
      const off = cm.documentTop - box.top + sc.scrollTop;
      return { top: cm.lineBlockAt(from).top + off, bottom: cm.lineBlockAt(to).bottom + off };
    }
    const rects = this.readingRects(span);
    return rects.length ? { top: Math.min(...rects.map(r => r.top)) - box.top + sc.scrollTop, bottom: Math.max(...rects.map(r => r.bottom)) - box.top + sc.scrollTop } : null;
  }

  readingRects(span) {
    const out = [];
    for (const e of this.sections()) {
      const { lineStart, lineEnd } = e.info;
      if (lineEnd < span.line || lineStart > span.endLine) continue;
      if (lineStart >= span.line && lineEnd <= span.endLine) { out.push(e.el.getBoundingClientRect()); continue; }
      const items = this.parsed.blocks.filter(b => b.kind === "item" && b.line >= lineStart && b.endLine <= lineEnd);
      const chosen = items.filter(b => b.line >= span.line && b.endLine <= span.endLine);
      if (chosen.length) {
        const lis = ownListItems(e.el), rects = chosen.map(b => lis[items.indexOf(b)]?.getBoundingClientRect()).filter(Boolean);
        if (rects.length) { out.push(...rects); continue; }
      }
      out.push(...(this.innerRects(e, span) || [e.el.getBoundingClientRect()]));
    }
    return out.filter(r => r.width > 0 || r.height > 0);
  }

  innerRects(entry, ext) {
    const snap = this.snapshot;
    if (!snap) return null;
    return safe(() => {
      const { sectionMap, sectionBounds, domRange } = readingMarks(), b = sectionBounds(snap, entry.info);
      if (ext.from <= b.from && ext.to >= b.to) return null;
      const ctx = sectionMap(entry, snap), map = ctx.renderMapping || ctx.mapping;
      if (!map) return null;
      const from = Math.max(ext.from, b.from), to = Math.min(ext.to, b.to);
      const m = typeof map.range === "function" ? map.range(from, to) : { from: Math.max(0, from - map.from), to: Math.min(map.length, to - map.from) };
      const range = m && m.to > m.from ? domRange(this.doc, ctx.nodes, m.from, m.to) : null;
      const rects = range ? [...range.getClientRects()].filter(r => r.width > 0 && r.height > 0) : [];
      return rects.length ? rects : null;
    });
  }

  frameOf(span, col) {
    const v = this.verticalOf(span);
    if (!v || !col) return null;
    const left = Math.max(col.min, col.left - 10), right = Math.min(col.max, col.right + 10);
    return right - left < 8 ? null : { left, top: v.top - 4, width: right - left, height: Math.max(8, v.bottom - v.top + 8) };
  }

  draw(el, rect) {
    const r = rect ? { left: Math.round(rect.left), top: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) } : null;
    const key = r ? `${r.left},${r.top},${r.width},${r.height}` : "";
    if (this.drawn.get(el)?.key === key) return;
    this.drawn.set(el, r ? { key, ...r } : { key });
    el.hidden = !r;
    if (r) Object.assign(el.style, { transform: `translate(${r.left}px, ${r.top}px)`, width: `${r.width}px`, height: `${r.height}px` });
  }

  clientRect(d) {
    if (!d || !Number.isFinite(d.left)) return null;
    const box = this.scroller.getBoundingClientRect(), left = d.left - this.scroller.scrollLeft + box.left, top = d.top - this.scroller.scrollTop + box.top;
    return { left, top, right: left + d.width, bottom: top + d.height };
  }

  place() {
    if (!this.alive) return;
    if (!this.view.containerEl.isConnected || this.view.file !== this.file || !this.scroller.isConnected || !this.syncSnapshot()) { this.exit(); return; }
    const col = this.span || this.hovered ? this.column() : null;
    const frame = this.span ? this.frameOf(this.span, col) : null;
    const cand = this.hovered && !this.composing && !covers(this.span, this.hovered) ? this.frameOf(spanOf(this.hovered), col) : null;
    this.draw(this.box, frame);
    this.draw(this.hover, cand);
    this.placeLabel(frame, col);
    if (this.span && !this.composing && !this.drag) this.toolbar()?.schedulePlace?.();
  }

  placeLabel(frame, col) {
    if (!frame || !col) { this.label.hidden = true; this.drawn.delete(this.label); return; }
    if (this.label.hidden) this.label.hidden = false;
    const single = exactBlock(this.parsed, this.span);
    const text = single ? t(BLOCK_LABELS[single.kind] || "Paragraph") : t("{count} structures", { count: Math.max(2, spanBlocks(this.parsed, this.span).length) });
    const icon = single ? BLOCK_ICONS[single.kind] || "pilcrow" : "layers", baseKey = `${text}\0${icon}`;
    if (this.tagBase !== baseKey) {
      this.tag?.remove();
      this.tag = chip(this.label, { text, icon, tone: "accent", size: "s", title: text });
      this.tagLabel = this.tag.querySelector(".orbit-ui-chip-label") || [...this.tag.childNodes].find(n => n.nodeType === 3) || null;
      this.tagBase = baseKey;
      this.tagCompact = false;
      this.sizes = { full: this.label.offsetWidth || 0, compact: 24 };
    }
    const spot = w => { const l = frame.left - 6 - w, r = frame.left + frame.width + 6; return w && l >= col.min ? l : w && r + w <= col.max ? r : null; };
    let x = spot(this.sizes.full), compact = false;
    if (x === null) { x = spot(this.sizes.compact); compact = true; }
    if (x === null) { this.label.hidden = true; this.drawn.delete(this.label); return; }
    if (compact !== this.tagCompact) {
      this.tagCompact = compact;
      if (this.tagLabel?.nodeType === 1) this.tagLabel.hidden = compact;
      else if (this.tagLabel) this.tagLabel.textContent = compact ? "" : text;
    }
    const key = `${Math.round(x)},${Math.round(frame.top)}`;
    if (this.drawn.get(this.label)?.key === key) return;
    this.drawn.set(this.label, { key });
    this.label.style.transform = `translate(${Math.round(x)}px, ${Math.round(frame.top)}px)`;
  }

  key(e) {
    if (!this.alive || composingKey(e)) return;
    const act = this.doc.activeElement, mine = act === this.sink, onBtn = Boolean(act?.closest?.(".orbit-comment-selection"));
    if (e.key === "Escape" && !this.composing && (mine || onBtn)) { e.preventDefault(); e.stopPropagation(); this.exit(); return; }
    if (!mine || this.composing) return;
    if (e.key === "Tab" && !e.shiftKey && this.span) {
      const c = this.toolbar()?.control;
      if (c && !c.hidden) { e.preventDefault(); e.stopPropagation(); c.focus(); }
      return;
    }
    if (!KEYS.has(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const sp = this.span;
    if (e.key === "Enter") { if (sp) void this.comment(); return; }
    if (e.key === "Home" || e.key === "End") { const b = stepBlock(this.parsed, null, e.key === "Home" ? 1 : -1); return this.select(b, b, { reveal: true }); }
    if (e.key === "ArrowLeft") { const g = growSpan(this.parsed, sp); if (g) this.select(g.anchor, g.focus, { block: g.block, reveal: true }); return; }
    if (e.key === "ArrowRight") { const s = shrinkSpan(this.parsed, sp); if (s) this.select(s.anchor, s.focus, { reveal: true }); return; }
    const next = stepBlock(this.parsed, sp?.focus || null, e.key === "ArrowDown" ? 1 : -1);
    if (next) this.select(e.shiftKey && sp ? sp.anchor : next, next, { reveal: true });
  }

  async comment() {
    if (!this.alive || !this.span || this.composing) return false;
    const sp = this.span, mode = exactBlock(this.parsed, sp) ? "structure" : "text", anchor = this.boxAnchor();
    const el = this.reading ? this.sections().find(e => e.info.lineStart <= sp.line && e.info.lineEnd >= sp.line)?.el || null : null;
    this.composing = true;
    this.hovered = null;
    this.toolbar()?.hide(this);
    this.schedule();
    const onEnd = () => this.exit();
    const ok = await this.plugin.run(() => (this.reading
      ? this.plugin.captureReading(this.path, this.snapshot, sp.from, sp.to, anchor, el, mode, { onEnd })
      : this.plugin.captureOffsets(this.view, this.raw, sp.from, sp.to, anchor, { file: this.file, path: this.path }, mode, { onEnd })));
    if (!ok && this.alive) { this.composing = false; this.focusSink(); this.showButton(); this.schedule(); }
    return ok;
  }

  exit() {
    if (!this.alive) return;
    this.alive = false;
    if (typeof this.frame === "function") this.frame();
    this.frame = null;
    if (this.drag) { safe(() => this.drag.release?.()); this.drag = null; }
    for (const off of this.listeners.splice(0)) safe(off);
    safe(() => { this.resizer?.disconnect(); this.mutations?.disconnect(); });
    const focused = Boolean(this.sink) && this.doc.activeElement === this.sink;
    safe(() => this.toolbar()?.hide(this));
    for (const el of [this.layer, this.label, this.sink]) safe(() => el?.remove());
    safe(() => { if (this.hostClasses) this.scroller.classList.remove(...this.hostClasses); });
    safe(() => this.doc.body.classList.remove("orbit-comments-structure-mode", "orbit-comments-structure-dragging"));
    safe(() => this.onExit(this));
    if (focused && !this.reading) safe(() => this.view.editor?.focus?.());
  }
}

module.exports = {
  StructureMode, describe, describeSpan, BLOCK_LABELS, BLOCK_ICONS,
  BASIC_KINDS, HOVER_SLACK_PX, lineAt, basicBlocks, hitBlock, hitLine,
  spanOf, nestedIn, covers, exactBlock, spanBlocks, growSpan, shrinkSpan, stepBlock, withinRect, remapSpan,
};
