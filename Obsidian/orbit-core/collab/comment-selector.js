"use strict";

const { normalized, lineAt } = require("./comment-anchor");
const { parseStructure, extentOf, KINDS, MAX_HEADINGS, MAX_TITLE } = require("./structure");

const MAX_CANDIDATES = 10, CONTEXT = 40, MAX_QUOTE = 20000;
const AMBIGUOUS = "ORBIT_COMMENT_SELECTOR_AMBIGUOUS", NOT_FOUND = "ORBIT_COMMENT_SELECTOR_NOT_FOUND", INVALID = "INVALID_ARGUMENT";
const SELECTOR_KEYS = Object.freeze(["quote", "prefix", "suffix", "occurrence", "start", "end", "lines", "heading", "block", "document"]);

const plain = v => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const fail = (code, msg, cands = []) => Object.assign(new Error(cands.length ? `${msg} Candidates: ${JSON.stringify(cands)}` : msg), { code });
const occurrenceOf = v => v === undefined ? 0 : Number.isInteger(v) && v >= 1 ? v : -1;
const textOf = (v, max) => typeof v === "string" && v.length <= max;
const endsWith = (p, tail) => tail.length <= p.length && tail.every((x, i) => p[p.length - tail.length + i] === x);
const cand = (text, from, to, occ) => ({
  occurrence: occ, line: lineAt(text, from) + 1, before: text.slice(Math.max(0, from - CONTEXT), from),
  text: text.slice(from, Math.min(to, from + CONTEXT)), after: text.slice(to, to + CONTEXT),
});
const onlyKeys = (keys, allowed) => keys.every(k => allowed.includes(k));

function pick(text, spec, label) {
  if (!plain(spec) || !textOf(spec.quote, MAX_QUOTE) || !spec.quote.trim()) throw fail(INVALID, `Give ${label} as a non-empty quote of the document's text.`);
  if (!onlyKeys(Object.keys(spec), ["quote", "prefix", "suffix", "occurrence"])) throw fail(INVALID, `${label} takes quote, prefix, suffix and occurrence.`);
  if ((spec.prefix !== undefined && !textOf(spec.prefix, 400)) || (spec.suffix !== undefined && !textOf(spec.suffix, 400))) throw fail(INVALID, "prefix and suffix are texts of at most 400 characters.");
  const occ = occurrenceOf(spec.occurrence);
  if (occ < 0) throw fail(INVALID, "occurrence counts matches from 1.");
  const all = [], kept = [];
  let total = 0, count = 0;
  for (let at = text.indexOf(spec.quote); at !== -1; at = text.indexOf(spec.quote, at + 1)) {
    if (++total <= MAX_CANDIDATES) all.push(at);
    if ((spec.prefix && !text.endsWith(spec.prefix, at)) || (spec.suffix && !text.startsWith(spec.suffix, at + spec.quote.length))) continue;
    if (++count === occ) return { from: at, to: at + spec.quote.length };
    if (count <= MAX_CANDIDATES) kept.push(at);
  }
  const fmt = list => list.map((at, i) => cand(text, at, at + spec.quote.length, i + 1));
  if (!total) throw fail(NOT_FOUND, `The quote of ${label} does not occur in the document.`);
  if (!count) throw fail(NOT_FOUND, `The quote of ${label} occurs ${total} times, but never with this prefix and suffix.`, fmt(all));
  if (occ) throw fail(NOT_FOUND, `The quote of ${label} occurs ${count} times; occurrence ${occ} does not exist.`, fmt(kept));
  if (count > 1) throw fail(AMBIGUOUS, `The quote of ${label} occurs ${count} times. Add prefix, suffix or occurrence.`, fmt(kept));
  return { from: kept[0], to: kept[0] + spec.quote.length };
}

function headingList(v) {
  if (!Array.isArray(v) || !v.length || v.length > MAX_HEADINGS || !v.every(x => typeof x === "string" && x.trim() && x.length <= MAX_TITLE)) {
    throw fail(INVALID, "Give heading as a list of heading titles, outermost first.");
  }
  return v.map(x => x.replace(/\s+/g, " ").trim());
}

function chooseBlock(text, matches, occ, label) {
  if (!matches.length) throw fail(NOT_FOUND, `No ${label} matches.`);
  const fmt = (b, i) => ({ ...cand(text, b.from, extentOf(b).to, i + 1), kind: b.kind, heading: b.kind === "heading" ? [...b.headings, b.title] : [...b.headings] });
  const candidates = () => matches.slice(0, MAX_CANDIDATES).map(fmt);
  if (occ) { if (occ > matches.length) throw fail(NOT_FOUND, `${matches.length} ${label} match; occurrence ${occ} does not exist.`, candidates()); return matches[occ - 1]; }
  if (matches.length > 1) throw fail(AMBIGUOUS, `${matches.length} ${label} match. Add heading or occurrence.`, candidates());
  return matches[0];
}

