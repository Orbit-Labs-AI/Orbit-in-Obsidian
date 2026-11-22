"use strict";

const { fenceOpener, fenceCloses, fenceLeft } = require("../markdown/fences");

const MAX_SCAN_LINE = 4096;

function splitQuoteIndent(line) {
  const s = String(line || "");
  let i = 0, depth = 0, quoteEnd = 0;
  while (i < s.length) {
    let ws = i;
    let count = 0;
    while (ws < s.length && count < 3 && (s[ws] === " " || s[ws] === "\t")) { ws++; count++; }
    if (s[ws] !== ">") break;
    depth++;
    i = ws + 1;
    if (i < s.length && (s[i] === " " || s[i] === "\t")) i++;
    quoteEnd = i;
  }
  const indentStart = quoteEnd;
  let indentEnd = quoteEnd;
  while (indentEnd < s.length && (s[indentEnd] === " " || s[indentEnd] === "\t")) indentEnd++;
  const rawQuote = s.slice(0, quoteEnd);
  const indent = s.slice(indentStart, indentEnd);
  const body = s.slice(indentEnd);
  let normalizedQuote = "";
  if (depth > 0) {
    const segs = [];
    for (let k = 0; k < rawQuote.length; k++) {
      if (rawQuote[k] === ">") segs.push(">");
    }
    normalizedQuote = `${segs.join(" ")} `;
  }
  return { depth, rawQuote, quote: normalizedQuote, indent, body };
}

function unquote(line) {
  const { depth, rawQuote, indent, body } = splitQuoteIndent(line);
  return { depth, quote: rawQuote, rest: `${indent}${body}` };
}

function listMarkerWidth(body) {
  if (typeof body !== "string" || body.length < 2) return 0;
  const first = body[0];
  if ((first === "-" || first === "*" || first === "+") && (body[1] === " " || body[1] === "\t")) return 2;
  let i = 0;
  while (i < body.length && i < 9 && body[i] >= "0" && body[i] <= "9") i++;
  if (i > 0 && i < body.length - 1 && (body[i] === "." || body[i] === ")") && (body[i + 1] === " " || body[i + 1] === "\t")) return i + 2;
  return 0;
}

function quoteBlankOf(prefix) {
  if (!prefix || !prefix.includes(">")) return "";
  let last = prefix.length;
  while (last > 0 && (prefix[last - 1] === " " || prefix[last - 1] === "\t")) last--;
  return prefix.slice(0, last);
}

function isCalloutHeader(line) {
  const parsed = splitQuoteIndent(line);
  return parsed.depth > 0 && /^\[![^\]]+\]/.test(parsed.body);
}

function insideCallout(lines, index) {
  if (index < 0) return false;
  for (let i = index; i >= 0; i--) {
    const parsed = splitQuoteIndent(lines[i]);
    if (!parsed.depth) return false;
    if (/^\[![^\]]+\]/.test(parsed.body)) return true;
  }
  return false;
}

const opensFrontMatter = lines => lines.length > 0 && lines[0].replace(/^\uFEFF/, "") === "---";

function marks(line) {
  const raw = String(line ?? "");
  if (!raw || raw.length > MAX_SCAN_LINE || !raw.includes("%%")) return 0;
  let count = 0, at = 0;
  while ((at = raw.indexOf("%%", at)) >= 0) { count++; at += 2; }
  return count;
}

function refuse(code, message) { return Object.assign(new Error(message), { code }); }

function layout(lines) {
  const blocked = lines.map(() => false);
  let index = 0, body = 0;
  if (opensFrontMatter(lines)) {
    const end = lines.indexOf("---", 1);
    if (end > 0) { for (; index < end; index++) blocked[index] = true; index = body = end + 1; }
  }
  let fence = null, comment = false, hidden = false;
  for (; index < lines.length; index++) {
    const line = lines[index];
    if (fence && fenceLeft(fence, line)) fence = null;
    if (fence) {
      const closes = fenceCloses(fence, line);
      blocked[index] = !closes;
      if (closes) fence = null;
    } else if (comment) {
      if (line.includes("-->")) comment = false; else blocked[index] = true;
    } else if (hidden) {
      if (marks(line) % 2) hidden = false; else blocked[index] = true;
    } else {
      const opener = fenceOpener(line);
      if (opener) { fence = opener; blocked[index] = true; }
      else if (line.includes("<!--") && line.lastIndexOf("<!--") > line.lastIndexOf("-->")) { comment = true; blocked[index] = true; }
      else if (marks(line) % 2) { hidden = true; blocked[index] = true; }
    }
  }
  return { blocked, body };
}

function blockedAtLines(lines) {
  if (opensFrontMatter(lines) && lines.indexOf("---", 1) < 0) return true;
  return layout(lines).blocked[lines.length - 1] === true;
}

function blockedAt(before) {
  return blockedAtLines(String(before ?? "").split(/\r?\n/));
}

function cursorLineBefore(lineText, cursor) {
  if (typeof cursor === "number") return lineText.slice(0, Math.max(0, cursor));
  return cursor === null || cursor === undefined ? lineText : String(cursor);
}

function blockedAtLine(editor, line, cursor = null) {
  const target = Math.max(0, Number(line) || 0);
  if (typeof editor?.getLine === "function") {
    const lines = [];
    for (let i = 0; i < target; i++) lines.push(editor.getLine(i));
    lines.push(cursorLineBefore(String(editor.getLine(target) ?? ""), cursor));
    return blockedAtLines(lines);
  }
  if (typeof editor?.getRange === "function") {
    if (typeof cursor === "number") return blockedAt(editor.getRange({ line: 0, ch: 0 }, { line: target, ch: Math.max(0, cursor) }));
    return blockedAt(editor.getRange({ line: 0, ch: 0 }, { line: target, ch: 0 }) + (cursor || ""));
  }
  return false;
}

