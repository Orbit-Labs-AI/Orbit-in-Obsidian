import { compareStr } from "./prepare.ts";

export interface RowNode {
  readonly key: string;
  readonly column: number;
  row: number;
}

export interface PlaceEdge {
  readonly a: number;
  readonly b: number;
  readonly weight: number;
}

function segmentsCross(
  ax1: number, ay1: number, ax2: number, ay2: number,
  bx1: number, by1: number, bx2: number, by2: number,
): boolean {
  const aMinY = ay1 < ay2 ? ay1 : ay2;
  const aMaxY = ay1 > ay2 ? ay1 : ay2;
  const bMinY = by1 < by2 ? by1 : by2;
  const bMaxY = by1 > by2 ? by1 : by2;
  if (aMaxY <= bMinY || bMaxY <= aMinY) return false;
  const left = ax1 > bx1 ? ax1 : bx1;
  const right = ax2 < bx2 ? ax2 : bx2;
  if (left >= right) return false;
  const da = ax2 - ax1;
  const db = bx2 - bx1;
  const dLeft = (ay1 * da + (ay2 - ay1) * (left - ax1)) * db - (by1 * db + (by2 - by1) * (left - bx1)) * da;
  const dRight = (ay1 * da + (ay2 - ay1) * (right - ax1)) * db - (by1 * db + (by2 - by1) * (right - bx1)) * da;
  return (dLeft < 0 && dRight > 0) || (dLeft > 0 && dRight < 0);
}

class RowPlacer {
  readonly #nodes: readonly RowNode[];
  readonly #m: number;
  readonly #numCols: number;
  readonly #edgeCount: number;
  readonly #cols: Int32Array;
  readonly #rows: Int32Array;
  readonly #prevRows: Int32Array;
  readonly #eA: Int32Array;
  readonly #eB: Int32Array;
  readonly #eX1: Int32Array;
  readonly #eX2: Int32Array;
  readonly #eW: Int32Array;
  readonly #near: readonly (readonly number[])[];
  readonly #passingCol: readonly (readonly number[])[];
  readonly #overlapEdges: readonly Int32Array[];
  readonly #byCol: readonly (readonly number[])[];
  readonly #pinnedSpine: Uint8Array;
  readonly #rest: number[];
  #rowCap: number;
  #occ: Uint8Array;
  #maxRow = 0;
  #evalCross = 0;
  #evalScore = 0;

