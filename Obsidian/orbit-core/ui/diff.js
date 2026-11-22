"use strict";

const MAX_EDITS = 1000;
const LINE_DIFF_CACHE_MAX = 96;
const MAX_CACHE_CHARS = 524288;
const LINE_DIFF_CACHE_MAX_CHARS = 2000000;
const SCRATCH_KEEP_LENGTH = 65536;
const SCRATCH_DEFAULT_LENGTH = 256;

let scratchA = new Int32Array(256);
let scratchB = new Int32Array(256);
let scratchVf = new Int32Array(512);
let scratchVb = new Int32Array(512);
const scratchSnake = new Int32Array(6);
let scratchBusy = false;
let nextDiffCacheId = 1;
const lineDiffByKey = new Map();
let lineDiffCacheChars = 0;

function trimTrailingSpace(line) {
  const len = line.length;
  if (!len) return line;
  const last = line.charCodeAt(len - 1);
  if (last > 32 && last < 160) return line;
  let end = len;
  while (end > 0) {
    const code = line.charCodeAt(end - 1);
    if (code === 32 || (code >= 9 && code <= 13) || (code >= 160 && /\s/.test(line[end - 1]))) end--;
    else break;
  }
  return end === len ? line : line.slice(0, end);
}

function fastTextHash(str) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const len = str.length;
  const step = len > 4096 ? Math.max(1, (len / 2048) | 0) : 1;
  for (let i = 0; i < len; i += step) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b);
  }
  if (step > 1 && len > 0) {
    const tail = str.charCodeAt(len - 1);
    h1 = Math.imul(h1 ^ tail, 0x01000193);
  }
  return `${h1 >>> 0}:${h2 >>> 0}`;
}

function findMiddleSnake(A, B, a0, a1, b0, b1, vf, vb, offset, budget, outSnake) {
  const n = a1 - a0;
  const m = b1 - b0;
  const delta = n - m;
  const odd = (delta & 1) !== 0;
  const maxD = Math.min(Math.ceil((n + m) / 2), Math.ceil(budget / 2));

  vf[offset + 1] = 0;
  vb[offset + 1] = 0;

  for (let d = 0; d <= maxD; d++) {
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && vf[offset + k - 1] < vf[offset + k + 1]);
      const xs0 = down ? vf[offset + k + 1] : vf[offset + k - 1] + 1;
      const ys0 = xs0 - k;
      let x = xs0;
      let y = ys0;
      while (x < n && y < m && A[a0 + x] === B[b0 + y]) {
        x++;
        y++;
      }
      vf[offset + k] = x;

      if (odd) {
        const c = delta - k;
        if (c >= -(d - 1) && c <= d - 1 && x >= n - vb[offset + c]) {
          const total = 2 * d - 1;
          if (total > budget) return false;
          outSnake[0] = a0 + xs0;
          outSnake[1] = b0 + ys0;
          outSnake[2] = a0 + x;
          outSnake[3] = b0 + y;
          outSnake[4] = d;
          outSnake[5] = d - 1;
          return true;
        }
      }
    }

    if (2 * d > budget) continue;

    for (let c = -d; c <= d; c += 2) {
      const up = c === -d || (c !== d && vb[offset + c - 1] < vb[offset + c + 1]);
      const us0 = up ? vb[offset + c + 1] : vb[offset + c - 1] + 1;
      const vs0 = us0 - c;
      let u = us0;
      let v = vs0;
      while (u < n && v < m && A[a1 - u - 1] === B[b1 - v - 1]) {
        u++;
        v++;
      }
      vb[offset + c] = u;

      if (!odd) {
        const k = delta - c;
        if (k >= -d && k <= d && vf[offset + k] >= n - u) {
          outSnake[0] = a0 + n - u;
          outSnake[1] = b0 + m - v;
          outSnake[2] = a0 + n - us0;
          outSnake[3] = b0 + m - vs0;
          outSnake[4] = d;
          outSnake[5] = d;
          return true;
        }
      }
    }
  }
  return false;
}

function pushHunk(out, a0, a1, b0, b1) {
  if (a0 === a1 && b0 === b1) return;
  const last = out.length ? out[out.length - 1] : null;
  if (last && last.a1 === a0 && last.b1 === b0) {
    last.a1 = a1;
    last.b1 = b1;
  } else {
    out.push({ a0, a1, b0, b1 });
  }
}

