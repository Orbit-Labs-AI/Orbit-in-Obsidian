"use strict";

/**
 * Pure reference-block placement, insertion, and removal helpers for `orbit-decision` fences (`V2-ARCH-02`, `S4-13`).
 */

const { fenceOpener, fenceCloses, fenceLeft } = require("../markdown/fences");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DECISION_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_SCAN_LINE = 4096;

const isDecisionFence = (info) => String(info || "").split(/\s+/)[0] === "orbit-decision";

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

function insertionContext(lines, clamped) {
  const at = clamped - 1;
  const prev = at >= 0 ? splitQuoteIndent(lines[at]) : null;
  const next = clamped < lines.length ? splitQuoteIndent(lines[clamped]) : null;
  if (prev && prev.depth > 0) {
    const keepQuote = (next && next.depth > 0) || insideCallout(lines, at) || prev.body.trim().length > 0;
    if (keepQuote) {
      const targetDepth = next && next.depth > 0 ? Math.min(prev.depth, next.depth) : prev.depth;
      const quote = targetDepth === prev.depth ? prev.quote : `${Array(targetDepth).fill(">").join(" ")} `;
      const mw = listMarkerWidth(prev.body);
      const listIndent = mw > 0 ? `${prev.indent}${" ".repeat(mw)}` : (prev.indent.length > 0 && (!next || next.indent.length > 0 || prev.indent.length < 4) ? prev.indent : "");
      return `${quote}${listIndent}`;
    }
  }
  if (prev) {
    const mw = listMarkerWidth(prev.body);
    if (mw > 0) return `${prev.indent}${" ".repeat(mw)}`;
    if (prev.indent.length > 0 && ((next && next.indent.length > 0) || prev.indent.length < 4)) return prev.indent;
  }
  if (next && next.depth > 0 && clamped === 0) return next.quote;
  return "";
}

function blockText(id, eol = "\n", prefix = "") {
  if (!UUID_RE.test(id)) throw new Error("Invalid decision ID.");
  return [`${prefix}\`\`\`orbit-decision`, `${prefix}{ "id": "${id}" }`, `${prefix}\`\`\``].join(eol);
}

function openFenceBefore(lines, clamped) {
  let open = null;
  for (let i = 0; i < clamped; i++) {
    const line = lines[i];
    if (open) {
      if (fenceLeft(open, line)) open = null;
      else if (fenceCloses(open, line)) { open = null; continue; }
      else continue;
    }
    open = fenceOpener(line);
  }
  return open;
}

function insertBlock(raw, id, line) {
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);
  const clamped = Math.max(0, Math.min(lines.length, Number.isInteger(line) ? line : lines.length));
  const at = clamped - 1;
  const open = openFenceBefore(lines, clamped);
  if (open) throw new Error(`Cannot place a decision block inside an open ${open.marker[0] === "`" ? "code" : "tilde"} fence.`);
  const prefix = insertionContext(lines, clamped);
  const sep = quoteBlankOf(prefix);
  const hasBody = text => Boolean(splitQuoteIndent(text).body.trim());
  let before = clamped > 0 && hasBody(lines[at]);
  let after = clamped < lines.length && hasBody(lines[clamped]);
  if (!before && lines[at]?.startsWith("---") && lines.slice(0, at + 1).some((entry, idx) => idx < at && entry.startsWith("---"))) before = true;
  if (!after && /^#{1,6}\s/.test(splitQuoteIndent(lines[clamped] || "").body)) after = true;
  const insertion = [
    ...(before ? [sep] : []),
    ...blockText(id, eol, prefix).split(eol),
    ...(after ? [sep] : []),
  ];
  const trailing = raw.endsWith(eol);
  lines.splice(clamped, 0, ...insertion);
  const next = lines.join(eol);
  return trailing || next.endsWith(eol) ? next : `${next}${eol}`;
}

function removeBlock(raw, id) {
  if (!DECISION_UUID.test(String(id || ""))) return raw;
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);
  const wanted = String(id).toLowerCase();
  let fence = null;
  let match = null;
  let body = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!fence) {
      const open = fenceOpener(line);
      if (open) {
        fence = { ...open, start: i };
        body = [];
      }
      continue;
    }
    if (fenceLeft(fence, line)) {
      fence = null;
      i--;
      continue;
    }
    if (fenceCloses(fence, line)) {
      if (isDecisionFence(fence.info)) {
        try {
          if (String(JSON.parse(body.join("\n").trim())?.id || "").toLowerCase() === wanted) {
            match = { start: fence.start, end: i };
            break;
          }
        } catch { /* Not a reference block. */ }
      }
      fence = null;
      continue;
    }
    body.push(splitQuoteIndent(line).body ? line.replace(/^(?:[ \t]{0,3}>[ \t]?)+/, "").slice(Math.min(splitQuoteIndent(line).indent.length, fence.indent)) : "");
  }
  if (!match) return raw;
  let from = match.start;
  let count = match.end - match.start + 1;
  const lastContentIdx = raw.endsWith(eol) ? lines.length - 1 : lines.length;
  const isBlankOrQuoteBlank = idx => idx >= 0 && idx < lastContentIdx && !splitQuoteIndent(lines[idx]).body.trim();
  if (isBlankOrQuoteBlank(from + count)) count++;
  else if (isBlankOrQuoteBlank(from - 1)) {
    from--;
    count++;
  }
  lines.splice(from, count);
  return lines.join(eol);
}

