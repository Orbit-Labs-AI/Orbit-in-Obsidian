"use strict";
const { normalized } = require("../../orbit-collab-core/comment-anchor");
const { exactSectionMap, formattedSectionMap, stackedRanges, attachedRanges, documentAnchors, documentOf, lineStarts } = require("../../orbit-collab-core/comment-ranges");
const { t } = require("../../orbit-core/runtime/i18n");
function textNodes(container) {
  const doc = container.ownerDocument, walker = doc.createTreeWalker(container, 4), nodes = [];
  let node;
  while ((node = walker.nextNode())) if (!node.parentElement?.closest("button, .orbit-comment-panel, .orbit-discussion, .orbit-live-editor, .orbit-comment-selection, .orbit-comment-reading-marks")) nodes.push(node);
  return nodes;
}
function offsetOf(nodes, node, offset) {
  let n = 0;
  for (const text of nodes) { if (text === node && offset >= 0 && offset <= text.textContent.length) return n + offset; n += text.textContent.length; }
  return null;
}
function domRange(doc, nodes, from, to) {
  const range = doc.createRange(); let n = 0, start = false, end = false;
  for (const node of nodes) {
    const size = node.textContent.length;
    if (!start && from >= n && from < n + size) { range.setStart(node, from - n); start = true; }
    if (to > n && to <= n + size) { range.setEnd(node, to - n); end = true; break; }
    n += size;
  }
  return start && end ? range : null;
}
// A rendered section's text nodes and its exact place in the saved note ({ from, length }, or null when the rendered
// text differs from its source). Kept per section while the note's snapshot and the section's DOM stay the same.
const mappings = new WeakMap();
function sectionMap(entry, snapshot, fresh = false) {
  const cached = fresh ? null : mappings.get(entry);
  if (cached && cached.snapshot === snapshot && cached.text === snapshot.text && cached.source === entry.info.text && cached.nodes.every(node => node.isConnected !== false)) return cached;
  const nodes = textNodes(entry.el), rendered = nodes.map(node => node.textContent).join(""), info = { ...entry.info, text: normalized(entry.info.text) };
  const mapping = exactSectionMap(snapshot.text, info, rendered);
  const renderMapping = mapping || formattedSectionMap(snapshot.text, info, rendered);
  const result = { snapshot, text: snapshot.text, source: entry.info.text, nodes, mapping, renderMapping };
  mappings.set(entry, result);
  return result;
}

