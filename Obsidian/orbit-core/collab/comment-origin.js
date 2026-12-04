"use strict";

const { createHash } = require("node:crypto");
const { digest } = require("../markdown/markdown");
const { normalized, lineAt, anchorHash, commonPrefix, commonSuffix } = require("./comment-anchor");
const { parseStructure, blockAt, headingsAt, extentOf, structureAnchor, resolveStructure, fallbackFor } = require("./structure");
const { QUOTE_MAX, END_TEXT, MODES, validateOrigin, validateRange } = require("./comment-records");

const QUOTE_HEAD = 700, QUOTE_TAIL = 280, LEGACY_QUOTE = 4000, MAX_HITS = 200;

function cutAt(text, at) {
  let i = Math.max(0, Math.min(text.length, at));
  if (i > 0 && i < text.length && text.charCodeAt(i - 1) >= 0xd800 && text.charCodeAt(i - 1) <= 0xdbff && text.charCodeAt(i) >= 0xdc00 && text.charCodeAt(i) <= 0xdfff) i--;
  return i;
}
function excerpt(text, from, to) {
  const q = text.slice(from, to);
  return q.length <= QUOTE_MAX ? q : `${q.slice(0, cutAt(q, QUOTE_HEAD))}\n…\n${q.slice(cutAt(q, q.length - QUOTE_TAIL))}`;
}
function blobId(raw) { const body = Buffer.from(String(raw ?? ""), "utf8"); return createHash("sha1").update(`blob ${body.length}\0`).update(body).digest("hex"); }
const versionOf = raw => ({ hash: digest(raw), blob: blobId(raw) });

function captureOrigin(raw, { state = "range", from = 0, to = 0, line = 0, structure = null } = {}) {
  const text = normalized(raw), version = versionOf(raw);
  if (state === "range" && to > from && to <= text.length) {
    const parsed = structure || parseStructure(text), block = blockAt(parsed, from);
    return {
      version, state, quote: excerpt(text, from, to), length: to - from, from, to,
      line: lineAt(text, from), endLine: lineAt(text, Math.max(from, to - 1)),
      headings: headingsAt(parsed, from), block: block ? block.kind : "document",
    };
  }
  const kept = state === "detached" && Number.isInteger(line) && line >= 0 ? line : 0;
  return { version, state: state === "detached" ? "detached" : "document", quote: "", length: 0, from: 0, to: 0, line: kept, endLine: kept, headings: [], block: "document" };
}

function captureEnd(text, parsed, at, side) {
  const start = side === "start", block = blockAt(parsed, start ? at : Math.max(0, at - 1));
  return {
    offset: at, line: lineAt(text, at),
    quote: start ? text.slice(at, cutAt(text, at + END_TEXT)) : text.slice(cutAt(text, at - END_TEXT), at),
    context: start ? text.slice(cutAt(text, at - END_TEXT), at) : text.slice(at, cutAt(text, at + END_TEXT)),
    inner: block ? at - block.from : at,
    block: block ? { kind: block.kind, headings: [...block.headings], index: block.index, ordinal: block.ordinal } : { kind: "document", headings: [], index: 0, ordinal: 0 },
  };
}

function captureRange(raw, anchor, { from, to, mode = "text", structure = null } = {}) {
  const text = normalized(raw);
  if (!MODES.includes(mode) || !Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to <= from || to > text.length) throw new Error("Select a passage of the saved document.");
  const parsed = structure || parseStructure(text);
  const block = mode === "structure" ? parsed.blocks.find(b => { const e = extentOf(b); return e.from === from && e.to === to; }) || null : null;
  if (mode === "structure" && !block) throw new Error("Select a whole structure: a paragraph, a list, an item, a code block, a table, a callout, a heading with its section, an image or a formula.");
  return validateRange({
    anchor: anchorHash(anchor), mode, length: to - from,
    start: captureEnd(text, parsed, from, "start"), end: captureEnd(text, parsed, to, "end"),
    structure: block ? structureAnchor(parsed, block) : null,
  });
}

