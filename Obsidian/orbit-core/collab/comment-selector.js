"use strict";

const { normalized } = require("./comment-anchor");
const { parseStructure, extentOf, KINDS, MAX_HEADINGS, MAX_TITLE } = require("./structure");

const MAX_CANDIDATES = 10, CONTEXT = 40, MAX_QUOTE = 20000, MAX_HITS = 500;
const AMBIGUOUS = "ORBIT_COMMENT_SELECTOR_AMBIGUOUS", NOT_FOUND = "ORBIT_COMMENT_SELECTOR_NOT_FOUND", INVALID = "INVALID_ARGUMENT";
const SELECTOR_KEYS = Object.freeze(["quote", "prefix", "suffix", "occurrence", "start", "end", "lines", "heading", "block", "document"]);

const plain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const fail = (code, message, candidates = []) => Object.assign(new Error(candidates.length ? `${message} Candidates: ${JSON.stringify(candidates.slice(0, MAX_CANDIDATES))}` : message), { code });
const lineOf = (text, offset) => { let line = 1; for (let index = text.indexOf("\n"); index !== -1 && index < offset; index = text.indexOf("\n", index + 1)) line++; return line; };
const occurrenceOf = value => value === undefined ? 0 : Number.isInteger(value) && value >= 1 ? value : -1;
const textOf = (value, max) => typeof value === "string" && value.length <= max;

function hitsOf(text, quote) {
  const hits = [];
  for (let at = text.indexOf(quote); at !== -1 && hits.length < MAX_HITS; at = text.indexOf(quote, at + 1)) hits.push(at);
  return hits;
}

function candidate(text, from, to, occurrence) {
  return { occurrence, line: lineOf(text, from), before: text.slice(Math.max(0, from - CONTEXT), from), text: text.slice(from, Math.min(to, from + CONTEXT)), after: text.slice(to, to + CONTEXT) };
}

function pick(text, spec, label) {
  if (!plain(spec) || !textOf(spec.quote, MAX_QUOTE) || !spec.quote.trim()) throw fail(INVALID, `Give ${label} as a non-empty quote of the document's text.`);
  for (const key of Object.keys(spec)) if (!["quote", "prefix", "suffix", "occurrence"].includes(key)) throw fail(INVALID, `${label} takes quote, prefix, suffix and occurrence.`);
  if ((spec.prefix !== undefined && !textOf(spec.prefix, 400)) || (spec.suffix !== undefined && !textOf(spec.suffix, 400))) throw fail(INVALID, "prefix and suffix are texts of at most 400 characters.");
  const occurrence = occurrenceOf(spec.occurrence);
  if (occurrence < 0) throw fail(INVALID, "occurrence counts matches from 1.");
  const all = hitsOf(text, spec.quote);
  if (!all.length) throw fail(NOT_FOUND, `The quote of ${label} does not occur in the document.`);
  const kept = all.filter(at => (!spec.prefix || text.slice(Math.max(0, at - spec.prefix.length), at) === spec.prefix) && (!spec.suffix || text.startsWith(spec.suffix, at + spec.quote.length)));
  if (!kept.length) throw fail(NOT_FOUND, `The quote of ${label} occurs ${all.length} times, but never with this prefix and suffix.`, all.map((at, index) => candidate(text, at, at + spec.quote.length, index + 1)));
  if (occurrence) {
    if (occurrence > kept.length) throw fail(NOT_FOUND, `The quote of ${label} occurs ${kept.length} times; occurrence ${occurrence} does not exist.`, kept.map((at, index) => candidate(text, at, at + spec.quote.length, index + 1)));
    return { from: kept[occurrence - 1], to: kept[occurrence - 1] + spec.quote.length };
  }
  if (kept.length > 1) throw fail(AMBIGUOUS, `The quote of ${label} occurs ${kept.length} times. Add prefix, suffix or occurrence.`, kept.map((at, index) => candidate(text, at, at + spec.quote.length, index + 1)));
  return { from: kept[0], to: kept[0] + spec.quote.length };
}

function headingList(value) {
  if (!Array.isArray(value) || !value.length || value.length > MAX_HEADINGS || !value.every(item => typeof item === "string" && item.trim() && item.length <= MAX_TITLE)) throw fail(INVALID, "Give heading as a list of heading titles, outermost first.");
  return value.map(item => item.replace(/\s+/g, " ").trim());
}

const endsWith = (path, tail) => tail.length <= path.length && tail.every((item, index) => path[path.length - tail.length + index] === item);