function bisect(A, B, a0, a1, b0, b1, vf, vb, offset, budget, out, outSnake, shiftA, shiftB) {
  while (a0 < a1 && b0 < b1 && A[a0] === B[b0]) { a0++; b0++; }
  while (a1 > a0 && b1 > b0 && A[a1 - 1] === B[b1 - 1]) { a1--; b1--; }
  const n = a1 - a0;
  const m = b1 - b0;
  if (!n && !m) return true;
  if (!n || !m) {
    if (n + m > budget) return false;
    pushHunk(out, a0 + shiftA, a1 + shiftA, b0 + shiftB, b1 + shiftB);
    return true;
  }
  if (!findMiddleSnake(A, B, a0, a1, b0, b1, vf, vb, offset, budget, outSnake)) return false;
  const x0 = outSnake[0], y0 = outSnake[1], x1 = outSnake[2], y1 = outSnake[3];
  const leftBudget = outSnake[4], rightBudget = outSnake[5];
  if (!bisect(A, B, a0, x0, b0, y0, vf, vb, offset, leftBudget, out, outSnake, shiftA, shiftB)) return false;
  return bisect(A, B, x1, a1, y1, b1, vf, vb, offset, rightBudget, out, outSnake, shiftA, shiftB);
}

function ensureInt32Capacity(buf, needed) {
  if (buf.length >= needed) return buf;
  let size = buf.length || 256;
  while (size < needed) size *= 2;
  return new Int32Array(size);
}

function diffKeys(a, b, maxEdits = MAX_EDITS, keyOf = null) {
  let start = 0;
  let endA = a.length;
  let endB = b.length;
  if (!keyOf) {
    while (start < endA && start < endB && a[start] === b[start]) start++;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  } else {
    while (start < endA && start < endB && (a[start] === b[start] || keyOf(a[start]) === keyOf(b[start]))) start++;
    while (endA > start && endB > start && (a[endA - 1] === b[endB - 1] || keyOf(a[endA - 1]) === keyOf(b[endB - 1]))) { endA--; endB--; }
  }

  const n = endA - start;
  const m = endB - start;
  if (!n && !m) return [];
  const whole = [{ a0: start, a1: endA, b0: start, b1: endB }];
  if (!n || !m || maxEdits <= 0) return whole;

  const limit = Math.min(n + m, maxEdits);
  const half = Math.ceil(limit / 2);
  const offset = half + 1;
  const vLen = 2 * offset + 3;

  const useScratch = !scratchBusy;
  if (useScratch) scratchBusy = true;
  try {
    let A, B, vf, vb, snake;
    if (useScratch) {
      scratchA = ensureInt32Capacity(scratchA, n);
      scratchB = ensureInt32Capacity(scratchB, m);
      scratchVf = ensureInt32Capacity(scratchVf, vLen);
      scratchVb = ensureInt32Capacity(scratchVb, vLen);
      A = scratchA;
      B = scratchB;
      vf = scratchVf;
      vb = scratchVb;
      snake = scratchSnake;
    } else {
      A = new Int32Array(n);
      B = new Int32Array(m);
      vf = new Int32Array(vLen);
      vb = new Int32Array(vLen);
      snake = new Int32Array(6);
    }

    const ids = new Map();
    let nextId = 0;
    if (!keyOf) {
      for (let i = 0; i < n; i++) {
        const k = a[start + i];
        let id = ids.get(k);
        if (id === undefined) { id = nextId++; ids.set(k, id); }
        A[i] = id;
      }
      for (let j = 0; j < m; j++) {
        const k = b[start + j];
        let id = ids.get(k);
        if (id === undefined) { id = nextId++; ids.set(k, id); }
        B[j] = id;
      }
    } else {
      for (let i = 0; i < n; i++) {
        const k = keyOf(a[start + i]);
        let id = ids.get(k);
        if (id === undefined) { id = nextId++; ids.set(k, id); }
        A[i] = id;
      }
      for (let j = 0; j < m; j++) {
        const k = keyOf(b[start + j]);
        let id = ids.get(k);
        if (id === undefined) { id = nextId++; ids.set(k, id); }
        B[j] = id;
      }
    }

    const out = [];
    if (!bisect(A, B, 0, n, 0, m, vf, vb, offset, limit, out, snake, start, start)) return whole;
    return out;
  } finally {
    if (useScratch) {
      scratchBusy = false;
      if (scratchA.length > SCRATCH_KEEP_LENGTH || scratchB.length > SCRATCH_KEEP_LENGTH || scratchVf.length > SCRATCH_KEEP_LENGTH) releaseScratch();
    }
  }
}

function releaseScratch() {
  scratchA = new Int32Array(SCRATCH_DEFAULT_LENGTH);
  scratchB = new Int32Array(SCRATCH_DEFAULT_LENGTH);
  scratchVf = new Int32Array(SCRATCH_DEFAULT_LENGTH * 2);
  scratchVb = new Int32Array(SCRATCH_DEFAULT_LENGTH * 2);
}

const WORD = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[\p{L}\p{N}_]+|\s+|[^\s\p{L}\p{N}_]/gu;
function words(text) { return String(text ?? "").match(WORD) || []; }

