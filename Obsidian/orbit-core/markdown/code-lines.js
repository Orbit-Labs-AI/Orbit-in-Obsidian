"use strict";

const { fenceTracker, parseFenceOpen, opensMathBlock, closesMathBlock } = require("./fences");

const LIST_START = /^([ \t]*)(?:(?:[-*+]|\d+[.)])(?:[ \t]|$)|\[\^[^\]\s]+\]:)/;
const INTERRUPTING_ITEM = /^ {0,3}(?:[-*+]|1[.)])[ \t]/, ITEM_INDENT = /^ *(?:[-*+]|\d+[.)])(?: {1,4}(?! )| |$)/;
const INDENTED = /^(?: {4}|\t)/, HALF_INDENTED = /^ {1,3}\t/;
const MATH_START = /^ {0,3}\$\$ *[^$]*$/, MATH_END = /^[^$]*\$\$ *$/;
const COMMENT_START = /^ {0,3}%%[^%]*$/, COMMENT_END = /^[^%]*%%[ \t]*$/;
const DEFINITION = /^[ \t]*\[(?!\^)(?:\\.|[^\]\\])+\]:/, TITLE = /^\s*["'(]/;
const OPEN_DEFINITION = /^[ \t]*\[(?!\^)(?:\\.|[^\]\\])*(?:\\?$|\]:[ \t]*(?:$|(?:<[^>]*>|\S+)[ \t]+(?:"[^"]*|'[^']*|\([^)]*)$))/;
const leadOf = line => /^ */.exec(line)[0];

function codeLines(lines) {
  const track = fenceTracker();
  let sure = lines[0]?.replace(/^\uFEFF/, "") !== "---", block = null;
  let afterBlank = true, inList = false, listOpen = false, inFootnote = false, itemIndent = 0, indented = false, defined = false;

  function openFence(line, { scope, indent, itemStart }) {
    const own = !scope.length && !indent, lead = itemStart ? " ".repeat(scope.reduce((sum, level) => sum + Number(level), 0) || 0) : leadOf(line);
    const mayBeRow = !afterBlank && line.includes("|"), mayBeText = itemStart && !afterBlank && !INTERRUPTING_ITEM.test(line);
    if (mayBeRow || mayBeText || (itemStart && line.includes("\t")) || (inFootnote && !afterBlank)) sure = false;
    return { kind: own && sure ? "kept" : "code", lead: own || scope.includes(">") || lead.length > 3 ? null : lead };
  }
  function insideFence(line, blank, closes) {
    const { lead } = block;
    if (lead !== null && !blank && (closes ? leadOf(line) !== lead : !line.startsWith(lead))) sure = false;
  }
  function insideBlock(line, blank) {
    const { kind, lead, closes, end } = block, closed = closes(line);
    if (!blank && (!line.startsWith(lead) || closed !== end.test(line))) sure = false;
    if (closed) block = null;
    return kind;
  }
  function noteList(line) {
    const start = LIST_START.exec(line);
    inList = Boolean(start && /^ {0,3}$/.test(start[1])) || (inList && /^\s/.test(line));
    if (start) itemIndent = ITEM_INDENT.exec(line)?.[0].length ?? Infinity;
    listOpen = Boolean(start) || (listOpen && !(afterBlank && /^\S/.test(line)));
    inFootnote = Boolean(start?.[0].endsWith("]:")) || (inFootnote && listOpen);
  }
  function outsideBlock(line) {
    if (OPEN_DEFINITION.test(line) || (defined && TITLE.test(line)) || (HALF_INDENTED.test(line) && parseFenceOpen(line.trimStart()))) sure = false;
    defined = DEFINITION.test(line);
    indented = INDENTED.test(line) && !inList && (afterBlank || indented);
    if (indented) return listOpen ? "code" : "kept";
    if (opensMathBlock(line)) {
      const lead = leadOf(line);
      if (!MATH_START.test(line) || (listOpen && !afterBlank && lead.length < itemIndent)) sure = false;
      block = { kind: "math", lead, closes: closesMathBlock, end: MATH_END };
      return "math";
    }
    if (COMMENT_START.test(line)) {
      if (inFootnote && !afterBlank) sure = false;
      block = { kind: "text", lead: leadOf(line), closes: text => text.includes("%%"), end: COMMENT_END };
    }
    return "text";
  }

  return lines.map((raw, index) => {
    const line = index ? raw : raw.replace(/^\uFEFF/, ""), blank = /^[ \t]*$/.test(line);
    let kind = "text";
    if (block?.closes) kind = insideBlock(line, blank);
    else {
      const code = track(line);
      if (block && (!code || code.fenceOpen)) { sure = false; block = null; }
      if (code?.fenceOpen) block = openFence(line, code.open);
      else if (code) insideFence(line, blank, code.fenceClose);
      if (!blank && (!code || code.fenceOpen)) noteList(line);
      if (code) { kind = block.kind; indented = defined = false; }
      else if (!blank) kind = outsideBlock(line);
      if (code?.fenceClose) block = null;
    }
    afterBlank = /^ {0,3}$/.test(line);
    return kind;
  });
}

module.exports = { codeLines };
