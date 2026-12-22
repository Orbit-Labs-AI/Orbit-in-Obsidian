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

const ITEM_PREFIX = /^( {0,3}(?:[-*+]|\d{1,9}[.)])(?: {1,4}(?! )|[ \t]))(?:\[[^\]]\][ \t]+)?/;
const QUOTE = /^ {0,3}>[ \t]?/;
const indentOf = text => /^[ \t]*/.exec(text)[0].length;
function inContainers(line, scope) {
  let rest = line, count = 0;
  for (const level of scope) {
    if (level === ">") {
      const quote = QUOTE.exec(rest);
      if (!quote) break;
      rest = rest.slice(quote[0].length);
    } else {
      const indent = indentOf(rest);
      if (indent < level && indent < rest.length && !(indent && scope[count + 1] === ">" && rest[indent] === ">")) break;
      rest = rest.slice(Math.min(indent, level));
    }
    count++;
  }
  return { rest, count };
}
function blockTracker() {
  let scope = [], open = null;
  return line => {
    let { rest, count } = inContainers(line, scope);
    if (count < scope.length) { scope = scope.slice(0, count); open = null; }
    if (open) {
      const fenceClose = isFenceClose(rest, open);
      if (fenceClose) open = null;
      return { code: { open, fenceOpen: false, fenceClose } };
    }
    for (;;) {
      const quote = QUOTE.exec(rest), marker = quote || ITEM_PREFIX.exec(rest);
      if (!marker) break;
      scope.push(quote ? ">" : marker[1].length);
      rest = rest.slice(marker[0].length);
    }
    const code = parseFenceOpen(rest);
    if (!code) return { scope, content: rest };
    open = {
      ...code, kind: "code", marker: code.char.repeat(code.length), info: code.info.trim(),
      scope: scope.slice(), indent: indentOf(rest),
    };
    return { code: { open, fenceOpen: true, fenceClose: false } };
  };
}
function fenceTracker() {
  const track = blockTracker();
  return line => track(line).code || null;
}
function scanLineProtection(lines) {
  const flags = [], track = blockTracker();
  let open = null;
  for (let i = 0; i < lines.length; i++) {
    const line = String(lines[i] ?? "");
    const f = { protected: false, inFence: false, inMath: false, inComment: false, hidden: false, isFenceEdge: false, open: null };
    flags.push(f);
    const inside = open ? inContainers(line, open.scope) : null;
    if (open && inside.count < open.scope.length) open = null;
    if (open?.kind === "math") {
      f.inMath = f.protected = true;
      if (closesMathBlock(line)) { f.fenceClose = f.isFenceEdge = true; open = null; }
      f.open = open;
      continue;
    }
    const { scope, content, code } = open ? { scope: open.scope, content: inside.rest } : track(line);
    if (code) {
      if (code.fenceOpen) code.open.start = i;
      f.inFence = f.protected = true;
      f.isFenceEdge = code.fenceOpen || code.fenceClose;
      Object.assign(f, code);
      continue;
    }
    const offset = line.length - content.length;
    if (!open && isMathFenceLine(content)) {
      f.inMath = f.protected = f.isFenceEdge = true;
      if (opensMathBlock(content)) {
        f.fenceOpen = true;
        f.open = open = { kind: "math", start: i, scope };
      } else f.fenceClose = true;
      continue;
    }
    if (open || content.includes("<!--") || content.includes("%%")) {
      const first = indentOf(content);
      let at = 0;
      while (at < content.length || open) {
        if (!open) {
          if (content[at] === "`") { at = codeSpanEnd(content, at); continue; }
          const html = content.startsWith("<!--", at);
          if (!html && !content.startsWith("%%", at)) { at++; continue; }
          open = { kind: html ? "html" : "comment", start: i, scope };
        }
        const html = open.kind === "html", close = html ? "-->" : "%%";
        const end = content.indexOf(close, at + (open.start === i ? html ? 4 : 2 : 0));
        if (open.start < i || at === first) {
          f.protected = f.inComment = true;
          f.hidden = !html;
        }
        const to = end < 0 ? content.length : end + close.length;
        (f.comments ||= []).push([offset + at, offset + to]);
        if (end < 0) break;
        open = null;
        at = to;
      }
    }
    f.open = open;
  }
  return flags;
}
function unquoteFenceLine(line) {
  const raw = String(line || ""), prefix = QUOTE_PREFIX.exec(raw)[0];
  return { depth: (prefix.match(/>/g) || []).length, rest: raw.slice(prefix.length) };
}
function fenceOpener(line) {
  const { depth, rest } = unquoteFenceLine(line), m = FENCE_MARKER.exec(rest);
  return m && !(m[2][0] === "`" && m[3].includes("`")) ? { depth, indent: m[1].length, marker: m[2], info: m[3].trim() } : null;
}
function fenceCloses(open, line) {
  const { depth, rest } = unquoteFenceLine(line);
  return depth === open.depth && isFenceClose(rest, { char: open.marker[0], length: open.marker.length });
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
  OBSIDIAN_COMMENT_SCAN_MAX_CHARS, parseFenceOpen, isFenceClose, isMathFenceLine, opensMathBlock, closesMathBlock,
  codeSpanEnd, obsidianCommentMarks, startsObsidianComment, scanLineProtection, fenceTracker, unquoteFenceLine, fenceOpener, fenceCloses, fenceLeft, fencedBlocks,
};
