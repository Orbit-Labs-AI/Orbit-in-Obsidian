"use strict";

const { digest, safePath } = require("./markdown");
const HASH = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const normalized = text => text.replace(/\r\n/g, "\n").replace(/^﻿/, "");
function validateAnchor(anchor) {
  if (!anchor || typeof anchor !== "object" || Array.isArray(anchor)
    || Object.keys(anchor).sort().join(",") !== "documentHash,documentKey,from,kind,path,prefix,quote,suffix,textHash,to"
    || !safePath(anchor.path) || !HASH.test(anchor.documentHash) || !HASH.test(anchor.textHash)
    || !(anchor.documentKey === "" || UUID.test(anchor.documentKey)) || !["document", "range"].includes(anchor.kind)
    || !Number.isInteger(anchor.from) || !Number.isInteger(anchor.to) || anchor.from < 0 || anchor.to < anchor.from || anchor.to > 1048576
    || ["quote", "prefix", "suffix"].some(key => typeof anchor[key] !== "string" || anchor[key].includes("\0"))
    || anchor.quote.length > 4000 || anchor.prefix.length > 64 || anchor.suffix.length > 64) throw new Error("Invalid document comment anchor.");
  if (anchor.kind === "document" ? anchor.from !== 0 || anchor.to !== 0 || anchor.quote || anchor.prefix || anchor.suffix
    : !anchor.quote.trim() || anchor.to - anchor.from !== anchor.quote.length) throw new Error("Invalid document comment range.");
  return anchor;
}
function captureAnchor(path, raw, { from = 0, to = 0, documentKey = "" } = {}) {
  const text = normalized(raw), kind = from === to ? "document" : "range";
  if (to > text.length) throw new Error("Selection is outside the saved document.");
  return validateAnchor({ kind, path, documentKey, documentHash: digest(raw), textHash: digest(text),
    from: kind === "range" ? from : 0, to: kind === "range" ? to : 0,
    quote: kind === "range" ? text.slice(from, to) : "", prefix: kind === "range" ? text.slice(Math.max(0, from - 64), from) : "",
    suffix: kind === "range" ? text.slice(to, to + 64) : "" });
}

