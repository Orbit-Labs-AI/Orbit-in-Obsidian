"use strict";
// Inbox excerpts that render as the note does (R7): whole blocks around a row's lines, found again by their content keys,
// and for an edit the words that changed, marked as highlights only where a mark cannot break the Markdown.
const { normalize, excerptLines, displayLines, widenLines } = require("../../orbit-collab-core/excerpt");
const { resolveTarget, keyText } = require("../../orbit-collab-core/reveal");
const { diffKeys } = require("../../orbit-collab-core/activity");
const { plainText } = require("../../orbit-collab-core/notifications");

const CJK = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}";
// Tokens: one CJK character, a word (letters and digits), a whitespace run, or one other character.
const TOKEN = new RegExp(`[${CJK}]|[^\\s${CJK}\\p{P}\\p{S}]+|\\s+|[\\s\\S]`, "gu");
// Blocks whose text a highlight could break: code, math, HTML, comments, front matter and indented code.
const RAW = new Set(["code", "math", "html", "comment", "frontmatter", "indented"]);
// Inline constructs a highlight must not touch: code spans, math, links and embeds, HTML tags, existing highlights,
// footnote references, bare URLs and block IDs.
const INLINE = [/(`+)[\s\S]*?\1/g, /\$\$[\s\S]*?\$\$/g, /(?<![\\$])\$(?!\s)(?:\\.|[^$\\\n])+?(?<!\s)\$(?!\d)/g, /!?\[\[[^\]]*\]\]/g, /!?\[[^\]]*\]\([^)]*\)/g,
  /<\/?[A-Za-z][^>]*>/g, /==[^=\n]+==/g, /\[\^[^\]]+\]/g, /https?:\/\/\S+/g, /\s\^[A-Za-z0-9-]+\s*$/gm];
// What a line starts with that is structure, not text: list markers and checkboxes, headings, quotes, callout titles.
const PREFIX = /^(?:\s*>\s?)*(?:\s*\[![^\]]*\][+-]?\s*)?\s*(?:(?:[-*+]|\d{1,9}[.)])\s+(?:\[.\]\s+)?|#{1,6}\s+)?/;
const MAX_TOKENS = 4000, MARK_SHARE = 0.7, REMOVED_CHARS = 120;

const tokenize = text => text.match(TOKEN) || [];
function spansOf(markdown) {
  const spans = [];
  for (const pattern of INLINE) for (const match of markdown.matchAll(pattern)) spans.push([match.index, match.index + match[0].length]);
  return spans;
}
const lineMap = text => { const starts = [0]; for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) starts.push(at + 1); return starts; };

// The lines of `oldText` that the new lines start..end came from: kept lines map one to one, replaced lines to their
// hunk's old lines, and a deletion next to the span counts as part of it. Null when every line is new.
function oldSpan(oldText, newText, start, end) {
  const a = oldText.split("\n").map(keyText), b = newText.split("\n").map(keyText), lines = [];
  let ai = 0, bi = 0;
  for (const h of [...diffKeys(a, b), { a0: a.length, a1: a.length, b0: b.length, b1: b.length }]) {
    // Kept lines between hunks pair up one to one.
    for (; bi < h.b0; bi++, ai++) if (bi >= start && bi <= end) lines.push(ai);
    const touches = h.b1 > h.b0 ? h.b0 <= end && h.b1 - 1 >= start : h.b0 >= start && h.b0 <= end + 1;
    if (touches) for (let old = h.a0; old < h.a1; old++) lines.push(old);
    ai = h.a1; bi = h.b1;
  }
  const valid = lines.filter(line => line >= 0 && line < a.length);
  return valid.length ? { start: Math.min(...valid), end: Math.max(...valid) } : null;
}

// Highlights the inserted runs of `next` (against `previous`) where that is safe, or says what was only removed.
// Returns { markdown, removed } where removed is plain text for a struck-through line, or "".
function markChanges(previous, next, types = []) {
  if (previous === next) return { markdown: next, removed: "" };
  const a = tokenize(previous), b = tokenize(next);
  if (a.length > MAX_TOKENS || b.length > MAX_TOKENS) return { markdown: next, removed: "" };
  const hunks = diffKeys(a, b), offsets = [0];
  for (const token of b) offsets.push(offsets.at(-1) + token.length);
  const inserted = hunks.filter(h => h.b1 > h.b0 && b.slice(h.b0, h.b1).join("").trim());
  if (!inserted.length) {
    const removed = hunks.map(h => a.slice(h.a0, h.a1).join("").trim()).filter(Boolean).join(" … ");
    return { markdown: next, removed: removed ? plainText(removed, REMOVED_CHARS) : "" };
  }
  const visible = next.replace(/\s+/g, "").length, added = inserted.reduce((sum, h) => sum + b.slice(h.b0, h.b1).join("").replace(/\s+/g, "").length, 0);
  if (RAW.size && types.some(type => RAW.has(type)) || !visible || added / visible > MARK_SHARE) return { markdown: next, removed: "" };
  const unsafe = spansOf(next), starts = lineMap(next), marks = [];
  for (const h of inserted) {
    let from = offsets[h.b0];
    const to = offsets[h.b1];
    // A run never crosses a line or a table cell, so it splits at line breaks and pipes.
    for (const piece of next.slice(from, to).split(/(\n|\|)/)) {
      const pieceFrom = from; from += piece.length;
      if (piece === "\n" || piece === "|" || !piece.trim()) continue;
      let left = pieceFrom, right = pieceFrom + piece.length;
      // Structure at a line start (a list marker, heading or quote) stays outside the mark.
      const lineStart = starts[starts.findLastIndex(start => start <= left)], prefix = PREFIX.exec(next.slice(lineStart))?.[0].length || 0;
      if (left < lineStart + prefix) left = lineStart + prefix;
      while (left < right && /\s/.test(next[left])) left++;
      while (right > left && /\s/.test(next[right - 1])) right--;
      if (right <= left) continue;
      const text = next.slice(left, right);
      if (/[=\\]/.test(text) || next[left - 1] === "=" || next[right] === "=" || !/[^\p{P}\p{S}]/u.test(text)) continue;
      if (unsafe.some(([start, end]) => start < right && left < end)) continue;
      marks.push([left, right]);
    }
  }
  let markdown = next;
  for (const [left, right] of marks.sort((x, y) => y[0] - x[0])) markdown = `${markdown.slice(0, left)}==${markdown.slice(left, right)}==${markdown.slice(right)}`;
  return { markdown, removed: "" };
}

// The excerpt of an edit: the block(s) at the row's lines as they are now, with what the sender changed since `oldText`
// (the page at the row's base commit, or null when Git cannot supply it).
function editExcerpt(newText, oldText, target) {
  const text = normalize(newText), found = resolveTarget(text, target);
  if (found.found === "top" && (target.lineKey || target.blockKey || target.line)) return null;
  const now = excerptLines(text, found.line, found.endLine);
  if (!now) return null;
  if (typeof oldText !== "string") return { markdown: now.markdown, removed: "" };
  const before = normalize(oldText), span = oldSpan(before, text, now.start, now.end);
  if (!span) return { markdown: now.markdown, removed: "" };
  const widened = widenLines(before, span.start, span.end) || span, lines = before.split("\n").slice(widened.start, widened.end + 1);
  const previous = displayLines(lines, widened.types || []);
  return markChanges(previous, now.markdown, [...now.types, ...(widened.types || [])]);
}
// The excerpt of a mention or other line: the whole block(s) there, found again by content.
function lineExcerpt(newText, target) {
  const text = normalize(newText), found = resolveTarget(text, target);
  if (found.found === "top") return null;
  if (found.found === "line" && (target?.lineKey || target?.blockKey || target?.strict)) return null;
  return excerptLines(text, found.line, found.endLine)?.markdown || null;
}
// A scanned block's own text (a mention candidate's source) as display Markdown.
function blockExcerpt(text) {
  const source = normalize(text).replace(/\n+$/, ""), lines = source.split("\n");
  return excerptLines(source, 0, lines.length - 1)?.markdown || null;
}

module.exports = { editExcerpt, lineExcerpt, blockExcerpt, markChanges, oldSpan, tokenize };
