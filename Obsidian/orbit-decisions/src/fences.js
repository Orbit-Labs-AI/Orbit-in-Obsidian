"use strict";
// Fenced code blocks as Obsidian renders them, one parser for every place that looks for decision blocks (homes.js, the
// note finder locate, references pasted into Browse decisions) or keeps a new block out of code (placement.js): ``` or
// ~~~ fences of three or more, at the top level, indented (in a list item) or behind > markers (quotes and callouts).
// A fence closes with the same character, at least as long, at the same quote depth; a line of a shallower quote depth
// ends the quote, and with it the fence. Pure: text in, blocks out.

const QUOTE = /^(?:[ \t]{0,3}>[ \t]?)*/;
const MARKER = /^([ \t]*)(`{3,}|~{3,})(.*)$/;

// A line without its quote markers: { depth, rest }.
function unquote(line) {
  const prefix = QUOTE.exec(line)[0];
  return { depth: (prefix.match(/>/g) || []).length, rest: line.slice(prefix.length) };
}

// The fence a line opens, or null: { depth, indent, marker, info }. A backtick fence's info string has no backticks.
function fenceOpener(line) {
  const { depth, rest } = unquote(line), match = MARKER.exec(rest);
  if (!match || (match[2][0] === "`" && match[3].includes("`"))) return null;
  return { depth, indent: match[1].length, marker: match[2], info: match[3].trim() };
}

// Whether `line` closes the fence `open`.
function fenceCloses(open, line) {
  const { depth, rest } = unquote(line), match = MARKER.exec(rest);
  return depth === open.depth && Boolean(match) && match[2][0] === open.marker[0] && match[2].length >= open.marker.length && !match[3].trim();
}

// Whether `line` lies outside the quote that holds the fence `open` (so the fence ended before it).
const fenceLeft = (open, line) => unquote(line).depth < open.depth;

// Every fenced block of a text: { line, end, info, body } with the 0-based lines of its opener and closer (end is the last
// line of its quote or of the text when it never closes) and its content without quote markers and the opener's indent.
function fencedBlocks(text) {
  const lines = String(text ?? "").replace(/^﻿/, "").split(/\r?\n/), blocks = [];
  for (let index = 0; index < lines.length; index++) {
    const open = fenceOpener(lines[index]);
    if (!open) continue;
    const body = [];
    let end = index + 1;
    for (; end < lines.length; end++) {
      if (fenceLeft(open, lines[end])) { end--; break; }
      if (fenceCloses(open, lines[end])) break;
      const rest = unquote(lines[end]).rest, indent = /^[ \t]*/.exec(rest)[0].length;
      body.push(rest.slice(Math.min(indent, open.indent)));
    }
    end = Math.min(end, lines.length - 1);
    blocks.push({ line: index, end, info: open.info, body: body.join("\n") });
    index = end;
  }
  return blocks;
}

// Whether a fence's info string names a decision block (its first word, as Obsidian picks the code block processor).
const isDecisionFence = info => String(info || "").split(/\s+/)[0] === "orbit-decision";

// The `orbit-decision` blocks of a text with the decision ID each names: [{ line, id }] (0-based fence line). A block
// whose content is not a decision reference is left out.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function decisionBlocks(text) {
  const found = [];
  for (const block of fencedBlocks(text)) {
    if (!isDecisionFence(block.info)) continue;
    try { const id = JSON.parse(block.body.trim())?.id; if (typeof id === "string" && UUID.test(id)) found.push({ line: block.line, id: id.toLowerCase() }); } catch { /* Not a reference. */ }
  }
  return found;
}

module.exports = { fenceOpener, fenceCloses, fenceLeft, fencedBlocks, decisionBlocks, isDecisionFence };