function wordRanges(a, b, maxEdits = 400) {
  const sA = String(a ?? ""), sB = String(b ?? "");
  if (sA === sB) return { removed: [], added: [] };
  const left = words(sA), right = words(sB), removed = [], added = [];
  const sa = new Int32Array(left.length + 1);
  for (let i = 0; i < left.length; i++) sa[i + 1] = sa[i] + left[i].length;
  const sb = new Int32Array(right.length + 1);
  for (let i = 0; i < right.length; i++) sb[i + 1] = sb[i] + right[i].length;
  const push = (list, starts, tokens, from, to) => {
    while (from < to && !tokens[from].trim()) from++;
    while (to > from && !tokens[to - 1].trim()) to--;
    if (to > from) list.push([starts[from], starts[to]]);
  };
  for (const h of diffKeys(left, right, maxEdits)) { push(removed, sa, left, h.a0, h.a1); push(added, sb, right, h.b0, h.b1); }
  return { removed, added };
}

function hunkWords(diff, h) {
  if (!diff || !h) return null;
  if (h.words !== undefined && h.words !== null) return h.words;
  const gone = h.a1 - h.a0;
  const fresh = h.b1 - h.b0;
  if (!(gone && fresh && gone <= 40 && fresh <= 40)) return null;
  const pairs = [];
  for (let i = 0; i < Math.min(gone, fresh); i++) {
    pairs.push({ a: h.a0 + i, b: h.b0 + i, ...wordRanges(diff.a[h.a0 + i], diff.b[h.b0 + i]) });
  }
  h.words = pairs;
  return pairs;
}

function splitNormalizedLines(raw) {
  const str = String(raw ?? "");
  return (str.indexOf("\r") >= 0 ? str.replace(/\r\n?/g, "\n") : str).split("\n");
}

function forgetOldestDiff() {
  const oldest = lineDiffByKey.keys().next().value;
  if (oldest === undefined) return false;
  lineDiffCacheChars -= lineDiffByKey.get(oldest).chars;
  lineDiffByKey.delete(oldest);
  return true;
}

function rememberDiff(cacheKey, entry) {
  const previous = lineDiffByKey.get(cacheKey);
  if (previous) {
    lineDiffCacheChars -= previous.chars;
    lineDiffByKey.delete(cacheKey);
  }
  lineDiffByKey.set(cacheKey, entry);
  lineDiffCacheChars += entry.chars;
  while (lineDiffByKey.size > 1 && (lineDiffByKey.size > LINE_DIFF_CACHE_MAX || lineDiffCacheChars > LINE_DIFF_CACHE_MAX_CHARS)) forgetOldestDiff();
}

function lineDiffCacheUsage() {
  return { entries: lineDiffByKey.size, chars: lineDiffCacheChars };
}

function lineDiff(before, after, { words: computeWords = true, oidA = "", oidB = "" } = {}) {
  const sA = String(before ?? ""), sB = String(after ?? "");
  const byBlob = Boolean(oidA && oidB);
  const canCache = sA.length + sB.length <= MAX_CACHE_CHARS;
  const cacheKey = canCache
    ? (byBlob ? `oid:${oidA}\0${oidB}` : `txt:${sA.length}:${sB.length}:${fastTextHash(sA)}:${fastTextHash(sB)}`)
    : "";
  if (cacheKey) {
    const hit = lineDiffByKey.get(cacheKey);
    if (hit && (byBlob || (hit.rawA === sA && hit.rawB === sB))) {
      lineDiffByKey.delete(cacheKey);
      lineDiffByKey.set(cacheKey, hit);
      if (computeWords && !hit.wordsComputed) {
        for (const h of hit.hunks) hunkWords(hit, h);
        hit.wordsComputed = true;
      }
      return { a: hit.a, b: hit.b, hunks: hit.hunks, _cacheId: hit._cacheId };
    }
  }

  const a = splitNormalizedLines(sA), b = splitNormalizedLines(sB);
  const list = diffKeys(a, b, MAX_EDITS, trimTrailingSpace);
  const diff = { a, b, hunks: list, _cacheId: nextDiffCacheId++ };
  for (const h of list) {
    h.words = null;
    if (computeWords) hunkWords(diff, h);
  }

  if (cacheKey) {
    rememberDiff(cacheKey, {
      rawA: byBlob ? "" : sA,
      rawB: byBlob ? "" : sB,
      a,
      b,
      hunks: list,
      wordsComputed: Boolean(computeWords),
      _cacheId: diff._cacheId,
      chars: (sA.length + sB.length) * (byBlob ? 1 : 2),
    });
  }
  return diff;
}

module.exports = { diffKeys, words, wordRanges, hunkWords, lineDiff, lineDiffCacheUsage, trimTrailingSpace, MAX_EDITS, LINE_DIFF_CACHE_MAX_CHARS };
