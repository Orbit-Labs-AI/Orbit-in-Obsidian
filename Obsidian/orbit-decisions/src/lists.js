"use strict";
// Markdown lists as vote options. "Turn into a vote" reads the selected lines: the top level of one list gives the
// options (bullets, numbers and checkboxes, mixed or not), deeper lines join their item as plain text, and a single
// non-list line directly above the list (inside the selection, or the line before it) is the question. The quick-vote
// popover reads its options box the same way, one option per line. Pure functions, no Obsidian.

const { MAX_SCAN_LINE, normalizeQuotePrefix, unquote } = require("./fences");

const MAX_OPTIONS = 20, MAX_LABEL = 200, MAX_TITLE = 300;

function indentOf(line) {
  const raw = String(line || "");
  let depth = 0;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === " ") depth += 1;
    else if (raw[i] === "\t") depth += 4;
    else break;
  }
  return depth;
}

function leadingWhitespace(line) {
  const raw = String(line || "");
  let i = 0;
  while (i < raw.length && (raw[i] === " " || raw[i] === "\t")) i++;
  return raw.slice(0, i);
}

// Parses a list marker linearly (no backtracking regex), preserving enclosing `>` quote prefixes.
function listItem(line) {
  const raw = String(line ?? "");
  if (raw.length > MAX_SCAN_LINE) return null;
  const { depth: quoteDepth, quote: rawQuote, rest } = unquote(raw);
  const indent = leadingWhitespace(rest);
  const after = rest.slice(indent.length);
  if (!after) return null;
  let bodyStart = -1;
  const first = after[0];
  if (first === "-" || first === "*" || first === "+") {
    if (after.length === 1) bodyStart = 1;
    else if (after[1] === " " || after[1] === "\t") bodyStart = 2;
  } else if (first >= "0" && first <= "9") {
    let digits = 0;
    while (digits < 9 && digits < after.length && after[digits] >= "0" && after[digits] <= "9") digits++;
    if (digits > 0 && digits < after.length && (after[digits] === "." || after[digits] === ")")) {
      const next = digits + 1;
      if (next === after.length) bodyStart = next;
      else if (after[next] === " " || after[next] === "\t") bodyStart = next + 1;
    }
  }
  if (bodyStart < 0) return null;
  while (bodyStart < after.length && (after[bodyStart] === " " || after[bodyStart] === "\t")) bodyStart++;
  let content = after.slice(bodyStart);
  if (content.length >= 3 && content[0] === "[" && content[2] === "]" && (content.length === 3 || content[3] === " " || content[3] === "\t")) {
    let afterBox = 3;
    while (afterBox < content.length && (content[afterBox] === " " || content[afterBox] === "\t")) afterBox++;
    content = content.slice(afterBox);
  }
  const markerWidth = indent.length + (after[bodyStart] === "[" ? bodyStart : bodyStart);
  return {
    depth: indentOf(indent),
    indent,
    markerWidth: Math.min(after.indexOf(content) >= 0 ? after.indexOf(content) : bodyStart, 16),
    quoteDepth,
    quote: normalizeQuotePrefix(rawQuote),
    text: content.replace(/\s+/g, " ").trim(),
  };
}

// A question line as plain as Markdown allows: no heading or quote marker, no trailing colon.
function cleanQuestion(line) {
  const raw = String(line || "");
  if (raw.length > MAX_SCAN_LINE) return "";
  let value = unquote(raw).rest.trim();
  let hashes = 0;
  while (hashes < 6 && hashes < value.length && value[hashes] === "#") hashes++;
  if (hashes > 0 && (hashes === value.length || value[hashes] === " " || value[hashes] === "\t")) {
    value = value.slice(hashes).trim();
  }
  while (value.endsWith(":") || value.endsWith("：")) value = value.slice(0, -1).trimEnd();
  return value.trim();
}