const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
function locateEnd(text, parsed, end, side) {
  const start = side === "start", hits = [], scored = [];
  if (end.quote) for (let at = text.indexOf(end.quote); at !== -1 && hits.length < MAX_HITS; at = text.indexOf(end.quote, at + 1)) hits.push(at);
  for (const hit of hits) {
    const at = start ? hit : hit + end.quote.length;
    const around = start ? text.slice(Math.max(0, at - end.context.length), at) : text.slice(at, at + end.context.length);
    const kept = end.context.length ? (start ? commonSuffix(around, end.context) : commonPrefix(around, end.context)) / end.context.length : 1;
    const block = blockAt(parsed, start ? at : Math.max(0, at - 1));
    const same = Boolean(block) && block.kind === end.block.kind && sameList(block.headings, end.block.headings);
    scored.push({ at, score: kept * 4 + (same ? 2 : 0) + (same && block.index === end.block.index ? 1 : 0), exact: kept === 1 });
  }
  scored.sort((a, b) => b.score - a.score);
  if (scored.length && (scored.length === 1 || scored[0].score - scored[1].score >= 1)) return { at: scored[0].at, exact: scored[0].exact, strong: scored[0].score >= 4, decisive: scored[0].exact };
  if (hits.length) return null;
  const owners = parsed.blocks.filter(b => b.kind === end.block.kind && b.index === end.block.index && sameList(b.headings, end.block.headings));
  if (owners.length !== 1) return null;
  const ext = extentOf(owners[0]);
  return { at: Math.min(ext.to, ext.from + end.inner), exact: false, strong: false, decisive: false };
}

function resolveEnds(range, text, parsed) {
  const s = locateEnd(text, parsed, range.start, "start"), e = locateEnd(text, parsed, range.end, "end");
  if (!s || !e || e.at <= s.at || (!s.decisive && !e.decisive)) return null;
  return { from: s.at, to: e.at, exact: s.exact && e.exact && e.at - s.at === range.length, strong: s.strong && e.strong };
}

const attachedAt = (text, from, to, exact, strong, via) => ({ status: "attached", from, to, line: lineAt(text, from), exact, quote: text.slice(from, to), strong, via });
const fallbackLocation = (parsed, range) => {
  const fb = fallbackFor(range.mode === "structure" ? range.structure : { headings: range.start.block.headings, ordinal: range.start.block.ordinal }, parsed);
  return { level: fb.level, from: fb.from, to: fb.to, line: fb.line };
};

function resolveRange(range, raw, legacy, { key = "" } = {}) {
  const text = normalized(raw), parsed = parseStructure(text, key);
  if (range.mode === "structure") {
    const found = resolveStructure(range.structure, text, { structure: parsed });
    return found.status === "attached"
      ? { ...attachedAt(text, found.from, found.to, found.exact, true, found.moved ? "moved" : "structure"), mode: "structure" }
      : { ...legacy, status: found.status === "ambiguous" ? "ambiguous" : "detached", fallback: fallbackLocation(parsed, range), via: "structure", mode: "structure" };
  }
  const truncated = range.length > (legacy.quote?.length || 0) && legacy.status === "attached";
  if ((legacy.status === "attached" && !truncated) || legacy.status === "ambiguous") return { ...legacy, via: legacy.via || "text" };
  const ends = resolveEnds(range, text, parsed);
  if (legacy.status === "attached") {
    return ends && ends.from <= legacy.from + END_TEXT && ends.to > legacy.to
      ? attachedAt(text, legacy.from, ends.to, legacy.exact && ends.exact, legacy.strong, "ends")
      : { ...legacy, via: "text" };
  }
  return ends ? attachedAt(text, ends.from, ends.to, false, ends.strong, "ends") : { ...legacy, fallback: fallbackLocation(parsed, range), via: "text" };
}

function legacyEnd(text, from, to) {
  if (to - from <= LEGACY_QUOTE) return to;
  let end = cutAt(text, from + LEGACY_QUOTE);
  const nl = text.lastIndexOf("\n", end - 1);
  if (nl > from + LEGACY_QUOTE / 2) end = nl;
  while (end > from && /\s/.test(text[end - 1])) end--;
  return end > from ? end : cutAt(text, from + LEGACY_QUOTE);
}

module.exports = { QUOTE_MAX, LEGACY_QUOTE, blobId, versionOf, excerpt, captureOrigin, validateOrigin, captureRange, validateRange, resolveRange, resolveEnds, legacyEnd, cutAt };
