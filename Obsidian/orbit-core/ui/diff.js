"use strict";

const MAX_EDITS = 1000;
const LINE_DIFF_CACHE_MAX = 96;
const MAX_CACHE_CHARS = 524288;
const LINE_DIFF_CACHE_MAX_CHARS = 2000000;
const SCRATCH_KEEP = 65536;
const SCRATCH_DEF = 256;

let sA = new Int32Array(SCRATCH_DEF), sB = new Int32Array(SCRATCH_DEF);
let sVf = new Int32Array(SCRATCH_DEF * 2), sVb = new Int32Array(SCRATCH_DEF * 2);
const sSnake = new Int32Array(6);
let sBusy = false, nextCacheId = 1, cacheChars = 0;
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

function findMiddleSnake(A, B, a0, a1, b0, b1, vf, vb, off, budget, out) {
  const n = a1 - a0, m = b1 - b0, delta = n - m, odd = (delta & 1) !== 0;
  const maxD = Math.min(Math.ceil((n + m) / 2), Math.ceil(budget / 2));
  vf[off + 1] = 0; vb[off + 1] = 0;
  for (let d = 0; d <= maxD; d++) {
    for (let k = -d; k <= d; k += 2) {
      const xs0 = (k === -d || (k !== d && vf[off + k - 1] < vf[off + k + 1])) ? vf[off + k + 1] : vf[off + k - 1] + 1;
      let x = xs0, y = xs0 - k;
      while (x < n && y < m && A[a0 + x] === B[b0 + y]) { x++; y++; }
      vf[off + k] = x;
      if (odd) {
        const c = delta - k;
        if (c >= -(d - 1) && c <= d - 1 && x >= n - vb[off + c]) {
          if (2 * d - 1 > budget) return false;
          out[0] = a0 + xs0; out[1] = b0 + xs0 - k; out[2] = a0 + x; out[3] = b0 + y; out[4] = d; out[5] = d - 1;
          return true;
        }
      }
    }
    if (2 * d > budget) continue;
    for (let c = -d; c <= d; c += 2) {
      const us0 = (c === -d || (c !== d && vb[off + c - 1] < vb[off + c + 1])) ? vb[off + c + 1] : vb[off + c - 1] + 1;
      let u = us0, v = us0 - c;
      while (u < n && v < m && A[a1 - u - 1] === B[b1 - v - 1]) { u++; v++; }
      vb[off + c] = u;
      if (!odd) {
        const k = delta - c;
        if (k >= -d && k <= d && vf[off + k] >= n - u) {
          out[0] = a0 + n - u; out[1] = b0 + m - v; out[2] = a0 + n - us0; out[3] = b0 + m - (us0 - c); out[4] = d; out[5] = d;
          return true;
        }
      }
    }
  }
  return false;
}

function pushHunk(out, a0, a1, b0, b1) {
  if (a0 === a1 && b0 === b1) return;
  const last = out.at(-1);
  if (last && last.a1 === a0 && last.b1 === b0) { last.a1 = a1; last.b1 = b1; }
  else out.push({ a0, a1, b0, b1 });
}

function bisect(A, B, a0, a1, b0, b1, vf, vb, off, budget, out, snake, sftA, sftB) {
  while (a0 < a1 && b0 < b1 && A[a0] === B[b0]) { a0++; b0++; }
  while (a1 > a0 && b1 > b0 && A[a1 - 1] === B[b1 - 1]) { a1--; b1--; }
  const n = a1 - a0, m = b1 - b0;
  if (!n && !m) return true;
  if (!n || !m) {
    if (n + m > budget) return false;
    pushHunk(out, a0 + sftA, a1 + sftA, b0 + sftB, b1 + sftB);
    return true;
  }
  if (!findMiddleSnake(A, B, a0, a1, b0, b1, vf, vb, off, budget, snake)) return false;
  const [x0, y0, x1, y1, lb, rb] = snake;
  return bisect(A, B, a0, x0, b0, y0, vf, vb, off, lb, out, snake, sftA, sftB)
    && bisect(A, B, x1, a1, y1, b1, vf, vb, off, rb, out, snake, sftA, sftB);
}

function growInt32(buf, need) {
  if (buf.length >= need) return buf;
  let sz = buf.length || SCRATCH_DEF;
  while (sz < need) sz *= 2;
  return new Int32Array(sz);
}

function diffKeys(a, b, maxEdits = MAX_EDITS, keyOf = null) {
  let start = 0, endA = a.length, endB = b.length;
  const eq = keyOf ? (x, y) => x === y || keyOf(x) === keyOf(y) : (x, y) => x === y;
  while (start < endA && start < endB && eq(a[start], b[start])) start++;
  while (endA > start && endB > start && eq(a[endA - 1], b[endB - 1])) { endA--; endB--; }
  const n = endA - start, m = endB - start;
  if (!n && !m) return [];
  const whole = [{ a0: start, a1: endA, b0: start, b1: endB }];
  if (!n || !m || (n === 1 && m === 1) || maxEdits <= 0) return whole;
  const limit = Math.min(n + m, maxEdits), off = Math.ceil(limit / 2) + 1, vLen = 2 * off + 3;
  const use = !sBusy;
  if (use) sBusy = true;
  try {
    let A, B, vf, vb, snake;
    if (use) {
      A = sA = growInt32(sA, n); B = sB = growInt32(sB, m);
      vf = sVf = growInt32(sVf, vLen); vb = sVb = growInt32(sVb, vLen); snake = sSnake;
    } else {
      A = new Int32Array(n); B = new Int32Array(m); vf = new Int32Array(vLen); vb = new Int32Array(vLen); snake = new Int32Array(6);
    }
    const ids = new Map();
    let nextId = 0;
    const intern = (src, dst, count) => {
      for (let i = 0; i < count; i++) {
        const k = keyOf ? keyOf(src[start + i]) : src[start + i];
        let id = ids.get(k);
        if (id === undefined) { id = nextId++; ids.set(k, id); }
        dst[i] = id;
      }
    };
    intern(a, A, n); intern(b, B, m);
    const out = [];
    return bisect(A, B, 0, n, 0, m, vf, vb, off, limit, out, snake, start, start) ? out : whole;
  } finally {
    if (use) {
      sBusy = false;
      if (sA.length > SCRATCH_KEEP || sB.length > SCRATCH_KEEP || sVf.length > SCRATCH_KEEP) {
        sA = new Int32Array(SCRATCH_DEF); sB = new Int32Array(SCRATCH_DEF);
        sVf = new Int32Array(SCRATCH_DEF * 2); sVb = new Int32Array(SCRATCH_DEF * 2);
      }
    }
  }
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
