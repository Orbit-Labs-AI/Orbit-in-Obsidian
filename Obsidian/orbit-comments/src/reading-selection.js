"use strict";
const { normalized } = require("../../orbit-collab-core/comment-anchor");
const { exactSectionMap, formattedSectionMap, stackedRanges, attachedRanges, documentAnchors, documentOf, lineStarts } = require("../../orbit-collab-core/comment-ranges");
const { t } = require("../../orbit-core/runtime/i18n");
const { nextFrame } = require("../../orbit-core/runtime/frame");
const NORMALIZED_SOURCES_KEPT = 8;
const normalizedSources = new Map();
function normalizedSource(text) {
  if (typeof text !== "string") return normalized(text);
  if (normalizedSources.has(text)) return normalizedSources.get(text);
  const value = normalized(text);
  normalizedSources.set(text, value);
  while (normalizedSources.size > NORMALIZED_SOURCES_KEPT) normalizedSources.delete(normalizedSources.keys().next().value);
  return value;
}
function sameNodes(first, second) { return first.length === second.length && first.every((node, index) => node === second[index]); }
function textNodes(container) {
  const doc = container.ownerDocument, walker = doc.createTreeWalker(container, 4), nodes = [];
  let node;
  while ((node = walker.nextNode())) if (!node.parentElement?.closest("button, .orbit-comment-panel, .orbit-discussion, .orbit-live-editor, .orbit-comment-selection, .orbit-comment-reading-marks, mjx-assistive-mml")) nodes.push(node);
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
const mappings = new WeakMap(), EDGE_PROBE = 24;
const BLOCK_CONTENT = "pre, .math-block, .internal-embed, .image-embed, .media-embed, img, video, audio, iframe";
const MARKUP = /[\s#>*_`~=+|$!\[\]()-]/g;
function textRects(doc, nodes, from, to) {
  const out = [];
  let n = 0;
  for (const node of nodes) {
    const size = node.textContent.length, start = Math.max(from, n), end = Math.min(to, n + size);
    if (end > start) {
      const range = doc.createRange(); range.setStart(node, start - n); range.setEnd(node, end - n);
      for (const rect of range.getClientRects()) if (rect.width > 0) out.push(rect);
    }
    n += size;
    if (n >= to) break;
  }
  return out;
}
function inlineRects(el, range) {
  const out = [];
  for (const item of el.querySelectorAll?.("img, mjx-container, .internal-embed") || []) {
    if (item.parentElement?.closest?.("mjx-container, .internal-embed")) continue;
    try { if (!range.intersectsNode(item)) continue; } catch { continue; }
    const rect = item.getBoundingClientRect?.();
    if (rect && rect.width > 0) out.push(rect);
  }
  return out;
}
function blockContent(el, rendered) {
  const kids = [...(el.children || [])].filter(child => !/\borbit-comment/.test(String(child.className || "")));
  const lead = kids.length === 1 ? kids[0] : null;
  if (lead?.matches?.("pre, .math-block, .math")) return lead;
  const found = el.querySelector?.(BLOCK_CONTENT);
  return found && !String(rendered || "").trim() ? found : null;
}
function sectionBounds(snapshot, info) {
  const starts = lineStarts(snapshot.text), last = starts.length - 1;
  const from = starts[Math.max(0, Math.min(info.lineStart, last))];
  const end = info.lineEnd + 1 <= last ? starts[info.lineEnd + 1] - 1 : snapshot.text.length;
  return { from, to: Math.max(from, end) };
}
function sectionMap(entry, snapshot, fresh = false) {
  const cached = mappings.get(entry), same = cached && cached.snapshot === snapshot && cached.text === snapshot.text && cached.source === entry.info.text;
  if (same && !fresh && cached.nodes.every(node => node.isConnected !== false)) return cached;
  const nodes = textNodes(entry.el), rendered = nodes.map(node => node.textContent).join("");
  if (same && cached.rendered === rendered && sameNodes(cached.nodes, nodes)) return cached;
  const info = { ...entry.info, text: normalizedSource(entry.info.text) };
  const mapping = exactSectionMap(snapshot.text, info, rendered);
  const renderMapping = mapping || formattedSectionMap(snapshot.text, info, rendered);
  const result = { snapshot, text: snapshot.text, source: entry.info.text, nodes, rendered, mapping, renderMapping };
  mappings.set(entry, result);
  return result;
}

class ReadingMarks {
  constructor(plugin, doc) {
    this.plugin = plugin; this.doc = doc; this.win = doc.defaultView; this.entries = new Set(); this.source = {};
    this.frame = null; this.overlay = null; this.drawing = null; this.pool = []; this.alive = true; this.segments = new Map();
    this.toolbar = plugin.toolbar(doc);
    const select = () => this.select();
    this.listeners = [];
    for (const event of ["selectionchange", "pointerup", "mouseup", "keyup"]) this.listen(doc, event, select);
    this.redraw = () => { if (this.frame === null && this.alive) this.frame = nextFrame(this.win, () => { this.frame = null; this.draw(); }); };
    this.refresh = () => { this.select(); this.redraw(); };
    plugin.readingRefresh ||= new Set(); plugin.readingRefresh.add(this.refresh);
  }
  listen(target, event, callback, capture) { target?.addEventListener?.(event, callback, capture); this.listeners.push(() => target?.removeEventListener?.(event, callback, capture)); }
  add(entry) { this.entries.add(entry); this.drawing?.observer?.observe(entry.el); this.redraw(); }
  remove(entry) {
    if (!this.entries.delete(entry)) return;
    try { this.drawing?.observer?.unobserve(entry.el); } catch { this.drawing?.observer?.disconnect(); }
    if (!this.entries.size) this.dispose(); else this.redraw();
  }
  scrolled(event) {
    const target = event?.target;
    if (!target || target.nodeType !== 1 || target.classList?.contains("markdown-preview-view") || target.querySelector?.(".orbit-comments-section")) this.redraw();
  }
  entryAt(selection) {
    for (const entry of this.entries) if (entry.el.contains(selection.anchorNode) && entry.el.contains(selection.focusNode)) return entry;
    return null;
  }
  entryOf(node) {
    for (const entry of this.entries) if (entry.el.contains(node)) return entry;
    return null;
  }
  edge(entry, ctx, container, offset, side) {
    const at = offsetOf(ctx.nodes, container, offset);
    if (at !== null && ctx.mapping) return { at: at + ctx.mapping.from, exact: true };
    const bounds = sectionBounds(ctx.snapshot, entry.info), source = ctx.snapshot.text.slice(bounds.from, bounds.to);
    if (at !== null) {
      const probe = side === "start" ? ctx.rendered.slice(at, at + EDGE_PROBE) : ctx.rendered.slice(Math.max(0, at - EDGE_PROBE), at);
      const hit = probe.trim().length >= 2 ? source.indexOf(probe) : -1;
      if (hit !== -1 && source.indexOf(probe, hit + 1) === -1) return { at: bounds.from + hit + (side === "start" ? 0 : probe.length), exact: false };
    }
    return { at: side === "start" ? bounds.from : bounds.to, exact: false };
  }
  context(entry, fresh = false) {
    const api = this.plugin.provider(), snapshot = this.plugin.sourceSnapshots.get(entry.path);
    if (!this.alive || !entry.el.isConnected || !snapshot || (entry.file && snapshot.file !== entry.file) || documentOf(api?.comments, entry.path)?.documentHash !== snapshot.hash) return null;
    return { api, snapshot, ...sectionMap(entry, snapshot, fresh) };
  }
  select() {
    const doc = this.doc, toolbar = this.toolbar, source = this.source, selection = doc.getSelection?.();
    const range = selection?.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0).cloneRange() : null;
    const first = range ? this.entryOf(range.startContainer) : null, last = range ? this.entryOf(range.endContainer) : null;
    const together = Boolean(first && last) && first.path === last.path && first.el.closest?.(".markdown-preview-view") === last.el.closest?.(".markdown-preview-view");
    if (!together) { if (doc.activeElement !== toolbar.control || toolbar.snapshot?.source !== source) toolbar.hide(source); return; }
    const startCtx = this.context(first, true), endCtx = last === first ? startCtx : this.context(last, true);
    if (!startCtx || !endCtx || startCtx.snapshot !== endCtx.snapshot) { toolbar.hide(source); return; }
    const start = this.edge(first, startCtx, range.startContainer, range.startOffset, "start"), end = this.edge(last, endCtx, range.endContainer, range.endOffset, "end");
    const valid = selection.rangeCount === 1 && end.at > start.at && Boolean(startCtx.snapshot.text.slice(start.at, end.at).trim());
    const anchor = () => this.alive && first.el.isConnected ? range.getBoundingClientRect() : null;
    anchor.ownerDocument = doc;
    toolbar.show({ source, path: first.path, anchor, refused: !valid, activate: () => this.plugin.run(async () => {
      if (!valid) throw new Error(t("Select text inside the note to comment on it."));
      const current = this.context(first, true);
      if (!current || current.snapshot !== startCtx.snapshot) throw new Error(t("Source or identity changed. Capture the passage again."));
      await this.plugin.captureReading(first.path, startCtx.snapshot, start.at, end.at, anchor, first.el);
    }) });
  }
  setDrawing(on) {
    if (Boolean(this.drawing) === on) return;
    if (!on) {
      for (const off of this.drawing.listeners) off();
      this.drawing.observer?.disconnect(); this.overlay?.remove(); this.overlay = null; this.drawing = null; this.pool.length = 0;
      return;
    }
    const overlay = this.overlay = this.doc.createElement("div");
    overlay.className = "orbit-comment-reading-marks"; overlay.setAttribute("aria-hidden", "true"); this.doc.body.appendChild(overlay);
    const listeners = [], listen = (target, event, callback, capture) => { target?.addEventListener?.(event, callback, capture); listeners.push(() => target?.removeEventListener?.(event, callback, capture)); };
    listen(this.doc, "scroll", event => this.scrolled(event), true); listen(this.win, "resize", this.redraw);
    const observer = this.win?.ResizeObserver ? new this.win.ResizeObserver(this.redraw) : null;
    for (const entry of this.entries) observer?.observe(entry.el);
    this.drawing = { listeners, observer };
  }
  draw() {
    if (!this.alive) return;
    const plugin = this.plugin, api = plugin.provider();
    if (api?.comments && typeof api.comments.healthy === "function" && !api.comments.healthy()) return;
    if (this.overlay) this.overlay.hidden = Boolean(plugin.pauseMarks);
    if (plugin.pauseMarks) return;
    const byPath = new Map(), lines = [], occupied = [], height = this.win?.innerHeight || 0;
    const clips = new Map();
    const clipOf = el => {
      const view = el.closest?.(".markdown-preview-view") || null;
      if (!clips.has(view)) { const box = view?.getBoundingClientRect?.(); clips.set(view, box ? { top: Math.max(0, box.top), bottom: Math.min(height, box.bottom) } : { top: 0, bottom: height }); }
      return clips.get(view);
    };
    let clip = { top: 0, bottom: height };
    const bar = (rect, mark) => {
      const top = Math.max(rect.top, clip.top), bottom = Math.min(rect.bottom, clip.bottom);
      if (bottom <= top) return;
      lines.push({ topicId: mark.topicId, left: rect.left - 8 - mark.lane * 5, top, width: 3, height: bottom - top, hue: mark.hue, block: true });
    };
    for (const entry of this.entries) {
      if (!byPath.has(entry.path)) byPath.set(entry.path, this.segmentsOf(api, entry.path));
      const segments = byPath.get(entry.path);
      if (!segments.length || !entry.el.isConnected) continue;
      const box = entry.el.getBoundingClientRect?.();
      if (box && (((box.width ?? box.right - box.left) <= 0 && (box.height ?? box.bottom - box.top) <= 0) || box.bottom < 0 || box.top > height)) continue;
      const ctx = this.context(entry);
      if (!ctx) continue;
      clip = clipOf(entry.el);
      const mapping = ctx.renderMapping || ctx.mapping, bounds = sectionBounds(ctx.snapshot, entry.info), whole = blockContent(entry.el, ctx.rendered);
      for (const segment of segments) {
        const start = Math.max(segment.from, bounds.from), end = Math.min(segment.to, bounds.to);
        if (end <= start || !ctx.snapshot.text.slice(start, end).replace(MARKUP, "")) continue;
        const blockMark = () => { const rect = (whole || entry.el).getBoundingClientRect?.(); if (rect && rect.height > 0) for (const mark of segment.marks) bar(rect, mark); };
        if (whole || !mapping) { blockMark(); continue; }
        let from, to;
        if (typeof mapping.range === "function") {
          const mapped = mapping.range(start, end);
          if (mapped) { from = mapped.from; to = mapped.to; }
        } else {
          from = Math.max(0, start - mapping.from); to = Math.min(mapping.length, end - mapping.from);
        }
        const range = Number.isInteger(from) && to > from ? domRange(this.doc, ctx.nodes, from, to) : null;
        const rects = range ? [...textRects(this.doc, ctx.nodes, from, to), ...inlineRects(entry.el, range)] : [];
        if (!rects.length) { blockMark(); continue; }
        for (const rect of rects) for (const mark of segment.marks) {
          if (rect.bottom < clip.top || rect.bottom + mark.lane * 3 > clip.bottom) continue;
          let top = rect.bottom + mark.lane * 3;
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
      line.classList.toggle("is-flash", flashingId === spec.topicId);
      line.classList.toggle("is-block", Boolean(spec.block));
      Object.assign(line.style, { left: `${spec.left}px`, top: `${spec.top}px`, width: `${spec.width}px`, height: spec.block ? `${spec.height}px` : "", backgroundColor: `hsl(${spec.hue} 65% 50%)` });
    }
    for (let i = lines.length; i < this.pool.length; i++) {
      if (this.pool[i].parentNode) this.pool[i].remove();
    }
    if (this.pool.length > Math.max(lines.length, 128)) this.pool.length = Math.max(lines.length, 128);
  }
  segmentsOf(api, path) {
    const snapshot = this.plugin.sourceSnapshots.get(path), comments = api?.comments;
    if (!snapshot || documentOf(comments, path)?.documentHash !== snapshot.hash) return [];
    let revision = null;
    try { revision = api?.journalRevision?.() ?? null; } catch { revision = null; }
    const key = { snapshot, comments, revision, locations: comments?.locationsVersion ?? null }, known = this.segments.get(path);
    if (known && revision !== null && known.snapshot === key.snapshot && known.comments === key.comments && known.revision === key.revision && known.locations === key.locations) return known.segments;
    const segments = stackedRanges(attachedRanges(api, path, snapshot.hash), snapshot.text.length);
    this.segments.set(path, { ...key, segments });
    return segments;
  }
  dispose() {
    if (!this.alive) return;
    this.alive = false;
    const cancel = this.frame; this.frame = null;
    if (typeof cancel === "function") cancel();
    this.setDrawing(false);
    this.pool.length = 0; this.segments.clear();
    for (const off of this.listeners) off();
    this.plugin.readingRefresh?.delete(this.refresh); this.toolbar.hide(this.source);
    if (this.plugin.readingMarks?.get(this.doc) === this) this.plugin.readingMarks.delete(this.doc);
  }
}
function trackReadingSelection(container, plugin, path, info, owner, expectedFile = null) {
  const doc = container.ownerDocument;
  plugin.readingMarks ||= new Map();
  let marks = plugin.readingMarks.get(doc);
  if (!marks?.alive) { marks = new ReadingMarks(plugin, doc); plugin.readingMarks.set(doc, marks); }
  const entry = { el: container, path, info, file: expectedFile };
  marks.add(entry);
  owner.register(() => marks.remove(entry));
}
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
module.exports = { ReadingMarks, trackReadingSelection, readingThreadsAt, sectionTop, sectionMap, sectionBounds, domRange };
