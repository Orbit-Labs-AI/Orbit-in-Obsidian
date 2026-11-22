"use strict";

const MAX_SCAN_LINE = 4096;

function normalizeQuotePrefix(quote) {
  if (!quote) return "";
  return quote.endsWith(" ") || quote.endsWith("\t") ? quote : `${quote} `;
}

function quoteBlankLine(prefix) {
  const raw = String(prefix || "");
  const lastGt = raw.lastIndexOf(">");
  return lastGt >= 0 ? raw.slice(0, lastGt + 1) : "";
}

function unquote(line) {
  const raw = String(line ?? "");
  let i = 0, depth = 0;
  while (i < raw.length) {
    let k = i, spaces = 0;
    while (k < raw.length && spaces < 3 && (raw[k] === " " || raw[k] === "\t")) { k++; spaces++; }
    if (raw[k] !== ">") break;
    depth++;
    i = k + 1;
    if (i < raw.length && (raw[i] === " " || raw[i] === "\t")) i++;
  }
  return { depth, quote: raw.slice(0, i), rest: raw.slice(i) };
}

function splitLinePrefix(line) {
  const { depth, quote, rest } = unquote(line);
  let k = 0;
  while (k < rest.length && (rest[k] === " " || rest[k] === "\t")) k++;
  return { depth, rawQuote: quote, quote: normalizeQuotePrefix(quote), indent: rest.slice(0, k), body: rest.slice(k) };
}

function fenceOpener(line) {
  const raw = String(line ?? "");
  if (!raw || raw.length > MAX_SCAN_LINE || (!raw.includes("```") && !raw.includes("~~~"))) return null;
  const { depth, rest } = unquote(raw);
  let indent = 0;
  while (indent < rest.length && (rest[indent] === " " || rest[indent] === "\t")) indent++;
  const ch = rest[indent];
  if (ch !== "`" && ch !== "~") return null;
  let end = indent;
  while (end < rest.length && rest[end] === ch) end++;
  if (end - indent < 3) return null;
  const info = rest.slice(end);
  if (ch === "`" && info.includes("`")) return null;
  return { depth, indent, marker: rest.slice(indent, end), info: info.trim() };
}

function fenceCloses(open, line) {
  const raw = String(line ?? "");
  if (!open || !raw || raw.length > MAX_SCAN_LINE || (!raw.includes("```") && !raw.includes("~~~"))) return false;
  const { depth, rest } = unquote(raw);
  if (depth !== open.depth) return false;
  let indent = 0;
  while (indent < rest.length && (rest[indent] === " " || rest[indent] === "\t")) indent++;
  const ch = open.marker[0];
  if (rest[indent] !== ch) return false;
  let end = indent;
  while (end < rest.length && rest[end] === ch) end++;
  if (end - indent < open.marker.length) return false;
  return !rest.slice(end).trim();
}

const fenceLeft = (open, line) => unquote(line).depth < open.depth;

function fencedBlocks(text) {
  const lines = String(text ?? "").replace(/^\uFEFF/, "").split(/\r?\n/), blocks = [];
  for (let index = 0; index < lines.length; index++) {
    const open = fenceOpener(lines[index]);
    if (!open) continue;
    const body = [];
    let end = index + 1;
    for (; end < lines.length; end++) {
      if (fenceLeft(open, lines[end])) { end--; break; }
      if (fenceCloses(open, lines[end])) break;
      const rest = unquote(lines[end]).rest;
      let indent = 0;
      while (indent < rest.length && (rest[indent] === " " || rest[indent] === "\t")) indent++;
      body.push(rest.slice(Math.min(indent, open.indent)));
    }
    end = Math.min(end, lines.length - 1);
    blocks.push({ line: index, end, info: open.info, body: body.join("\n") });
    index = end;
  }
  return blocks;
}

const isDecisionFence = info => String(info || "").split(/\s+/)[0] === "orbit-decision";

const DECISION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function decisionBlocks(text) {
  const found = [];
  for (const block of fencedBlocks(text)) {
    if (!isDecisionFence(block.info)) continue;
    try { const id = JSON.parse(block.body.trim())?.id; if (typeof id === "string" && DECISION_ID.test(id)) found.push({ line: block.line, id: id.toLowerCase() }); } catch {}
  }
  return found;
}

module.exports = { MAX_SCAN_LINE, DECISION_ID, normalizeQuotePrefix, quoteBlankLine, unquote, splitLinePrefix, fenceOpener, fenceCloses, fenceLeft, fencedBlocks, decisionBlocks, isDecisionFence };