function chooseBlock(text, matches, occurrence, label) {
  if (!matches.length) throw fail(NOT_FOUND, `No ${label} matches.`);
  const make = (block, index) => ({ ...candidate(text, block.from, extentOf(block).to, index + 1), kind: block.kind, heading: block.kind === "heading" ? [...block.headings, block.title] : [...block.headings] });
  if (occurrence) {
    if (occurrence > matches.length) throw fail(NOT_FOUND, `${matches.length} ${label} match; occurrence ${occurrence} does not exist.`, matches.map(make));
    return matches[occurrence - 1];
  }
  if (matches.length > 1) throw fail(AMBIGUOUS, `${matches.length} ${label} match. Add heading or occurrence.`, matches.map(make));
  return matches[0];
}

function resolveSelector(raw, selector) {
  const text = normalized(raw);
  if (selector === undefined || selector === null) return { mode: "document", from: 0, to: 0 };
  if (!plain(selector)) throw fail(INVALID, "Give the selector as an object.");
  const keys = Object.keys(selector);
  if (keys.some(key => !SELECTOR_KEYS.includes(key))) throw fail(INVALID, `A selector takes ${SELECTOR_KEYS.join(", ")}.`);
  if (selector.document === true) {
    if (keys.length !== 1) throw fail(INVALID, "A whole-document selector takes document: true only.");
    return { mode: "document", from: 0, to: 0 };
  }
  if (selector.quote !== undefined) {
    if (keys.some(key => !["quote", "prefix", "suffix", "occurrence"].includes(key))) throw fail(INVALID, "A quote selector takes quote, prefix, suffix and occurrence.");
    return { mode: "text", ...pick(text, selector, "the selection") };
  }
  if (selector.start !== undefined || selector.end !== undefined) {
    if (keys.some(key => !["start", "end"].includes(key))) throw fail(INVALID, "A start and end selector takes start and end.");
    const start = pick(text, selector.start, "start"), end = pick(text, selector.end, "end");
    if (end.to <= start.from) throw fail(NOT_FOUND, "The end quote must come after the start quote.");
    return { mode: "text", from: start.from, to: end.to };
  }
  if (selector.lines !== undefined) {
    const lines = selector.lines, total = text.split("\n").length;
    if (keys.length !== 1 || !plain(lines) || !Number.isInteger(lines.from) || !Number.isInteger(lines.to) || lines.from < 1 || lines.to < lines.from) throw fail(INVALID, "Give lines as {from, to}: line numbers from 1, inclusive.");
    if (lines.to > total) throw fail(NOT_FOUND, `The document has ${total} lines.`);
    let from = 0;
    for (let line = 1; line < lines.from; line++) from = text.indexOf("\n", from) + 1;
    let to = from;
    for (let line = lines.from; line <= lines.to; line++) { const end = text.indexOf("\n", to); to = end === -1 ? text.length : line === lines.to ? end : end + 1; }
    if (!text.slice(from, to).trim()) throw fail(NOT_FOUND, "These lines are empty.");
    return { mode: "text", from, to };
  }
  const structure = parseStructure(text);
  if (selector.heading !== undefined) {
    if (keys.some(key => !["heading", "occurrence"].includes(key))) throw fail(INVALID, "A heading selector takes heading and occurrence.");
    const path = headingList(selector.heading), occurrence = occurrenceOf(selector.occurrence);
    if (occurrence < 0) throw fail(INVALID, "occurrence counts matches from 1.");
    const matches = structure.blocks.filter(block => block.kind === "heading" && block.title === path[path.length - 1] && endsWith(block.headings, path.slice(0, -1)));
    const block = chooseBlock(text, matches, occurrence, "headings");
    const extent = extentOf(block);
    return { mode: "structure", from: extent.from, to: extent.to };
  }
  if (selector.block !== undefined) {
    const spec = selector.block;
    if (keys.length !== 1 || !plain(spec) || !KINDS.includes(spec.kind) || spec.kind === "frontmatter" || Object.keys(spec).some(key => !["kind", "heading", "occurrence"].includes(key))) throw fail(INVALID, `Give block as {kind, heading?, occurrence?} with a kind of ${KINDS.filter(kind => kind !== "frontmatter").join(", ")}.`);
    const path = spec.heading === undefined ? null : headingList(spec.heading), occurrence = occurrenceOf(spec.occurrence);
    if (occurrence < 0) throw fail(INVALID, "occurrence counts matches from 1.");
    const matches = structure.blocks.filter(block => block.kind === spec.kind && (!path || endsWith(block.kind === "heading" ? [...block.headings, block.title] : block.headings, path)));
    const block = chooseBlock(text, matches, occurrence, `${spec.kind} blocks`);
    const extent = extentOf(block);
    return { mode: "structure", from: extent.from, to: extent.to };
  }
  throw fail(INVALID, "Give a selector: quote, start and end, lines, heading, block or document.");
}

module.exports = { resolveSelector, SELECTOR_AMBIGUOUS: AMBIGUOUS, SELECTOR_NOT_FOUND: NOT_FOUND };
