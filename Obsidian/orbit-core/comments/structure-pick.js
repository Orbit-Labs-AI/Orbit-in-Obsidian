"use strict";

const { extentOf } = require("../collab/structure");

const BASIC_KINDS = Object.freeze(["paragraph", "heading", "item", "code", "math", "table", "callout", "quote", "embed", "footnote", "html", "rule", "comment"]);
const BASIC = new Set(BASIC_KINDS), OPAQUE = new Set(["code", "math", "html", "comment"]), HOVER_SLACK_PX = 6;

function lineAt(structure, offset) {
  const s = structure.starts; let lo = 0, hi = s.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (s[mid] <= offset) lo = mid; else hi = mid - 1; }
  return lo;
}
const basicBlocks = st => (st?.blocks || []).filter(b => BASIC.has(b.kind));

function blockOnLine(st, line) {
  const text = st.lines[line]; if (text === undefined) return null;
  let found = null;
  for (const b of st.blocks) { if (b.line > line) break; if (BASIC.has(b.kind) && line >= b.line && line <= b.endLine) found = b; }
  return !found || text.trim() || OPAQUE.has(found.kind) ? found : null;
}
const hitBlock = (st, off) => st?.blocks && Number.isFinite(off) ? blockOnLine(st, lineAt(st, Math.max(0, Math.min(Math.trunc(off), st.text.length)))) : null;
const hitLine = (st, line) => st?.blocks && Number.isInteger(line) && line >= 0 && line < st.lines.length ? blockOnLine(st, line) : null;

function spanOf(anchor, focus = anchor, block = null) {
  if (!anchor) return null;
  const end = focus || anchor, a = extentOf(anchor), b = extentOf(end);
  return Object.freeze({ anchor, focus: end, block: block || (anchor === end ? anchor : null), from: Math.min(a.from, b.from), to: Math.max(a.to, b.to), line: Math.min(a.line, b.line), endLine: Math.max(a.endLine, b.endLine) });
}
const nestedIn = (inner, outer) => { if (!inner || !outer || inner === outer) return false; const a = extentOf(inner), b = extentOf(outer); return a.from >= b.from && a.to <= b.to && (a.from > b.from || a.to < b.to); };
const covers = (span, block) => { if (!span || !block) return false; const e = extentOf(block); return e.from >= span.from && e.to <= span.to; };

function exactBlock(st, span) {
  if (!span) return null;
  if (span.block) return span.block;
  return (st?.blocks || []).find(b => b.kind !== "frontmatter" && extentOf(b).from === span.from && extentOf(b).to === span.to) || null;
}
function spanBlocks(st, span) {
  if (!span) return [];
  const out = [];
  for (const b of basicBlocks(st)) {
    const ext = extentOf(b), own = b.kind === "heading" ? { from: b.from, to: b.to } : ext;
    if (own.from < span.from || own.to > span.to) continue;
    const last = out.at(-1); if (last && extentOf(last).from <= own.from && own.to <= extentOf(last).to) continue;
    out.push(b);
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
    const len = e.to - e.from;
    if (len <= size) { best = b; size = len; }
  }
  if (span.block?.kind === "item" && (!best || best.kind !== "item")) {
    const sameList = (st?.blocks || []).find(b => b.kind === "list" && b !== span.block && extentOf(b).from === span.from && extentOf(b).to === span.to);
    if (sameList) return spanOf(sameList, sameList, sameList);
  }
  return best ? spanOf(best, best, best) : null;
}
function shrinkSpan(st, span) {
  if (!span) return null;
  const first = basicBlocks(st).find(b => covers(span, b) && b !== span.block && (!span.block || b !== span.anchor)) || null;
  return first ? spanOf(first) : null;
}
function stepBlock(st, block, dir) {
  const list = basicBlocks(st); if (!list.length) return null;
  if (!block) return dir < 0 ? list.at(-1) : list[0];
  const idx = list.indexOf(block); if (idx >= 0) return list[idx + (dir < 0 ? -1 : 1)] || null;
  const ext = extentOf(block);
  if (dir < 0) { for (let i = list.length - 1; i >= 0; i--) if (list[i].from < ext.from) return list[i]; return null; }
  return list.find(x => x.from >= ext.to) || null;
}
const withinRect = (r, x, y, slack = HOVER_SLACK_PX) => Boolean(r) && x >= r.left - slack && x <= r.right + slack && y >= r.top - slack && y <= r.bottom + slack;

function remapSpan(st, from, to) {
  if (!st?.blocks || !Number.isFinite(from) || !Number.isFinite(to)) return null;
  const exact = to > from ? st.blocks.find(b => b.kind !== "frontmatter" && extentOf(b).from === from && extentOf(b).to === to) : null;
  if (exact) return spanOf(exact, exact, exact);
  const first = hitBlock(st, from) || basicBlocks(st).find(b => b.from >= from && b.from < Math.max(from + 1, to));
  if (!first) return null;
  const last = hitBlock(st, Math.max(from, to - 1)) || first;
  return spanOf(first, extentOf(last).from >= extentOf(first).from ? last : first);
}

module.exports = { BASIC_KINDS, HOVER_SLACK_PX, lineAt, basicBlocks, hitBlock, hitLine, spanOf, nestedIn, covers, exactBlock, spanBlocks, growSpan, shrinkSpan, stepBlock, withinRect, remapSpan };
