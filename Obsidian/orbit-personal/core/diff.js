"use strict";

// Myers O(ND) diff, shared by the activity classifier (activity.js), Notify's edit excerpts and document changes
// (changes.js). Inputs are arrays of keys (normalized lines, words); the result is hunks of half-open ranges
// { a0, a1, b0, b1 } where a[a0..a1) became b[b0..b1). Past MAX_EDITS edits, the region between the common prefix and
// suffix becomes one hunk, so a huge rewrite never costs more than a bounded amount of work.
const MAX_EDITS = 1000;

function diffKeys(a, b, maxEdits = MAX_EDITS) {
  const ids = new Map(), intern = key => { let id = ids.get(key); if (id === undefined) { id = ids.size; ids.set(key, id); } return id; };
  const A = Int32Array.from(a, intern), B = Int32Array.from(b, intern);
  let start = 0, endA = A.length, endB = B.length;
  while (start < endA && start < endB && A[start] === B[start]) start++;
  while (endA > start && endB > start && A[endA - 1] === B[endB - 1]) { endA--; endB--; }
  const n = endA - start, m = endB - start, whole = [{ a0: start, a1: endA, b0: start, b1: endB }];
  if (!n && !m) return [];
  if (!n || !m) return whole;
  const max = Math.min(n + m, maxEdits), offset = max + 1, v = new Int32Array(2 * max + 3), trace = [];
  for (let d = 0; d <= max; d++) {
    trace.push(v.slice(offset - d - 1, offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1, y = x - k;
      while (x < n && y < m && A[start + x] === B[start + y]) { x++; y++; }
      v[offset + k] = x;
      if (x >= n && y >= m) return hunks(trace, d, n, m, start);
    }
  }
  return whole;
}
function hunks(trace, edits, n, m, start) {
  const matches = []; let x = n, y = m;
  for (let d = edits; d > 0; d--) {
    const window = trace[d], at = k => window[k + d + 1], k = x - y;
    const previous = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1, px = at(previous), py = px - previous;
    const sx = previous === k - 1 ? px + 1 : px, sy = sx - k;
    while (x > sx && y > sy) { x--; y--; matches.push([x, y]); }
    x = px; y = py;
  }
  while (x > 0 && y > 0) { x--; y--; matches.push([x, y]); }
  const result = []; let pa = 0, pb = 0;
  for (const [i, j] of matches.reverse()) {
    if (i > pa || j > pb) result.push({ a0: start + pa, a1: start + i, b0: start + pb, b1: start + j });
    pa = i + 1; pb = j + 1;
  }
  if (pa < n || pb < m) result.push({ a0: start + pa, a1: start + n, b0: start + pb, b1: start + m });
  return result;
}

// Words for word-level highlights: runs of letters or digits, single CJK characters (Chinese has no spaces), runs of
// white space and single other characters. Joined again they give the text back exactly.
const WORD = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[\p{L}\p{N}_]+|\s+|[^\s\p{L}\p{N}_]/gu;
function words(text) { return String(text ?? "").match(WORD) || []; }
// The changed character ranges of two lines (or blocks): { removed: [[from, to]] in a, added: [[from, to]] in b }.
// White space never counts as a change on its own.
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
// A line diff for display: hunks over the raw lines with their word ranges where a hunk replaced lines one for one or
// a few for a few. Lines compare with trailing white space and CR removed.
function lineDiff(before, after) {
  const a = String(before ?? "").replace(/\r\n?/g, "\n").split("\n"), b = String(after ?? "").replace(/\r\n?/g, "\n").split("\n");
  const key = line => line.replace(/\s+$/, "");
  const list = diffKeys(a.map(key), b.map(key));
  for (const h of list) {
    const gone = h.a1 - h.a0, fresh = h.b1 - h.b0;
    h.words = null;
    // Pair the replaced lines in order; a long block keeps whole-line highlights (cheap, and clearer).
    if (gone && fresh && gone <= 40 && fresh <= 40) {
      h.words = [];
      for (let i = 0; i < Math.min(gone, fresh); i++) h.words.push({ a: h.a0 + i, b: h.b0 + i, ...wordRanges(a[h.a0 + i], b[h.b0 + i]) });
    }
  }
  return { a, b, hunks: list };
}

module.exports = { diffKeys, words, wordRanges, lineDiff, MAX_EDITS };
