import type { MapFault, Tie } from "../../../shared/graph/map.ts";
import type { Cycle, GraphRead, GraphTask, Steps } from "../../../shared/graph/read.ts";
import { isDropped, isKnownState, isOpen } from "../../../shared/graph/relations.ts";
import { stepToTie } from "../ties.ts";

const EXTERNAL_PREFIXES = ["decision:", "review:", "github:"];
const REL = 1e-10;

export const isExternal = (id: string, task?: GraphTask) =>
  task?.kind === "other" || EXTERNAL_PREFIXES.some(prefix => id.startsWith(prefix));

export const compareStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export const compareDue = (a: string | null, b: string | null) => {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? -1 : 1;
};

const estimated = (task: GraphTask) =>
  typeof task.estimate === "number" && Number.isFinite(task.estimate) && task.estimate > 0;

const cleanNumber = (value: number) =>
  Math.abs(value) <= Math.abs(value) * REL ? 0 : Number(value.toPrecision(12));

export interface Prepared {
  readonly read: GraphRead;
  readonly tasks: readonly GraphTask[];
  readonly index: ReadonlyMap<string, number>;
  readonly parents: Int32Array;
  readonly treeOrder: readonly number[];
  readonly children: readonly (readonly number[])[];
  readonly isFaulty: Uint8Array;
  readonly hasFaultySub: Uint8Array;
  readonly steps: readonly (Steps | undefined)[];
  readonly healthyOpen: Uint8Array;
  readonly hasHealthyOpenChild: Uint8Array;
  readonly partsDone: Int32Array;
  readonly partsAll: Int32Array;
  readonly openPrereqs: readonly (readonly number[])[];
  readonly openFollowers: readonly (readonly number[])[];
  readonly closedPrereqs: readonly (readonly number[])[];
  readonly faultyPrereqs: readonly (readonly number[])[];
  readonly isNow: Uint8Array;
  readonly daysKnown: Uint8Array;
  readonly daysValue: Float64Array;
  readonly allFaults: readonly MapFault[];
  readonly faultByTask: ReadonlyMap<string, readonly MapFault[]>;
  readonly goalIndices: readonly number[];
}

const cache = new WeakMap<GraphRead, Prepared>();

function cycleCut(cycle: Cycle): Tie | null {
  const candidates: Tie[] = [];
  for (let k = 0; k < cycle.via.length; k += 1) {
    const tie = stepToTie(cycle.via[k]!, cycle.path[k]!, cycle.path[k + 1]!, true);
    if (tie) candidates.push(tie);
  }
  if (!candidates.length) return null;
  const rank = (kind: Tie["kind"]) => (kind === "blocks" ? 0 : kind === "parent" ? 1 : 2);
  candidates.sort((x, y) => rank(x.kind) - rank(y.kind) || compareStr(x.from, y.from) || compareStr(x.to, y.to));
  return candidates[0]!;
}

function faultRank(fault: MapFault): number {
  if (fault.is === "loop") return 0;
  if (fault.is === "duplicate") return 1;
  if (fault.is === "conflicted") return 2;
  return 3;
}

function faultKey(fault: MapFault): string {
  return fault.is === "loop" ? fault.path.join("\0") : fault.task;
}

export function compareFaults(a: MapFault, b: MapFault): number {
  return faultRank(a) - faultRank(b) || compareStr(faultKey(a), faultKey(b));
}

