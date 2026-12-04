"use strict";

const { extentOf } = require("../collab/structure");

const BASIC_KINDS = Object.freeze(["paragraph", "heading", "item", "code", "math", "table", "callout", "quote", "embed", "footnote", "html", "rule", "comment"]);
const BASIC = new Set(BASIC_KINDS);
const OPAQUE = new Set(["code", "math", "html", "comment"]);
const HOVER_SLACK_PX = 6;

function lineAt(structure, offset) {
  const starts = structure.starts;
  let low = 0, high = starts.length - 1;
  while (low < high) { const middle = (low + high + 1) >> 1; if (starts[middle] <= offset) low = middle; else high = middle - 1; }
  return low;
}

function basicBlocks(structure) { return (structure?.blocks || []).filter(block => BASIC.has(block.kind)); }

function blockOnLine(structure, line) {
  const text = structure.lines[line];
  if (text === undefined) return null;
  let found = null;
  for (const block of structure.blocks) {
    if (block.line > line) break;
    if (BASIC.has(block.kind) && line >= block.line && line <= block.endLine) found = block;
  }
  if (!found || text.trim() || OPAQUE.has(found.kind)) return found;
  return null;
}

function hitBlock(structure, offset) {
  if (!structure?.blocks || !Number.isFinite(offset)) return null;
  return blockOnLine(structure, lineAt(structure, Math.max(0, Math.min(Math.trunc(offset), structure.text.length))));
}

function hitLine(structure, line) {
  if (!structure?.blocks || !Number.isInteger(line) || line < 0 || line >= structure.lines.length) return null;
  return blockOnLine(structure, line);
}

function spanOf(anchor, focus = anchor, block = null) {
  if (!anchor) return null;
  const end = focus || anchor, a = extentOf(anchor), b = extentOf(end);
  return Object.freeze({ anchor, focus: end, block: block || (anchor === end ? anchor : null), from: Math.min(a.from, b.from), to: Math.max(a.to, b.to), line: Math.min(a.line, b.line), endLine: Math.max(a.endLine, b.endLine) });
}

function nestedIn(inner, outer) {
  if (!inner || !outer || inner === outer) return false;
  const a = extentOf(inner), b = extentOf(outer);
  return a.from >= b.from && a.to <= b.to && (a.from > b.from || a.to < b.to);
}

function covers(span, block) {
  if (!span || !block) return false;
  const extent = extentOf(block);
  return extent.from >= span.from && extent.to <= span.to;
}

function exactBlock(structure, span) {
  if (!span) return null;
  if (span.block) return span.block;
  for (const block of structure?.blocks || []) {
    if (block.kind === "frontmatter") continue;
    const extent = extentOf(block);
    if (extent.from === span.from && extent.to === span.to) return block;
  }
  return null;
}

function spanBlocks(structure, span) {
  if (!span) return [];
  const taken = [];
  for (const block of basicBlocks(structure)) {
    const extent = extentOf(block), own = block.kind === "heading" ? { from: block.from, to: block.to } : extent;
    if (own.from < span.from || own.to > span.to) continue;
    const last = taken[taken.length - 1];
    if (last && extentOf(last).from <= own.from && own.to <= extentOf(last).to) continue;
    taken.push(block);
  }
  return taken;
}

function growSpan(structure, span) {
  if (!span) return null;
  let best = null, size = Infinity;
  for (const block of structure?.blocks || []) {
    if (block.kind === "frontmatter") continue;
    const extent = extentOf(block);
    if (extent.from > span.from || extent.to < span.to || (extent.from === span.from && extent.to === span.to)) continue;
    const length = extent.to - extent.from;
    if (length <= size) { best = block; size = length; }
  }
  return best ? spanOf(best, best, best) : null;
}

function shrinkSpan(structure, span) {
  if (!span) return null;
  const inside = basicBlocks(structure).filter(block => covers(span, block) && block !== span.block && block !== span.anchor);
  const first = inside[0] || null;
  return first ? spanOf(first) : null;
}

function stepBlock(structure, block, direction) {
  const list = basicBlocks(structure);
  if (!list.length) return null;
  if (!block) return direction < 0 ? list[list.length - 1] : list[0];
  const index = list.indexOf(block);
  if (index >= 0) return list[index + (direction < 0 ? -1 : 1)] || null;
  const extent = extentOf(block);
  if (direction < 0) { for (let at = list.length - 1; at >= 0; at--) if (list[at].from < extent.from) return list[at]; return null; }
  return list.find(item => item.from >= extent.to) || null;
}

function withinRect(rect, x, y, slack = HOVER_SLACK_PX) {
  return Boolean(rect) && x >= rect.left - slack && x <= rect.right + slack && y >= rect.top - slack && y <= rect.bottom + slack;
}

function remapSpan(structure, from, to) {
  if (!structure?.blocks || !Number.isFinite(from) || !Number.isFinite(to)) return null;
  const first = hitBlock(structure, from) || basicBlocks(structure).find(block => block.from >= from && block.from < Math.max(from + 1, to));
  if (!first) return null;
  const last = hitBlock(structure, Math.max(from, to - 1)) || first;
  return spanOf(first, extentOf(last).from >= extentOf(first).from ? last : first);
}

module.exports = { BASIC_KINDS, HOVER_SLACK_PX, lineAt, basicBlocks, hitBlock, hitLine, spanOf, nestedIn, covers, exactBlock, spanBlocks, growSpan, shrinkSpan, stepBlock, withinRect, remapSpan };
