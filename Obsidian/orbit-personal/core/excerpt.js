"use strict";

// The Markdown blocks of a note, and lines of a note as Markdown that renders on its own. A span of a note is widened to
// whole blocks (a list item, a paragraph, a quote or callout, a table, a fenced code, math, HTML or %% comment block);
// displayLines makes such lines self-contained: the indentation that a nested item, a continuation or a quote gives
// them is removed, so a nested item never turns into an indented code block, and math, code and HTML keep both
// delimiters. Orbit's own markers stay out. Lines refer to the note text with CRLF turned into LF and without a leading
// BOM (`normalize`), the text CodeMirror uses. Lines are 0-based.

const { parseFenceOpen, isFenceClose } = require("../../orbit-core/markdown/fences");

const TAB = 4;
const LIST = /^(\s*)([-*+]|\d{1,9}[.)])(?=\s|$)/;
const QUOTE_PREFIX = /^\s*(?:>\s*)*/;
const HEADING = /^\s{0,3}#{1,6}(?:\s|$)/;
const QUOTE = /^\s{0,3}>/;
const DELIMITER_ROW = /^\s*\|?\s*:?-{1,}:?\s*(?:\|\s*:?-{1,}:?\s*)*\|?\s*$/;
const ORBIT_MARKERS = /<!--\s*orbit-[\s\S]*?-->/g, ORBIT_BLOCK_ID = /\s+\^orbit-[A-Za-z0-9-]+\s*$/;

function openFenceLine(line) {
  const m = QUOTE_PREFIX.exec(String(line || ""));
  return parseFenceOpen(String(line || "").slice(m ? m[0].length : 0));
}
function closeFenceLine(line, open) {
  const m = QUOTE_PREFIX.exec(String(line || ""));
  return isFenceClose(String(line || "").slice(m ? m[0].length : 0), open);
}

const normalize = text => String(text ?? "").replace(/\r\n?/g, "\n").replace(/^﻿/, "");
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
const blockStart = (lines, i) => HEADING.test(lines[i]) || QUOTE.test(lines[i]) || Boolean(openFenceLine(lines[i])) || mathOpens(lines[i]) || LIST.test(lines[i]) || tableStart(lines, i);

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
    const fence = openFenceLine(line);
    if (fence) {
      let j = i + 1; while (j < n && !closeFenceLine(lines[j], fence)) j++;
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
    if (open) { if (closeFenceLine(line, open)) open = null; continue; }
    const fence = openFenceLine(line);
    if (fence) { open = fence; continue; }
    math += (line.replace(/\\\$/g, "").match(/\$\$/g) || []).length;
  }
  if (open) return `${markdown}\n${open.char.repeat(open.length)}`;
  return math % 2 ? `${markdown}\n$$` : markdown;
}

module.exports = { normalize, blocks, widenLines, displayLines };
