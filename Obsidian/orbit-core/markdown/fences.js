"use strict";

function parseFenceOpen(line) {
  const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(String(line || ""));
  if (!m) return null;
  const char = m[1][0];
  const info = m[2] || "";
  if (char === "`" && info.includes("`")) return null;
  return { char, length: m[1].length, info };
}

function isFenceClose(line, open) {
  if (!open) return false;
  const m = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(String(line || ""));
  return Boolean(m && m[1][0] === open.char && m[1].length >= open.length);
}

function isMathFenceLine(line) {
  return /^ {0,3}\$\$/.test(String(line || ""));
}

const UNESCAPED_MATH_DELIMITER = /(?:^|[^\\])\$\$/;
const OBSIDIAN_COMMENT_SCAN_MAX_CHARS = 4096;

function closesMathBlock(line) {
  return UNESCAPED_MATH_DELIMITER.test(String(line ?? ""));
}

function opensMathBlock(line) {
  const text = String(line ?? "");
  const opener = /^ {0,3}\$\$/.exec(text);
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
  const text = String(line ?? "");
  const first = text.indexOf("%%");
  if (first < 0) return 0;
  const skipsCode = text.includes("`") && text.length <= OBSIDIAN_COMMENT_SCAN_MAX_CHARS;
  let count = 0;
  for (let at = skipsCode ? 0 : first; at < text.length;) {
    if (skipsCode && text[at] === "`") { at = codeSpanEnd(text, at); continue; }
    if (text[at] === "%" && text[at + 1] === "%") { count++; at += 2; continue; }
    at++;
  }
  return count;
}

function startsObsidianComment(line) {
  return /^\s*%%/.test(String(line ?? ""));
}

function scanLineProtection(lines) {
  const flags = Array.from({ length: lines.length }, () => ({
    protected: false,
    inFence: false,
    inMath: false,
    inComment: false,
    isFenceEdge: false,
  }));

  let fence = null;
  let inMath = false;
  let inComment = false;

  for (let i = 0; i < lines.length; i++) {
    const line = String(lines[i] ?? "");
    const f = flags[i];

    if (fence) {
      f.protected = true;
      f.inFence = true;
      if (isFenceClose(line, fence)) {
        f.isFenceEdge = true;
        fence = null;
      }
      continue;
    }

    if (inMath) {
      f.protected = true;
      f.inMath = true;
      if (closesMathBlock(line)) {
        f.isFenceEdge = true;
        inMath = false;
      }
      continue;
    }

    if (inComment) {
      f.protected = true;
      f.inComment = true;
      if (line.includes("-->")) inComment = false;
      continue;
    }

    const opened = parseFenceOpen(line);
    if (opened) {
      f.protected = true;
      f.inFence = true;
      f.isFenceEdge = true;
      fence = opened;
      continue;
    }

    if (isMathFenceLine(line)) {
      f.protected = true;
      f.inMath = true;
      f.isFenceEdge = true;
      if (opensMathBlock(line)) inMath = true;
      continue;
    }

    if (/^\s*<!--/.test(line)) {
      f.protected = true;
      f.inComment = true;
      if (!line.includes("-->")) inComment = true;
    }
  }

  return flags;
}

const QUOTE_PREFIX = /^(?:[ \t]{0,3}>[ \t]?)*/;
const FENCE_MARKER = /^([ \t]*)(`{3,}|~{3,})(.*)$/;

function unquoteFenceLine(line) {
  const prefix = QUOTE_PREFIX.exec(String(line || ""))[0];
  return { depth: (prefix.match(/>/g) || []).length, rest: String(line || "").slice(prefix.length) };
}

function fenceOpener(line) {
  const { depth, rest } = unquoteFenceLine(line), match = FENCE_MARKER.exec(rest);
  if (!match || (match[2][0] === "`" && match[3].includes("`"))) return null;
  return { depth, indent: match[1].length, marker: match[2], info: match[3].trim() };
}

function fenceCloses(open, line) {
  const { depth, rest } = unquoteFenceLine(line), match = FENCE_MARKER.exec(rest);
  return depth === open.depth && Boolean(match) && match[2][0] === open.marker[0] && match[2].length >= open.marker.length && !match[3].trim();
}

const fenceLeft = (open, line) => unquoteFenceLine(line).depth < open.depth;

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
      const rest = unquoteFenceLine(lines[end]).rest, indent = /^[ \t]*/.exec(rest)[0].length;
      body.push(rest.slice(Math.min(indent, open.indent)));
    }
    end = Math.min(end, lines.length - 1);
    blocks.push({ line: index, end, info: open.info, body: body.join("\n") });
    index = end;
  }
  return blocks;
}

module.exports = {
  OBSIDIAN_COMMENT_SCAN_MAX_CHARS,
  parseFenceOpen,
  isFenceClose,
  isMathFenceLine,
  opensMathBlock,
  closesMathBlock,
  obsidianCommentMarks,
  startsObsidianComment,
  scanLineProtection,
  fenceOpener,
  fenceCloses,
  fenceLeft,
  fencedBlocks,
};