function headingOf(line) {
  const raw = String(line ?? "");
  if (!raw || raw.length > MAX_SCAN_LINE) return null;
  let i = 0;
  while (i < 3 && i < raw.length && raw[i] === " ") i++;
  if (raw[i] !== "#") return null;
  let level = 0;
  while (level <= 6 && i + level < raw.length && raw[i + level] === "#") level++;
  if (!level || level > 6) return null;
  const after = raw[i + level];
  if (after !== " " && after !== "\t") return null;
  let text = raw.slice(i + level + 1).trim();
  let end = text.length;
  while (end > 0 && text[end - 1] === "#") end--;
  if (end < text.length && end > 0 && (text[end - 1] === " " || text[end - 1] === "\t")) text = text.slice(0, end).trimEnd();
  return { level, text };
}

function unique(indices, exact, partial, what) {
  const exactly = indices.filter(exact), loosely = exactly.length ? exactly : indices.filter(partial);
  if (!loosely.length) throw refuse("not-found", `No ${what} matches in this page.`);
  if (loosely.length > 1) throw refuse("ambiguous", `${loosely.length} ${what}s match (lines ${loosely.slice(0, 5).map(index => index + 1).join(", ")}). Use a longer text or a line number.`);
  return loosely[0];
}

function anchorIndex(lines, insert, { blocked, body }) {
  const free = lines.map((_, index) => index).filter(index => index >= body && !blocked[index]), open = new Set(free);
  const lastText = () => { let end = lines.length - 1; while (end >= body && !lines[end].trim()) end--; return Math.max(end, body - 1); };
  const modes = ["line", "after", "heading"].filter(key => insert[key] !== undefined);
  if (modes.length > 1) throw refuse("invalid", "Give at most one of insert.line, insert.after and insert.heading.");
  if (!modes.length) return lastText();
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
  const headings = free.filter(index => headingOf(lines[index]));
  const index = unique(headings, i => headingOf(lines[i]).text === needle, i => headingOf(lines[i]).text.toLocaleLowerCase().includes(needle.toLocaleLowerCase()), "heading");
  const level = headingOf(lines[index]).level;
  let next = index + 1;
  while (next < lines.length && !(open.has(next) && headingOf(lines[next]) && headingOf(lines[next]).level <= level)) next++;
  let end = next - 1;
  while (end > index && !lines[end].trim()) end--;
  return end;
}

function placementPrefix(lines, index, insert = {}) {
  if (index < 0 || index >= lines.length) return "";
  const curr = splitQuoteIndent(lines[index]);
  const hasNext = index + 1 < lines.length;
  const next = hasNext ? splitQuoteIndent(lines[index + 1]) : null;
  const explicitTarget = insert.line !== undefined || insert.after !== undefined;
  if (curr.depth > 0) {
    const keepQuote = (next && next.depth > 0) || isCalloutHeader(lines[index]) || insideCallout(lines, index) || explicitTarget;
    if (keepQuote) {
      const targetDepth = next && next.depth > 0 ? Math.min(curr.depth, next.depth) : curr.depth;
      const quotePrefix = targetDepth === curr.depth ? curr.quote : `${Array(targetDepth).fill(">").join(" ")} `;
      if (explicitTarget) {
        const mw = listMarkerWidth(curr.body);
        if (mw > 0) return `${quotePrefix}${curr.indent}${" ".repeat(mw)}`;
        if (curr.indent.length > 0 && (!next || next.indent.length > 0 || curr.indent.length < 4)) return `${quotePrefix}${curr.indent}`;
      }
      return quotePrefix;
    }
  }
  if (explicitTarget) {
    const mw = listMarkerWidth(curr.body);
    if (mw > 0) return `${curr.indent}${" ".repeat(mw)}`;
    if (curr.indent.length > 0 && (!next || next.indent.length > 0 || curr.indent.length < 4)) return curr.indent;
  } else if (curr.indent.length > 0 && next && next.indent.length > 0) {
    return curr.indent;
  }
  return "";
}

function placeBlock(raw, insert = {}, { block, mention = "" } = {}) {
  const source = String(raw ?? ""), eol = source.includes("\r\n") ? "\r\n" : "\n", trailing = /\r?\n$/.test(source);
  const lines = source ? source.split(/\r?\n/) : [];
  if (trailing) lines.pop();
  const index = anchorIndex(lines, insert || {}, layout(lines));
  const prefix = placementPrefix(lines, index, insert || {});
  const quoteBlank = quoteBlankOf(prefix);
  const prefixLine = text => prefix ? `${prefix}${text}` : text;
  const insertion = [...(mention ? [prefixLine(mention)] : []), ...String(block).split("\n").map(prefixLine)];
  const isContent = line => Boolean(unquote(line).rest.trim());
  const before = index >= 0 && isContent(lines[index]) ? [quoteBlank] : [];
  const after = index + 1 < lines.length && isContent(lines[index + 1]) ? [quoteBlank] : [];
  const next = [...lines.slice(0, index + 1), ...before, ...insertion, ...after, ...lines.slice(index + 1)];
  return { text: next.join(eol) + (trailing || !source ? eol : ""), line: index + 1 + before.length + (mention ? 1 : 0) + 1 };
}

module.exports = {
  placeBlock,
  layout,
  blockedAt,
  blockedAtLine,
  headingOf,
};