function computeDays(
  read: GraphRead,
  tasks: readonly GraphTask[],
  index: ReadonlyMap<string, number>,
  parents: Int32Array,
  children: readonly (readonly number[])[],
  isFaulty: Uint8Array,
  healthyOpen: Uint8Array,
  hasHealthyOpenChild: Uint8Array,
  openPrereqs: readonly (readonly number[])[],
  faultyPrereqs: readonly (readonly number[])[],
) {
  const n = tasks.length;
  const hasGap = new Uint8Array(n);
  for (const issue of read.issues) {
    if (issue.code === "missing") {
      const idx = index.get(issue.id);
      if (idx !== undefined) hasGap[idx] = 1;
    } else if (issue.code === "missingParent") {
      const idx = index.get(issue.id);
      if (idx !== undefined && read.task(issue.id)?.waitingFor.some(w => w.reason === "missing")) {
        hasGap[idx] = 1;
      }
    }
  }
  for (let i = 0; i < n; i += 1) {
    if (isFaulty[i] || faultyPrereqs[i]!.length > 0) hasGap[i] = 1;
  }

  const size = 2 * n;
  const before: number[][] = Array.from({ length: size }, () => []);
  const after: number[][] = Array.from({ length: size }, () => []);
  const indeg = new Int32Array(size);
  const link = (to: number, from: number) => {
    before[to]!.push(from);
    after[from]!.push(to);
    indeg[to] = indeg[to]! + 1;
  };

  for (let i = 0; i < n; i += 1) {
    if (!healthyOpen[i]) continue;
    const p = parents[i]!;
    if (p >= 0 && healthyOpen[p]) {
      link(i, p);
      link(n + p, n + i);
    }
    if (!hasHealthyOpenChild[i]) link(n + i, i);
    else if (!children[i]!.some(c => healthyOpen[c])) link(n + i, i);
    for (const pr of openPrereqs[i]!) {
      link(i, n + pr);
    }
  }

  const topo: number[] = [];
  for (let i = 0; i < size; i += 1) if (indeg[i] === 0) topo.push(i);
  for (let head = 0; head < topo.length; head += 1) {
    const u = topo[head]!;
    for (const v of after[u]!) {
      indeg[v] = indeg[v]! - 1;
      if (indeg[v] === 0) topo.push(v);
    }
  }

  const known = new Uint8Array(size);
  const finish = new Float64Array(size);
  for (const node of topo) {
    const i = node >= n ? node - n : node;
    if (!healthyOpen[i]) continue;
    let ok = hasGap[i] === 0 ? 1 : 0;
    let best = 0;
    for (const prev of before[node]!) {
      if (!known[prev]) ok = 0;
      if (finish[prev]! > best) best = finish[prev]!;
    }
    if (node >= n) {
      if (!hasHealthyOpenChild[i]) {
        const task = tasks[i]!;
        if (!estimated(task)) ok = 0;
        else best += task.estimate!;
      } else {
        if (!known[i]) ok = 0;
        if (finish[i]! > best) best = finish[i]!;
      }
    }
    known[node] = ok;
    finish[node] = best;
  }

  const daysKnown = new Uint8Array(n);
  const daysValue = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    daysKnown[i] = known[n + i]!;
    daysValue[i] = known[n + i] ? cleanNumber(finish[n + i]!) : 0;
  }
  return { daysKnown, daysValue };
}

