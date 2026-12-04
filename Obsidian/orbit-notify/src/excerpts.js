"use strict";
const { normalize, lineStarts, excerptLines, displayLines, widenLines } = require("../../orbit-collab-core/excerpt");
const { resolveTarget, keyText } = require("../../orbit-collab-core/reveal");
const { diffKeys } = require("../../orbit-collab-core/activity");
const { plainText } = require("../../orbit-collab-core/notifications");

const CJK = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}";
const TOKEN = new RegExp(`[${CJK}]|[^\\s${CJK}\\p{P}\\p{S}]+|\\s+|[\\s\\S]`, "gu");
const RAW = new Set(["code", "math", "html", "comment", "frontmatter", "indented"]);
const INLINE = [
  /(`+)[\s\S]*?\1/g, /\$\$[\s\S]*?\$\$/g, /(?<![\\$])\$(?!\s)(?:\\.|[^$\\\n])+?(?<!\s)\$(?!\d)/g,
  /!?\[\[[^\]]*\]\]/g, /!?\[[^\]]*\]\([^)]*\)/g, /<\/?[A-Za-z][^>]*>/g, /==[^=\n]+==/g,
  /\[\^[^\]]+\]/g, /https?:\/\/\S+/g, /\s\^[A-Za-z0-9-]+\s*$/gm,
];
const PREFIX = /^(?:\s*>\s?)*(?:\s*\[![^\]]*\][+-]?\s*)?\s*(?:(?:[-*+]|\d{1,9}[.)])\s+(?:\[.\]\s+)?|#{1,6}\s+)?/;

function oldSpan(oldText, newText, start, end) {
  const a = oldText.split("\n").map(keyText), b = newText.split("\n").map(keyText), lines = [];
  let ai = 0, bi = 0;
  for (const h of [...diffKeys(a, b), { a0: a.length, a1: a.length, b0: b.length, b1: b.length }]) {
    for (; bi < h.b0; bi++, ai++) if (bi >= start && bi <= end) lines.push(ai);
    if (h.b1 > h.b0 ? h.b0 <= end && h.b1 - 1 >= start : h.b0 >= start && h.b0 <= end + 1) {
      for (let i = h.a0; i < h.a1; i++) lines.push(i);
    }
    ai = h.a1; bi = h.b1;
  }
  const ok = lines.filter(l => l >= 0 && l < a.length);
  return ok.length ? { start: Math.min(...ok), end: Math.max(...ok) } : null;
}

function markChanges(prev, next, types = []) {
  if (prev === next) return { markdown: next, removed: "" };
  const a = prev.match(TOKEN) || [], b = next.match(TOKEN) || [];
  if (a.length > 4000 || b.length > 4000) return { markdown: next, removed: "" };
  const hunks = diffKeys(a, b), offsets = [0];
  for (const tok of b) offsets.push(offsets.at(-1) + tok.length);
  const ins = hunks.filter(h => h.b1 > h.b0 && b.slice(h.b0, h.b1).join("").trim());
  if (!ins.length) {
    const rem = hunks.map(h => a.slice(h.a0, h.a1).join("").trim()).filter(Boolean).join(" … ");
    return { markdown: next, removed: rem ? plainText(rem, 120) : "" };
  }
  const vis = next.replace(/\s+/g, "").length;
  const added = ins.reduce((s, h) => s + b.slice(h.b0, h.b1).join("").replace(/\s+/g, "").length, 0);
  if (types.some(t => RAW.has(t)) || !vis || added / vis > 0.7) return { markdown: next, removed: "" };
  const unsafe = INLINE.flatMap(re => [...next.matchAll(re)].map(m => [m.index, m.index + m[0].length]));
  const starts = lineStarts(next), marks = [];
  for (const h of ins) {
    let from = offsets[h.b0];
    for (const piece of next.slice(from, offsets[h.b1]).split(/(\n|\|)/)) {
      const pFrom = from; from += piece.length;
      if (piece === "\n" || piece === "|" || !piece.trim()) continue;
      const lineStart = starts[starts.findLastIndex(s => s <= pFrom)];
      let left = Math.max(pFrom, lineStart + (PREFIX.exec(next.slice(lineStart))?.[0].length || 0));
      let right = pFrom + piece.length;
      while (left < right && /\s/.test(next[left])) left++;
      while (right > left && /\s/.test(next[right - 1])) right--;
      const text = next.slice(left, right);
      if (right <= left || /[=\\]/.test(text) || next[left - 1] === "=" || next[right] === "=" || !/[^\p{P}\p{S}]/u.test(text)) continue;
      if (!unsafe.some(([s, e]) => s < right && left < e)) marks.push([left, right]);
    }
  }
  let md = next;
  for (const [l, r] of marks.sort((x, y) => y[0] - x[0])) md = `${md.slice(0, l)}==${md.slice(l, r)}==${md.slice(r)}`;
  return { markdown: md, removed: "" };
}

function editExcerpt(newText, oldText, target) {
  const text = normalize(newText), found = resolveTarget(text, target);
  if (found.found === "top" && (target.lineKey || target.blockKey || target.line)) return null;
  const now = excerptLines(text, found.line, found.endLine);
  if (!now) return null;
  if (typeof oldText !== "string") return { markdown: now.markdown, removed: "" };
  const before = normalize(oldText), span = oldSpan(before, text, now.start, now.end);
  if (!span) return { markdown: now.markdown, removed: "" };
  const w = widenLines(before, span.start, span.end) || span;
  const prev = displayLines(before.split("\n").slice(w.start, w.end + 1), w.types || []);
  return markChanges(prev, now.markdown, [...now.types, ...(w.types || [])]);
}

function lineExcerpt(newText, target) {
  const text = normalize(newText), found = resolveTarget(text, target);
  if (found.found === "top" || (found.found === "line" && (target?.lineKey || target?.blockKey || target?.strict))) return null;
  return excerptLines(text, found.line, found.endLine)?.markdown || null;
}

function blockExcerpt(text) {
  const src = normalize(text).replace(/\n+$/, "");
  return excerptLines(src, 0, src.split("\n").length - 1)?.markdown || null;
}

module.exports = { editExcerpt, lineExcerpt, blockExcerpt, markChanges };