function resolveSelector(raw, selector) {
  const text = normalized(raw);
  if (selector === undefined || selector === null) return { mode: "document", from: 0, to: 0 };
  if (!plain(selector)) throw fail(INVALID, "Give the selector as an object.");
  const keys = Object.keys(selector);
  if (!onlyKeys(keys, SELECTOR_KEYS)) throw fail(INVALID, `A selector takes ${SELECTOR_KEYS.join(", ")}.`);
  if (selector.document === true) {
    if (keys.length !== 1) throw fail(INVALID, "A whole-document selector takes document: true only.");
    return { mode: "document", from: 0, to: 0 };
  }
  if (selector.quote !== undefined) {
    if (!onlyKeys(keys, ["quote", "prefix", "suffix", "occurrence"])) throw fail(INVALID, "A quote selector takes quote, prefix, suffix and occurrence.");
    return { mode: "text", ...pick(text, selector, "the selection") };
  }
  if (selector.start !== undefined || selector.end !== undefined) {
    if (!onlyKeys(keys, ["start", "end"])) throw fail(INVALID, "A start and end selector takes start and end.");
    const s = pick(text, selector.start, "start"), e = pick(text, selector.end, "end");
    if (e.to <= s.from) throw fail(NOT_FOUND, "The end quote must come after the start quote.");
    return { mode: "text", from: s.from, to: e.to };
  }
  if (selector.lines !== undefined) {
    const l = selector.lines, total = text.split("\n").length;
    if (keys.length !== 1 || !plain(l) || !Number.isInteger(l.from) || !Number.isInteger(l.to) || l.from < 1 || l.to < l.from) {
      throw fail(INVALID, "Give lines as {from, to}: line numbers from 1, inclusive.");
    }
    if (l.to > total) throw fail(NOT_FOUND, `The document has ${total} lines.`);
    let from = 0; for (let n = 1; n < l.from; n++) from = text.indexOf("\n", from) + 1;
    let to = from; for (let n = l.from; n <= l.to; n++) { const e = text.indexOf("\n", to); to = e === -1 ? text.length : n === l.to ? e : e + 1; }
    if (!text.slice(from, to).trim()) throw fail(NOT_FOUND, "These lines are empty.");
    return { mode: "text", from, to };
  }
  const st = parseStructure(text);
  if (selector.heading !== undefined) {
    if (!onlyKeys(keys, ["heading", "occurrence"])) throw fail(INVALID, "A heading selector takes heading and occurrence.");
    const path = headingList(selector.heading), occ = occurrenceOf(selector.occurrence);
    if (occ < 0) throw fail(INVALID, "occurrence counts matches from 1.");
    const hits = st.blocks.filter(b => b.kind === "heading" && b.title === path.at(-1) && endsWith(b.headings, path.slice(0, -1)));
    const ext = extentOf(chooseBlock(text, hits, occ, "headings"));
    return { mode: "structure", from: ext.from, to: ext.to };
  }
  if (selector.block !== undefined) {
    const sp = selector.block;
    if (keys.length !== 1 || !plain(sp) || !KINDS.includes(sp.kind) || sp.kind === "frontmatter" || !onlyKeys(Object.keys(sp), ["kind", "heading", "occurrence"])) {
      throw fail(INVALID, `Give block as {kind, heading?, occurrence?} with a kind of ${KINDS.filter(k => k !== "frontmatter").join(", ")}.`);
    }
    const path = sp.heading === undefined ? null : headingList(sp.heading), occ = occurrenceOf(sp.occurrence);
    if (occ < 0) throw fail(INVALID, "occurrence counts matches from 1.");
    const hits = st.blocks.filter(b => b.kind === sp.kind && (!path || endsWith(b.kind === "heading" ? [...b.headings, b.title] : b.headings, path)));
    const ext = extentOf(chooseBlock(text, hits, occ, `${sp.kind} blocks`));
    return { mode: "structure", from: ext.from, to: ext.to };
  }
  throw fail(INVALID, "Give a selector: quote, start and end, lines, heading, block or document.");
}

module.exports = { resolveSelector, SELECTOR_AMBIGUOUS: AMBIGUOUS, SELECTOR_NOT_FOUND: NOT_FOUND };
