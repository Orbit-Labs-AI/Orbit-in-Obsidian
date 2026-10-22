"use strict";
// Markdown lists as vote options. "Turn into a vote" reads the selected lines: the top level of one list gives the
// options (bullets, numbers and checkboxes, mixed or not), deeper lines join their item as plain text, and a single
// non-list line directly above the list (inside the selection, or the line before it) is the question. The quick-vote
// popover reads its options box the same way, one option per line. Pure functions, no Obsidian.

// Indent, marker, optional checkbox and the text of a list line; "-text" (no space) is not a list item.
const LIST = /^([ \t]*)([-*+]|\d{1,9}[.)])(?:[ \t]+(?:\[(.)\](?:[ \t]+|$))?(.*))?$/;
const MAX_OPTIONS = 20, MAX_LABEL = 200, MAX_TITLE = 300;

function indentOf(line) { return /^[ \t]*/.exec(line)[0].replace(/\t/g, "    ").length; }
function listItem(line) {
  const match = LIST.exec(String(line));
  return match ? { depth: indentOf(match[1]), text: (match[4] || "").replace(/\s+/g, " ").trim() } : null;
}

// A question line as plain as Markdown allows: no heading or quote marker, no trailing colon.
function cleanQuestion(line) {
  return String(line || "").trim().replace(/^#{1,6}[ \t]+/, "").replace(/^(?:>[ \t]?)+/, "").replace(/[:：]\s*$/, "").trim();
}

// lines: the selected lines (whole lines); before: the line directly above the selection ("" when none).
// Returns { ok: true, options, question, questionSelected, from, to } with from/to as indices into lines (the first and
// last non-blank selected line, the range a vote block replaces), or { ok: false, code } with code no-list (the item is
// not offered), few (fewer than two items), nesting (the top level is unclear) or outside (other text is selected).
function parseListSelection(lines, before = "") {
  const rows = (lines || []).map(String);
  let first = 0, last = rows.length - 1;
  while (first <= last && !rows[first].trim()) first++;
  while (last >= first && !rows[last].trim()) last--;
  let start = -1;
  for (let index = first; index <= last; index++) if (listItem(rows[index])) { start = index; break; }
  if (start < 0) return { ok: false, code: "no-list" };
  // Above the list inside the selection: at most one line, which is the question.
  const lead = rows.slice(first, start).filter(line => line.trim());
  if (lead.length > 1 || lead.some(line => listItem(line))) return { ok: false, code: "outside" };
  const questionSelected = lead.length === 1;
  const question = cleanQuestion(questionSelected ? lead[0] : start === first && String(before).trim() && !listItem(before) ? before : "");
  const top = listItem(rows[start]).depth, items = [];
  let nested = false;
  for (let index = start; index <= last; index++) {
    const line = rows[index];
    if (!line.trim()) continue;
    const item = listItem(line), depth = indentOf(line);
    if (item && depth === top) { items.push([item.text]); continue; }
    // A shallower item than the first one: the selection starts inside a nested list.
    if (item && depth < top) return { ok: false, code: "nesting" };
    // Nested items and indented continuation lines become plain text of their item.
    if (depth > top) { nested = true; items.at(-1).push(item ? item.text : line.trim()); continue; }
    return { ok: false, code: "outside" };
  }
  const options = items.map(parts => parts.filter(Boolean).join(" · ")).filter(Boolean);
  if (options.length < 2) return { ok: false, code: nested ? "nesting" : "few" };
  return { ok: true, options, question, questionSelected, from: first, to: last };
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
