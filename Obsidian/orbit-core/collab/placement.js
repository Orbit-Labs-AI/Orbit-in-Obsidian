"use strict";

const { t } = require("../runtime/i18n");
const { fenceOpener, fenceCloses, fenceLeft } = require("../markdown/fences");

const MAX_SCAN_LINE = 4096;
const refuse = (code, message) => Object.assign(new Error(message), { code });
const opensFrontMatter = lines => lines.length > 0 && lines[0].replace(/^\uFEFF/, "") === "---";
const closeFrontMatter = lines => lines.findIndex((l, i) => i > 0 && (l === "---" || l === "..."));

function splitQuoteIndent(line) {
  const s = String(line || "");
  let i = 0, depth = 0, quoteEnd = 0;
  while (i < s.length) {
    let ws = i, count = 0;
    while (ws < s.length && count < 3 && (s[ws] === " " || s[ws] === "\t")) { ws++; count++; }
    if (s[ws] !== ">") break;
    depth++; i = ws + 1;
    if (i < s.length && (s[i] === " " || s[i] === "\t")) i++;
    quoteEnd = i;
  }
  let indentEnd = quoteEnd;
  while (indentEnd < s.length && (s[indentEnd] === " " || s[indentEnd] === "\t")) indentEnd++;
  const rawQuote = s.slice(0, quoteEnd);
  return { depth, rawQuote, quote: depth > 0 ? `${Array(depth).fill(">").join(" ")} ` : "", indent: s.slice(quoteEnd, indentEnd), body: s.slice(indentEnd) };
}

function listMarkerWidth(body) {
  if (typeof body !== "string" || body.length < 2) return 0;
  if ((body[0] === "-" || body[0] === "*" || body[0] === "+") && (body[1] === " " || body[1] === "\t")) return 2;
  let i = 0;
  while (i < body.length && i < 9 && body[i] >= "0" && body[i] <= "9") i++;
  return i > 0 && i < body.length - 1 && (body[i] === "." || body[i] === ")") && (body[i + 1] === " " || body[i + 1] === "\t") ? i + 2 : 0;
}

function quoteBlankOf(prefix) {
  if (!prefix || !prefix.includes(">")) return "";
  let last = prefix.length;
  while (last > 0 && (prefix[last - 1] === " " || prefix[last - 1] === "\t")) last--;
  return prefix.slice(0, last);
}

function insideCallout(lines, index) {
  for (let i = index; i >= 0; i--) {
    const p = splitQuoteIndent(lines[i]);
    if (!p.depth) return false;
    if (/^\[![^\]]+\]/.test(p.body)) return true;
  }
  return false;
}

function marks(line) {
  const raw = String(line ?? "");
  if (!raw || raw.length > MAX_SCAN_LINE || !raw.includes("%%")) return 0;
  let count = 0;
  for (let at = 0; (at = raw.indexOf("%%", at)) >= 0; at += 2) count++;
  return count;
}

function layout(lines, { bodyOnly = false } = {}) {
  const blocked = lines.map(() => false);
  let index = 0, body = 0;
  if (!bodyOnly && opensFrontMatter(lines)) {
    const end = closeFrontMatter(lines);
    if (end > 0) { for (; index < end; index++) blocked[index] = true; index = body = end + 1; }
  }
  let fence = null, comment = false, hidden = false;
  for (; index < lines.length; index++) {
    const line = lines[index];
    if (fence && fenceLeft(fence, line)) fence = null;
    if (fence) { const closes = fenceCloses(fence, line); blocked[index] = !closes; if (closes) fence = null; }
    else if (comment) { if (line.includes("-->")) comment = false; else blocked[index] = true; }
    else if (hidden) { if (marks(line) % 2) hidden = false; else blocked[index] = true; }
    else {
      const opener = fenceOpener(line);
      if (opener) { fence = opener; blocked[index] = true; }
      else if (line.includes("<!--") && line.lastIndexOf("<!--") > line.lastIndexOf("-->")) { comment = true; blocked[index] = true; }
      else if (marks(line) % 2) { hidden = true; blocked[index] = true; }
    }
  }
  return { blocked, body };
}

