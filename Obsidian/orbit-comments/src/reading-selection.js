"use strict";
const { normalized } = require("../../orbit-collab-core/comment-anchor");
const { exactSectionMap, stackedRanges, attachedRanges, documentAnchors } = require("../../orbit-collab-core/comment-ranges");
const { t } = require("../../orbit-collab-core/i18n");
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
function trackReadingSelection(container, plugin, path, info, owner, expectedFile = null) {
  const doc = container.ownerDocument, win = doc.defaultView, toolbar = plugin.toolbar(doc), source = {};
  const overlay = doc.createElement("div"); overlay.className = "orbit-comment-reading-marks"; overlay.setAttribute("aria-hidden", "true"); doc.body.appendChild(overlay);
  let alive = true, frame = null;
  function context() {
    const api = plugin.provider(), snapshot = plugin.sourceSnapshots.get(path);
    if (!alive || !container.isConnected || !snapshot || (expectedFile && snapshot.file !== expectedFile) || !api?.comments.documents().some(d => d.path === path && d.documentHash === snapshot.hash)) return null;
    const nodes = textNodes(container), rendered = nodes.map(n => n.textContent).join("");
    const mapping = exactSectionMap(snapshot.text, { ...info, text: normalized(info.text) }, rendered);
    return { api, snapshot, nodes, mapping };
  }
  function select() {
    const selection = doc.getSelection?.();
    if (!selection?.rangeCount || selection.isCollapsed || !container.contains(selection.anchorNode) || !container.contains(selection.focusNode)) {
      if (doc.activeElement !== toolbar.control || toolbar.snapshot?.source !== source) toolbar.hide(source);
      return;
    }
    const range = selection.getRangeAt(0).cloneRange(), ctx = context();
    if (!ctx) { toolbar.hide(source); return; }
    const from = offsetOf(ctx.nodes, range.startContainer, range.startOffset), to = offsetOf(ctx.nodes, range.endContainer, range.endOffset);
    const valid = selection.rangeCount === 1 && ctx.mapping && from !== null && to !== null && to > from;
    const anchor = () => alive && container.isConnected ? range.getBoundingClientRect() : null;
    anchor.ownerDocument = doc;
    toolbar.show({ source, path, anchor, refused: !valid, activate: () => { void plugin.run(async () => {
      if (!valid) throw new Error(t("This rendered selection cannot be mapped exactly. Select it in source mode instead."));
      const current = context();
      if (!current || current.snapshot !== ctx.snapshot || !current.mapping) throw new Error(t("Source or identity changed. Capture the passage again."));
      await plugin.captureReading(path, ctx.snapshot, from + ctx.mapping.from, to + ctx.mapping.from, anchor, container);
    }); } });
  }
  function draw() {
    // While a margin glides the text column, the bars hide (they follow client rectangles); the margin redraws them.
    frame = null; overlay.hidden = Boolean(plugin.pauseMarks); if (overlay.hidden) return;
    overlay.replaceChildren(); const ctx = context(); if (!ctx?.mapping) return;
    const segments = stackedRanges(attachedRanges(ctx.api, path, ctx.snapshot.hash), ctx.snapshot.text.length), occupied = [];
    for (const segment of segments) {
      const from = Math.max(0, segment.from - ctx.mapping.from), to = Math.min(ctx.mapping.length, segment.to - ctx.mapping.from);
      if (to <= from) continue;
      const range = domRange(doc, ctx.nodes, from, to); if (!range) continue;
      for (const rect of range.getClientRects()) for (const mark of segment.marks) {
        if (!rect.width || rect.bottom < 0 || rect.top > win.innerHeight) continue;
        let top = rect.bottom + mark.lane * 3;
        // Wrapping can bring disjoint source segments to one visual row. Never
        // paint over an existing author's bar even in that case.
        while (occupied.some(r => Math.abs(r.top - top) < 3 && r.left < rect.right && r.right > rect.left)) top += 3;
        occupied.push({ left: rect.left, right: rect.right, top });
        const line = doc.createElement("span"); line.className = "orbit-comment-reading-line"; line.dataset.orbitTopics = mark.topicId;
        // Bars redrawn (scroll, resize) while a thread is being shown keep its flash.
        if (plugin.flashing?.id === mark.topicId && Date.now() < plugin.flashing.until) line.classList.add("is-flash");
        Object.assign(line.style, { left: `${rect.left}px`, top: `${top}px`, width: `${rect.width}px`, backgroundColor: `hsl(${mark.hue} 65% 50%)` }); overlay.appendChild(line);
      }
    }
  }
  function redraw() { if (frame === null && alive) frame = win.requestAnimationFrame(draw); }
  const refs = [], listeners = [];
  const listen = (target, event, callback, capture) => { target.addEventListener(event, callback, capture); listeners.push(() => target.removeEventListener(event, callback, capture)); };
  for (const event of ["selectionchange", "pointerup", "mouseup", "keyup"]) listen(doc, event, select);
  listen(doc, "scroll", redraw, true); listen(win, "resize", redraw);
  for (const event of ["orbit-comments:changed", "orbit-identity:changed", "orbit-workspace:changed", "orbit-collab:changed"]) refs.push(plugin.app.workspace.on(event, () => { select(); redraw(); }));
  plugin.readingRefresh ||= new Set(); plugin.readingRefresh.add(redraw);
  const resize = win.ResizeObserver ? new win.ResizeObserver(redraw) : null; resize?.observe(container); redraw();
  owner.register(() => { alive = false; plugin.readingRefresh.delete(redraw); if (frame !== null) win.cancelAnimationFrame(frame); resize?.disconnect(); for (const off of listeners) off(); for (const ref of refs) plugin.app.workspace.offref(ref); overlay.remove(); toolbar.hide(source); });
}
// Underlined threads under a Reading caret, or meeting a selection, as [{id, from, to}] in source offsets. Uses the
// same exact section mapping as the underlines: a section whose rendered text differs from its source never answers.
function readingThreadsAt(plugin, path, range) {
  const api = plugin.provider?.(), snapshot = plugin.sourceSnapshots?.get(path);
  const entry = api && snapshot && range ? [...(plugin.readingSections?.get(path) || [])].find(item => item.el.contains(range.startContainer)) : null;
  if (!entry) return [];
  const nodes = textNodes(entry.el), mapping = exactSectionMap(snapshot.text, { ...entry.info, text: normalized(entry.info.text) }, nodes.map(text => text.textContent).join(""));
  const start = mapping ? offsetOf(nodes, range.startContainer, range.startOffset) : null;
  if (start === null) return [];
  const inside = !range.collapsed && entry.el.contains(range.endContainer) ? offsetOf(nodes, range.endContainer, range.endOffset) : null;
  const end = range.collapsed ? start : inside ?? mapping.length;
  const from = mapping.from + start, to = mapping.from + Math.max(start, end);
  return documentAnchors(api, path, snapshot.hash)
    .filter(anchor => anchor.status === "attached" && !anchor.resolved && anchor.owners.length && (from === to ? anchor.from <= from && from <= anchor.to : anchor.from < to && from < anchor.to))
    .map(anchor => ({ id: anchor.topicId, from: anchor.from, to: anchor.to }));
}
const lineCache = new WeakMap();
function lineStarts(snapshot) {
  let starts = lineCache.get(snapshot);
  if (!starts) { starts = [0]; for (let at = snapshot.text.indexOf("\n"); at !== -1; at = snapshot.text.indexOf("\n", at + 1)) starts.push(at + 1); lineCache.set(snapshot, starts); }
  return starts;
}
// Client top of source offset `from` inside a rendered section, or null unless the section's whole rendered
// text equals its saved source lines: the same strict rule as Reading capture, never a phrase search.
function sectionTop(container, info, snapshot, from) {
  const starts = lineStarts(snapshot);
  if (!Number.isInteger(from) || !Number.isInteger(info.lineStart) || !Number.isInteger(info.lineEnd) || info.lineStart < 0 || info.lineEnd < info.lineStart || info.lineEnd >= starts.length) return null;
  const start = starts[info.lineStart], end = info.lineEnd + 1 < starts.length ? starts[info.lineEnd + 1] - 1 : snapshot.text.length;
  if (from < start || from >= end) return null;
  const nodes = textNodes(container), rendered = nodes.map(node => node.textContent).join("");
  if (rendered.length !== end - start || snapshot.text.slice(start, end) !== rendered) return null;
  const rect = domRange(container.ownerDocument, nodes, from - start, from - start + 1)?.getClientRects?.()[0];
  return rect && Number.isFinite(rect.top) ? rect.top : null;
}
module.exports = { trackReadingSelection, readingThreadsAt, textNodes, offsetOf, domRange, sectionTop };