// One controller per window: every rendered section of a commentable note in that window registers with it, so a
// selection change, a scroll or a resize runs one handler instead of one per section. It shows the selection toolbar for
// exactly mapped sections and draws the authors' bars under commented passages in one overlay. The drawing side (the
// overlay, scroll and resize listeners and one ResizeObserver) exists only while a registered note has threads, and a
// frame draws only the sections in view.
class ReadingMarks {
  constructor(plugin, doc) {
    this.plugin = plugin; this.doc = doc; this.win = doc.defaultView; this.entries = new Set(); this.source = {};
    this.frame = null; this.overlay = null; this.drawing = null; this.pool = []; this.alive = true;
    this.toolbar = plugin.toolbar(doc);
    const select = () => this.select();
    this.listeners = [];
    for (const event of ["selectionchange", "pointerup", "mouseup", "keyup"]) this.listen(doc, event, select);
    this.redraw = () => { if (this.frame === null && this.alive && this.win?.requestAnimationFrame) this.frame = this.win.requestAnimationFrame(() => this.draw()); };
    this.refs = ["orbit-comments:changed", "orbit-identity:changed", "orbit-workspace:changed", "orbit-collab:changed"].map(event => plugin.app.workspace.on(event, () => { this.select(); this.redraw(); }));
    plugin.readingRefresh ||= new Set(); plugin.readingRefresh.add(this.redraw);
  }
  listen(target, event, callback, capture) { target?.addEventListener?.(event, callback, capture); this.listeners.push(() => target?.removeEventListener?.(event, callback, capture)); }
  add(entry) { this.entries.add(entry); this.drawing?.observer?.observe(entry.el); this.redraw(); }
  remove(entry) {
    if (!this.entries.delete(entry)) return;
    try { this.drawing?.observer?.unobserve(entry.el); } catch { /* Disconnected. */ }
    if (!this.entries.size) this.dispose(); else this.redraw();
  }
  // The registered section that holds a whole selection, if any.
  entryAt(selection) {
    for (const entry of this.entries) if (entry.el.contains(selection.anchorNode) && entry.el.contains(selection.focusNode)) return entry;
    return null;
  }
  context(entry, fresh = false) {
    const api = this.plugin.provider(), snapshot = this.plugin.sourceSnapshots.get(entry.path);
    if (!this.alive || !entry.el.isConnected || !snapshot || (entry.file && snapshot.file !== entry.file) || documentOf(api?.comments, entry.path)?.documentHash !== snapshot.hash) return null;
    return { api, snapshot, ...sectionMap(entry, snapshot, fresh) };
  }
  select() {
    const doc = this.doc, toolbar = this.toolbar, source = this.source, selection = doc.getSelection?.();
    const entry = selection?.rangeCount && !selection.isCollapsed ? this.entryAt(selection) : null;
    if (!entry) { if (doc.activeElement !== toolbar.control || toolbar.snapshot?.source !== source) toolbar.hide(source); return; }
    // The section's text is read again for a selection: it may have changed since the last frame.
    const range = selection.getRangeAt(0).cloneRange(), ctx = this.context(entry, true);
    if (!ctx) { toolbar.hide(source); return; }
    const from = offsetOf(ctx.nodes, range.startContainer, range.startOffset), to = offsetOf(ctx.nodes, range.endContainer, range.endOffset);
    const valid = selection.rangeCount === 1 && ctx.mapping && from !== null && to !== null && to > from;
    const anchor = () => this.alive && entry.el.isConnected ? range.getBoundingClientRect() : null;
    anchor.ownerDocument = doc;
    toolbar.show({ source, path: entry.path, anchor, refused: !valid, activate: () => { void this.plugin.run(async () => {
      if (!valid) throw new Error(t("This rendered selection cannot be mapped exactly. Select it in source mode instead."));
      const current = this.context(entry, true);
      if (!current || current.snapshot !== ctx.snapshot || !current.mapping) throw new Error(t("Source or identity changed. Capture the passage again."));
      await this.plugin.captureReading(entry.path, ctx.snapshot, from + ctx.mapping.from, to + ctx.mapping.from, anchor, entry.el);
    }); } });
  }
  // The drawing side follows whether any registered note has threads.
  setDrawing(on) {
    if (Boolean(this.drawing) === on) return;
    if (!on) {
      for (const off of this.drawing.listeners) off();
      this.drawing.observer?.disconnect(); this.overlay?.remove(); this.overlay = null; this.drawing = null; this.pool.length = 0;
      return;
    }
    const overlay = this.overlay = this.doc.createElement("div");
    overlay.className = "orbit-comment-reading-marks"; overlay.setAttribute("aria-hidden", "true"); this.doc.body.appendChild(overlay);
    const listeners = [], listen = (target, event, capture) => { target?.addEventListener?.(event, this.redraw, capture); listeners.push(() => target?.removeEventListener?.(event, this.redraw, capture)); };
    listen(this.doc, "scroll", true); listen(this.win, "resize");
    const observer = this.win?.ResizeObserver ? new this.win.ResizeObserver(this.redraw) : null;
    for (const entry of this.entries) observer?.observe(entry.el);
    this.drawing = { listeners, observer };
  }
  draw() {
    this.frame = null;
    if (!this.alive) return;
    const plugin = this.plugin, api = plugin.provider();
    // While Identity reports a passing problem the bars stay as they are.
    if (api?.comments && typeof api.comments.healthy === "function" && !api.comments.healthy()) return;
    // While a margin glides the text column, the bars hide (they follow client rectangles); the margin redraws them.
    if (this.overlay) this.overlay.hidden = Boolean(plugin.pauseMarks);
    if (plugin.pauseMarks) return;
    // Reads first (ranges per note, then the rectangles of the sections in view), writes last.
    const byPath = new Map(), lines = [], occupied = [], height = this.win?.innerHeight || 0;
    for (const entry of this.entries) {
      if (!byPath.has(entry.path)) {
        const snapshot = plugin.sourceSnapshots.get(entry.path), hash = snapshot && documentOf(api?.comments, entry.path)?.documentHash === snapshot.hash ? snapshot.hash : null;
        byPath.set(entry.path, hash ? stackedRanges(attachedRanges(api, entry.path, hash), snapshot.text.length) : []);
      }
      const segments = byPath.get(entry.path);
      if (!segments.length || !entry.el.isConnected) continue;
      const box = entry.el.getBoundingClientRect?.();
      if (box && (box.bottom < 0 || box.top > height)) continue;
      const ctx = this.context(entry), mapping = ctx?.renderMapping || ctx?.mapping;
      if (!mapping) continue;
      for (const segment of segments) {
        let from, to;
        if (typeof mapping.range === "function") {
          const mapped = mapping.range(segment.from, segment.to);
          if (!mapped) continue;
          from = mapped.from; to = mapped.to;
        } else {
          from = Math.max(0, segment.from - mapping.from); to = Math.min(mapping.length, segment.to - mapping.from);
        }
        if (to <= from) continue;
        const range = domRange(this.doc, ctx.nodes, from, to); if (!range) continue;
        for (const rect of range.getClientRects()) for (const mark of segment.marks) {
          if (!rect.width || rect.bottom < 0 || rect.top > height) continue;
          let top = rect.bottom + mark.lane * 3;
          // Wrapping can bring disjoint source segments to one visual row. Never paint over an existing author's bar.
          while (occupied.some(r => Math.abs(r.top - top) < 3 && r.left < rect.right && r.right > rect.left)) top += 3;
          occupied.push({ left: rect.left, right: rect.right, top });
          lines.push({ topicId: mark.topicId, left: rect.left, top, width: rect.width, hue: mark.hue });
        }
      }
    }
    this.setDrawing([...byPath.values()].some(segments => segments.length));
    if (!this.overlay) return;
    const now = Date.now(), flashingId = plugin.flashing && now < plugin.flashing.until ? plugin.flashing.id : "";
    for (let i = 0; i < lines.length; i++) {
      const spec = lines[i];
      let line = this.pool[i];
      if (!line) { line = this.doc.createElement("span"); line.className = "orbit-comment-reading-line"; this.pool.push(line); }
      if (line.parentNode !== this.overlay) this.overlay.appendChild(line);
      line.dataset.orbitTopics = spec.topicId;
      // Bars redrawn (scroll, resize) while a thread is being shown keep its flash.
      line.classList.toggle("is-flash", flashingId === spec.topicId);
      Object.assign(line.style, { left: `${spec.left}px`, top: `${spec.top}px`, width: `${spec.width}px`, backgroundColor: `hsl(${spec.hue} 65% 50%)` });
    }
    for (let i = lines.length; i < this.pool.length; i++) {
      if (this.pool[i].parentNode) this.pool[i].remove();
    }
    if (this.pool.length > Math.max(lines.length, 128)) this.pool.length = Math.max(lines.length, 128);
  }
  dispose() {
    if (!this.alive) return;
    this.alive = false;
    if (this.frame !== null) this.win?.cancelAnimationFrame?.(this.frame);
    this.setDrawing(false);
    this.pool.length = 0;
    for (const off of this.listeners) off();
    for (const ref of this.refs) this.plugin.app.workspace.offref(ref);
    this.plugin.readingRefresh?.delete(this.redraw); this.toolbar.hide(this.source);
    if (this.plugin.readingMarks?.get(this.doc) === this) this.plugin.readingMarks.delete(this.doc);
  }
}
// Registers a rendered section with its window's controller until `owner` unloads.
function trackReadingSelection(container, plugin, path, info, owner, expectedFile = null) {
  const doc = container.ownerDocument;
  plugin.readingMarks ||= new Map();
  let marks = plugin.readingMarks.get(doc);
  if (!marks?.alive) { marks = new ReadingMarks(plugin, doc); plugin.readingMarks.set(doc, marks); }
  const entry = { el: container, path, info, file: expectedFile };
  marks.add(entry);
  owner.register(() => marks.remove(entry));
}
// Underlined threads under a Reading caret, or meeting a selection, as [{id, from, to}] in source offsets. Uses the
// same exact section mapping as the underlines: a section whose rendered text differs from its source never answers.
function readingThreadsAt(plugin, path, range) {
  const api = plugin.provider?.(), snapshot = plugin.sourceSnapshots?.get(path);
  const entry = api && snapshot && range ? [...(plugin.readingSections?.get(path) || [])].find(item => item.el.contains(range.startContainer)) : null;
  if (!entry) return [];
  const { nodes, mapping, renderMapping } = sectionMap(entry, snapshot);
  const activeMap = renderMapping || mapping;
  const start = activeMap ? offsetOf(nodes, range.startContainer, range.startOffset) : null;
  if (start === null) return [];
  const inside = !range.collapsed && entry.el.contains(range.endContainer) ? offsetOf(nodes, range.endContainer, range.endOffset) : null;
  const maxLen = activeMap.renderedLength ?? activeMap.length;
  const end = range.collapsed ? start : inside ?? maxLen;
  let from, to;
  if (typeof activeMap.sourceRange === "function") {
    const mapped = activeMap.sourceRange(start, Math.max(start, end));
    if (!mapped) return [];
    from = mapped.from; to = mapped.to;
  } else {
    from = activeMap.from + start; to = activeMap.from + Math.max(start, end);
  }
  return documentAnchors(api, path, snapshot.hash)
    .filter(anchor => anchor.status === "attached" && !anchor.resolved && anchor.owners.length && (from === to ? anchor.from <= from && from <= anchor.to : anchor.from < to && from < anchor.to))
    .map(anchor => ({ id: anchor.topicId, from: anchor.from, to: anchor.to }));
}
const tops = new WeakMap();
function sectionTop(container, info, snapshot, from) {
  const starts = lineStarts(snapshot.text);
  if (!Number.isInteger(from) || !Number.isInteger(info.lineStart) || !Number.isInteger(info.lineEnd) || info.lineStart < 0 || info.lineEnd < info.lineStart || info.lineEnd >= starts.length) return null;
  const start = starts[info.lineStart], end = info.lineEnd + 1 < starts.length ? starts[info.lineEnd + 1] - 1 : snapshot.text.length;
  if (from < start || from >= end) return null;
  let cached = tops.get(container);
  if (!cached || cached.snapshot !== snapshot || cached.start !== start || cached.end !== end || !cached.nodes.every(node => node.isConnected !== false)) {
    const nodes = textNodes(container), rendered = nodes.map(node => node.textContent).join("");
    const exact = rendered.length === end - start && snapshot.text.slice(start, end) === rendered;
    const formatted = exact ? null : formattedSectionMap(snapshot.text, { lineStart: info.lineStart, lineEnd: info.lineEnd, text: snapshot.text }, rendered);
    cached = { snapshot, start, end, nodes, exact, formatted, renderedLength: rendered.length };
    tops.set(container, cached);
  }
  let pos;
  if (cached.exact) pos = from - start;
  else if (cached.formatted && cached.renderedLength > 0) pos = Math.max(0, Math.min(cached.renderedLength - 1, cached.formatted.renderedAt(from - start)));
  else return null;
  const rect = domRange(container.ownerDocument, cached.nodes, pos, pos + 1)?.getClientRects?.()[0];
  return rect && Number.isFinite(rect.top) ? rect.top : null;
}
module.exports = { ReadingMarks, trackReadingSelection, readingThreadsAt, textNodes, offsetOf, domRange, sectionTop };
