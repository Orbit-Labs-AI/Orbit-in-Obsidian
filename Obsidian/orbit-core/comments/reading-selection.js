"use strict";

const { normalized } = require("../collab/comment-anchor");
const { exactSectionMap, formattedSectionMap, stackedRanges, attachedRanges, documentAnchors, documentOf, lineStarts } = require("./comment-ranges");
const { t } = require("../runtime/i18n");
const { nextFrame } = require("../runtime/frame");
const { safe, listen } = require("./comment-panel");

const BLOCK_CONTENT = "pre, .math-block, .internal-embed, .image-embed, .media-embed, img, video, audio, iframe";
const SKIP_TEXT = "button, .orbit-comment-panel, .orbit-discussion, .orbit-live-editor, .orbit-comment-selection, .orbit-comment-reading-marks, mjx-assistive-mml";
const SHOWN = "img, video, audio, iframe, mjx-container";
const LINE_START = /^[\s>]*(?:#{1,6}\s+|(?:[-*+]|\d{1,9}[.)])\s+(?:\[.\]\s+)?)?/, BARE = /^[\s*_~=|]*$/;
const MARKUP = /[\s#>*_`~=+|$!\[\]()-]/g;
const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u;
const normalizedSources = new Map(), mappings = new WeakMap(), topEntries = new WeakMap();

function normalizedSource(text) {
  if (typeof text !== "string") return normalized(text);
  if (normalizedSources.has(text)) return normalizedSources.get(text);
  const v = normalized(text);
  normalizedSources.set(text, v);
  while (normalizedSources.size > 8) normalizedSources.delete(normalizedSources.keys().next().value);
  return v;
}

const sameNodes = (a, b) => a.length === b.length && a.every((n, i) => n === b[i]);

function textNodes(container) {
  const walker = container.ownerDocument.createTreeWalker(container, 4), nodes = [];
  for (let n; (n = walker.nextNode());) if (!n.parentElement?.closest(SKIP_TEXT)) nodes.push(n);
  return nodes;
}

function offsetOf(nodes, node, offset) {
  let n = 0;
  for (const tNode of nodes) {
    if (tNode === node && offset >= 0 && offset <= tNode.textContent.length) return n + offset;
    n += tNode.textContent.length;
  }
  return null;
}

function lengthBefore(nodes, container, offset) {
  const point = container.ownerDocument.createRange();
  point.setStart(container, offset);
  return nodes.reduce((sum, node) => sum + (point.comparePoint(node, 0) < 0 ? node.textContent.length : 0), 0);
}

function shownPart(range, inSection) {
  const { startContainer: from, endContainer: to, commonAncestorContainer: root } = range, isText = node => node.nodeType === 3;
  const chosen = node => node.textContent.slice(node === from ? range.startOffset : 0, node === to ? range.endOffset : undefined).trim();
  if (isText(from) && isText(to) && chosen(from) && chosen(to)) return range;
  const walker = from.ownerDocument.createTreeWalker(root, 5), shown = [];
  walker.currentNode = from;
  for (let node = from; node && range.comparePoint(node, 0) <= 0; node = walker.nextNode()) {
    const el = isText(node) ? node.parentElement : node;
    if (!range.intersectsNode(node) || el.closest(SKIP_TEXT)) continue;
    const item = el.closest(SHOWN) || (isText(node) && chosen(node) ? node : null);
    if (item) shown.push(item);
  }
  const first = shown.find(inSection), last = shown.findLast(inSection);
  if (!first) return null;
  const part = range.cloneRange();
  if (!isText(first)) part.setStartBefore(first);
  else if (first !== from) part.setStart(first, 0);
  if (!isText(last)) part.setEndAfter(last);
  else if (last !== to) part.setEnd(last, last.textContent.trimEnd().length);
  return part;
}

function domRange(doc, nodes, from, to) {
  const range = doc.createRange();
  let n = 0, s = false, e = false;
  for (const node of nodes) {
    const len = node.textContent.length;
    if (!s && from >= n && from < n + len) { range.setStart(node, from - n); s = true; }
    if (to > n && to <= n + len) { range.setEnd(node, to - n); e = true; break; }
    n += len;
  }
  return s && e ? range : null;
}

function textRects(doc, nodes, from, to) {
  const out = [];
  let n = 0;
  for (const node of nodes) {
    const len = node.textContent.length, start = Math.max(from, n), end = Math.min(to, n + len);
    if (end > start) {
      const r = doc.createRange();
      r.setStart(node, start - n);
      r.setEnd(node, end - n);
      for (const rect of r.getClientRects()) if (rect.width > 0) out.push(rect);
    }
    if ((n += len) >= to) break;
  }
  return out;
}

function inlineRects(el, range) {
  const out = [];
  for (const item of el.querySelectorAll?.("img, mjx-container, .internal-embed") || []) {
    if (item.parentElement?.closest?.("mjx-container, .internal-embed") || !safe(() => range.intersectsNode(item), false)) continue;
    const rect = item.getBoundingClientRect?.();
    if (rect?.width > 0) out.push(rect);
  }
  return out;
}

function blockContent(el, rendered) {
  const kids = [...(el.children || [])].filter(c => !/\borbit-comment/.test(String(c.className || "")));
  if (kids.length === 1 && kids[0]?.matches?.("pre, .math-block, .math")) return kids[0];
  const found = el.querySelector?.(BLOCK_CONTENT);
  return found && !String(rendered || "").trim() ? found : null;
}

function sectionBounds(snap, info) {
  const starts = lineStarts(snap.text), last = starts.length - 1;
  const from = starts[Math.max(0, Math.min(info.lineStart, last))];
  const end = info.lineEnd + 1 <= last ? starts[info.lineEnd + 1] - 1 : snap.text.length;
  return { from, to: Math.max(from, end) };
}

function besideText({ nodes, rendered, renderMapping: map, snapshot }, bounds, container, offset, side) {
  if (typeof map?.sourceRange !== "function") return null;
  const at = lengthBefore(nodes, container, offset);
  const from = (at > 0 ? map.sourceRange(0, at)?.to : null) ?? bounds.from, to = (at < rendered.length ? map.sourceRange(at, rendered.length)?.from : null) ?? bounds.to;
  const lines = [];
  let pos = from;
  for (const line of snapshot.text.slice(from, to).split("\n")) {
    const lead = LINE_START.exec(line)[0].length;
    lines.push(BARE.test(line.slice(lead)) ? null : { start: pos + lead, end: pos + line.trimEnd().length });
    pos += line.length + 1;
  }
  const line = side === "start" ? lines.at(-1) || lines.find(Boolean) : lines[0] || lines.findLast(Boolean);
  return line ? line[side] : null;
}

function sectionMap(entry, snap, fresh = false) {
  const cached = mappings.get(entry);
  const same = cached && cached.snapshot === snap && cached.text === snap.text && cached.source === entry.info.text;
  if (same && !fresh && cached.nodes.every(n => n.isConnected !== false)) return cached;
  const nodes = textNodes(entry.el), rendered = nodes.map(n => n.textContent).join("");
  if (same && cached.rendered === rendered && sameNodes(cached.nodes, nodes)) return cached;
  const info = { ...entry.info, text: normalizedSource(entry.info.text) }, mapping = exactSectionMap(snap.text, info, rendered);
  const res = { snapshot: snap, text: snap.text, source: entry.info.text, nodes, rendered, mapping, renderMapping: mapping || formattedSectionMap(snap.text, info, rendered) };
  mappings.set(entry, res);
  return res;
}

class ReadingMarks {
  constructor(plugin, doc) {
    Object.assign(this, {
      plugin, doc, win: doc.defaultView, entries: new Set(), source: {}, frame: null, overlay: null,
      drawing: null, pool: [], alive: true, segments: new Map(), toolbar: plugin.toolbar(doc), listeners: [],
    });
    const select = () => this.select();
    for (const ev of ["selectionchange", "pointerup", "mouseup", "keyup"]) listen(this.listeners, doc, ev, select);
    this.redraw = () => { if (this.frame === null && this.alive) this.frame = nextFrame(this.win, () => { this.frame = null; this.draw(); }); };
    this.refresh = () => { this.select(); this.redraw(); };
    (plugin.readingRefresh ||= new Set()).add(this.refresh);
  }

  add(e) { this.entries.add(e); this.drawing?.observer?.observe(e.el); this.redraw(); }

  remove(e) {
    if (!this.entries.delete(e)) return;
    try { this.drawing?.observer?.unobserve(e.el); } catch { this.drawing?.observer?.disconnect(); }
    if (!this.entries.size) this.dispose();
    else this.redraw();
  }

  scrolled(ev) {
    const tgt = ev?.target;
    if (!tgt || tgt.nodeType !== 1 || tgt.classList?.contains("markdown-preview-view") || tgt.querySelector?.(".orbit-comments-section")) this.redraw();
  }

  entryAt(sel) { for (const e of this.entries) if (e.el.contains(sel.anchorNode) && e.el.contains(sel.focusNode)) return e; return null; }
  entryOf(n) { for (const e of this.entries) if (e.el.contains(n)) return e; return null; }

  edge(entry, ctx, container, offset, side) {
    const at = offsetOf(ctx.nodes, container, offset);
    if (at !== null && ctx.mapping) return { at: at + ctx.mapping.from, exact: true };
    if (at !== null && typeof ctx.renderMapping?.sourceRange === "function") {
      const m = side === "start" ? ctx.renderMapping.sourceRange(at, Math.min(ctx.rendered.length, at + 1)) : ctx.renderMapping.sourceRange(Math.max(0, at - 1), at);
      if (m) return { at: side === "start" ? m.from : m.to, exact: true };
    }
    const bounds = sectionBounds(ctx.snapshot, entry.info), src = ctx.snapshot.text.slice(bounds.from, bounds.to);
    const beside = at === null ? besideText(ctx, bounds, container, offset, side) : null;
    if (beside !== null) return { at: beside, exact: false };
    if (at !== null) {
      const probe = side === "start" ? ctx.rendered.slice(at, at + 24) : ctx.rendered.slice(Math.max(0, at - 24), at);
      const hit = probe.trim().length >= 2 || CJK.test(probe) ? src.indexOf(probe) : -1;
      if (hit !== -1 && src.indexOf(probe, hit + 1) === -1) return { at: bounds.from + hit + (side === "start" ? 0 : probe.length), exact: false };
    }
    return { at: side === "start" ? bounds.from : bounds.to, exact: false };
  }

  context(entry, fresh = false) {
    const api = this.plugin.provider(), snap = this.plugin.sourceSnapshots.get(entry.path);
    if (!this.alive || !entry.el.isConnected || !snap || (entry.file && snap.file !== entry.file)
      || documentOf(api?.comments, entry.path)?.documentHash !== snap.hash) return null;
    return { api, snapshot: snap, ...sectionMap(entry, snap, fresh) };
  }

  select() {
    const doc = this.doc, tb = this.toolbar, src = this.source, sel = doc.getSelection?.();
    const chosen = sel?.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0).cloneRange() : null;
    const range = chosen && this.entryOf(chosen.startContainer) ? shownPart(chosen, node => this.entryOf(node)) : null;
    const first = range ? this.entryOf(range.startContainer) : null, last = range ? this.entryOf(range.endContainer) : null;
    if (!first || !last || first.path !== last.path || first.el.closest?.(".markdown-preview-view") !== last.el.closest?.(".markdown-preview-view")) {
      if (doc.activeElement !== tb.control || tb.snapshot?.source !== src) tb.hide(src);
      return;
    }
    const sCtx = this.context(first, true), eCtx = last === first ? sCtx : this.context(last, true);
    if (!sCtx || !eCtx || sCtx.snapshot !== eCtx.snapshot) { tb.hide(src); return; }
    let start, end;
    if (first === last && typeof sCtx.renderMapping?.sourceRange === "function") {
      const rFrom = offsetOf(sCtx.nodes, range.startContainer, range.startOffset), rTo = offsetOf(sCtx.nodes, range.endContainer, range.endOffset);
      const mapped = rFrom !== null && rTo !== null && rTo > rFrom ? sCtx.renderMapping.sourceRange(rFrom, rTo) : null;
      if (mapped && mapped.to > mapped.from) { start = { at: mapped.from, exact: true }; end = { at: mapped.to, exact: true }; }
    }
    if (!start) { start = this.edge(first, sCtx, range.startContainer, range.startOffset, "start"); end = this.edge(last, eCtx, range.endContainer, range.endOffset, "end"); }
    const valid = sel.rangeCount === 1 && end.at > start.at && Boolean(sCtx.snapshot.text.slice(start.at, end.at).trim());
    const anchor = Object.assign(() => (this.alive && first.el.isConnected ? range.getBoundingClientRect() : null), { ownerDocument: doc });
    tb.show({
      source: src, path: first.path, element: first.el, anchor, refused: !valid,
      activate: () => this.plugin.run(async () => {
        if (!valid) throw new Error(t("Select text inside the note to comment on it."));
        const cur = this.context(first, true);
        if (!cur || cur.snapshot !== sCtx.snapshot) throw new Error(t("Source or identity changed. Capture the passage again."));
        await this.plugin.captureReading(first.path, sCtx.snapshot, start.at, end.at, anchor, first.el);
      }),
    });
  }

  setDrawing(on) {
    if (Boolean(this.drawing) === on) return;
    if (!on) {
      for (const off of this.drawing.listeners) off();
      this.drawing.observer?.disconnect();
      this.overlay?.remove();
      this.overlay = this.drawing = null;
      this.pool.length = 0;
      return;
    }
    const ov = this.overlay = this.doc.createElement("div");
    ov.className = "orbit-comment-reading-marks";
    ov.setAttribute("aria-hidden", "true");
    this.doc.body.appendChild(ov);
    const listeners = [];
    listen(listeners, this.doc, "scroll", e => this.scrolled(e), true);
    listen(listeners, this.win, "resize", this.redraw);
    const observer = this.win?.ResizeObserver ? new this.win.ResizeObserver(this.redraw) : null;
    for (const e of this.entries) observer?.observe(e.el);
    this.drawing = { listeners, observer };
  }

  draw() {
    if (!this.alive) return;
    const plugin = this.plugin, api = plugin.provider();
    if (api?.comments && typeof api.comments.healthy === "function" && !api.comments.healthy()) return;
    if (this.overlay) this.overlay.hidden = Boolean(plugin.pauseMarks);
    if (plugin.pauseMarks) return;
    const byPath = new Map(), lines = [], occupied = [], height = this.win?.innerHeight || 0, clips = new Map();
    const clipOf = el => {
      const v = el.closest?.(".markdown-preview-view") || null;
      if (!clips.has(v)) { const b = v?.getBoundingClientRect?.(); clips.set(v, b ? { top: Math.max(0, b.top), bottom: Math.min(height, b.bottom) } : { top: 0, bottom: height }); }
      return clips.get(v);
    };
    for (const entry of this.entries) {
      if (!byPath.has(entry.path)) byPath.set(entry.path, this.segmentsOf(api, entry.path));
      const segments = byPath.get(entry.path);
      if (!segments.length || !entry.el.isConnected) continue;
      const box = entry.el.getBoundingClientRect?.();
      if (box && (((box.width ?? box.right - box.left) <= 0 && (box.height ?? box.bottom - box.top) <= 0) || box.bottom < 0 || box.top > height)) continue;
      const ctx = this.context(entry);
      if (!ctx) continue;
      const clip = clipOf(entry.el), mapping = ctx.renderMapping || ctx.mapping, bounds = sectionBounds(ctx.snapshot, entry.info), whole = blockContent(entry.el, ctx.rendered);
      for (const seg of segments) {
        const start = Math.max(seg.from, bounds.from), end = Math.min(seg.to, bounds.to);
        if (end <= start || !ctx.snapshot.text.slice(start, end).replace(MARKUP, "")) continue;
        const blockMark = () => {
          const rect = (whole || entry.el).getBoundingClientRect?.();
          if (!rect || rect.height <= 0) return;
          const top = Math.max(rect.top, clip.top), bottom = Math.min(rect.bottom, clip.bottom);
          if (bottom > top) for (const m of seg.marks) lines.push({ topicId: m.topicId, left: rect.left - 8 - m.lane * 5, top, width: 3, height: bottom - top, hue: m.hue, block: true });
        };
        if (whole || !mapping) { blockMark(); continue; }
        const mapped = typeof mapping.range === "function" ? mapping.range(start, end) : { from: Math.max(0, start - mapping.from), to: Math.min(mapping.length, end - mapping.from) };
        const range = mapped && mapped.to > mapped.from ? domRange(this.doc, ctx.nodes, mapped.from, mapped.to) : null;
        const rects = range ? [...textRects(this.doc, ctx.nodes, mapped.from, mapped.to), ...inlineRects(entry.el, range)] : [];
        if (!rects.length) { blockMark(); continue; }
        for (const rect of rects) {
          for (const m of seg.marks) {
            if (rect.bottom < clip.top || rect.bottom + m.lane * 3 > clip.bottom) continue;
            let top = rect.bottom + m.lane * 3;
            while (occupied.some(r => Math.abs(r.top - top) < 3 && r.left < rect.right && r.right > rect.left)) top += 3;
            occupied.push({ left: rect.left, right: rect.right, top });
            lines.push({ topicId: m.topicId, left: rect.left, top, width: rect.width, hue: m.hue });
          }
        }
      }
    }
    this.setDrawing([...byPath.values()].some(s => s.length));
    if (!this.overlay) return;
    const flashId = plugin.flashing && Date.now() < plugin.flashing.until ? plugin.flashing.id : "";
    for (let i = 0; i < lines.length; i++) {
      const s = lines[i];
      let line = this.pool[i];
      if (!line) { line = this.doc.createElement("span"); line.className = "orbit-comment-reading-line"; this.pool.push(line); }
      if (line.parentNode !== this.overlay) this.overlay.appendChild(line);
      line.dataset.orbitTopics = s.topicId;
      line.classList.toggle("is-flash", flashId === s.topicId);
      line.classList.toggle("is-block", Boolean(s.block));
      Object.assign(line.style, { left: `${s.left}px`, top: `${s.top}px`, width: `${s.width}px`, height: s.block ? `${s.height}px` : "", backgroundColor: `hsl(${s.hue} 65% 50%)` });
    }
    for (let i = lines.length; i < this.pool.length; i++) if (this.pool[i].parentNode) this.pool[i].remove();
    if (this.pool.length > Math.max(lines.length, 128)) this.pool.length = Math.max(lines.length, 128);
  }

  segmentsOf(api, path) {
    const snap = this.plugin.sourceSnapshots.get(path), comments = api?.comments;
    if (!snap || documentOf(comments, path)?.documentHash !== snap.hash) return [];
    const rev = safe(() => api?.journalRevision?.() ?? null), k = { snapshot: snap, comments, revision: rev, locations: comments?.locationsVersion ?? null };
    const known = this.segments.get(path);
    if (known && rev !== null && known.snapshot === k.snapshot && known.comments === k.comments && known.revision === k.revision && known.locations === k.locations) return known.segments;
    const segments = stackedRanges(attachedRanges(api, path, snap.hash), snap.text.length);
    this.segments.set(path, { ...k, segments });
    return segments;
  }

  dispose() {
    if (!this.alive) return;
    this.alive = false;
    const c = this.frame;
    this.frame = null;
    if (typeof c === "function") c();
    this.setDrawing(false);
    this.pool.length = 0;
    this.segments.clear();
    for (const off of this.listeners) off();
    this.plugin.readingRefresh?.delete(this.refresh);
    this.toolbar.hide(this.source);
    if (this.plugin.readingMarks?.get(this.doc) === this) this.plugin.readingMarks.delete(this.doc);
  }
}

function trackReadingSelection(container, plugin, path, info, owner, expectedFile = null) {
  const doc = container.ownerDocument;
  plugin.readingMarks ||= new Map();
  let marks = plugin.readingMarks.get(doc);
  if (!marks?.alive) plugin.readingMarks.set(doc, (marks = new ReadingMarks(plugin, doc)));
  const entry = { el: container, path, info, file: expectedFile };
  marks.add(entry);
  owner.register(() => marks.remove(entry));
}

function readingThreadsAt(plugin, path, range) {
  const api = plugin.provider?.(), snap = plugin.sourceSnapshots?.get(path);
  const entry = api && snap && range ? [...(plugin.readingSections?.get(path) || [])].find(x => x.el.contains(range.startContainer)) : null;
  if (!entry) return [];
  const { nodes, mapping, renderMapping } = sectionMap(entry, snap), active = renderMapping || mapping;
  const part = !active || range.collapsed ? range : shownPart(range, node => entry.el.contains(node));
  const start = active && part ? offsetOf(nodes, part.startContainer, part.startOffset) : null;
  if (start === null) return [];
  const end = range.collapsed ? start : offsetOf(nodes, part.endContainer, part.endOffset) ?? lengthBefore(nodes, part.endContainer, part.endOffset);
  const mapped = typeof active.sourceRange === "function" ? active.sourceRange(start, Math.max(start, end)) : { from: active.from + start, to: active.from + Math.max(start, end) };
  if (!mapped) return [];
  return documentAnchors(api, path, snap.hash)
    .filter(a => a.status === "attached" && !a.resolved && a.owners.length && (mapped.from === mapped.to ? a.from <= mapped.from && mapped.from <= a.to : a.from < mapped.to && mapped.from < a.to))
    .map(a => ({ id: a.topicId, from: a.from, to: a.to }));
}

function sectionTop(container, info, snap, from) {
  const starts = lineStarts(snap.text);
  if (!Number.isInteger(from) || !Number.isInteger(info.lineStart) || !Number.isInteger(info.lineEnd)
    || info.lineStart < 0 || info.lineEnd < info.lineStart || info.lineEnd >= starts.length) return null;
  const start = starts[info.lineStart], end = info.lineEnd + 1 < starts.length ? starts[info.lineEnd + 1] - 1 : snap.text.length;
  if (from < start || from >= end) return null;
  let entry = topEntries.get(container);
  if (!entry || entry.info.lineStart !== info.lineStart || entry.info.lineEnd !== info.lineEnd || entry.info.text !== snap.text) {
    topEntries.set(container, (entry = { el: container, info: { lineStart: info.lineStart, lineEnd: info.lineEnd, text: snap.text } }));
  }
  const { nodes, mapping, renderMapping, rendered } = sectionMap(entry, snap);
  const pos = mapping ? from - start : renderMapping && rendered.length > 0 ? Math.max(0, Math.min(rendered.length - 1, renderMapping.renderedAt(from - start))) : null;
  if (pos === null) return null;
  const rect = domRange(container.ownerDocument, nodes, pos, pos + 1)?.getClientRects?.()[0];
  return rect && Number.isFinite(rect.top) ? rect.top : null;
}

module.exports = { ReadingMarks, trackReadingSelection, readingThreadsAt, sectionTop, sectionMap, sectionBounds, domRange };