// lines: the selected lines (whole lines); before: the line directly above the selection ("" when none).
// Returns { ok: true, options, question, questionSelected, from, to, prefix } with from/to as indices into lines (the
// first and last non-blank selected line, the range a vote block replaces), or { ok: false, code }.
function parseListSelection(lines, before = "") {
  const rows = (lines || []).map(String);
  let first = 0, last = rows.length - 1;
  while (first <= last && !unquote(rows[first]).rest.trim()) first++;
  while (last >= first && !unquote(rows[last]).rest.trim()) last--;
  let start = -1;
  for (let index = first; index <= last; index++) if (listItem(rows[index])) { start = index; break; }
  if (start < 0) return { ok: false, code: "no-list" };
  const firstItem = listItem(rows[start]);
  // Above the list inside the selection: at most one line, which is the question.
  const lead = rows.slice(first, start).filter(line => unquote(line).rest.trim());
  if (lead.length > 1 || lead.some(line => listItem(line))) return { ok: false, code: "outside" };
  const questionSelected = lead.length === 1;
  const question = cleanQuestion(questionSelected ? lead[0] : start === first && unquote(before).rest.trim() && !listItem(before) ? before : "");
  const top = firstItem.depth, quoteDepth = firstItem.quoteDepth, items = [];
  let nested = false;
  for (let index = start; index <= last; index++) {
    const stripped = unquote(rows[index]);
    if (!stripped.rest.trim()) continue;
    if (stripped.depth !== quoteDepth) return { ok: false, code: "outside" };
    const item = listItem(rows[index]), depth = indentOf(stripped.rest);
    if (item && depth === top) { items.push([item.text]); continue; }
    // A shallower item than the first one: the selection starts inside a nested list.
    if (item && depth < top) return { ok: false, code: "nesting" };
    // Nested items and indented continuation lines become plain text of their item.
    if (depth > top) { nested = true; items.at(-1).push(item ? item.text : stripped.rest.trim()); continue; }
    return { ok: false, code: "outside" };
  }
  const options = items.map(parts => parts.filter(Boolean).join(" · ")).filter(Boolean);
  if (options.length < 2) return { ok: false, code: nested ? "nesting" : "few" };
  let prefix = `${firstItem.quote}${firstItem.indent}`;
  if (questionSelected) {
    const leadStripped = unquote(lead[0]);
    if (leadStripped.depth === quoteDepth) {
      const leadIndent = leadingWhitespace(leadStripped.rest);
      if (indentOf(leadIndent) <= top) prefix = `${firstItem.quote}${leadIndent}`;
    } else if (leadStripped.depth < quoteDepth) {
      prefix = `${normalizeQuotePrefix(leadStripped.quote)}${leadingWhitespace(leadStripped.rest)}`;
    }
  }
  return { ok: true, options, question, questionSelected, from: first, to: last, prefix };
}

// The popover's options box: one option per line; list markers and checkboxes that came with pasted text are dropped.
function optionLines(text) {
  return String(text || "").split(/\r?\n/).map(line => (listItem(line)?.text ?? line).replace(/\s+/g, " ").trim()).filter(Boolean);
}

// The first problem with a vote's question or option labels, as an English message key, or "".
function checkVote(title, labels) {
  if (!String(title || "").trim()) return "Enter a decision title.";
  if (String(title).trim().length > MAX_TITLE) return "Keep the question under 300 characters.";
  if (labels.length < 2) return "Add at least two options.";
  if (labels.length > MAX_OPTIONS) return "A decision needs 2–20 option labels.";
  if (labels.some(label => label.length > MAX_LABEL)) return "Keep each option under 200 characters.";
  if (new Set(labels.map(label => label.toLocaleLowerCase())).size !== labels.length) return "Each option needs its own wording.";
  return "";
}

module.exports = { parseListSelection, optionLines, checkVote, listItem, cleanQuestion, MAX_OPTIONS, MAX_LABEL };