export function prepare(read: GraphRead): Prepared {
  const existing = cache.get(read);
  if (existing) return existing;

  const { tasks, index, parents, cycles, duplicates } = read.relations;
  const n = tasks.length;
  const isFaulty = new Uint8Array(n);
  const allFaults: MapFault[] = [];
  const faultByTask = new Map<string, MapFault[]>();
  const addFault = (id: string, fault: MapFault) => {
    let list = faultByTask.get(id);
    if (!list) faultByTask.set(id, list = []);
    if (!list.includes(fault)) list.push(fault);
  };

  for (const cycle of cycles) {
    const fault: MapFault = { is: "loop", path: cycle.path, via: cycle.via, cut: cycleCut(cycle) };
    allFaults.push(fault);
    for (const member of cycle.members) {
      const idx = index.get(member);
      if (idx !== undefined) isFaulty[idx] = 1;
      addFault(member, fault);
    }
  }

  for (let i = 0; i < n; i += 1) {
    const task = tasks[i]!;
    let kind: "duplicate" | "conflicted" | "unknownState" | null = null;
    if (duplicates.has(task.id)) kind = "duplicate";
    else if (task.conflicted) kind = "conflicted";
    else if (!isKnownState(task.state)) kind = "unknownState";
    if (!kind) continue;
    isFaulty[i] = 1;
    const fault: MapFault = { is: kind, task: task.id };
    allFaults.push(fault);
    addFault(task.id, fault);
  }
  allFaults.sort(compareFaults);
  for (const list of faultByTask.values()) list.sort(compareFaults);

  const children: number[][] = Array.from({ length: n }, () => []);
  const childLeft = new Int32Array(n);
  for (let i = 0; i < n; i += 1) {
    const p = parents[i]!;
    if (p >= 0) {
      children[p]!.push(i);
      childLeft[p] = childLeft[p]! + 1;
    }
  }
  for (let i = 0; i < n; i += 1) {
    if (children[i]!.length > 1) children[i]!.sort((a, b) => compareStr(tasks[a]!.id, tasks[b]!.id));
  }

  const treeOrder: number[] = [];
  for (let i = 0; i < n; i += 1) if (childLeft[i] === 0) treeOrder.push(i);
  for (let k = 0; k < treeOrder.length; k += 1) {
    const i = treeOrder[k]!, p = parents[i]!;
    if (p >= 0) {
      childLeft[p] = childLeft[p]! - 1;
      if (childLeft[p] === 0) treeOrder.push(p);
    }
  }

  const steps: (Steps | undefined)[] = new Array(n);
  const healthyOpen = new Uint8Array(n);
  const hasHealthyOpenChild = new Uint8Array(n);
  const hasFaultySub = new Uint8Array(n);
  const partsDone = new Int32Array(n);
  const partsAll = new Int32Array(n);

  for (const i of treeOrder) {
    const task = tasks[i]!;
    const kids = children[i]!;
    if (!isFaulty[i]) steps[i] = read.steps(task.id);
    if (isFaulty[i]) hasFaultySub[i] = 1;
    if (kids.length) {
      let done = 0, all = 0, openKid = 0, faultyKid = 0;
      for (const c of kids) {
        if (healthyOpen[c]) openKid = 1;
        if (hasFaultySub[c]) faultyKid = 1;
        if (children[c]!.length) {
          done += partsDone[c]!;
          all += partsAll[c]!;
        } else if (!isFaulty[c] && !isDropped(tasks[c]!)) {
          all += 1;
          if (tasks[c]!.state === "done") done += 1;
        }
      }
      partsDone[i] = done;
      partsAll[i] = all;
      hasHealthyOpenChild[i] = openKid;
      if (faultyKid) hasFaultySub[i] = 1;
    }
    const blockedByOnlyFaultyParts = kids.length > 0 && !hasHealthyOpenChild[i] && hasFaultySub[i] === 1;
    if (!isFaulty[i] && !blockedByOnlyFaultyParts && steps[i] !== undefined && (isOpen(task) || hasHealthyOpenChild[i])) {
      healthyOpen[i] = 1;
    }
  }

  const openPrereqs: number[][] = Array.from({ length: n }, () => []);
  const openFollowers: number[][] = Array.from({ length: n }, () => []);
  const closedPrereqs: number[][] = Array.from({ length: n }, () => []);
  const faultyPrereqs: number[][] = Array.from({ length: n }, () => []);

  for (let i = 0; i < n; i += 1) {
    const task = tasks[i]!;
    for (const pid of task.prerequisites) {
      const j = index.get(pid);
      if (j === undefined) continue;
      if (isFaulty[j] || (!healthyOpen[j] && hasFaultySub[j])) {
        faultyPrereqs[i]!.push(j);
      } else if (healthyOpen[j] && isOpen(tasks[j]!)) {
        if (healthyOpen[i] && !isDropped(task)) {
          openPrereqs[i]!.push(j);
          openFollowers[j]!.push(i);
        }
      } else {
        closedPrereqs[i]!.push(j);
      }
    }
  }

  const hasStart = new Uint8Array(n);
  for (let k = treeOrder.length - 1; k >= 0; k -= 1) {
    const i = treeOrder[k]!, p = parents[i]!, task = tasks[i]!;
    if ((p >= 0 && hasStart[p] && !isDropped(tasks[p]!)) || (task.start !== undefined && task.state !== "running" && !isDropped(task))) {
      hasStart[i] = 1;
    }
  }

  const isNow = new Uint8Array(n);
  for (const id of read.beginnings) {
    const i = index.get(id);
    if (i === undefined || isFaulty[i] || !healthyOpen[i]) continue;
    const task = tasks[i]!;
    if (isExternal(id, task)) continue;
    if (hasStart[i] && task.state !== "running" && read.task(id)?.waitingUntil !== undefined) continue;
    isNow[i] = 1;
  }

  const { daysKnown, daysValue } = computeDays(
    read, tasks, index, parents, children, isFaulty, healthyOpen, hasHealthyOpenChild, openPrereqs, faultyPrereqs,
  );

  const goalIndices: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const task = tasks[i]!;
    if (!healthyOpen[i] || !isOpen(task) || isExternal(task.id, task)) continue;
    const p = parents[i]!;
    if (p >= 0 && healthyOpen[p] && isOpen(tasks[p]!)) continue;
    if (openFollowers[i]!.length > 0) continue;
    if (children[i]!.length > 0 || openPrereqs[i]!.length > 0) goalIndices.push(i);
  }

  const prepared: Prepared = {
    read, tasks, index, parents, treeOrder, children, isFaulty, hasFaultySub, steps, healthyOpen,
    hasHealthyOpenChild, partsDone, partsAll, openPrereqs, openFollowers, closedPrereqs, faultyPrereqs,
    isNow, daysKnown, daysValue, allFaults, faultByTask, goalIndices,
  };
  cache.set(read, prepared);
  return prepared;
}