const blockedAtLines = lines => (opensFrontMatter(lines) && closeFrontMatter(lines) < 0) || layout(lines).blocked[lines.length - 1] === true;
const blockedAt = before => blockedAtLines(String(before ?? "").split(/\r?\n/));

function blockedAtLine(editor, line, cursor = null) {
  const target = Math.max(0, Number(line) || 0);
  if (typeof editor?.getLine === "function") {
    const lines = [];
    for (let i = 0; i < target; i++) lines.push(editor.getLine(i));
    const text = String(editor.getLine(target) ?? "");
    lines.push(typeof cursor === "number" ? text.slice(0, Math.max(0, cursor)) : cursor == null ? text : String(cursor));
    return blockedAtLines(lines);
  }
  if (typeof editor?.getRange === "function") {
    return blockedAt(typeof cursor === "number"
      ? editor.getRange({ line: 0, ch: 0 }, { line: target, ch: Math.max(0, cursor) })
      : editor.getRange({ line: 0, ch: 0 }, { line: target, ch: 0 }) + (cursor || ""));
  }
  return false;
}

function headingOf(line) {
  const raw = String(line ?? "");
  if (!raw || raw.length > MAX_SCAN_LINE) return null;
  let i = 0; while (i < 3 && raw[i] === " ") i++;
  if (raw[i] !== "#") return null;
  let level = 0; while (level <= 6 && raw[i + level] === "#") level++;
  if (!level || level > 6 || (raw[i + level] !== " " && raw[i + level] !== "\t")) return null;
  let text = raw.slice(i + level + 1).trim(), end = text.length;
  while (end > 0 && text[end - 1] === "#") end--;
  if (end < text.length && end > 0 && (text[end - 1] === " " || text[end - 1] === "\t")) text = text.slice(0, end).trimEnd();
  return { level, text };
}

function unique(indices, exact, partial, what) {
  const e = indices.filter(exact), list = e.length ? e : indices.filter(partial);
  if (!list.length) throw refuse("not-found", `No ${what} matches in this page.`);
  if (list.length > 1) throw refuse("ambiguous", `${list.length} ${what}s match (lines ${list.slice(0, 5).map(i => i + 1).join(", ")}). Use a longer text or a line number.`);
  return list[0];
}

