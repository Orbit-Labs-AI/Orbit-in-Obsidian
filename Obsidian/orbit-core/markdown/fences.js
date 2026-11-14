"use strict";

/**
 * Shared fenced code, display math, inline code, and HTML remark scanner (`V2-ARCH-07`, `V3-30`).
 */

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

/**
 * Returns one status object per line (`protected`, `inFence`, `inMath`, `inComment`, `isFenceEdge`).
 */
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
      if (/^\s*\$\$\s*$/.test(line)) {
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
      if (!/^\s*\$\$.+\$\$\s*$/.test(line)) inMath = true;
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

/**
 * Scans inline `` `code` ``, `$$...$$`, `$...$`, and `<!-- ... -->` character offsets in a string.
 */
function protectedCharRanges(text) {
  const source = String(text ?? "");
  const ranges = [];
  const lineStarts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === "\n") lineStarts.push(i + 1);
  }
  const lines = source.split("\n");
  const lineFlags = scanLineProtection(lines);

  for (let idx = 0; idx < lines.length; idx++) {
    if (!lineFlags[idx].protected) continue;
    const start = lineStarts[idx];
    const end = idx + 1 < lineStarts.length ? lineStarts[idx + 1] - 1 : source.length;
    ranges.push([start, end]);
  }

  // Inline code spans and remarks on non-fence lines.
  const INLINE = /(`+)([^`\n]*?)\1|<!--[\s\S]*?(?:-->|$)|\$\$[\s\S]*?\$\$|\$[^$\n]+\$/g;
  INLINE.lastIndex = 0;
  for (let match = INLINE.exec(source); match; match = INLINE.exec(source)) {
    ranges.push([match.index, match.index + match[0].length]);
  }

  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [];
  for (const [s, e] of ranges) {
    if (!merged.length || s > merged.at(-1)[1]) merged.push([s, e]);
    else merged.at(-1)[1] = Math.max(merged.at(-1)[1], e);
  }
  return merged;
}

function insideRanges(offset, ranges) {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [s, e] = ranges[mid];
    if (offset < s) hi = mid - 1;
    else if (offset >= e) lo = mid + 1;
    else return true;
  }
  return false;
}

/**
 * Selects a safe line index within `[startIdx, endIdx]` for placing a `^block-id` anchor (`V3-30`).
 * Never returns a fenced code delimiter, line inside a code/math block, or multi-line HTML remark.
 * Returns -1 when no unprotected non-blank line exists inside the slice.
 */
function safeAnchorLineIndex(lines, startIdx = 0, endIdx = lines.length - 1, preferIdx = endIdx) {
  const flags = scanLineProtection(lines);
  const lo = Math.max(0, startIdx);
  const hi = Math.min(lines.length - 1, endIdx);
  const clampedPrefer = Math.max(lo, Math.min(hi, preferIdx));
  const isSafe = idx => idx >= lo && idx <= hi && !flags[idx]?.protected && String(lines[idx] ?? "").trim().length > 0;

  if (isSafe(clampedPrefer)) return clampedPrefer;
  for (let i = clampedPrefer - 1; i >= lo; i--) if (isSafe(i)) return i;
  for (let i = clampedPrefer + 1; i <= hi; i++) if (isSafe(i)) return i;
  return -1;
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
  parseFenceOpen,
  isFenceClose,
  isMathFenceLine,
  scanLineProtection,
  protectedCharRanges,
  insideRanges,
  safeAnchorLineIndex,
  fenceOpener,
  fenceCloses,
  fenceLeft,
  fencedBlocks,
};
