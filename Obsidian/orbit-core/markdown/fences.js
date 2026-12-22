"use strict";

const OBSIDIAN_COMMENT_SCAN_MAX_CHARS = 4096;
const QUOTE_PREFIX = /^(?:[ \t]{0,3}>[ \t]?)*/;
const FENCE_MARKER = /^([ \t]*)(`{3,}|~{3,})(.*)$/;

function parseFenceOpen(line) {
  const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(String(line || ""));
  return m && !(m[1][0] === "`" && (m[2] || "").includes("`")) ? { char: m[1][0], length: m[1].length, info: m[2] || "" } : null;
}
function isFenceClose(line, open) {
  if (!open) return false;
  const m = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(String(line || ""));
  return Boolean(m && m[1][0] === open.char && m[1].length >= open.length);
}
const isMathFenceLine = line => /^ {0,3}\$\$/.test(String(line || ""));
function mathClose(text, from = 0, end = text.length) {
  for (let i = text.indexOf("$$", from); i >= 0 && i < end; i = text.indexOf("$$", i + 1)) {
    let slashes = 0;
    for (let j = i - 1; j >= 0 && text[j] === "\\"; j--) slashes++;
    if (slashes % 2 === 0) return i;
  }
  return -1;
}
const closesMathBlock = line => mathClose(String(line ?? "")) >= 0;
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

const ITEM_PREFIX = /^( {0,3}(?:[-*+]|\d{1,9}[.)])(?: {1,4}(?! )|[ \t]))(?:\[[^\]]\][ \t]+)?/;
const QUOTE = /^ {0,3}> ?/;
const TAB = 4;
const indentOf = text => /^[ \t]*/.exec(text)[0].length;
const columnAfter = (column, char) => column + (char === "\t" ? TAB - column % TAB : 1);
const columnsOf = text => Array.from(text).reduce(columnAfter, 0);
function takeColumns(text, width) {
  let at = 0, columns = 0;
  while (columns < width && (text[at] === " " || text[at] === "\t")) columns = columnAfter(columns, text[at++]);
  return { columns, rest: text.slice(at) };
}
const isDeep = text => takeColumns(text, TAB).columns === TAB;
function inContainers(line, scope) {
  const levels = [];
  let rest = line;
  for (const level of scope) {
    if (level === ">") {
      const quote = QUOTE.exec(rest);
      if (!quote) break;
      rest = rest.slice(quote[0].length);
      levels.push(level);
    } else {
      const inner = takeColumns(rest, level), least = Math.min(level, TAB);
      if (inner.columns < least && inner.rest && !(inner.columns && scope[levels.length + 1] === ">" && inner.rest[0] === ">")) break;
      rest = inner.rest;
      levels.push(rest ? Math.min(level, Math.max(least, inner.columns)) : level);
    }
  }
  return { rest, levels };
}
const OWN_START = /^ {0,3}(?:(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)|#{1,6}(?:[ \t]|$)|`{3}|~{3}|(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$)/;
const OWN_BLOCK = /^ {0,3}(?:>|%%(?!.*%%)|<!--(?!.*-->))/;
const hasText = line => /[^\s>]/.test(line);
function leaves({ rest, levels }, scope, above, open) {
  if (levels.length === scope.length) return false;
  return scope.includes(">", levels.length) || !hasText(above) || !rest.trim() || OWN_START.test(rest) || (!open && OWN_BLOCK.test(rest));
}
function blockTracker() {
  let scope = [], open = null;
  return (line, above) => {
    const inside = inContainers(line, scope), left = leaves(inside, scope, above, open);
    if (left) open = null;
    if (left || inside.levels.length === scope.length) scope = inside.levels;
    const outer = scope.length;
    let { rest } = inside;
    if (open) {
      const fenceClose = isFenceClose(rest, open);
      if (fenceClose) open = null;
      return { code: { open, fenceOpen: false, fenceClose } };
    }
    for (;;) {
      const quote = QUOTE.exec(rest), marker = quote || ITEM_PREFIX.exec(rest);
      if (!marker) break;
      scope.push(quote ? ">" : columnsOf(marker[1]));
      rest = rest.slice(marker[0].length);
    }
    const code = parseFenceOpen(rest);
    if (!code) return { scope, content: rest };
    open = {
      ...code, kind: "code", marker: code.char.repeat(code.length), info: code.info.trim(),
      scope: scope.slice(), indent: indentOf(rest), itemStart: scope.slice(outer).some(level => level !== ">"),
    };
    return { code: { open, fenceOpen: true, fenceClose: false } };
  };
}
function fenceTracker() {
  const track = blockTracker();
  let above = "";
  return line => {
    const { code = null } = track(line, above);
    above = line;
    return code;
  };
}
function scanComments(content, offset, scope, start, open, f) {
  const first = indentOf(content);
  let at = f.mathEnd === undefined ? 0 : f.mathEnd - offset;
  while (at < content.length || open) {
    if (!open) {
      if (content[at] === "`") { at = codeSpanEnd(content, at); continue; }
      const html = content.startsWith("<!--", at);
      if (!html && !content.startsWith("%%", at)) { at++; continue; }
      open = { kind: html ? "html" : "comment", start, scope: scope.slice(), inline: at !== first };
    }
    const html = open.kind === "html", close = html ? "-->" : "%%";
    const end = content.indexOf(close, at + (open.start === start ? html ? 4 : 2 : 0));
    if (open.start < start || !open.inline) {
      f.protected = f.inComment = true;
      f.hidden = !html;
    }
    const to = end < 0 ? content.length : end + close.length;
    (f.comments ||= []).push([offset + at, offset + to]);
    if (end < 0) break;
    open = null;
    at = to;
  }
  return open;
}
const breaksInlineComment = text => !text.trim() || parseFenceOpen(text) || isMathFenceLine(text) || /^ {0,3}(?:<!--|%%[ \t]*\S)/.test(text);
function endsAbove(open, inside, above) {
  if (open.kind === "indented") return Boolean(inside.rest.trim()) && !isDeep(inside.rest);
  return leaves(inside, open.scope, above, open) || Boolean(open.inline && breaksInlineComment(inside.rest));
}
function lineClassifier() {
  const track = blockTracker();
  let open = null, index = 0, line = "", indented = false;
  return raw => {
    const i = index++, above = line;
    line = String(raw ?? "").replace(/\r$/, "");
    const f = { protected: false, inFence: false, inMath: false, inComment: false, hidden: false, isFenceEdge: false, open: null };
    const inside = open && inContainers(line, open.scope);
    if (open && endsAbove(open, inside, above)) open = null;
    const { scope, content, code } = open ? { scope: open.scope, content: inside.rest } : track(line, above);
    if (code) {
      if (code.fenceOpen) code.open.start = i;
      f.inFence = f.protected = true;
      f.isFenceEdge = code.fenceOpen || code.fenceClose;
      return Object.assign(f, code);
    }
    const offset = line.length - content.length, text = content.trim();
    f.stripped = content;
    if (text) indented = isDeep(content) && (indented || !hasText(above));
    if (!open && indented && (parseFenceOpen(text) || isMathFenceLine(text))) open = { kind: "indented", start: i, scope: scope.slice(), fence: parseFenceOpen(text) };
    if (open?.kind === "indented") {
      const { fence, start } = open;
      if (fence ? start < i && isFenceClose(text, fence) : mathClose(text, start < i ? 0 : 2) >= 0) open = null;
      f.inFence = f.protected = true;
      f.open = open;
      return f;
    }
    if (open?.kind === "math" || (!open && isMathFenceLine(content))) {
      f.inMath = f.protected = true;
      const close = mathClose(content, open ? 0 : content.indexOf("$$") + 2);
      if (close < 0) {
        if (!open) { f.fenceOpen = f.isFenceEdge = true; open = { kind: "math", start: i, scope: scope.slice() }; }
        f.open = open;
        return f;
      }
      f.fenceClose = f.isFenceEdge = true;
      f.mathEnd = offset + close + 2;
      open = null;
    }
    if (open || content.includes("<!--") || content.includes("%%")) open = scanComments(content, offset, scope, i, open, f);
    f.open = open;
    return f;
  };
}
const scanLineProtection = lines => Array.from(lines, lineClassifier());
function unquoteFenceLine(line) {
  const raw = String(line || ""), prefix = QUOTE_PREFIX.exec(raw)[0];
  return { depth: (prefix.match(/>/g) || []).length, rest: raw.slice(prefix.length) };
}
function fenceOpener(line) {
  const { depth, rest } = unquoteFenceLine(line), m = FENCE_MARKER.exec(rest);
  return m && !(m[2][0] === "`" && m[3].includes("`")) ? { depth, indent: m[1].length, marker: m[2], info: m[3].trim() } : null;
}
function fenceCloses(open, line) {
  const { depth, rest } = unquoteFenceLine(line), m = FENCE_MARKER.exec(rest);
  return depth === open.depth && Boolean(m) && m[2][0] === open.marker[0] && m[2].length >= open.marker.length && !m[3].trim();
}
const fenceLeft = (open, line) => unquoteFenceLine(line).depth < open.depth;
function fencedBlocks(text) {
  const { body: source, offset } = require("./frontmatter").splitFrontmatter(String(text ?? ""), null);
  const lines = source.split(/\r?\n/), blocks = [], flags = scanLineProtection(lines);
  for (let i = 0; i < lines.length; i++) {
    const open = flags[i].open;
    if (!flags[i].fenceOpen || open?.kind !== "code") continue;
    const body = [];
    let end = i;
    while (end + 1 < lines.length && flags[end + 1].inFence && !flags[end + 1].fenceOpen) {
      end++;
      if (flags[end].fenceClose) break;
      const { rest } = inContainers(lines[end], open.scope);
      body.push(rest.slice(Math.min(indentOf(rest), open.indent)));
    }
    blocks.push({ line: i + offset, end: end + offset, info: open.info, body: body.join("\n") });
    i = end;
  }
  return blocks;
}

module.exports = {
  OBSIDIAN_COMMENT_SCAN_MAX_CHARS, takeColumns, parseFenceOpen, isFenceClose, isMathFenceLine, opensMathBlock, closesMathBlock,
  codeSpanEnd, obsidianCommentMarks, startsObsidianComment, lineClassifier, scanLineProtection, mathClose, fenceTracker, unquoteFenceLine, fenceOpener, fenceCloses, fenceLeft, fencedBlocks,
};
