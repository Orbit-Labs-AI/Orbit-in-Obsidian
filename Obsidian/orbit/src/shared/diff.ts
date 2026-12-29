export interface DiffHunk {
  a0: number;
  a1: number;
  b0: number;
  b1: number;
}

export const MAX_DIFF_EDITS = 1000;

function findMiddleSnake(
  A: Int32Array,
  B: Int32Array,
  a0: number,
  a1: number,
  b0: number,
  b1: number,
  vf: Int32Array,
  vb: Int32Array,
  off: number,
  budget: number,
  out: Int32Array,
): boolean {
  const n = a1 - a0;
  const m = b1 - b0;
  const delta = n - m;
  const odd = (delta & 1) !== 0;
  const maxD = Math.min(Math.ceil((n + m) / 2), Math.ceil(budget / 2));
  vf[off + 1] = 0;
  vb[off + 1] = 0;
  for (let d = 0; d <= maxD; d++) {
    for (let k = -d; k <= d; k += 2) {
      const xs0 = (k === -d || (k !== d && vf[off + k - 1]! < vf[off + k + 1]!))
        ? vf[off + k + 1]!
        : vf[off + k - 1]! + 1;
      let x = xs0;
      let y = xs0 - k;
      while (x < n && y < m && A[a0 + x] === B[b0 + y]) {
        x++;
        y++;
      }
      vf[off + k] = x;
      if (odd) {
        const c = delta - k;
        if (c >= -(d - 1) && c <= d - 1 && x >= n - vb[off + c]!) {
          if (2 * d - 1 > budget) return false;
          out[0] = a0 + xs0;
          out[1] = b0 + xs0 - k;
          out[2] = a0 + x;
          out[3] = b0 + y;
          out[4] = d;
          out[5] = d - 1;
          return true;
        }
      }
    }
    if (2 * d > budget) continue;
    for (let c = -d; c <= d; c += 2) {
      const us0 = (c === -d || (c !== d && vb[off + c - 1]! < vb[off + c + 1]!))
        ? vb[off + c + 1]!
        : vb[off + c - 1]! + 1;
      let u = us0;
      let v = us0 - c;
      while (u < n && v < m && A[a1 - u - 1] === B[b1 - v - 1]) {
        u++;
        v++;
      }
      vb[off + c] = u;
      if (!odd) {
        const k = delta - c;
        if (k >= -d && k <= d && vf[off + k]! >= n - u) {
          out[0] = a0 + n - u;
          out[1] = b0 + m - v;
          out[2] = a0 + n - us0;
          out[3] = b0 + m - (us0 - c);
          out[4] = d;
          out[5] = d;
          return true;
        }
      }
    }
  }
  return false;
}

function pushHunk(out: DiffHunk[], a0: number, a1: number, b0: number, b1: number): void {
  if (a0 === a1 && b0 === b1) return;
  const last = out.at(-1);
  if (last && last.a1 === a0 && last.b1 === b0) {
    last.a1 = a1;
    last.b1 = b1;
  } else {
    out.push({ a0, a1, b0, b1 });
  }
}

function bisect(
  A: Int32Array,
  B: Int32Array,
  a0: number,
  a1: number,
  b0: number,
  b1: number,
  vf: Int32Array,
  vb: Int32Array,
  off: number,
  budget: number,
  out: DiffHunk[],
  snake: Int32Array,
  sftA: number,
  sftB: number,
): boolean {
  while (a0 < a1 && b0 < b1 && A[a0] === B[b0]) {
    a0++;
    b0++;
  }
  while (a1 > a0 && b1 > b0 && A[a1 - 1] === B[b1 - 1]) {
    a1--;
    b1--;
  }
  const n = a1 - a0;
  const m = b1 - b0;
  if (!n && !m) return true;
  if (!n || !m) {
    if (n + m > budget) return false;
    pushHunk(out, a0 + sftA, a1 + sftA, b0 + sftB, b1 + sftB);
    return true;
  }
  if (!findMiddleSnake(A, B, a0, a1, b0, b1, vf, vb, off, budget, snake)) return false;
  const x0 = snake[0]!;
  const y0 = snake[1]!;
  const x1 = snake[2]!;
  const y1 = snake[3]!;
  const lb = snake[4]!;
  const rb = snake[5]!;
  return bisect(A, B, a0, x0, b0, y0, vf, vb, off, lb, out, snake, sftA, sftB)
    && bisect(A, B, x1, a1, y1, b1, vf, vb, off, rb, out, snake, sftA, sftB);
}

export function diffKeys(
  a: readonly string[],
  b: readonly string[],
  maxEdits = MAX_DIFF_EDITS,
): DiffHunk[] {
  let start = 0;
  let endA = a.length;
  let endB = b.length;
  while (start < endA && start < endB && a[start] === b[start]) start++;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const n = endA - start;
  const m = endB - start;
  if (!n && !m) return [];
  const whole: DiffHunk[] = [{ a0: start, a1: endA, b0: start, b1: endB }];
  if (!n || !m || (n === 1 && m === 1) || maxEdits <= 0) return whole;
  const limit = Math.min(n + m, maxEdits);
  const off = Math.ceil(limit / 2) + 1;
  const vLen = 2 * off + 3;
  const A = new Int32Array(n);
  const B = new Int32Array(m);
  const vf = new Int32Array(vLen);
  const vb = new Int32Array(vLen);
  const snake = new Int32Array(6);
  const ids = new Map<string, number>();
  let nextId = 0;
  const intern = (src: readonly string[], dst: Int32Array, count: number) => {
    for (let i = 0; i < count; i++) {
      const k = src[start + i]!;
      let id = ids.get(k);
      if (id === undefined) {
        id = nextId++;
        ids.set(k, id);
      }
      dst[i] = id;
    }
  };
  intern(a, A, n);
  intern(b, B, m);
  const out: DiffHunk[] = [];
  return bisect(A, B, 0, n, 0, m, vf, vb, off, limit, out, snake, start, start) ? out : whole;
}
