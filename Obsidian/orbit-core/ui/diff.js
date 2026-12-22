"use strict";

const { diffKeys, MAX_EDITS } = require("../runtime/diff-keys");

const LINE_DIFF_CACHE_MAX = 96;
const MAX_CACHE_CHARS = 524288;
const LINE_DIFF_CACHE_MAX_CHARS = 2000000;

let nextCacheId = 1, cacheChars = 0;
const cache = new Map();

function trimTrailingSpace(line) {
  const len = line.length;
  if (!len) return line;
  const last = line.charCodeAt(len - 1);
  if (last > 32 && last < 160) return line;
  let end = len;
  while (end > 0) {
    const c = line.charCodeAt(end - 1);
    if (c === 32 || (c >= 9 && c <= 13) || (c >= 160 && /\s/.test(line[end - 1]))) end--;
    else break;
  }
  return end === len ? line : line.slice(0, end);
}

function fastTextHash(str) {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  const len = str.length, step = len > 128 ? Math.max(1, (len / 64) | 0) : 1;
  for (let i = 0; i < len; i += step) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b);
  }
  if (step > 1 && len) h1 = Math.imul(h1 ^ str.charCodeAt(len - 1), 0x01000193);
  return `${h1 >>> 0}:${h2 >>> 0}`;
}

const EMOJI_PART = "\\p{Extended_Pictographic}(?:\\uFE0F|\\p{Emoji_Modifier})?";
const WORD = new RegExp([
  "[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}]\\p{M}*",
  "[\\p{L}\\p{N}_\\p{M}]+",
  "\\s+",
  `${EMOJI_PART}(?:\\u200D${EMOJI_PART})*`,
  "[^\\s\\p{L}\\p{N}_\\p{M}]\\p{M}*",
].join("|"), "gu");
const ASCII_WORD = /[A-Za-z0-9_]+|\s+|[^\sA-Za-z0-9_]/g;
function isAscii(s) {
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 127) return false;
  return true;
}
const words = text => {
  const s = String(text ?? "");
  return s ? (isAscii(s) ? s.match(ASCII_WORD) : s.match(WORD)) || [] : [];
};

function wordRanges(a, b, maxEdits = 400) {
  const sA = String(a ?? ""), sB = String(b ?? "");
  if (sA === sB) return { removed: [], added: [] };
  const left = words(sA), right = words(sB), removed = [], added = [];
  const offsets = list => { const s = new Int32Array(list.length + 1); for (let i = 0; i < list.length; i++) s[i + 1] = s[i] + list[i].length; return s; };
  const sa = offsets(left), sb = offsets(right);
  const push = (list, starts, toks, from, to) => {
    while (from < to && !toks[from].trim()) from++;
    while (to > from && !toks[to - 1].trim()) to--;
    if (to > from) list.push([starts[from], starts[to]]);
  };
  for (const h of diffKeys(left, right, maxEdits)) { push(removed, sa, left, h.a0, h.a1); push(added, sb, right, h.b0, h.b1); }
  return { removed, added };
}

function hunkWords(diff, h) {
  if (!diff || !h) return null;
  if (h.words != null) return h.words;
  const gone = h.a1 - h.a0, fresh = h.b1 - h.b0;
  if (!(gone && fresh && gone <= 40 && fresh <= 40)) return null;
  const pairs = [];
  for (let i = 0; i < Math.min(gone, fresh); i++) pairs.push({ a: h.a0 + i, b: h.b0 + i, ...wordRanges(diff.a[h.a0 + i], diff.b[h.b0 + i]) });
  return (h.words = pairs);
}

function splitLines(raw) {
  const s = String(raw ?? "");
  return (s.includes("\r") ? s.replace(/\r\n?/g, "\n") : s).split("\n");
}

function rememberDiff(key, entry) {
  const prev = cache.get(key);
  if (prev) { cacheChars -= prev.chars; cache.delete(key); }
  cache.set(key, entry);
  cacheChars += entry.chars;
  while (cache.size > 1 && (cache.size > LINE_DIFF_CACHE_MAX || cacheChars > LINE_DIFF_CACHE_MAX_CHARS)) {
    const old = cache.keys().next().value;
    cacheChars -= cache.get(old).chars;
    cache.delete(old);
  }
}

const lineDiffCacheUsage = () => ({ entries: cache.size, chars: cacheChars });

function lineDiff(before, after, { words: computeWords = true, oidA = "", oidB = "", cache: useCache = true } = {}) {
  const sA = String(before ?? ""), sB = String(after ?? ""), byBlob = Boolean(oidA && oidB);
  const key = useCache && sA.length + sB.length <= MAX_CACHE_CHARS
    ? (byBlob ? `oid:${oidA}\0${oidB}` : `txt:${sA.length}:${sB.length}:${fastTextHash(sA)}:${fastTextHash(sB)}`)
    : "";
  if (key) {
    const hit = cache.get(key);
    if (hit && (byBlob || (hit.rawA === sA && hit.rawB === sB))) {
      cache.delete(key); cache.set(key, hit);
      if (computeWords && !hit.wordsComputed) { for (const h of hit.hunks) hunkWords(hit, h); hit.wordsComputed = true; }
      return { a: hit.a, b: hit.b, hunks: hit.hunks, _cacheId: hit._cacheId };
    }
  }
  const a = splitLines(sA), b = splitLines(sB), list = diffKeys(a, b, MAX_EDITS, trimTrailingSpace);
  const diff = { a, b, hunks: list, _cacheId: nextCacheId++ };
  for (const h of list) { h.words = null; if (computeWords) hunkWords(diff, h); }
  if (key) rememberDiff(key, { rawA: byBlob ? "" : sA, rawB: byBlob ? "" : sB, a, b, hunks: list, wordsComputed: Boolean(computeWords), _cacheId: diff._cacheId, chars: (sA.length + sB.length) * (byBlob ? 1 : 2) });
  return diff;
}

module.exports = { diffKeys, words, wordRanges, hunkWords, lineDiff, lineDiffCacheUsage, trimTrailingSpace, MAX_EDITS, LINE_DIFF_CACHE_MAX_CHARS };
