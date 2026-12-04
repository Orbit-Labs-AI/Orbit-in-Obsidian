"use strict";

const { createHash } = require("node:crypto");
const { digest } = require("../markdown/markdown");
const { normalized, lineAt, anchorHash } = require("./comment-anchor");
const { parseStructure, blockAt, headingsAt, extentOf, structureAnchor, resolveStructure, fallbackFor } = require("./structure");

const { QUOTE_MAX, END_TEXT, MODES, validateOrigin, validateRange } = require("./comment-records");
const QUOTE_HEAD = 700, QUOTE_TAIL = 280, LEGACY_QUOTE = 4000, MAX_HITS = 200;

const high = code => code >= 0xd800 && code <= 0xdbff;
const low = code => code >= 0xdc00 && code <= 0xdfff;

function cutAt(text, at) {
  let index = Math.max(0, Math.min(text.length, at));
  if (index > 0 && index < text.length && high(text.charCodeAt(index - 1)) && low(text.charCodeAt(index))) index--;
  return index;
}

function excerpt(text, from, to) {
  const quote = text.slice(from, to);
  if (quote.length <= QUOTE_MAX) return quote;
  return `${quote.slice(0, cutAt(quote, QUOTE_HEAD))}\n…\n${quote.slice(cutAt(quote, quote.length - QUOTE_TAIL))}`;
}

function blobId(raw) {
  const body = Buffer.from(String(raw ?? ""), "utf8");
  return createHash("sha1").update(`blob ${body.length}\0`).update(body).digest("hex");
}

function versionOf(raw) {
  return { hash: digest(raw), blob: blobId(raw) };
}

function captureOrigin(raw, { state = "range", from = 0, to = 0, line = 0, structure = null } = {}) {
  const text = normalized(raw), version = versionOf(raw);
  if (state === "range" && to > from && to <= text.length) {
    const parsed = structure || parseStructure(text), block = blockAt(parsed, from);
    return { version, state, quote: excerpt(text, from, to), length: to - from, from, to, line: lineAt(text, from), endLine: lineAt(text, to), headings: headingsAt(parsed, from), block: block ? block.kind : "document" };
  }
  const kept = state === "detached" && Number.isInteger(line) && line >= 0 ? line : 0;
  return { version, state: state === "detached" ? "detached" : "document", quote: "", length: 0, from: 0, to: 0, line: kept, endLine: kept, headings: [], block: "document" };
}

function endBlock(block) {
  return block ? { kind: block.kind, headings: [...block.headings], index: block.index, ordinal: block.ordinal } : { kind: "document", headings: [], index: 0, ordinal: 0 };
}

function captureEnd(text, parsed, at, side) {
  const block = blockAt(parsed, side === "start" ? at : Math.max(0, at - 1));
  const quote = side === "start" ? text.slice(at, cutAt(text, at + END_TEXT)) : text.slice(cutAt(text, at - END_TEXT), at);
  const context = side === "start" ? text.slice(cutAt(text, at - END_TEXT), at) : text.slice(at, cutAt(text, at + END_TEXT));
  return { offset: at, line: lineAt(text, at), quote, context, inner: block ? at - block.from : at, block: endBlock(block) };
}

function captureRange(raw, anchor, { from, to, mode = "text", structure = null } = {}) {
  const text = normalized(raw);
  if (!MODES.includes(mode) || !Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to <= from || to > text.length) throw new Error("Select a passage of the saved document.");
  const parsed = structure || parseStructure(text);
  let block = null;
  if (mode === "structure") {
    block = parsed.blocks.find(item => { const extent = extentOf(item); return extent.from === from && extent.to === to; }) || null;
    if (!block) throw new Error("Select a whole structure: a paragraph, a list, an item, a code block, a table, a callout, a heading with its section, an image or a formula.");
  }
  return validateRange({ anchor: anchorHash(anchor), mode, length: to - from, start: captureEnd(text, parsed, from, "start"), end: captureEnd(text, parsed, to, "end"), structure: block ? structureAnchor(parsed, block) : null });
}

function hitsOf(text, needle) {
  const hits = [];
  if (!needle) return hits;
  for (let at = text.indexOf(needle); at !== -1 && hits.length < MAX_HITS; at = text.indexOf(needle, at + 1)) hits.push(at);
  return hits;
}

const sameList = (a, b) => a.length === b.length && a.every((item, index) => item === b[index]);
function commonEdge(a, b, fromEnd) {
  let count = 0;
  while (count < a.length && count < b.length && (fromEnd ? a[a.length - 1 - count] === b[b.length - 1 - count] : a[count] === b[count])) count++;
  return count;
}

