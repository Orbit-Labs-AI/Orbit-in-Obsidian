import { apply } from "../markdown/text.ts";
import type { Change } from "../markdown/tree.ts";
import type { Cut } from "../outgoing.ts";
import { wellFormed } from "./helpers.ts";

export interface MappedCut {
  readonly cut: Cut;
  readonly tFrom: number;
  readonly tTo: number;
  readonly shiftBefore: number;
}

export function mapCutsToTextSpans(cuts: readonly Cut[]): readonly MappedCut[] {
  const mapped: MappedCut[] = [];
  let shift = 0;
  for (const cut of cuts) {
    const tFrom = cut.from + shift;
    mapped.push({ cut, tFrom, tTo: tFrom + cut.insert.length, shiftBefore: shift });
    shift += cut.insert.length - (cut.to - cut.from);
  }
  return mapped;
}

export function composeCuts(text1: string, cuts1: readonly Cut[], cuts2: readonly Cut[]): readonly Cut[] {
  const m1 = mapCutsToTextSpans(cuts1);
  const lastM1 = m1.at(-1);
  const totalShift = lastM1 ? lastM1.shiftBefore + lastM1.cut.insert.length - (lastM1.cut.to - lastM1.cut.from) : 0;

  const toSourceStart = (tPos: number): number => {
    let lo = 0;
    let hi = m1.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (m1[mid]!.tTo < tPos) lo = mid + 1;
      else hi = mid;
    }
    if (lo >= m1.length) return tPos - totalShift;
    const item = m1[lo]!;
    if (tPos < item.tFrom) return tPos - item.shiftBefore;
    if ((item.tFrom < item.tTo && tPos === item.tTo) || item.cut.does === "brought in") return item.cut.to;
    return item.cut.from;
  };

  const toSourceEnd = (tPos: number): number => {
    let lo = 0;
    let hi = m1.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (m1[mid]!.tFrom < tPos) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) {
      const prev = m1[lo - 1]!;
      if (tPos <= prev.tTo && prev.tFrom < prev.tTo) return prev.cut.to;
    }
    if (lo < m1.length && m1[lo]!.tFrom === tPos && m1[lo]!.tTo === tPos) {
      let k = lo;
      while (k + 1 < m1.length && m1[k + 1]!.tFrom === tPos && m1[k + 1]!.tTo === tPos) k++;
      return m1[k]!.cut.to;
    }
    return lo >= m1.length ? tPos - totalShift : tPos - m1[lo]!.shiftBefore;
  };

  const groups: { sFrom: number; sTo: number; tFrom: number; tTo: number; c2s: Cut[]; primary: Cut }[] = [];
  for (const c2 of cuts2) {
    let tFrom = c2.from;
    let tTo = c2.to;
    let sFrom = toSourceStart(tFrom);
    let sTo = toSourceEnd(tTo);
    let lo = 0;
    let hi = m1.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (m1[mid]!.cut.to <= sFrom) lo = mid + 1;
      else hi = mid;
    }
    for (let k = lo; k < m1.length && m1[k]!.cut.from < sTo; k++) {
      const item = m1[k]!;
      if (item.cut.does === "brought in") continue;
      if (item.cut.from < sFrom) sFrom = item.cut.from;
      if (item.cut.to > sTo) sTo = item.cut.to;
      if (item.tFrom < tFrom) tFrom = item.tFrom;
      if (item.tTo > tTo) tTo = item.tTo;
    }
    const last = groups.at(-1);
    if (last && sFrom <= last.sTo) {
      last.sTo = Math.max(last.sTo, sTo);
      last.tTo = Math.max(last.tTo, tTo);
      last.c2s.push(c2);
    } else {
      groups.push({ sFrom, sTo, tFrom, tTo, c2s: [c2], primary: c2 });
    }
  }

  const out: Cut[] = [];
  for (let ci = 0, gi = 0; ci < cuts1.length || gi < groups.length;) {
    const g = groups[gi];
    const c1 = cuts1[ci];
    if (c1 && (!g || c1.to <= g.sFrom)) { out.push(c1); ci++; continue; }
    if (c1 && g && c1.from < g.sTo) { ci++; continue; }
    if (g) {
      const localEdits: Change[] = g.c2s.map(c => ({ from: c.from - g.tFrom, to: c.to - g.tFrom, insert: c.insert }));
      const insert = wellFormed(apply(text1.slice(g.tFrom, g.tTo), localEdits));
      out.push({
        from: g.sFrom,
        to: g.sTo,
        insert,
        kind: g.primary.kind,
        does: insert === "" ? "out" : "changed",
        what: g.primary.what,
        ...(g.primary.goes !== undefined ? { goes: g.primary.goes } : {}),
        ...(g.primary.ref !== undefined ? { ref: g.primary.ref } : {}),
      });
      gi++;
    }
  }
  return out;
}
