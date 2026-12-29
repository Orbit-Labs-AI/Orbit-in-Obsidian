import type { StepRow } from "./map.ts";
import type { GraphRead, Steps } from "./read.ts";
import { at, isDropped, isOpen } from "./relations.ts";

const empty: readonly StepRow[] = Object.freeze([]);

function treeOrder(parents: Int32Array): number[] {
  const n = parents.length;
  const remaining = new Int32Array(n);
  const order: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const p = at(parents, i);
    if (p >= 0) remaining[p] = at(remaining, p) + 1;
  }
  for (let i = 0; i < n; i += 1) if (remaining[i] === 0) order.push(i);
  for (let head = 0; head < order.length; head += 1) {
    const p = at(parents, order[head]!);
    if (p < 0) continue;
    remaining[p] = at(remaining, p) - 1;
    if (remaining[p] === 0) order.push(p);
  }
  return order;
}

function walk(starts: Iterable<number>, arcs: readonly (readonly number[])[], minStep?: number, spans?: readonly (Steps | undefined)[], n = 0): Set<number> {
  const seen = new Set<number>();
  const queue: number[] = [];
  for (const s of starts) {
    if (seen.has(s)) continue;
    seen.add(s);
    queue.push(s);
  }
  for (let head = 0; head < queue.length; head += 1) {
    const u = queue[head]!;
    for (const v of arcs[u]!) {
      if (seen.has(v)) continue;
      if (minStep !== undefined && spans) {
        const span = spans[v >= n ? v - n : v];
        if (span && span.to < minStep) continue;
      }
      seen.add(v);
      queue.push(v);
    }
  }
  return seen;
}

function longestShownChain(
  n: number,
  before: readonly (readonly number[])[],
  after: readonly (readonly number[])[],
  isLeaf: Uint8Array,
  inShown: Uint8Array,
  preferred: ReadonlySet<number>,
): number[] {
  const size = before.length;
  const indeg = new Int32Array(size);
  const topo: number[] = [];
  for (let i = 0; i < size; i += 1) {
    indeg[i] = before[i]!.length;
    if (indeg[i] === 0) topo.push(i);
  }
  for (let head = 0; head < topo.length; head += 1) {
    const u = topo[head]!;
    for (const v of after[u]!) {
      indeg[v] = at(indeg, v) - 1;
      if (indeg[v] === 0) topo.push(v);
    }
  }
  const best = new Int32Array(size);
  const tail = new Int32Array(size).fill(-1);
  const prev = new Int32Array(n).fill(-1);
  let end = -1;
  let endScore = 0;
  let endPref = 0;
  for (const u of topo) {
    let maxLen = 0;
    let maxPref = 0;
    let from = -1;
    for (const p of before[u]!) {
      const len = at(best, p);
      const t = at(tail, p);
      const pref = t >= 0 && preferred.has(t) ? 1 : 0;
      if (len > maxLen || (len === maxLen && len > 0 && (pref > maxPref || (pref === maxPref && (from < 0 || (t >= 0 && t < from)))))) {
        maxLen = len;
        maxPref = pref;
        from = t;
      }
    }
    if (u < n && isLeaf[u] && inShown[u]) {
      const nextLen = maxLen + 1;
      const nextPref = preferred.has(u) ? 1 : 0;
      best[u] = nextLen;
      prev[u] = from;
      tail[u] = u;
      if (nextLen > endScore || (nextLen === endScore && (nextPref > endPref || (nextPref === endPref && (end < 0 || u < end))))) {
        endScore = nextLen;
        endPref = nextPref;
        end = u;
      }
    } else {
      best[u] = maxLen;
      tail[u] = from;
    }
  }
  if (end < 0) return [];
  const chain: number[] = [];
  for (let cur = end; cur >= 0; cur = at(prev, cur)) chain.push(cur);
  return chain.reverse();
}

