"use strict";

// Myers O(ND) linear-space diff, shared across diff views and excerpts (`PERF-06`).
// Inputs are arrays of keys; the result is hunks of half-open ranges { a0, a1, b0, b1 } where a[a0..a1) became b[b0..b1).
// Past MAX_EDITS edits, the region between the common prefix and suffix becomes one hunk.
const MAX_EDITS = 1000;

function findMiddleSnake(A, B, a0, a1, b0, b1, vf, vb, offset, budget) {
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
          if (total > budget) return null;
          return { x0: a0 + xs0, y0: b0 + ys0, x1: a0 + x, y1: b0 + y, leftBudget: d, rightBudget: d - 1 };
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
          return { x0: a0 + n - u, y0: b0 + m - v, x1: a0 + n - us0, y1: b0 + m - vs0, leftBudget: d, rightBudget: d };
        }
      }
    }
  }
  return null;
}

function pushHunk(out, a0, a1, b0, b1) {
  if (a0 === a1 && b0 === b1) return;
  const last = out.at(-1);
  if (last && last.a1 === a0 && last.b1 === b0) {
    last.a1 = a1;
    last.b1 = b1;
  } else {
    out.push({ a0, a1, b0, b1 });
  }
}

function bisect(A, B, a0, a1, b0, b1, vf, vb, offset, budget, out) {
  while (a0 < a1 && b0 < b1 && A[a0] === B[b0]) { a0++; b0++; }
  while (a1 > a0 && b1 > b0 && A[a1 - 1] === B[b1 - 1]) { a1--; b1--; }
  const n = a1 - a0;
  const m = b1 - b0;
  if (!n && !m) return true;
  if (!n || !m) {
    if (n + m > budget) return false;
    pushHunk(out, a0, a1, b0, b1);
    return true;
  }
  const snake = findMiddleSnake(A, B, a0, a1, b0, b1, vf, vb, offset, budget);
  if (!snake) return false;
  if (!bisect(A, B, a0, snake.x0, b0, snake.y0, vf, vb, offset, snake.leftBudget, out)) return false;
  return bisect(A, B, snake.x1, a1, snake.y1, b1, vf, vb, offset, snake.rightBudget, out);
}

function diffKeys(a, b, maxEdits = MAX_EDITS) {
  const ids = new Map();
  const intern = key => {
    let id = ids.get(key);
    if (id === undefined) { id = ids.size; ids.set(key, id); }
    return id;
  };
  const A = Int32Array.from(a, intern);
  const B = Int32Array.from(b, intern);
  let start = 0;
  let endA = A.length;
  let endB = B.length;
  while (start < endA && start < endB && A[start] === B[start]) start++;
  while (endA > start && endB > start && A[endA - 1] === B[endB - 1]) { endA--; endB--; }
  const n = endA - start;
  const m = endB - start;
  const whole = [{ a0: start, a1: endA, b0: start, b1: endB }];
  if (!n && !m) return [];
  if (!n || !m) return n + m <= maxEdits ? whole : whole;
  if (maxEdits <= 0) return whole;

  const limit = Math.min(n + m, maxEdits);
  const half = Math.ceil(limit / 2);
  const offset = half + 1;
  const vf = new Int32Array(2 * offset + 3);
  const vb = new Int32Array(2 * offset + 3);
  const out = [];
  if (!bisect(A, B, start, endA, start, endB, vf, vb, offset, limit, out)) return whole;
  return out;
}

// Words for word-level highlights: runs of letters or digits, single CJK characters, runs of
// white space and single other characters. Joined again they give the text back exactly.
const WORD = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[\p{L}\p{N}_]+|\s+|[^\s\p{L}\p{N}_]/gu;
function words(text) { return String(text ?? "").match(WORD) || []; }

// The changed character ranges of two lines (or blocks): { removed: [[from, to]] in a, added: [[from, to]] in b }.
function wordRanges(a, b, maxEdits = 400) {
  const left = words(a), right = words(b), removed = [], added = [];
  const offsets = list => { const starts = [0]; for (const word of list) starts.push(starts.at(-1) + word.length); return starts; };
  const sa = offsets(left), sb = offsets(right);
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

// A line diff for display: hunks over raw lines. Pass `{ words: false }` to defer wordRanges until render (`PERF-06`).
function lineDiff(before, after, { words: computeWords = true } = {}) {
  const a = String(before ?? "").replace(/\r\n?/g, "\n").split("\n"), b = String(after ?? "").replace(/\r\n?/g, "\n").split("\n");
  const key = line => line.replace(/\s+$/, "");
  const list = diffKeys(a.map(key), b.map(key));
  const diff = { a, b, hunks: list };
  for (const h of list) {
    h.words = null;
    if (computeWords) hunkWords(diff, h);
  }
  return diff;
}

module.exports = { diffKeys, words, wordRanges, hunkWords, lineDiff, MAX_EDITS };
