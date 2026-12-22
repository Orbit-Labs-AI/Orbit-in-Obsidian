"use strict";

const { createHash } = require("node:crypto");
const { digest } = require("../markdown/markdown");
const { normalized, lineAt, anchorHash, commonPrefix, commonSuffix, safeSlice, cutAt } = require("./comment-anchor");
const { parseStructure, blockAt, headingsAt, extentOf, structureAnchor, resolveStructure, fallbackFor } = require("./structure");
const { QUOTE_MAX, END_TEXT, MODES, validateOrigin, validateRange } = require("./comment-records");

const QUOTE_HEAD = 700, QUOTE_TAIL = 280, LEGACY_QUOTE = 4000, MAX_HITS = 200;

function excerpt(text, from, to) {
  const q = text.slice(from, to);
  return q.length <= QUOTE_MAX ? q : `${safeSlice(q, 0, QUOTE_HEAD)}\n…\n${safeSlice(q, q.length - QUOTE_TAIL, q.length)}`;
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
  const before = safeSlice(text, at - END_TEXT, at), after = safeSlice(text, at, at + END_TEXT);
  return {
    offset: at, line: lineAt(text, at),
    quote: start ? after : before, context: start ? before : after,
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

function extendedEnds(range, text, prefix = "") {
  const locate = (body, compact) => {
    const edge = (record, start) => {
      const right = compact(start ? record.quote : record.context), marker = compact(start ? record.context + record.quote : record.quote + record.context);
      const left = marker.slice(0, marker.length - right.length), quote = start ? right : left, context = start ? left : right;
      if (!quote.trim()) return null;
      const hit = body.indexOf(marker), found = hit >= 0, needle = found ? marker : quote, at = found ? hit : body.indexOf(quote);
      if (at < 0 || body.indexOf(needle, at + 1) >= 0) return null;
      const offset = start ? at + (found ? context.length : 0) : at + quote.length;
      return { offset, exact: context.trim() ? found : offset === (start ? 0 : body.length) };
    };
    const start = edge(range.start, true), end = edge(range.end, false);
    if (!start || !end || (!start.exact && !end.exact) || end.offset <= start.offset) return null;
    if (prefix && !body.startsWith(compact(prefix), start.offset)) return null;
    return { from: start.offset, to: end.offset, above: start.exact, below: end.exact, exact: start.exact && end.exact && end.offset - start.offset === range.length, strong: true };
  };
  const direct = locate(text, s => s);
  if (direct) return direct;
  const compact = s => s.split("\n").map((line, i, lines) => i + 1 < lines.length ? line.trimEnd() : line).join("\n"), body = compact(text), found = locate(body, compact);
  if (!found) return null;
  const rawOffset = offset => {
    let raw = 0, clean = 0;
    for (let i = body.indexOf("\n"); i >= 0 && i < offset; i = body.indexOf("\n", clean)) {
      raw = text.indexOf("\n", raw) + 1;
      clean = i + 1;
    }
    return raw + offset - clean;
  };
  return { ...found, from: rawOffset(found.from), to: rawOffset(found.to), exact: false };
}

function resolveEnds(range, text, parsed) {
  if (range.length > LEGACY_QUOTE) return extendedEnds(range, text);
  const s = locateEnd(text, parsed, range.start, "start"), e = locateEnd(text, parsed, range.end, "end");
  if (!s || !e || e.at <= s.at || (!s.decisive && !e.decisive)) return null;
  return { from: s.at, to: e.at, exact: s.exact && e.exact && e.at - s.at === range.length, strong: s.strong && e.strong };
}

const attachedAt = (text, from, to, exact, strong, via) => ({ status: "attached", from, to, line: lineAt(text, from), exact, quote: text.slice(from, to), strong, via });
const fallbackLocation = (parsed, range) => {
  const fb = fallbackFor(range.mode === "structure" ? range.structure : { headings: range.start.block.headings, ordinal: range.start.block.ordinal }, parsed);
  return { level: fb.level, from: fb.from, to: fb.to, line: fb.line };
};

function resolveRange(range, raw, legacy, { key = "", anchor = null } = {}) {
  const text = normalized(raw), parsed = parseStructure(text, key);
  if (range.mode === "structure") {
    const found = resolveStructure(range.structure, text, { structure: parsed });
    const quote = anchor?.quote;
    const lostCopy = found.moved && found.exact && quote && quote.length === range.length
      && (anchor.prefix.includes(quote + "\n") || anchor.suffix.includes("\n" + quote))
      && text.startsWith(quote, found.from) && text.indexOf(quote) === text.lastIndexOf(quote);
    if (found.status !== "attached" || lostCopy) {
      return { status: lostCopy ? "ambiguous" : found.status, fallback: fallbackLocation(parsed, range), via: "structure", mode: "structure" };
    }
    const exact = found.exact && anchor?.documentHash === key && range.start.offset === found.from && range.end.offset === found.to;
    return { ...attachedAt(text, found.from, found.to, exact, true, found.moved ? "moved" : "structure"), mode: "structure" };
  }
  if (range.length > LEGACY_QUOTE) {
    if (key && key === anchor?.documentHash && range.start.offset === anchor.from && range.end.offset <= text.length && text.startsWith(anchor.quote, anchor.from)) {
      return attachedAt(text, anchor.from, range.end.offset, true, true, "ends");
    }
    const ends = resolveEnds(range, text, parsed);
    return ends ? attachedAt(text, ends.from, ends.to, legacy.exact && ends.exact, true, "ends")
      : { status: "detached", fallback: fallbackLocation(parsed, range), via: "ends" };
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

module.exports = { QUOTE_MAX, LEGACY_QUOTE, blobId, versionOf, excerpt, captureOrigin, validateOrigin, captureRange, validateRange, resolveRange, resolveEnds, extendedEnds, legacyEnd, cutAt };