export function wayOf(read: GraphRead, of: string | null, shown?: ReadonlySet<string>): readonly StepRow[] {
  const { tasks, index, parents } = read.relations;
  const n = tasks.length;
  if (n === 0 || (shown && shown.size === 0)) return empty;

  const spans: (Steps | undefined)[] = new Array(n);
  const children: number[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i += 1) {
    spans[i] = read.steps(at(tasks, i).id);
    const p = at(parents, i);
    if (p >= 0) children[p]!.push(i);
  }

  const isLeaf = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    if (spans[i] && !children[i]!.some(c => spans[c] !== undefined)) isLeaf[i] = 1;
  }

  const exit = (i: number) => (isLeaf[i] ? i : n + i);
  const size = 2 * n;
  const before: number[][] = Array.from({ length: size }, () => []);
  const after: number[][] = Array.from({ length: size }, () => []);
  const link = (to: number, from: number) => {
    before[to]!.push(from);
    after[from]!.push(to);
  };

  for (let i = 0; i < n; i += 1) {
    if (!spans[i]) continue;
    const p = at(parents, i);
    if (p >= 0 && spans[p]) {
      link(i, p);
      link(exit(p), exit(i));
    }
    const task = at(tasks, i);
    if (!isDropped(task)) {
      for (const req of task.prerequisites) {
        const j = index.get(req);
        if (j !== undefined && spans[j] && isOpen(at(tasks, j))) link(i, exit(j));
      }
    }
  }

  const order = treeOrder(parents);
  const openLeaves: number[][] = Array.from({ length: n }, () => []);
  const hasUnhealthyOpen = new Uint8Array(n);
  for (const i of order) {
    if (isLeaf[i]) openLeaves[i]!.push(i);
    else if (!spans[i] && isOpen(at(tasks, i))) hasUnhealthyOpen[i] = 1;
    const p = at(parents, i);
    if (p >= 0) {
      if (hasUnhealthyOpen[i]) hasUnhealthyOpen[p] = 1;
      for (const leaf of openLeaves[i]!) openLeaves[p]!.push(leaf);
    }
  }

  const leavesOf = (nodes: ReadonlySet<number>): number[] => {
    const out: number[] = [];
    for (const u of nodes) if (u < n && isLeaf[u]) out.push(u);
    return out;
  };

  const forbidden = new Set<number>();
  const globalChainIds = read.chain().tasks;
  let anchorIds: readonly string[] = globalChainIds;
  let focusSpan: Steps | null = null;
  const included = new Set<number>();

  if (of !== null) {
    const target = index.get(of);
    if (target === undefined || !spans[target]) return empty;
    focusSpan = spans[target]!;
    for (let up = at(parents, target); up >= 0; up = at(parents, up)) forbidden.add(up);
    const hereLeaves = openLeaves[target]!;
    for (const leaf of hereLeaves) included.add(leaf);
    for (const leaf of leavesOf(walk([target, ...hereLeaves], before))) included.add(leaf);
    for (const leaf of leavesOf(walk([exit(target), ...hereLeaves], after))) included.add(leaf);
  } else {
    let starts: number[];
    if (!shown) {
      starts = globalChainIds.map(id => index.get(id)).filter((i): i is number => i !== undefined && spans[i] !== undefined);
    } else if (globalChainIds.length > 0 && globalChainIds.every(id => shown.has(id))) {
      starts = globalChainIds.map(id => index.get(id)).filter((i): i is number => i !== undefined && spans[i] !== undefined);
    } else {
      const inShown = new Uint8Array(n);
      for (let i = 0; i < n; i += 1) if (shown.has(at(tasks, i).id)) inShown[i] = 1;
      const preferred = new Set<number>();
      for (const id of globalChainIds) {
        const idx = index.get(id);
        if (idx !== undefined) preferred.add(idx);
      }
      starts = longestShownChain(n, before, after, isLeaf, inShown, preferred);
      anchorIds = starts.map(i => at(tasks, i).id);
    }
    if (starts.length === 0) return empty;
    for (const s of starts) if (isLeaf[s]) included.add(s);
    for (const leaf of leavesOf(walk(starts, before))) included.add(leaf);
    for (const leaf of leavesOf(walk(starts.map(exit), after))) included.add(leaf);
  }

  if (shown) {
    for (const leaf of [...included]) {
      if (!shown.has(at(tasks, leaf).id)) included.delete(leaf);
    }
  }
  if (included.size === 0) return empty;

  const byStep = new Map<number, Set<number>>();
  for (const leaf of included) {
    const step = spans[leaf]!.from;
    let bucket = byStep.get(step);
    if (!bucket) byStep.set(step, bucket = new Set());
    bucket.add(leaf);
  }

  const anchorSet = new Set(anchorIds);
  const steps = [...byStep.keys()].sort((a, b) => a - b);

  type BuiltRow = {
    readonly step: number;
    readonly items: readonly number[];
    readonly leaves: readonly number[];
  };

  const built: BuiltRow[] = steps.map(step => {
    const rowLeaves = byStep.get(step)!;
    const rowItems = new Set<number>(rowLeaves);
    const dropDescendants = (root: number) => {
      const stack = [...children[root]!];
      while (stack.length > 0) {
        const cur = stack.pop()!;
        rowItems.delete(cur);
        for (const c of children[cur]!) stack.push(c);
      }
    };
    for (const i of order) {
      if (isLeaf[i] || !spans[i]) continue;
      if (spans[i]!.from !== step || spans[i]!.to !== step) continue;
      if (forbidden.has(i) || hasUnhealthyOpen[i]) continue;
      const task = at(tasks, i);
      if (!isOpen(task) || task.conflicted) continue;
      if (shown && !shown.has(task.id)) continue;
      const leaves = openLeaves[i]!;
      if (leaves.length === 0 || !leaves.every(leaf => rowLeaves.has(leaf))) continue;
      dropDescendants(i);
      rowItems.add(i);
    }
    const items = [...rowItems].sort((a, b) => {
      const aId = at(tasks, a).id;
      const bId = at(tasks, b).id;
      const aFocus = of !== null && aId === of ? 0 : 1;
      const bFocus = of !== null && bId === of ? 0 : 1;
      if (aFocus !== bFocus) return aFocus - bFocus;
      const aAnchor = anchorSet.has(aId) ? 0 : 1;
      const bAnchor = anchorSet.has(bId) ? 0 : 1;
      if (aAnchor !== bAnchor) return aAnchor - bAnchor;
      return a - b;
    });
    return { step, items, leaves: [...rowLeaves] };
  });

  const rows: StepRow[] = built.map((row, rowIndex) => {
    let meets = false;
    if (row.items.length >= 2 && rowIndex + 1 < built.length) {
      const next = built[rowIndex + 1]!;
      meets = next.leaves.length > 0 && next.leaves.every(target => {
        const ancestors = walk([target], before, row.step, spans, n);
        return row.leaves.every(leaf => ancestors.has(leaf));
      });
    }
    const side: StepRow["side"] = focusSpan !== null
      ? (row.step < focusSpan.from ? "before" : row.step > focusSpan.to ? "after" : "here")
      : (rowIndex === 0 ? "here" : "after");
    return Object.freeze({
      step: row.step,
      tasks: Object.freeze(row.items.map(i => at(tasks, i).id)),
      side,
      meets,
    });
  });

  return Object.freeze(rows);
}