// Front matter opens on the first line, also after a byte order mark.
const opensFrontMatter = lines => lines.length > 0 && lines[0].replace(/^\uFEFF/, "") === "---";

// Obsidian comments: an odd number of %% on a line opens or closes a comment block (an even number stays inline).
function marks(line) {
  const raw = String(line ?? "");
  if (!raw || raw.length > MAX_SCAN_LINE || !raw.includes("%%")) return 0;
  let count = 0, at = 0;
  while ((at = raw.indexOf("%%", at)) >= 0) { count++; at += 2; }
  return count;
}

function refuse(code, message) { return Object.assign(new Error(message), { code }); }

// For each line, whether a block placed after it would land inside front matter, a code fence (fences.js) or a comment
// (HTML or Obsidian %%); and the index of the first body line.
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
    // A fence inside a quote or callout ends with it.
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

// Whether a block put in at the end of `before` (the note's text up to the cursor's line, that line included) would land
// inside front matter (also one still open), a code fence or a comment.
function blockedAt(before) {
  return blockedAtLines(String(before ?? "").split(/\r?\n/));
}

// Line-indexed lookup against an Obsidian Editor without joining lines `0..line` into a giant string on every check.
function blockedAtLine(editor, line, currentLineBefore = null) {
  if (typeof editor?.getLine === "function") {
    const target = Math.max(0, Number(line) || 0);
    const lines = [];
    for (let i = 0; i < target; i++) lines.push(editor.getLine(i));
    lines.push(currentLineBefore !== null ? String(currentLineBefore) : String(editor.getLine(target) ?? ""));
    return blockedAtLines(lines);
  }
  if (typeof editor?.getRange === "function") {
    return blockedAt(editor.getRange({ line: 0, ch: 0 }, { line, ch: 0 }) + (currentLineBefore || ""));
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

// One line among the candidates: an exact (trimmed) match wins over a partial one; none or several are refused.
function unique(indices, exact, partial, what) {
  const exactly = indices.filter(exact), loosely = exactly.length ? exactly : indices.filter(partial);
  if (!loosely.length) throw refuse("not-found", `No ${what} matches in this page.`);
  if (loosely.length > 1) throw refuse("ambiguous", `${loosely.length} ${what}s match (lines ${loosely.slice(0, 5).map(index => index + 1).join(", ")}). Use a longer text or a line number.`);
  return loosely[0];
}

// The index after which the block goes; -1 places it before the first line.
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
    // The end of the paragraph or list that holds the line, so the block never splits it.
    let end = index;
    while (end + 1 < lines.length && lines[end + 1].trim() && !headingOf(lines[end + 1]) && !fenceOpener(lines[end + 1]) && !blocked[end + 1]) end++;
    return end;
  }
  const needle = typeof insert.heading === "string" ? insert.heading.trim().replace(/^#{1,6}[ \t]+/, "") : "";
  if (!needle) throw refuse("invalid", "insert.heading needs the text of a heading.");
  const headings = free.filter(index => headingOf(lines[index]));
  const index = unique(headings, i => headingOf(lines[i]).text === needle, i => headingOf(lines[i]).text.toLocaleLowerCase().includes(needle.toLocaleLowerCase()), "heading");
  // The section ends before the next heading of the same or a higher level; trailing blank lines stay after the block.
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
  // Preserve parent list continuation indent when placing inside a list item or indented continuation line.
  if (explicitTarget) {
    const mw = listMarkerWidth(curr.body);
    if (mw > 0) return `${curr.indent}${" ".repeat(mw)}`;
    if (curr.indent.length > 0 && (!next || next.indent.length > 0 || curr.indent.length < 4)) return curr.indent;
  } else if (curr.indent.length > 0 && next && next.indent.length > 0) {
    return curr.indent;
  }
  return "";
}

// raw: the page text; insert: {line?|after?|heading?}; block: the fenced reference; mention: "" or a line of mentions.
// Returns { text, line } with the 1-based line of the fence opener.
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
  blockText,
  insertBlock,
  removeBlock,
  fenceLeft,
  fenceOpener,
  fenceCloses,
  isDecisionFence,
  placeBlock,
  layout,
  blockedAt,
  blockedAtLine,
  headingOf,
};
