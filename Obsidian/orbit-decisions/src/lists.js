"use strict";

const { MAX_SCAN_LINE, normalizeQuotePrefix, unquote } = require("./fences");

const VOTE_OPTIONS_MAX = 20, OPTION_LABEL_MAX_CHARS = 200, QUESTION_MAX_CHARS = 300;
const indentOf = s => [...String(s || "").match(/^[ \t]*/)[0]].reduce((d, c) => d + (c === "\t" ? 4 : 1), 0);

function listItem(line) {
  const raw = String(line ?? "");
  if (raw.length > MAX_SCAN_LINE) return null;
  const { depth: quoteDepth, quote: rawQuote, rest } = unquote(raw);
  const m = /^([ \t]*)([-*+]|\d{1,9}[.)])(?:([ \t]+)(.*))?$/.exec(rest);
  if (!m) return null;
  const [, indent, marker, space = "", tail = ""] = m;
  const markerWidth = !tail || space.length > 4 ? marker.length + 1 : marker.length + space.length;
  const content = tail.replace(/^\[.\](?:[ \t]+|$)/, "");
  return { depth: indentOf(indent), indent, markerWidth, quoteDepth, quote: normalizeQuotePrefix(rawQuote), text: content.replace(/\s+/g, " ").trim() };
}

function cleanQuestion(line) {
  const raw = String(line || "");
  if (raw.length > MAX_SCAN_LINE) return "";
  return unquote(raw).rest.trim().replace(/^#{1,6}(?:[ \t]+|$)/, "").trim().replace(/[:：]+$/, "").trim();
}

function parseListSelection(lines, before = "") {
  const rows = (lines || []).map(String);
  let first = 0, last = rows.length - 1;
  while (first <= last && !unquote(rows[first]).rest.trim()) first++;
  while (last >= first && !unquote(rows[last]).rest.trim()) last--;
  const start = rows.findIndex((r, i) => i >= first && i <= last && Boolean(listItem(r)));
  if (start < 0) return { ok: false, code: "no-list" };
  const firstItem = listItem(rows[start]), lead = rows.slice(first, start).filter(l => unquote(l).rest.trim());
  if (lead.length > 1 || lead.some(listItem)) return { ok: false, code: "outside" };
  const questionSelected = lead.length === 1;
  const question = cleanQuestion(questionSelected ? lead[0] : start === first && unquote(before).rest.trim() && !listItem(before) ? before : "");
  const top = firstItem.depth, qd = firstItem.quoteDepth, items = [];
  let nested = false;
  for (let i = start; i <= last; i++) {
    const s = unquote(rows[i]);
    if (!s.rest.trim()) continue;
    if (s.depth !== qd) return { ok: false, code: "outside" };
    const item = listItem(rows[i]), d = indentOf(s.rest);
    if (item && d === top) items.push([item.text]);
    else if (item && d < top) return { ok: false, code: "nesting" };
    else if (d > top) { nested = true; items.at(-1).push(item ? item.text : s.rest.trim()); }
    else return { ok: false, code: "outside" };
  }
  const options = items.map(p => p.filter(Boolean).join(" · ")).filter(Boolean);
  if (options.length < 2) return { ok: false, code: nested ? "nesting" : "few" };
  let prefix = `${firstItem.quote}${firstItem.indent}`;
  if (questionSelected) {
    const ls = unquote(lead[0]), li = /^[ \t]*/.exec(ls.rest)[0];
    if (ls.depth === qd && indentOf(li) <= top) prefix = `${firstItem.quote}${li}`;
    else if (ls.depth < qd) prefix = `${normalizeQuotePrefix(ls.quote)}${li}`;
  }
  return { ok: true, options, question, questionSelected, from: first, to: last, prefix };
}

const optionLines = text => String(text || "").split(/\r?\n/).map(l => (listItem(l)?.text ?? l).replace(/\s+/g, " ").trim()).filter(Boolean);

function checkVote(title, labels) {
  const q = String(title || "").trim();
  if (!q) return "Enter a decision title.";
  if (q.length > QUESTION_MAX_CHARS) return "Keep the question under 300 characters.";
  if (labels.length < 2) return "Add at least two options.";
  if (labels.length > VOTE_OPTIONS_MAX) return "A decision needs 2–20 option labels.";
  if (labels.some(l => l.length > OPTION_LABEL_MAX_CHARS)) return "Keep each option under 200 characters.";
  return new Set(labels.map(l => l.toLocaleLowerCase())).size !== labels.length ? "Each option needs its own wording." : "";
}

module.exports = { parseListSelection, optionLines, checkVote, listItem, cleanQuestion, VOTE_OPTIONS_MAX, OPTION_LABEL_MAX_CHARS, QUESTION_MAX_CHARS };