// Finding a passage again after edits (R4, R7). Every search is indexOf-based or runs in a bounded window, so a 1 MB
// note costs a few linear scans per thread, never a quadratic one.
const MAX_HITS = 1000, SHORT_QUOTE = 12, MIN_CONTEXT = 4, CLEAR_LEAD = 3, NEAR_SCORE = 4, SIMILAR = 0.5;
const TAILS = [32, 24, 16, 12, 8, 6], SKIPS = [0, 8, 16];
const HEADING_LINE = /(?:^|\n)[ \t]{0,3}#{1,6}(?=[ \t\n]|$)/, HEADING_INSIDE = /\n[ \t]{0,3}#{1,6}(?=[ \t\n]|$)/;
const CJK = "\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Hangul}";
// Words, and single CJK characters (CJK text has no spaces between words).
const TOKEN = new RegExp(`[${CJK}]|(?:(?![${CJK}])[\\p{L}\\p{N}_])+`, "gu");
// One refresh resolves every thread of a note against the same text: keep its normalized form and hash.
let cache = { raw: null, text: "", hash: "" };
function textOf(raw) {
  if (cache.raw !== raw) { const text = normalized(raw); cache = { raw, text, hash: digest(text) }; }
  return cache;
}
function lineAt(text, offset) { let line = 0; for (let at = text.indexOf("\n"); at !== -1 && at < offset; at = text.indexOf("\n", at + 1)) line++; return line; }
function commonSuffix(a, b) { let n = 0; while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++; return n; }
function commonPrefix(a, b) { let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n++; return n; }
// The end of front matter, so a recovered passage never spans the properties and the body.
function frontMatterEnd(text) {
  if (!text.startsWith("---\n")) return 0;
  const close = text.indexOf("\n---", 3);
  return close === -1 ? 0 : close + 4;
}
// A passage found again must not run across a heading or the front matter edge, unless the original did.
function plausibleGap(text, from, to, basis, matterEnd) {
  if (matterEnd && from < matterEnd && to > matterEnd && !basis.quote.includes("\n---")) return false;
  const gap = (from === 0 || text[from - 1] === "\n" ? "\n" : "") + text.slice(from, to);
  return !HEADING_INSIDE.test(gap) || HEADING_LINE.test(basis.quote);
}
function lastHeadingEnd(region) {
  let end = -1;
  for (const match of region.matchAll(/(?:^|\n)[ \t]{0,3}#{1,6}(?:[ \t][^\n]*)?(?=\n|$)/g)) end = match.index + match[0].length;
  return end;
}
const nearness = (at, expected, length) => NEAR_SCORE * Math.max(0, 1 - Math.abs(at - expected) / Math.max(2000, length * 0.1));
function attached(text, from, to, exact) {
  const result = { status: "attached", from, to, line: lineAt(text, from), exact, quote: text.slice(from, to) };
  if (to === from) result.deleted = true;
  return result;
}
function validBasis(basis) {
  return Boolean(basis) && typeof basis === "object" && Number.isInteger(basis.from) && Number.isInteger(basis.to) && basis.from >= 0 && basis.to >= basis.from
    && ["quote", "prefix", "suffix", "textHash"].every(key => typeof basis[key] === "string") && basis.to - basis.from === basis.quote.length;
}

// 1. Exact quote occurrences: a unique one attaches; several are scored by context and closeness.
function byQuote(text, basis) {
  const quote = basis.quote, hits = [];
  for (let at = text.indexOf(quote); at !== -1 && hits.length < MAX_HITS; at = text.indexOf(quote, at + 1)) hits.push(at);
  if (!hits.length) return null;
  const scored = hits.map(at => {
    const before = text.slice(Math.max(0, at - basis.prefix.length), at), after = text.slice(at + quote.length, at + quote.length + basis.suffix.length);
    const context = commonSuffix(basis.prefix, before) + commonPrefix(basis.suffix, after);
    return { at, context, score: context + nearness(at, basis.from, text.length) };
  }).sort((a, b) => b.score - a.score || a.at - b.at);
  const [best, second] = scored, short = quote.trim().length < SHORT_QUOTE;
  // A short quote occurs by chance: it needs some of its context, even when it is unique.
  if (hits.length === 1) return !short || best.context >= MIN_CONTEXT ? attached(text, best.at, best.at + quote.length, false) : null;
  if (best.context >= MIN_CONTEXT && best.score - second.score >= CLEAR_LEAD) return attached(text, best.at, best.at + quote.length, false);
  return { status: "ambiguous" };
}
// Where the passage starts (ends of the prefix context) and ends (starts of the suffix context), nearest to `expected`
// first. Tails shrink from 32 characters, then skip a few characters next to the passage, so small edits there are
// tolerated. Context shorter than the shortest tail reached the start or end of the note when it was recorded.
function contextEnds(text, prefix, expected) {
  if (!prefix) return [0];
  for (const skip of SKIPS) for (const size of TAILS) {
    if (size + skip > prefix.length) continue;
    const tail = prefix.slice(prefix.length - size - skip, prefix.length - skip), hits = [];
    for (let at = text.indexOf(tail); at !== -1 && hits.length < 200; at = text.indexOf(tail, at + 1)) hits.push(at);
    // In repetitive text (a run of one character) only the last hit of a run touches the passage.
    const found = hits.filter((at, i) => hits[i + 1] !== at + 1).map(at => at + size + skip);
    if (found.length) return found.sort((a, b) => Math.abs(a - expected) - Math.abs(b - expected));
  }
  return prefix.length < TAILS.at(-1) && text.startsWith(prefix) ? [prefix.length] : [];
}
function contextStarts(text, suffix, expected) {
  if (!suffix) return [text.length];
  for (const skip of SKIPS) for (const size of TAILS) {
    if (size + skip > suffix.length) continue;
    const head = suffix.slice(skip, skip + size), hits = [];
    for (let at = text.indexOf(head); at !== -1 && hits.length < 200; at = text.indexOf(head, at + 1)) hits.push(at);
    const found = hits.filter((at, i) => hits[i - 1] !== at - 1).map(at => Math.max(0, at - skip));
    if (found.length) return found.sort((a, b) => Math.abs(a - expected) - Math.abs(b - expected));
  }
  return suffix.length < TAILS.at(-1) && text.endsWith(suffix) ? [text.length - suffix.length] : [];
}
function tokensOf(text) {
  const counts = new Map(); let size = 0;
  for (const match of text.matchAll(TOKEN)) { counts.set(match[0], (counts.get(match[0]) || 0) + 1); size++; }
  return { counts, size };
}
// The window beside one surviving context whose tokens best match the old quote (Dice coefficient, grown one token at
// a time, so the cost stays linear in the bounded window).
function approximate(text, basis, edge, forward) {
  const quote = tokensOf(basis.quote);
  if (!quote.size) return null;
  const reach = 2 * basis.quote.length + 200;
  let region = forward ? text.slice(edge, edge + reach) : text.slice(Math.max(0, edge - reach), edge), base = forward ? edge : edge - region.length;
  // A passage never continues into another section.
  if (!HEADING_LINE.test(basis.quote)) {
    if (forward) { const cut = region.search(HEADING_INSIDE); if (cut !== -1) region = region.slice(0, cut); }
    else { const cut = lastHeadingEnd(region); if (cut !== -1) { base += cut; region = region.slice(cut); } }
  }
  const tokens = [...region.matchAll(TOKEN)].map(match => ({ value: match[0], from: base + match.index, to: base + match.index + match[0].length }));
  if (!forward) tokens.reverse();
  const seen = new Map(); let shared = 0, best = null;
  for (let i = 0; i < tokens.length && i < 2 * quote.size + 8; i++) {
    const value = tokens[i].value, count = seen.get(value) || 0;
    if (count < (quote.counts.get(value) || 0)) shared++;
    seen.set(value, count + 1);
    const dice = 2 * shared / (quote.size + i + 1);
    if (!best || dice > best.dice) best = { dice, at: forward ? tokens[i].to : tokens[i].from };
  }
  if (!best || best.dice < SIMILAR) return null;
  return forward ? { from: edge, to: best.at } : { from: best.at, to: edge };
}
// 2. The quote changed: the text between the surviving prefix and suffix contexts, or an approximate match beside one.
function byContext(text, basis) {
  const matterEnd = frontMatterEnd(text), maxGap = 4 * basis.quote.length + 200;
  const ends = contextEnds(text, basis.prefix, basis.from), starts = contextStarts(text, basis.suffix, basis.from + basis.quote.length);
  let best = null;
  for (const from of ends.slice(0, 20)) for (const to of starts.slice(0, 20)) {
    // Contexts that overlap by a few characters met over a deleted passage (a space next to it went too).
    if (to < from ? from - to > 8 : to - from > maxGap || !plausibleGap(text, from, to, basis, matterEnd)) continue;
    const cost = Math.abs((to - from) - basis.quote.length) + Math.abs(from - basis.from) / 64;
    if (!best || cost < best.cost) best = to < from ? { from: to, to, cost } : { from, to, cost };
  }
  // Both contexts meet: the passage between them (empty when it was deleted).
  if (best) return attached(text, best.from, best.to, false);
  if (!basis.quote) return null;
  for (const edge of ends.slice(0, 5)) {
    const found = approximate(text, basis, edge, true);
    if (found && found.to > found.from && plausibleGap(text, found.from, found.to, basis, matterEnd)) return attached(text, found.from, found.to, false);
  }
  for (const edge of starts.slice(0, 5)) {
    const found = approximate(text, basis, edge, false);
    if (found && found.to > found.from && plausibleGap(text, found.from, found.to, basis, matterEnd)) return attached(text, found.from, found.to, false);
  }
  return null;
}
// Resolves a comment anchor against the current note. Bases are the record anchor plus valid position hints, newest
// first (anchor-hints.js). A basis recorded for exactly this text attaches at its offsets (`exact`); otherwise the
// passage is found again by its quote, then by its surrounding context. Returns { status: "attached" | "ambiguous" |
// "detached", from, to, line, exact, quote }, with `deleted` when only the place of a deleted passage is known.
// Nothing plausible stays detached: a passage is never guessed far away. Pure and deterministic.
function resolveAnchor(anchor, raw, hints = []) {
  validateAnchor(anchor);
  const { text, hash } = textOf(raw);
  if (anchor.kind === "document") return { status: "attached", from: 0, to: 0, line: 0, exact: true, quote: "" };
  const bases = [...(Array.isArray(hints) ? hints : []).filter(validBasis).sort((a, b) => String(b.at || "").localeCompare(String(a.at || ""))), anchor];
  for (const basis of bases) if (basis.textHash === hash && basis.to <= text.length && text.slice(basis.from, basis.to) === basis.quote) return attached(text, basis.from, basis.to, true);
  let ambiguous = false;
  for (const basis of bases) {
    if (basis.quote) {
      const found = byQuote(text, basis);
      if (found?.status === "attached") return found;
      if (found) { ambiguous = true; continue; }
    }
    const found = byContext(text, basis);
    if (found) return found;
  }
  return { status: ambiguous ? "ambiguous" : "detached" };
}
function commentTopic(values) {
  return values.documentId ? { kind: "document", id: values.documentId } : values.decisionId ? { kind: "decision", id: values.decisionId } : { kind: "task", id: values.taskId };
}
module.exports = { captureAnchor, resolveAnchor, validateAnchor, normalized, commentTopic, lineAt };