function anchorIndex(lines, insert, { blocked, body }) {
  const free = lines.map((_, i) => i).filter(i => i >= body && !blocked[i]), open = new Set(free);
  const modes = ["line", "after", "heading"].filter(k => insert[k] !== undefined);
  if (modes.length > 1) throw refuse("invalid", "Give at most one of insert.line, insert.after and insert.heading.");
  const endOf = next => {
    let end = next - 1;
    while (end >= body && !lines[end].trim()) end--;
    if (blocked[end]) {
      let start = end;
      while (start > body && blocked[start - 1]) start--;
      throw refuse("invalid", t("Close the block or comment that starts on line {line} before placing the vote; the note is unchanged.", { line: start + 1 }));
    }
    return end;
  };
  if (!modes.length) return endOf(lines.length);
  if (modes[0] === "line") {
    const line = insert.line;
    if (!Number.isSafeInteger(line) || line < 0 || line > lines.length) throw refuse("invalid", `insert.line must be a whole number from 0 to ${lines.length}.`);
    if (line === 0) return body - 1;
    if (line - 1 < body - 1) throw refuse("invalid", "insert.line points into the front matter.");
    if (blocked[line - 1]) throw refuse("invalid", "insert.line points into a code block or a comment.");
    return line - 1;
  }
  if (modes[0] === "after") {
    const needle = typeof insert.after === "string" ? insert.after.trim() : "";
    if (!needle) throw refuse("invalid", "insert.after needs the text of a line.");
    const index = unique(free, i => lines[i].trim() === needle, i => lines[i].includes(needle), "line");
    if (headingOf(lines[index])) return index;
    let end = index;
    while (end + 1 < lines.length && lines[end + 1].trim() && !headingOf(lines[end + 1]) && !fenceOpener(lines[end + 1]) && !blocked[end + 1]) end++;
    return end;
  }
  const needle = typeof insert.heading === "string" ? insert.heading.trim().replace(/^#{1,6}[ \t]+/, "") : "";
  if (!needle) throw refuse("invalid", "insert.heading needs the text of a heading.");
  const index = unique(free.filter(i => headingOf(lines[i])), i => headingOf(lines[i]).text === needle, i => headingOf(lines[i]).text.toLocaleLowerCase().includes(needle.toLocaleLowerCase()), "heading");
  const level = headingOf(lines[index]).level;
  let next = index + 1;
  while (next < lines.length && !(open.has(next) && headingOf(lines[next]) && headingOf(lines[next]).level <= level)) next++;
  return endOf(next);
}

function placementPrefix(lines, index, insert = {}) {
  if (index < 0 || index >= lines.length) return "";
  const curr = splitQuoteIndent(lines[index]), next = index + 1 < lines.length ? splitQuoteIndent(lines[index + 1]) : null;
  const explicit = insert.line !== undefined || insert.after !== undefined;
  const indentPart = () => {
    if (explicit) {
      const mw = listMarkerWidth(curr.body);
      if (mw > 0) return `${curr.indent}${" ".repeat(mw)}`;
      if (curr.indent.length > 0 && (!next || next.indent.length > 0 || curr.indent.length < 4)) return curr.indent;
    } else if (curr.depth === 0 && curr.indent.length > 0 && next && next.indent.length > 0) return curr.indent;
    return "";
  };
  if (curr.depth > 0 && ((next && next.depth > 0) || /^\[![^\]]+\]/.test(curr.body) || insideCallout(lines, index) || explicit)) {
    const td = next && next.depth > 0 ? Math.min(curr.depth, next.depth) : curr.depth;
    const qp = td === curr.depth ? curr.quote : `${Array(td).fill(">").join(" ")} `;
    return `${qp}${indentPart()}`;
  }
  return indentPart();
}

function placeBlock(raw, insert = {}, { block, mention = "" } = {}) {
  const source = String(raw ?? ""), eol = source.includes("\r\n") ? "\r\n" : "\n", trailing = /\r?\n$/.test(source);
  const lines = source ? source.split(/\r?\n/) : [];
  if (trailing) lines.pop();
  if (opensFrontMatter(lines) && closeFrontMatter(lines) < 0) throw refuse("invalid", t("Close the front matter before placing the vote; the note is unchanged."));
  const index = anchorIndex(lines, insert || {}, layout(lines)), prefix = placementPrefix(lines, index, insert || {});
  const quoteBlank = quoteBlankOf(prefix), pre = t => (prefix ? `${prefix}${t}` : t);
  const insertion = [...(mention ? [pre(mention)] : []), ...String(block).split("\n").map(pre)];
  const hasContent = l => Boolean(`${splitQuoteIndent(l).indent}${splitQuoteIndent(l).body}`.trim());
  const before = index >= 0 && hasContent(lines[index]) ? [quoteBlank] : [];
  const after = index + 1 < lines.length && hasContent(lines[index + 1]) ? [quoteBlank] : [];
  const next = [...lines.slice(0, index + 1), ...before, ...insertion, ...after, ...lines.slice(index + 1)];
  return { text: next.join(eol) + (trailing || !source ? eol : ""), line: index + 1 + before.length + (mention ? 1 : 0) + 1 };
}

module.exports = { placeBlock, layout, blockedAt, blockedAtLine, headingOf };