export function collectWayArray(prep: Prepared, goalIdx: number, marks: Int32Array, stamp: number): number[] {
  const { parents, children, tasks, isFaulty, healthyOpen, openPrereqs } = prep;
  const ancStamp = -stamp;
  const ancestors: number[] = [];
  for (let p = parents[goalIdx]!; p >= 0; p = parents[p]!) {
    marks[p] = ancStamp;
    ancestors.push(p);
  }

  marks[goalIdx] = stamp;
  const queue = [goalIdx];
  const add = (idx: number) => {
    if (!healthyOpen[idx] || marks[idx] === stamp) return;
    marks[idx] = stamp;
    queue.push(idx);
  };

  for (const a of ancestors) {
    if (isFaulty[a] || isDropped(tasks[a]!)) continue;
    for (const pr of openPrereqs[a]!) add(pr);
  }

  for (let head = 0; head < queue.length; head += 1) {
    const u = queue[head]!;
    for (const c of children[u]!) add(c);
    for (const pr of openPrereqs[u]!) add(pr);
    for (let a = parents[u]!; a >= 0; a = parents[a]!) {
      if (marks[a] === stamp || marks[a] === ancStamp || isFaulty[a] || isDropped(tasks[a]!)) continue;
      for (const pr of openPrereqs[a]!) add(pr);
    }
  }
  return queue;
}

export function buildChain(prep: Prepared, goalIdx: number, way: ReadonlySet<number>): { readonly chain: readonly string[]; readonly days: number | null } {
  const { read, tasks, index, parents, children, isFaulty, hasHealthyOpenChild, openPrereqs, steps } = prep;
  const rawChain = read.chain(tasks[goalIdx]!.id);
  const rawValid = rawChain.tasks.length > 0 && rawChain.tasks.every(id => {
    const idx = index.get(id);
    return idx !== undefined && !isFaulty[idx] && way.has(idx);
  });
  if (rawValid) return { chain: rawChain.tasks, days: rawChain.days };

  const leaves = [...way].filter(u => !hasHealthyOpenChild[u]);
  leaves.sort((a, b) => steps[a]!.to - steps[b]!.to || compareStr(tasks[a]!.id, tasks[b]!.id));
  const bestLen = new Map<number, number>();
  const prevLeaf = new Map<number, number>();
  const bestEndIn = new Map<number, number>();
  const maxLeafIn = (u: number): number | undefined => {
    if (bestEndIn.has(u)) return bestEndIn.get(u);
    if (!hasHealthyOpenChild[u]) return u;
    let best: number | undefined, bestL = -1;
    for (const c of children[u]!) {
      if (!way.has(c)) continue;
      const cand = maxLeafIn(c);
      if (cand === undefined) continue;
      const l = bestLen.get(cand) ?? 0;
      if (l > bestL || (l === bestL && best !== undefined && compareStr(tasks[cand]!.id, tasks[best]!.id) < 0)) {
        bestL = l;
        best = cand;
      }
    }
    if (best !== undefined) bestEndIn.set(u, best);
    return best;
  };

  let endLeaf = -1, endLen = 0;
  for (const u of leaves) {
    let bestP = -1, bestPLen = 0;
    for (let a = u; a >= 0; a = parents[a]!) {
      if (a !== u && (isFaulty[a] || isDropped(tasks[a]!))) break;
      for (const pr of openPrereqs[a]!) {
        if (!way.has(pr) || steps[pr]!.to >= steps[u]!.from) continue;
        const pl = maxLeafIn(pr);
        if (pl === undefined) continue;
        const l = bestLen.get(pl) ?? 0;
        if (l > bestPLen || (l === bestPLen && bestP >= 0 && compareStr(tasks[pl]!.id, tasks[bestP]!.id) < 0)) {
          bestPLen = l;
          bestP = pl;
        }
      }
    }
    const len = bestPLen + 1;
    bestLen.set(u, len);
    if (bestP >= 0) prevLeaf.set(u, bestP);
    if (len > endLen || (len === endLen && endLeaf >= 0 && compareStr(tasks[u]!.id, tasks[endLeaf]!.id) < 0)) {
      endLen = len;
      endLeaf = u;
    }
  }

  const built: string[] = [];
  for (let at = endLeaf; at >= 0; at = prevLeaf.get(at) ?? -1) built.push(tasks[at]!.id);
  return { chain: built.reverse(), days: null };
}
