"use strict";

// Markdown fragments that render as they do in their note. A span of a note is widened to whole Markdown blocks (a list
// item, a paragraph, a quote or callout, a table, a fenced code, math, HTML or %% comment block) and made self-contained:
// the indentation that a nested item, a continuation or a quote gives its lines is removed, so a nested item never turns
// into an indented code block, and math, code and HTML keep both delimiters. Orbit's own markers stay out.
// Offsets and lines refer to the note text with CRLF turned into LF and without a leading BOM (`normalize`), the text
// CodeMirror and the comment anchors use. Lines are 0-based.

const TAB = 4, MAX_CHARS = 4000;
const LIST = /^(\s*)([-*+]|\d{1,9}[.)])(?=\s|$)/;
const FENCE = /^(\s*(?:>\s*)*)(`{3,}|~{3,})/;
const HEADING = /^\s{0,3}#{1,6}(?:\s|$)/;
const QUOTE = /^\s{0,3}>/;
const DELIMITER_ROW = /^\s*\|?\s*:?-{1,}:?\s*(?:\|\s*:?-{1,}:?\s*)*\|?\s*$/;
const ORBIT_MARKERS = /<!--\s*orbit-[\s\S]*?-->/g, ORBIT_BLOCK_ID = /\s+\^orbit-[A-Za-z0-9-]+\s*$/;

const normalize = text => String(text ?? "").replace(/\r\n?/g, "\n").replace(/^﻿/, "");
// Where each line of a text starts (offsets), and the line (0-based) of an offset: shared by navigation, the activity
// feed and Notify's excerpts.
const lineStarts = text => { const starts = [0]; for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) starts.push(at + 1); return starts; };
function lineAt(starts, offset) {
  let low = 0, high = starts.length - 1;
  while (low < high) { const middle = (low + high + 1) >> 1; if (starts[middle] <= offset) low = middle; else high = middle - 1; }
  return low;
}
// Leading whitespace as columns: a tab moves to the next multiple of four.
function columns(line) {
  let width = 0;
  for (const char of line) { if (char === " ") width++; else if (char === "\t") width += TAB - (width % TAB); else break; }
  return width;
}
// Removes `count` columns of leading whitespace; a tab that spans the cut keeps its remaining columns as spaces.
function dedentLine(line, count) {
  let width = 0, index = 0;
  while (index < line.length && width < count) {
    const char = line[index];
    if (char === " ") width++; else if (char === "\t") width += TAB - (width % TAB); else break;
    index++;
  }
  return " ".repeat(Math.max(0, width - count)) + line.slice(index);
}
const blank = line => !line.trim();
const mathOpens = line => /^\s*(?:>\s*)*\$\$/.test(line);
// "$$ x $$" on one line is a whole block; "$$" or "$$ x" opens one.
const mathClosedOnLine = line => { const body = line.replace(/^\s*(?:>\s*)*\$\$/, ""); return /\$\$\s*$/.test(body); };
const tableStart = (lines, i) => lines[i].includes("|") && i + 1 < lines.length && lines[i + 1].includes("-") && DELIMITER_ROW.test(lines[i + 1]);
const blockStart = (lines, i) => HEADING.test(lines[i]) || QUOTE.test(lines[i]) || FENCE.test(lines[i]) || mathOpens(lines[i]) || LIST.test(lines[i]) || tableStart(lines, i);

// The note as blocks: { type, start, end } with inclusive 0-based lines, in order; blank lines belong to no block.
// Types: frontmatter, code, math, html, comment, quote, table, heading, item (a list item's own lines, not its nested
// items), continuation (indented lines that continue the list item above after a blank line), indented (an indented
// code block), paragraph.
function blocks(text) {
  const lines = normalize(text).split("\n"), result = [], n = lines.length;
  let i = 0, lastItemIndent = -1;
  const push = (type, start, end, extra = {}) => { result.push({ type, start, end, ...extra }); i = end + 1; };
  if (lines[0] === "---") {
    let j = 1; while (j < n && lines[j] !== "---" && lines[j] !== "...") j++;
    if (j < n) push("frontmatter", 0, j);
  }
  while (i < n) {
    const line = lines[i];
    if (blank(line)) { i++; continue; }
    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[2], close = new RegExp(`^\\s*(?:>\\s*)*${marker[0] === "`" ? "`" : "~"}{${marker.length},}\\s*$`);
      let j = i + 1; while (j < n && !close.test(lines[j])) j++;
      push("code", i, Math.min(j, n - 1)); continue;
    }
    if (mathOpens(line)) {
      if (mathClosedOnLine(line)) { push("math", i, i); continue; }
      let j = i + 1; while (j < n && !/\$\$/.test(lines[j])) j++;
      push("math", i, Math.min(j, n - 1)); continue;
    }
    if (/^\s*<!--/.test(line) && !/-->/.test(line)) { let j = i + 1; while (j < n && !/-->/.test(lines[j])) j++; push("html", i, Math.min(j, n - 1)); continue; }
    if (/^\s*%%/.test(line) && (line.match(/%%/g) || []).length % 2 === 1) { let j = i + 1; while (j < n && !/%%/.test(lines[j])) j++; push("comment", i, Math.min(j, n - 1)); continue; }
    if (QUOTE.test(line)) { let j = i; while (j + 1 < n && QUOTE.test(lines[j + 1])) j++; lastItemIndent = -1; push("quote", i, j); continue; }
    if (HEADING.test(line)) { lastItemIndent = -1; push("heading", i, i); continue; }
    if (tableStart(lines, i)) { let j = i + 1; while (j + 1 < n && !blank(lines[j + 1]) && lines[j + 1].includes("|")) j++; lastItemIndent = -1; push("table", i, j); continue; }
    const item = LIST.exec(line);
    if (item) {
      const indent = columns(item[1]);
      let j = i;
      while (j + 1 < n && !blank(lines[j + 1]) && !blockStart(lines, j + 1)) j++;
      lastItemIndent = indent; push("item", i, j, { indent }); continue;
    }
    const indent = columns(line);
    if (lastItemIndent >= 0 && indent > lastItemIndent) {
      let j = i; while (j + 1 < n && !blank(lines[j + 1]) && !blockStart(lines, j + 1)) j++;
      push("continuation", i, j, { indent: lastItemIndent }); continue;
    }
    if (indent >= TAB) { let j = i; while (j + 1 < n && (blank(lines[j + 1]) ? j + 2 < n && columns(lines[j + 2]) >= TAB : columns(lines[j + 1]) >= TAB)) j++; push("indented", i, j); continue; }
    lastItemIndent = -1;
    let j = i; while (j + 1 < n && !blank(lines[j + 1]) && !blockStart(lines, j + 1)) j++;
    push("paragraph", i, j);
  }
  return result;
}

// The lines of the blocks that meet lines `start`..`end` (inclusive); a range of blank lines widens to nothing.
function widenLines(text, start, end = start) {
  const list = blocks(text), from = Math.min(start, end), to = Math.max(start, end), hit = list.filter(block => block.end >= from && block.start <= to);
  if (!hit.length) return null;
  return { start: Math.min(...hit.map(block => block.start)), end: Math.max(...hit.map(block => block.end)), types: [...new Set(hit.map(block => block.type))] };
}
function lineOf(text, offset) { let line = 0; for (let index = text.indexOf("\n"); index !== -1 && index < offset; index = text.indexOf("\n", index + 1)) line++; return line; }
function lineStart(lines, line) { let offset = 0; for (let index = 0; index < line; index++) offset += lines[index].length + 1; return offset; }

// Self-contained Markdown for whole lines of a note: one quote level and the common indentation are removed, a callout
// header becomes its bold title, Orbit markers are dropped, and an unclosed fence or $$ block is closed. Front matter
// shows as YAML code.
function displayLines(lines, types = []) {
  if (types.includes("frontmatter")) return "```yaml\n" + lines.filter(line => !/^(?:---|\.\.\.)$/.test(line)).join("\n") + "\n```";
  let out = lines.map(line => line.replace(ORBIT_MARKERS, "").replace(ORBIT_BLOCK_ID, ""));
  if (out.filter(line => !blank(line)).every(line => QUOTE.test(line))) {
    out = out.map(line => line.replace(/^\s{0,3}>\s?/, ""));
    out = out.map(line => line.replace(/^\[!([\w-]+)\][+-]?\s*(.*)$/, (match, kind, title) => `**${(title || kind).trim()}**`));
  }
  const indent = Math.min(...out.filter(line => !blank(line)).map(columns));
  if (Number.isFinite(indent) && indent > 0) out = out.map(line => dedentLine(line, indent));
  return balance(out.join("\n").replace(/\s+$/, ""));
}
// Closes what a cut left open: a code fence, then a $$ math block outside code.
function balance(markdown) {
  let open = null, math = 0;
  for (const line of markdown.split("\n")) {
    const fence = FENCE.exec(line);
    if (open) { if (fence && fence[2][0] === open[0] && fence[2].length >= open.length && !line.slice(fence[0].length).trim()) open = null; continue; }
    if (fence) { open = fence[2]; continue; }
    math += (line.replace(/\\\$/g, "").match(/\$\$/g) || []).length;
  }
  if (open) return `${markdown}\n${open}`;
  return math % 2 ? `${markdown}\n$$` : markdown;
}
// Cuts long fragments at a line boundary and marks the cut.
function cap(markdown, maxChars) {
  if (markdown.length <= maxChars) return markdown;
  const cut = markdown.lastIndexOf("\n", maxChars);
  return `${balance(markdown.slice(0, cut > maxChars / 2 ? cut : maxChars).replace(/\s+$/, ""))}\n\n…`;
}

// The whole blocks around lines `start`..`end` of `text`, as display Markdown with their line span.
// Returns { markdown, start, end, from, to, types } or null when the lines are blank or outside the note.
function excerptLines(text, start, end = start, { maxChars = MAX_CHARS } = {}) {
  const source = normalize(text), lines = source.split("\n");
  if (!Number.isInteger(start) || start < 0 || start >= lines.length) return null;
  const span = widenLines(source, start, Math.min(Math.max(end, start), lines.length - 1));
  if (!span) return null;
  const markdown = cap(displayLines(lines.slice(span.start, span.end + 1), span.types), maxChars);
  const from = lineStart(lines, span.start);
  return markdown.trim() ? { markdown, start: span.start, end: span.end, from, to: from + lines.slice(span.start, span.end + 1).join("\n").length, types: span.types } : null;
}
// The same for a character range [from, to).
function excerptRange(text, from, to = from, options) {
  const source = normalize(text);
  return excerptLines(source, lineOf(source, Math.max(0, from)), lineOf(source, Math.max(from, to - 1)), options);
}

// Inline constructs a selection must not cut when it is shown on its own: code spans, $…$ math, wikilinks, Markdown links
// and highlights. Returns the [start, end) spans of `line`.
function inlineSpans(line) {
  const spans = [], patterns = [/(`+)[\s\S]*?\1/g, /\$\$[\s\S]*?\$\$|(?<![\\$])\$(?!\s)(?:\\.|[^$\\\n])+?(?<!\s)\$(?!\d)/g, /!?\[\[[^\]]*\]\]/g, /!?\[[^\]]*\]\([^)]*\)/g, /==[^=\n]+==/g];
  for (const pattern of patterns) for (const match of line.matchAll(pattern)) spans.push([match.index, match.index + match[0].length]);
  return spans;
}
// A quoted passage (an exact selection, as a comment anchor stores it) as display Markdown. The shown span grows only
// to whole inline constructs at its two ends; the first line stays as it starts, later lines lose their common indentation
// and quote markers, and a passage inside a code or math block keeps its fence or $$ delimiters.
function quoteMarkdown(text, from, to, { maxChars = MAX_CHARS } = {}) {
  const source = normalize(text), lines = source.split("\n");
  from = Math.max(0, Math.min(from, source.length)); to = Math.max(from, Math.min(to, source.length));
  const first = lineOf(source, from), last = lineOf(source, Math.max(from, to - 1));
  const grow = (line, offset, side) => {
    const base = lineStart(lines, line), column = offset - base;
    for (const [start, end] of inlineSpans(lines[line])) if (start < column && column < end) return base + (side < 0 ? start : end);
    return offset;
  };
  const start = grow(first, from, -1), end = grow(last, to, 1);
  const owner = blocks(source).find(block => block.start <= first && block.end >= last && ["code", "math"].includes(block.type));
  let body = source.slice(start, end).replace(ORBIT_MARKERS, "").split("\n").map(line => line.replace(ORBIT_BLOCK_ID, ""));
  if (owner?.type === "code" && owner.start < first && owner.end > last) {
    const fence = FENCE.exec(lines[owner.start]), info = lines[owner.start].slice(fence[0].length).trim();
    return cap(`${fence[2]}${info}\n${body.join("\n")}\n${fence[2]}`, maxChars);
  }
  if (owner?.type === "math" && owner.start < first && owner.end > last) return cap(`$$\n${body.join("\n").trim()}\n$$`, maxChars);
  let rest = body.slice(1);
  if (rest.length) {
    if (rest.filter(line => !blank(line)).every(line => QUOTE.test(line))) rest = rest.map(line => line.replace(/^\s{0,3}>\s?/, ""));
    const indent = Math.min(...rest.filter(line => !blank(line)).map(columns));
    if (Number.isFinite(indent) && indent > 0) rest = rest.map(line => dedentLine(line, indent));
  }
  body = [body[0].replace(/^\s{0,3}>\s?/, "").replace(/^\s+/, ""), ...rest];
  return cap(balance(body.join("\n").replace(/\s+$/, "")), maxChars);
}

module.exports = { normalize, lineStarts, lineAt, blocks, widenLines, excerptLines, excerptRange, quoteMarkdown, displayLines, balance, dedentLine, columns };
