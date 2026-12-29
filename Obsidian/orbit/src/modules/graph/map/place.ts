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

export function placeRows(
  nodes: readonly RowNode[],
  edges: readonly PlaceEdge[],
  spine: ReadonlySet<number>,
  prevRow: ReadonlyMap<string, number>,
) {
  let maxRow = 0, evalCross = 0, evalScore = 0;
  const m = nodes.length;
  if (m === 0) return;
  const cols = Int32Array.from(nodes, n => n.column);
  const rows = new Int32Array(m).fill(-1);
  const prevRows = Int32Array.from(nodes, n => prevRow.get(n.key) ?? -1);

  let numCols = 0;
  for (let i = 0; i < m; i += 1) if (cols[i]! + 1 > numCols) numCols = cols[i]! + 1;

  const edgeCount = edges.length;
  const eA = new Int32Array(edgeCount);
  const eB = new Int32Array(edgeCount);
  const eX1 = new Int32Array(edgeCount);
  const eX2 = new Int32Array(edgeCount);
  const eW = new Int32Array(edgeCount);
  const near: number[][] = Array.from({ length: m }, () => []);
  const passingCol: number[][] = Array.from({ length: numCols }, () => []);

  for (let k = 0; k < edgeCount; k += 1) {
    const e = edges[k]!;
    eA[k] = e.a;
    eB[k] = e.b;
    const x1 = cols[e.a]!, x2 = cols[e.b]!;
    eX1[k] = x1;
    eX2[k] = x2;
    eW[k] = e.weight;
    near[e.a]!.push(k);
    near[e.b]!.push(k);
    for (let c = x1 + 1; c < x2; c += 1) passingCol[c]!.push(k);
  }

  const overlapEdges: Int32Array[] = new Array(edgeCount);
  for (let f = 0; f < edgeCount; f += 1) {
    const fa = eA[f]!, fb = eB[f]!, fx1 = eX1[f]!, fx2 = eX2[f]!;
    const list: number[] = [];
    for (let e = 0; e < edgeCount; e += 1) {
      if (e === f || eX1[e]! >= fx2 || eX2[e]! <= fx1) continue;
      const ea = eA[e]!, eb = eB[e]!;
      if (ea === fa || ea === fb || eb === fa || eb === fb) continue;
      list.push(e);
    }
    overlapEdges[f] = Int32Array.from(list);
  }

  const byCol: number[][] = Array.from({ length: numCols }, () => []);
  for (let i = 0; i < m; i += 1) byCol[cols[i]!]!.push(i);

  let rowCap = Math.max(8, Math.min(m + 2, 64));
  let occ = new Uint8Array(numCols * rowCap);
  const pinnedSpine = new Uint8Array(m);
  for (const i of spine) {
    const ci = cols[i]!;
    if (!hasOcc(ci, 0)) {
      rows[i] = 0;
      setOcc(ci, 0, 1);
      pinnedSpine[i] = 1;
    }
  }

  const rest: number[] = [];
  for (let i = 0; i < m; i += 1) if (!pinnedSpine[i]) rest.push(i);
  const unconnected = (i: number) => near[i]!.some(k => rows[eA[k] === i ? eB[k]! : eA[k]!]! >= 0) ? 0 : 1;
  rest.sort((a, b) => {
    const pa = prevRows[a]!, pb = prevRows[b]!;
    const sa = unconnected(a), sb = unconnected(b);
    if (sa !== sb) return sa - sb;
    if (pa >= 0 && pb >= 0 && pa !== pb) return pa - pb;
    if (cols[a]! !== cols[b]!) return cols[a]! - cols[b]!;
    return compareStr(nodes[a]!.key, nodes[b]!.key);
  });

  function ensureRowCap(r: number) {
    if (r < rowCap) return;
    let nextCap = rowCap;
    while (nextCap <= r) nextCap *= 2;
    const next = new Uint8Array(numCols * nextCap);
    for (let c = 0; c < numCols; c += 1) {
      next.set(occ.subarray(c * rowCap, c * rowCap + rowCap), c * nextCap);
    }
    occ = next;
    rowCap = nextCap;
  }

  function hasOcc(c: number, r: number): boolean {
    return r < rowCap && occ[c * rowCap + r] !== 0;
  }

  function setOcc(c: number, r: number, v: 0 | 1) {
    ensureRowCap(r);
    occ[c * rowCap + r] = v;
  }

  function edgeBlockage(x1: number, x2: number, y1: number, y2: number): 0 | 1 | 2 {
    if (x2 - x1 <= 1) return 0;
    let hitA = false, hitB = false;
    const cap = rowCap;
    for (let c = x1 + 1; c < x2; c += 1) {
      const base = c * cap;
      if (occ[base + y1]) hitA = true;
      if (occ[base + y2]) hitB = true;
    }
    if (y1 === y2 && hitA) return 2;
    if (hitA && hitB) return 1;
    return 0;
  }

  function crosses(edge: number, x1: number, y1: number, x2: number, y2: number) {
    return segmentsCross(eX1[edge]!, rows[eA[edge]!]!, eX2[edge]!, rows[eB[edge]!]!, x1, y1, x2, y2);
  }

  function greedyPlace() {
    const edgeActive = new Uint8Array(edgeCount);
    for (let k = 0; k < edgeCount; k += 1) {
      if (rows[eA[k]!]! >= 0 && rows[eB[k]!]! >= 0) edgeActive[k] = 1;
    }

    for (const i of rest) {
      const ci = cols[i]!;
      const oldR = prevRows[i]!;
      const inc: number[] = [];
      for (const k of near[i]!) {
        const other = eA[k] === i ? eB[k]! : eA[k]!;
        if (rows[other]! >= 0) inc.push(k);
      }
      const passing = passingCol[ci]!;
      ensureRowCap(maxRow + 1);

      let bestRow = maxRow + 1;
      let bestScore = Infinity;

      for (let r = 0; r <= maxRow + 1; r += 1) {
        if (occ[ci * rowCap + r]) continue;
        let score = r * 0.05;
        if (oldR >= 0) score += Math.abs(r - oldR) * 0.08;

        for (const f of inc) {
          const fa = eA[f]!, fb = eB[f]!;
          const ro = rows[fa === i ? fb : fa]!;
          const w = eW[f]!;
          score += w * Math.abs(r - ro);
          const fx1 = eX1[f]!, fx2 = eX2[f]!;
          const block = edgeBlockage(fx1, fx2, r, ro);
          if (block === 2) score += w * 2.5;
          else if (block === 1) score += w * 1.5;

          const by1 = fa === i ? r : rows[fa]!;
          const by2 = fb === i ? r : rows[fb]!;
          const ov = overlapEdges[f]!;
          for (let j = 0; j < ov.length; j += 1) {
            const e = ov[j]!;
            if (!edgeActive[e]) continue;
            if (crosses(e, fx1, by1, fx2, by2)) {
              score += 6.0;
            }
          }
        }

        for (const e of passing) {
          if (!edgeActive[e]) continue;
          const ay1 = rows[eA[e]!]!;
          if (ay1 === rows[eB[e]!]! && r === ay1) score += 2.0;
        }

        if (score < bestScore - 1e-9) {
          bestScore = score;
          bestRow = r;
        }
      }

      rows[i] = bestRow;
      setOcc(ci, bestRow, 1);
      if (bestRow > maxRow) maxRow = bestRow;
      for (const k of inc) edgeActive[k] = 1;
    }
  }

  function evaluate(i: number, r: number, maxCross: number): boolean {
    const ci = cols[i]!;
    const inc = near[i]!;
    let cross = 0, dist = 0, blocked = 0;

    for (const f of inc) {
      const fa = eA[f]!, fb = eB[f]!;
      const bx1 = eX1[f]!, bx2 = eX2[f]!;
      const by1 = fa === i ? r : rows[fa]!;
      const by2 = fb === i ? r : rows[fb]!;
      dist += eW[f]! * Math.abs(by1 - by2);
      blocked += edgeBlockage(bx1, bx2, by1, by2);
      const ov = overlapEdges[f]!;
      for (let j = 0; j < ov.length; j += 1) {
        const e = ov[j]!;
        if (crosses(e, bx1, by1, bx2, by2)) {
          cross += 1;
          if (cross > maxCross) return false;
        }
      }
    }

    const passing = passingCol[ci]!;
    for (const e of passing) {
      const ay1 = rows[eA[e]!]!;
      if (ay1 === rows[eB[e]!]! && r === ay1) blocked += 2;
    }

    const oldR = prevRows[i]!;
    const drift = oldR >= 0 ? Math.abs(r - oldR) : 0;
    evalCross = cross;
    evalScore = cross * 100 + blocked * 2 + dist + drift * 0.08 + r * 0.05;
    return true;
  }

  function improveRows() {
    if (edgeCount > 600 || m > 200) return;
    const passes = m > 40 ? 2 : 4;
    for (let pass = 0; pass < passes; pass += 1) {
      let improved = false;

      for (const i of rest) {
        const ci = cols[i]!;
        const oldR = rows[i]!;
        occ[ci * rowCap + oldR] = 0;
        ensureRowCap(maxRow + 1);
        let bestR = oldR;
        evaluate(i, oldR, 0x7fffffff);
        let bestCross = evalCross;
        let bestScore = evalScore;
        const colBase = ci * rowCap;
        for (let r = 0; r <= maxRow + 1; r += 1) {
          if (r === oldR || occ[colBase + r]) continue;
          if (!evaluate(i, r, bestCross)) continue;
          if (evalCross < bestCross || (evalCross === bestCross && evalScore < bestScore - 1e-6)) {
            bestCross = evalCross;
            bestScore = evalScore;
            bestR = r;
          }
        }
        rows[i] = bestR;
        setOcc(ci, bestR, 1);
        if (bestR !== oldR) {
          improved = true;
          if (bestR > maxRow) maxRow = bestR;
        }
      }

      for (const group of byCol) {
        if (group.length < 2) continue;
        for (let a = 0; a < group.length; a += 1) {
          const ia = group[a]!;
          if (pinnedSpine[ia]) continue;
          let ra = rows[ia]!;
          evaluate(ia, ra, 0x7fffffff);
          let beforeACross = evalCross;
          let beforeAScore = evalScore;
          for (let b = a + 1; b < group.length; b += 1) {
            const ib = group[b]!;
            if (pinnedSpine[ib]) continue;
            const rb = rows[ib]!;
            evaluate(ib, rb, 0x7fffffff);
            const beforeBCross = evalCross;
            const beforeBScore = evalScore;
            const totalBeforeCross = beforeACross + beforeBCross;
            rows[ia] = rb;
            rows[ib] = ra;
            if (!evaluate(ia, rb, totalBeforeCross)) {
              rows[ia] = ra;
              rows[ib] = rb;
              continue;
            }
            const afterACross = evalCross;
            const afterAScore = evalScore;
            if (!evaluate(ib, ra, totalBeforeCross - afterACross)) {
              rows[ia] = ra;
              rows[ib] = rb;
              continue;
            }
            const dc = (afterACross + evalCross) - totalBeforeCross;
            const ds = (afterAScore + evalScore) - (beforeAScore + beforeBScore);
            if (dc < 0 || (dc === 0 && ds < -1e-6)) {
              improved = true;
              ra = rb;
              beforeACross = afterACross;
              beforeAScore = afterAScore;
            } else {
              rows[ia] = ra;
              rows[ib] = rb;
            }
          }
        }
      }

      if (!improved) break;
    }
  }

  function compactAndSwapRows() {
    const used = [...new Set(rows)].sort((a, b) => a - b);
    const compact = new Map<number, number>();
    used.forEach((r, idx) => compact.set(r, idx));
    for (let i = 0; i < m; i += 1) rows[i] = compact.get(rows[i]!)!;

    const rowCount = used.length;
    if (rowCount < 2 || rowCount > 60 || edgeCount > 600) return;

    const byRowEdges: number[][] = Array.from({ length: rowCount }, () => []);
    for (let k = 0; k < edgeCount; k += 1) {
      const ra = rows[eA[k]!]!, rb = rows[eB[k]!]!;
      byRowEdges[ra]!.push(k);
      if (rb !== ra) byRowEdges[rb]!.push(k);
    }

    const touchFlag = new Uint8Array(edgeCount);
    const touched = new Int32Array(edgeCount);
    const swapDelta = (r1: number, r2: number) => {
      const swappedRow = (row: number) => row === r1 ? r2 : row === r2 ? r1 : row;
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
        const fa = eA[f]!, fb = eB[f]!, fx1 = eX1[f]!, fx2 = eX2[f]!;
        const fy1 = rows[fa]!, fy2 = rows[fb]!;
        const nfy1 = swappedRow(fy1);
        const nfy2 = swappedRow(fy2);
        const ov = overlapEdges[f]!;
        for (let j = 0; j < ov.length; j += 1) {
          const e = ov[j]!;
          if (touchFlag[e] && e <= f) continue;
          const ea = eA[e]!, eb = eB[e]!;
          const ex1 = eX1[e]!, ex2 = eX2[e]!;
          const ey1 = rows[ea]!, ey2 = rows[eb]!;
          if (segmentsCross(ex1, ey1, ex2, ey2, fx1, fy1, fx2, fy2)) beforeCross += 1;
          const ney1 = swappedRow(ey1);
          const ney2 = swappedRow(ey2);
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
            for (let i = 0; i < m; i += 1) {
              if (rows[i] === r1) rows[i] = r2;
              else if (rows[i] === r2) rows[i] = r1;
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

  greedyPlace();
  improveRows();
  compactAndSwapRows();
  for (let i = 0; i < m; i += 1) nodes[i]!.row = rows[i]!;
}