function locateEnd(text, parsed, end, side) {
  const scored = [], hits = hitsOf(text, end.quote);
  for (const hit of hits) {
    const at = side === "start" ? hit : hit + end.quote.length;
    const around = side === "start" ? text.slice(Math.max(0, at - end.context.length), at) : text.slice(at, at + end.context.length);
    const kept = end.context.length ? commonEdge(around, end.context, side === "start") / end.context.length : 1;
    const block = blockAt(parsed, side === "start" ? at : Math.max(0, at - 1));
    const sameBlock = Boolean(block) && block.kind === end.block.kind && sameList(block.headings, end.block.headings);
    scored.push({ at, score: kept * 4 + (sameBlock ? 2 : 0) + (sameBlock && block.index === end.block.index ? 1 : 0), exact: kept === 1 });
  }
  scored.sort((a, b) => b.score - a.score);
  if (scored.length && (scored.length === 1 || scored[0].score - scored[1].score >= 1)) return { at: scored[0].at, exact: scored[0].exact, strong: scored[0].score >= 4, decisive: scored[0].exact };
  if (hits.length) return null;
  const owners = parsed.blocks.filter(block => block.kind === end.block.kind && block.index === end.block.index && sameList(block.headings, end.block.headings));
  if (owners.length !== 1) return null;
  const extent = extentOf(owners[0]);
  return { at: Math.min(extent.to, extent.from + end.inner), exact: false, strong: false, decisive: false };
}

function resolveEnds(range, text, parsed) {
  const start = locateEnd(text, parsed, range.start, "start"), end = locateEnd(text, parsed, range.end, "end");
  if (!start || !end || end.at <= start.at || (!start.decisive && !end.decisive)) return null;
  return { from: start.at, to: end.at, exact: start.exact && end.exact && end.at - start.at === range.length, strong: start.strong && end.strong };
}

function attachedAt(text, from, to, exact, strong, via) {
  return { status: "attached", from, to, line: lineAt(text, from), exact, quote: text.slice(from, to), strong, via };
}

function fallbackLocation(text, parsed, range) {
  const fallback = range.mode === "structure" ? fallbackFor(range.structure, parsed) : fallbackFor({ headings: range.start.block.headings, ordinal: range.start.block.ordinal }, parsed);
  return { level: fallback.level, from: fallback.from, to: fallback.to, line: fallback.line };
}

function resolveRange(range, raw, legacy, { key = "" } = {}) {
  const text = normalized(raw), parsed = parseStructure(text, key);
  if (range.mode === "structure") {
    const found = resolveStructure(range.structure, text, { structure: parsed });
    if (found.status === "attached") return { ...attachedAt(text, found.from, found.to, found.exact, true, found.moved ? "moved" : "structure"), mode: "structure" };
    return { ...legacy, status: found.status === "ambiguous" ? "ambiguous" : "detached", fallback: fallbackLocation(text, parsed, range), via: "structure", mode: "structure" };
  }
  const truncated = range.length > (legacy.quote?.length || 0) && legacy.status === "attached";
  if (legacy.status === "attached" && !truncated) return { ...legacy, via: legacy.via || "text" };
  if (legacy.status === "ambiguous") return { ...legacy, via: "text" };
  const ends = resolveEnds(range, text, parsed);
  if (legacy.status === "attached") {
    if (ends && ends.from <= legacy.from + END_TEXT && ends.to > legacy.to) return attachedAt(text, legacy.from, ends.to, legacy.exact && ends.exact, legacy.strong, "ends");
    return { ...legacy, via: "text" };
  }
  if (ends) return attachedAt(text, ends.from, ends.to, false, ends.strong, "ends");
  return { ...legacy, fallback: fallbackLocation(text, parsed, range), via: "text" };
}

function legacyEnd(text, from, to) {
  if (to - from <= LEGACY_QUOTE) return to;
  let end = cutAt(text, from + LEGACY_QUOTE);
  const lineBreak = text.lastIndexOf("\n", end - 1);
  if (lineBreak > from + LEGACY_QUOTE / 2) end = lineBreak;
  while (end > from && /\s/.test(text[end - 1])) end--;
  return end > from ? end : cutAt(text, from + LEGACY_QUOTE);
}

module.exports = { QUOTE_MAX, LEGACY_QUOTE, blobId, versionOf, excerpt, captureOrigin, validateOrigin, captureRange, validateRange, resolveRange, resolveEnds, legacyEnd, cutAt };