  constructor(
    nodes: readonly RowNode[],
    edges: readonly PlaceEdge[],
    spine: ReadonlySet<number>,
    prevRow: ReadonlyMap<string, number>,
  ) {
    this.#nodes = nodes;
    const m = nodes.length;
    this.#m = m;
    this.#cols = Int32Array.from(nodes, n => n.column);
    this.#rows = new Int32Array(m).fill(-1);
    this.#prevRows = new Int32Array(m).fill(-1);
    for (let i = 0; i < m; i += 1) {
      const pr = prevRow.get(nodes[i]!.key);
      if (pr !== undefined) this.#prevRows[i] = pr;
    }

    let numCols = 0;
    for (let i = 0; i < m; i += 1) if (this.#cols[i]! + 1 > numCols) numCols = this.#cols[i]! + 1;
    this.#numCols = numCols;

    const edgeCount = edges.length;
    this.#edgeCount = edgeCount;
    this.#eA = new Int32Array(edgeCount);
    this.#eB = new Int32Array(edgeCount);
    this.#eX1 = new Int32Array(edgeCount);
    this.#eX2 = new Int32Array(edgeCount);
    this.#eW = new Int32Array(edgeCount);
    const near: number[][] = Array.from({ length: m }, () => []);
    const passingCol: number[][] = Array.from({ length: numCols }, () => []);

    for (let k = 0; k < edgeCount; k += 1) {
      const e = edges[k]!;
      this.#eA[k] = e.a;
      this.#eB[k] = e.b;
      const x1 = this.#cols[e.a]!, x2 = this.#cols[e.b]!;
      this.#eX1[k] = x1;
      this.#eX2[k] = x2;
      this.#eW[k] = e.weight;
      near[e.a]!.push(k);
      near[e.b]!.push(k);
      for (let c = x1 + 1; c < x2; c += 1) passingCol[c]!.push(k);
    }
    this.#near = near;
    this.#passingCol = passingCol;

    const overlapEdges: Int32Array[] = new Array(edgeCount);
    for (let f = 0; f < edgeCount; f += 1) {
      const fa = this.#eA[f]!, fb = this.#eB[f]!, fx1 = this.#eX1[f]!, fx2 = this.#eX2[f]!;
      const list: number[] = [];
      for (let e = 0; e < edgeCount; e += 1) {
        if (e === f || this.#eX1[e]! >= fx2 || this.#eX2[e]! <= fx1) continue;
        const ea = this.#eA[e]!, eb = this.#eB[e]!;
        if (ea === fa || ea === fb || eb === fa || eb === fb) continue;
        list.push(e);
      }
      overlapEdges[f] = Int32Array.from(list);
    }
    this.#overlapEdges = overlapEdges;

    const byCol: number[][] = Array.from({ length: numCols }, () => []);
    for (let i = 0; i < m; i += 1) byCol[this.#cols[i]!]!.push(i);
    this.#byCol = byCol;

    this.#rowCap = Math.max(8, Math.min(m + 2, 64));
    this.#occ = new Uint8Array(numCols * this.#rowCap);
    this.#pinnedSpine = new Uint8Array(m);
    for (const i of spine) {
      const ci = this.#cols[i]!;
      if (!this.#hasOcc(ci, 0)) {
        this.#rows[i] = 0;
        this.#setOcc(ci, 0, 1);
        this.#pinnedSpine[i] = 1;
      }
    }

    const rest: number[] = [];
    for (let i = 0; i < m; i += 1) if (!this.#pinnedSpine[i]) rest.push(i);
    rest.sort((a, b) => {
      const pa = this.#prevRows[a]!, pb = this.#prevRows[b]!;
      const sa = near[a]!.some(k => this.#rows[this.#eA[k] === a ? this.#eB[k]! : this.#eA[k]!]! >= 0) ? 0 : 1;
      const sb = near[b]!.some(k => this.#rows[this.#eA[k] === b ? this.#eB[k]! : this.#eA[k]!]! >= 0) ? 0 : 1;
      if (sa !== sb) return sa - sb;
      if (pa >= 0 && pb >= 0 && pa !== pb) return pa - pb;
      if (this.#cols[a]! !== this.#cols[b]!) return this.#cols[a]! - this.#cols[b]!;
      return compareStr(nodes[a]!.key, nodes[b]!.key);
    });
    this.#rest = rest;
  }

  #ensureRowCap(r: number) {
    if (r < this.#rowCap) return;
    let nextCap = this.#rowCap;
    while (nextCap <= r) nextCap *= 2;
    const next = new Uint8Array(this.#numCols * nextCap);
    for (let c = 0; c < this.#numCols; c += 1) {
      next.set(this.#occ.subarray(c * this.#rowCap, c * this.#rowCap + this.#rowCap), c * nextCap);
    }
    this.#occ = next;
    this.#rowCap = nextCap;
  }

  #hasOcc(c: number, r: number): boolean {
    return r < this.#rowCap && this.#occ[c * this.#rowCap + r] !== 0;
  }

  #setOcc(c: number, r: number, v: 0 | 1) {
    this.#ensureRowCap(r);
    this.#occ[c * this.#rowCap + r] = v;
  }

  #edgeBlockage(x1: number, x2: number, y1: number, y2: number): 0 | 1 | 2 {
    if (x2 - x1 <= 1) return 0;
    let hitA = false, hitB = false;
    const cap = this.#rowCap;
    const occ = this.#occ;
    for (let c = x1 + 1; c < x2; c += 1) {
      const base = c * cap;
      if (occ[base + y1]) hitA = true;
      if (occ[base + y2]) hitB = true;
    }
    if (y1 === y2 && hitA) return 2;
    if (hitA && hitB) return 1;
    return 0;
  }

  #greedyPlace() {
    const edgeActive = new Uint8Array(this.#edgeCount);
    for (let k = 0; k < this.#edgeCount; k += 1) {
      if (this.#rows[this.#eA[k]!]! >= 0 && this.#rows[this.#eB[k]!]! >= 0) edgeActive[k] = 1;
    }

    for (const i of this.#rest) {
      const ci = this.#cols[i]!;
      const oldR = this.#prevRows[i]!;
      const inc: number[] = [];
      for (const k of this.#near[i]!) {
        const other = this.#eA[k] === i ? this.#eB[k]! : this.#eA[k]!;
        if (this.#rows[other]! >= 0) inc.push(k);
      }
      const passing = this.#passingCol[ci]!;
      this.#ensureRowCap(this.#maxRow + 1);

      let bestRow = this.#maxRow + 1;
      let bestScore = Infinity;

      for (let r = 0; r <= this.#maxRow + 1; r += 1) {
        if (this.#occ[ci * this.#rowCap + r]) continue;
        let score = r * 0.05;
        if (oldR >= 0) score += Math.abs(r - oldR) * 0.08;

        for (let idx = 0; idx < inc.length; idx += 1) {
          const f = inc[idx]!;
          const fa = this.#eA[f]!, fb = this.#eB[f]!;
          const ro = this.#rows[fa === i ? fb : fa]!;
          const w = this.#eW[f]!;
          score += w * Math.abs(r - ro);
          const fx1 = this.#eX1[f]!, fx2 = this.#eX2[f]!;
          const block = this.#edgeBlockage(fx1, fx2, r, ro);
          if (block === 2) score += w * 2.5;
          else if (block === 1) score += w * 1.5;

          const by1 = fa === i ? r : this.#rows[fa]!;
          const by2 = fb === i ? r : this.#rows[fb]!;
          const ov = this.#overlapEdges[f]!;
          for (let j = 0; j < ov.length; j += 1) {
            const e = ov[j]!;
            if (!edgeActive[e]) continue;
            if (segmentsCross(this.#eX1[e]!, this.#rows[this.#eA[e]!]!, this.#eX2[e]!, this.#rows[this.#eB[e]!]!, fx1, by1, fx2, by2)) {
              score += 6.0;
            }
          }
        }

        for (let j = 0; j < passing.length; j += 1) {
          const e = passing[j]!;
          if (!edgeActive[e]) continue;
          const ay1 = this.#rows[this.#eA[e]!]!;
          if (ay1 === this.#rows[this.#eB[e]!]! && r === ay1) score += 2.0;
        }

        if (score < bestScore - 1e-9) {
          bestScore = score;
          bestRow = r;
        }
      }

      this.#rows[i] = bestRow;
      this.#setOcc(ci, bestRow, 1);
      if (bestRow > this.#maxRow) this.#maxRow = bestRow;
      for (const k of inc) edgeActive[k] = 1;
    }
  }

  #evaluate(i: number, r: number, maxCross: number): boolean {
    const ci = this.#cols[i]!;
    const inc = this.#near[i]!;
    let cross = 0, dist = 0, blocked = 0;

    for (let idx = 0; idx < inc.length; idx += 1) {
      const f = inc[idx]!;
      const fa = this.#eA[f]!, fb = this.#eB[f]!;
      const bx1 = this.#eX1[f]!, bx2 = this.#eX2[f]!;
      const by1 = fa === i ? r : this.#rows[fa]!;
      const by2 = fb === i ? r : this.#rows[fb]!;
      dist += this.#eW[f]! * Math.abs(by1 - by2);
      blocked += this.#edgeBlockage(bx1, bx2, by1, by2);
      const ov = this.#overlapEdges[f]!;
      for (let j = 0; j < ov.length; j += 1) {
        const e = ov[j]!;
        if (segmentsCross(this.#eX1[e]!, this.#rows[this.#eA[e]!]!, this.#eX2[e]!, this.#rows[this.#eB[e]!]!, bx1, by1, bx2, by2)) {
          cross += 1;
          if (cross > maxCross) return false;
        }
      }
    }

    const passing = this.#passingCol[ci]!;
    for (let j = 0; j < passing.length; j += 1) {
      const e = passing[j]!;
      const ay1 = this.#rows[this.#eA[e]!]!;
      if (ay1 === this.#rows[this.#eB[e]!]! && r === ay1) blocked += 2;
    }

    const oldR = this.#prevRows[i]!;
    const drift = oldR >= 0 ? Math.abs(r - oldR) : 0;
    this.#evalCross = cross;
    this.#evalScore = cross * 100 + blocked * 2 + dist + drift * 0.08 + r * 0.05;
    return true;
  }

  #improveRows() {
    if (this.#edgeCount > 600 || this.#m > 200) return;
    const passes = this.#m > 40 ? 2 : 4;
    for (let pass = 0; pass < passes; pass += 1) {
      let improved = false;

      for (const i of this.#rest) {
        const ci = this.#cols[i]!;
        const oldR = this.#rows[i]!;
        this.#occ[ci * this.#rowCap + oldR] = 0;
        this.#ensureRowCap(this.#maxRow + 1);
        let bestR = oldR;
        this.#evaluate(i, oldR, 0x7fffffff);
        let bestCross = this.#evalCross;
        let bestScore = this.#evalScore;
        const colBase = ci * this.#rowCap;
        for (let r = 0; r <= this.#maxRow + 1; r += 1) {
          if (r === oldR || this.#occ[colBase + r]) continue;
          if (!this.#evaluate(i, r, bestCross)) continue;
          if (this.#evalCross < bestCross || (this.#evalCross === bestCross && this.#evalScore < bestScore - 1e-6)) {
            bestCross = this.#evalCross;
            bestScore = this.#evalScore;
            bestR = r;
          }
        }
        this.#rows[i] = bestR;
        this.#setOcc(ci, bestR, 1);
        if (bestR !== oldR) {
          improved = true;
          if (bestR > this.#maxRow) this.#maxRow = bestR;
        }
      }

      for (const group of this.#byCol) {
        if (group.length < 2) continue;
        for (let a = 0; a < group.length; a += 1) {
          const ia = group[a]!;
          if (this.#pinnedSpine[ia]) continue;
          let ra = this.#rows[ia]!;
          this.#evaluate(ia, ra, 0x7fffffff);
          let beforeACross = this.#evalCross;
          let beforeAScore = this.#evalScore;
          for (let b = a + 1; b < group.length; b += 1) {
            const ib = group[b]!;
            if (this.#pinnedSpine[ib]) continue;
            const rb = this.#rows[ib]!;
            this.#evaluate(ib, rb, 0x7fffffff);
            const beforeBCross = this.#evalCross;
            const beforeBScore = this.#evalScore;
            const totalBeforeCross = beforeACross + beforeBCross;
            this.#rows[ia] = rb;
            this.#rows[ib] = ra;
            if (!this.#evaluate(ia, rb, totalBeforeCross)) {
              this.#rows[ia] = ra;
              this.#rows[ib] = rb;
              continue;
            }
            const afterACross = this.#evalCross;
            const afterAScore = this.#evalScore;
            if (!this.#evaluate(ib, ra, totalBeforeCross - afterACross)) {
              this.#rows[ia] = ra;
              this.#rows[ib] = rb;
              continue;
            }
            const dc = (afterACross + this.#evalCross) - totalBeforeCross;
            const ds = (afterAScore + this.#evalScore) - (beforeAScore + beforeBScore);
            if (dc < 0 || (dc === 0 && ds < -1e-6)) {
              improved = true;
              ra = rb;
              beforeACross = afterACross;
              beforeAScore = afterAScore;
            } else {
              this.#rows[ia] = ra;
              this.#rows[ib] = rb;
            }
          }
        }
      }

      if (!improved) break;
    }
  }

  #compactAndSwapRows() {
    const used = [...new Set(this.#rows)].sort((a, b) => a - b);
    const compact = new Map<number, number>();
    used.forEach((r, idx) => compact.set(r, idx));
    for (let i = 0; i < this.#m; i += 1) this.#rows[i] = compact.get(this.#rows[i]!)!;

    const rowCount = used.length;
    if (rowCount < 2 || rowCount > 60 || this.#edgeCount > 600) return;

    const byRowEdges: number[][] = Array.from({ length: rowCount }, () => []);
    for (let k = 0; k < this.#edgeCount; k += 1) {
      const ra = this.#rows[this.#eA[k]!]!, rb = this.#rows[this.#eB[k]!]!;
      byRowEdges[ra]!.push(k);
      if (rb !== ra) byRowEdges[rb]!.push(k);
    }

    const touchFlag = new Uint8Array(this.#edgeCount);
    const touched = new Int32Array(this.#edgeCount);
    const swapDelta = (r1: number, r2: number) => {
      let tLen = 0;
      for (const list of [byRowEdges[r1]!, byRowEdges[r2]!]) {
        for (let i = 0; i < list.length; i += 1) {
          const k = list[i]!;
          if (!touchFlag[k]) { touchFlag[k] = 1; touched[tLen++] = k; }
        }
      }
      let beforeCross = 0, afterCross = 0;
      for (let ti = 0; ti < tLen; ti += 1) {
        const f = touched[ti]!;
        const fa = this.#eA[f]!, fb = this.#eB[f]!, fx1 = this.#eX1[f]!, fx2 = this.#eX2[f]!;
        const fy1 = this.#rows[fa]!, fy2 = this.#rows[fb]!;
        const nfy1 = fy1 === r1 ? r2 : fy1 === r2 ? r1 : fy1;
        const nfy2 = fy2 === r1 ? r2 : fy2 === r2 ? r1 : fy2;
        const ov = this.#overlapEdges[f]!;
        for (let j = 0; j < ov.length; j += 1) {
          const e = ov[j]!;
          if (touchFlag[e] && e <= f) continue;
          const ea = this.#eA[e]!, eb = this.#eB[e]!;
          const ex1 = this.#eX1[e]!, ex2 = this.#eX2[e]!;
          const ey1 = this.#rows[ea]!, ey2 = this.#rows[eb]!;
          if (segmentsCross(ex1, ey1, ex2, ey2, fx1, fy1, fx2, fy2)) beforeCross += 1;
          const ney1 = ey1 === r1 ? r2 : ey1 === r2 ? r1 : ey1;
          const ney2 = ey2 === r1 ? r2 : ey2 === r2 ? r1 : ey2;
          if (segmentsCross(ex1, ney1, ex2, ney2, fx1, nfy1, fx2, nfy2)) afterCross += 1;
        }
      }
      for (let ti = 0; ti < tLen; ti += 1) touchFlag[touched[ti]!] = 0;
      return afterCross - beforeCross;
    };

    for (let guard = 0; guard < 64; guard += 1) {
      let swapped = false;
      for (let r1 = 0; r1 < rowCount && !swapped; r1 += 1) {
        for (let r2 = r1 + 1; r2 < rowCount && !swapped; r2 += 1) {
          if (swapDelta(r1, r2) < 0) {
            for (let i = 0; i < this.#m; i += 1) {
              if (this.#rows[i] === r1) this.#rows[i] = r2;
              else if (this.#rows[i] === r2) this.#rows[i] = r1;
            }
            const tmp = byRowEdges[r1]!;
            byRowEdges[r1] = byRowEdges[r2]!;
            byRowEdges[r2] = tmp;
            swapped = true;
          }
        }
      }
      if (!swapped) break;
    }
  }

  run() {
    if (this.#m === 0) return;
    this.#greedyPlace();
    this.#improveRows();
    this.#compactAndSwapRows();
    for (let i = 0; i < this.#m; i += 1) this.#nodes[i]!.row = this.#rows[i]!;
  }
}

export function placeRows(
  nodes: readonly RowNode[],
  edges: readonly PlaceEdge[],
  spine: ReadonlySet<number>,
  prevRow: ReadonlyMap<string, number>,
) {
  new RowPlacer(nodes, edges, spine, prevRow).run();
}
