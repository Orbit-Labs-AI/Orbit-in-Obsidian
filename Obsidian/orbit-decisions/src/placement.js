"use strict";
// Where an agent's vote goes in a page (decision.create with insert): after line N (1-based; 0 is the top of the body,
// after the front matter), after the paragraph or list that holds the one line matching `after`, at the end of the one
// section whose heading matches `heading`, or at the end of the page. A mention line, when given, sits directly above
// the block, and blank lines keep it apart from the text around it. Matches inside front matter, code fences (also
// indented ones, as in a list item, quoted ones and ~~~ fences), HTML comments and Obsidian %% comments never count; no match or several matches are
// refused. blockedAt applies the same rule to a cursor (the slash menu, Turn into a vote and the commands). Pure: text
// in, text and the fence's line out.

const { fenceOpener, fenceCloses, fenceLeft } = require("./fences");

const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
// Front matter opens on the first line, also after a byte order mark.
const opensFrontMatter = lines => lines.length > 0 && lines[0].replace(/^\uFEFF/, "") === "---";
// Obsidian comments: an odd number of %% on a line opens or closes a comment block (an even number stays inline).
const marks = line => (line.match(/%%/g) || []).length;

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
    const opener = fence ? null : fenceOpener(line);
    if (fence) {
      const closes = fenceCloses(fence, line);
      blocked[index] = !closes;
      if (closes) fence = null;
    } else if (comment) {
      if (line.includes("-->")) comment = false; else blocked[index] = true;
    } else if (hidden) {
      if (marks(line) % 2) hidden = false; else blocked[index] = true;
    } else if (opener) { fence = opener; blocked[index] = true; }
    else if (line.lastIndexOf("<!--") > line.lastIndexOf("-->")) { comment = true; blocked[index] = true; }
    else if (marks(line) % 2) { hidden = true; blocked[index] = true; }
  }
  return { blocked, body };
}

// Whether a block put in at the end of `before` (the note's text up to the cursor's line, that line included) would land
// inside front matter (also one still open), a code fence or a comment.
function blockedAt(before) {
  const lines = String(before ?? "").split(/\r?\n/);
  if (opensFrontMatter(lines) && lines.indexOf("---", 1) < 0) return true;
  return layout(lines).blocked[lines.length - 1] === true;
}

const headingOf = line => { const match = HEADING.exec(line); return match ? { level: match[1].length, text: match[2].trim() } : null; };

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

// raw: the page text; insert: {line?|after?|heading?}; block: the fenced reference; mention: "" or a line of mentions.
// Returns { text, line } with the 1-based line of the fence opener.
function placeBlock(raw, insert = {}, { block, mention = "" } = {}) {
  const source = String(raw ?? ""), eol = source.includes("\r\n") ? "\r\n" : "\n", trailing = /\r?\n$/.test(source);
  const lines = source ? source.split(/\r?\n/) : [];
  if (trailing) lines.pop();
  const index = anchorIndex(lines, insert || {}, layout(lines));
  const insertion = [...(mention ? [mention] : []), ...String(block).split("\n")];
  const before = index >= 0 && lines[index].trim() ? [""] : [], after = index + 1 < lines.length && lines[index + 1].trim() ? [""] : [];
  const next = [...lines.slice(0, index + 1), ...before, ...insertion, ...after, ...lines.slice(index + 1)];
  return { text: next.join(eol) + (trailing || !source ? eol : ""), line: index + 1 + before.length + (mention ? 1 : 0) + 1 };
}

module.exports = { placeBlock, layout, blockedAt };
