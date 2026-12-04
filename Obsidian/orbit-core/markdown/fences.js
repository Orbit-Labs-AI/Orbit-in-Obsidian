"use strict";

const OBSIDIAN_COMMENT_SCAN_MAX_CHARS = 4096;
const QUOTE_PREFIX = /^(?:[ \t]{0,3}>[ \t]?)*/;
const FENCE_MARKER = /^([ \t]*)(`{3,}|~{3,})(.*)$/;

function parseFenceOpen(line) {
  const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(String(line || ""));
  if (!m || (m[1][0] === "`" && (m[2] || "").includes("`"))) return null;
  return { char: m[1][0], length: m[1].length, info: m[2] || "" };
}

function isFenceClose(line, open) {
  if (!open) return false;
  const m = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(String(line || ""));
  return Boolean(m && m[1][0] === open.char && m[1].length >= open.length);
}

const isMathFenceLine = line => /^ {0,3}\$\$/.test(String(line || ""));

function closesMathBlock(line) {
  const text = String(line ?? "");
  for (let i = text.indexOf("$$"); i >= 0; i = text.indexOf("$$", i + 2)) {
    let slashes = 0;
    for (let j = i - 1; j >= 0 && text[j] === "\\"; j--) slashes++;
    if (slashes % 2 === 0) return true;
  }
  return false;
}

function opensMathBlock(line) {
  const text = String(line ?? ""), opener = /^ {0,3}\$\$/.exec(text);
  return Boolean(opener) && !closesMathBlock(text.slice(opener[0].length));
}

function codeSpanEnd(text, start) {
  let open = start;
  while (open < text.length && text[open] === "`") open++;
  const run = open - start;
  for (let at = text.indexOf("`", open); at >= 0; at = text.indexOf("`", at)) {
    let close = at;
    while (close < text.length && text[close] === "`") close++;
    if (close - at === run) return close;
    at = close;
  }
  return open;
}

function obsidianCommentMarks(line) {
  const text = String(line ?? ""), first = text.indexOf("%%");
  if (first < 0) return 0;
  const skipsCode = text.includes("`");
  let count = 0;
  for (let at = skipsCode ? 0 : first; at < text.length;) {
    if (skipsCode && text[at] === "`") { at = codeSpanEnd(text, at); continue; }
    if (text[at] === "%" && text[at + 1] === "%") { count++; at += 2; continue; }
    at++;
  }
  return count;
}

const startsObsidianComment = line => /^\s*%%/.test(String(line ?? ""));

function htmlCommentLeavesOpen(line, alreadyOpen) {
  let pos = 0, open = alreadyOpen;
  while (pos < line.length) {
    if (open) {
      const end = line.indexOf("-->", pos);
      if (end < 0) return true;
      open = false; pos = end + 3;
    } else {
      const start = line.indexOf("<!--", pos);
      if (start < 0) return false;
      open = true; pos = start + 4;
    }
  }
  return open;
}

function scanLineProtection(lines) {
  const flags = Array.from({ length: lines.length }, () => ({ protected: false, inFence: false, inMath: false, inComment: false, isFenceEdge: false }));
  let fence = null, inMath = false, inComment = false;
  for (let i = 0; i < lines.length; i++) {
    const line = String(lines[i] ?? ""), f = flags[i];
    if (fence) { f.protected = f.inFence = true; if (isFenceClose(line, fence)) { f.isFenceEdge = true; fence = null; } continue; }
    if (inMath) { f.protected = f.inMath = true; if (closesMathBlock(line)) { f.isFenceEdge = true; inMath = false; } continue; }
    if (inComment) { f.protected = f.inComment = true; inComment = htmlCommentLeavesOpen(line, true); continue; }
    const opened = parseFenceOpen(line);
    if (opened) { f.protected = f.inFence = f.isFenceEdge = true; fence = opened; continue; }
    if (isMathFenceLine(line)) { f.protected = f.inMath = f.isFenceEdge = true; if (opensMathBlock(line)) inMath = true; continue; }
    if (/^\s*<!--/.test(line)) { f.protected = f.inComment = true; inComment = htmlCommentLeavesOpen(line, false); }
    else if (line.includes("<!--") && !line.slice(0, line.indexOf("<!--")).includes("`")) { inComment = htmlCommentLeavesOpen(line, false); }
  }
  return flags;
}

function unquoteFenceLine(line) {
  const raw = String(line || ""), prefix = QUOTE_PREFIX.exec(raw)[0];
  return { depth: (prefix.match(/>/g) || []).length, rest: raw.slice(prefix.length) };
}

function fenceOpener(line) {
  const { depth, rest } = unquoteFenceLine(line), m = FENCE_MARKER.exec(rest);
  if (!m || (m[2][0] === "`" && m[3].includes("`"))) return null;
  return { depth, indent: m[1].length, marker: m[2], info: m[3].trim() };
}

function fenceCloses(open, line) {
  const { depth, rest } = unquoteFenceLine(line), m = FENCE_MARKER.exec(rest);
  return depth === open.depth && Boolean(m) && m[2][0] === open.marker[0] && m[2].length >= open.marker.length && !m[3].trim();
}

const fenceLeft = (open, line) => unquoteFenceLine(line).depth < open.depth;

function fencedBlocks(text) {
  const lines = String(text ?? "").replace(/^\uFEFF/, "").split(/\r?\n/), blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const open = fenceOpener(lines[i]);
    if (!open) continue;
    const body = [];
    let end = i + 1;
    for (; end < lines.length; end++) {
      if (fenceLeft(open, lines[end])) { end--; break; }
      if (fenceCloses(open, lines[end])) break;
      const rest = unquoteFenceLine(lines[end]).rest, indent = /^[ \t]*/.exec(rest)[0].length;
      body.push(rest.slice(Math.min(indent, open.indent)));
    }
    end = Math.min(end, lines.length - 1);
    blocks.push({ line: i, end, info: open.info, body: body.join("\n") });
    i = end;
  }
  return blocks;
}

module.exports = {
  OBSIDIAN_COMMENT_SCAN_MAX_CHARS, parseFenceOpen, isFenceClose, isMathFenceLine, opensMathBlock, closesMathBlock,
  obsidianCommentMarks, startsObsidianComment, scanLineProtection, fenceOpener, fenceCloses, fenceLeft, fencedBlocks,
};
