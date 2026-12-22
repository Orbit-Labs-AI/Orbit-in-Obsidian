"use strict";

const MAX_EDITS = 1000;
const SCRATCH_KEEP = 65536;
const SCRATCH_DEF = 256;

let sA = new Int32Array(SCRATCH_DEF), sB = new Int32Array(SCRATCH_DEF);
let sVf = new Int32Array(SCRATCH_DEF * 2), sVb = new Int32Array(SCRATCH_DEF * 2);
const sSnake = new Int32Array(6);
let sBusy = false;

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

module.exports = { diffKeys, MAX_EDITS };
