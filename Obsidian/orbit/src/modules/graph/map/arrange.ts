import { isDropped, isKnownState, isOpen } from "../../../shared/graph/relations.ts";
import type { Cycle, GraphRead, GraphTask, Steps } from "../../../shared/graph/read.ts";
import type {
  CausesMap, GoalsAsk, MapAsk, MapFault, MapGoal, MapItem, MapLine, Tie,
} from "../../../shared/graph/map.ts";

export type { CausesMap, GoalsAsk, MapAsk, MapFault, MapGoal, MapItem, MapLine, Tie };

const MORE_MIN = 3;
const EXTERNAL_PREFIXES = ["decision:", "review:", "github:"];
const REL = 1e-10;

const isExternal = (id: string, task?: GraphTask) =>
  task?.kind === "other" || EXTERNAL_PREFIXES.some(prefix => id.startsWith(prefix));

const compareStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const compareDue = (a: string | null, b: string | null) => {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? -1 : 1;
};

const estimated = (task: GraphTask) =>
  typeof task.estimate === "number" && Number.isFinite(task.estimate) && task.estimate > 0;

const cleanNumber = (value: number) =>
  Math.abs(value) <= Math.abs(value) * REL ? 0 : Number(value.toPrecision(12));

interface Prepared {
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
    const a = cycle.path[k]!, b = cycle.path[k + 1]!, step = cycle.via[k]!;
    if (step === "waitsFor") candidates.push({ kind: "blocks", from: b, to: a });
    else if (step === "partOf") candidates.push({ kind: "parent", from: b, to: a });
    else if (step === "contains") candidates.push({ kind: "parent", from: a, to: b });
    else candidates.push({ kind: "related", from: a < b ? a : b, to: a < b ? b : a });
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

function compareFaults(a: MapFault, b: MapFault): number {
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

function prepare(read: GraphRead): Prepared {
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

function collectWayArray(prep: Prepared, goalIdx: number, marks: Int32Array, stamp: number): number[] {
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

function buildChain(prep: Prepared, goalIdx: number, way: ReadonlySet<number>): { readonly chain: readonly string[]; readonly days: number | null } {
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

export function faultsOf(read: GraphRead): readonly MapFault[] {
  return prepare(read).allFaults;
}

export function goalsOf(read: GraphRead, ask: GoalsAsk): readonly MapGoal[] {
  const prep = prepare(read);
  const { tasks, parents, treeOrder, children, isFaulty, healthyOpen, openPrereqs, isNow, steps, partsDone, partsAll, daysKnown, daysValue, goalIndices } = prep;
  const n = tasks.length;
  const shownSet = ask.shown === null ? null : new Set(ask.shown);

  const dues: (string | null)[] = new Array(n);
  for (let i = 0; i < n; i += 1) dues[i] = healthyOpen[i] ? ask.due(tasks[i]!.id) : null;

  const maxDescDue: (string | null)[] = new Array(n).fill(null);
  for (const i of treeOrder) {
    if (!healthyOpen[i]) continue;
    let best = dues[i]!;
    for (const c of children[i]!) {
      if (!healthyOpen[c]) continue;
      const cd = maxDescDue[c]!;
      if (cd !== null && (best === null || cd > best)) best = cd;
    }
    maxDescDue[i] = best;
  }

  const maxAncPrereqDue: (string | null)[] = new Array(n).fill(null);
  for (let k = treeOrder.length - 1; k >= 0; k -= 1) {
    const i = treeOrder[k]!;
    if (!healthyOpen[i]) continue;
    const p = parents[i]!;
    let best = p >= 0 && !isFaulty[p] && !isDropped(tasks[p]!) ? maxAncPrereqDue[p]! : null;
    for (const pr of openPrereqs[i]!) {
      const dp = dues[pr]!;
      if (dp !== null && (best === null || dp > best)) best = dp;
    }
    maxAncPrereqDue[i] = best;
  }

  const ownLate = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    if (!healthyOpen[i]) continue;
    const di = dues[i]!;
    if (di === null) continue;
    const mp = maxAncPrereqDue[i]!;
    if (mp !== null && di < mp) { ownLate[i] = 1; continue; }
    const md = maxDescDue[i]!;
    if (md !== null && di < md) ownLate[i] = 1;
  }

  const marks = new Int32Array(n);
  let stamp = 0;
  const goals: MapGoal[] = [];

  for (const goalIdx of goalIndices) {
    stamp += 1;
    const way = collectWayArray(prep, goalIdx, marks, stamp);
    if (shownSet !== null) {
      let visible = false;
      for (const u of way) {
        if (shownSet.has(tasks[u]!.id)) { visible = true; break; }
      }
      if (!visible) continue;
    }

    const goalDue = dues[goalIdx]!;
    let now = 0;
    let late = false;
    for (const u of way) {
      if (isNow[u]) now += 1;
      if (!late) {
        if (ownLate[u]) late = true;
        else if (u !== goalIdx && goalDue !== null && dues[u] !== null && dues[u]! > goalDue) late = true;
      }
    }

    const taskId = tasks[goalIdx]!.id;
    goals.push({
      task: taskId,
      project: ask.project(taskId),
      due: goalDue,
      steps: steps[goalIdx]!.to,
      now,
      parts: { done: partsDone[goalIdx]!, all: partsAll[goalIdx]! },
      days: daysKnown[goalIdx] ? daysValue[goalIdx]! : null,
      late,
    });
  }

  goals.sort((a, b) => compareDue(a.due, b.due) || compareStr(a.task, b.task));
  return goals;
}

interface RawNode {
  readonly key: string;
  readonly is: MapItem["is"];
  readonly task: string;
  readonly tasks?: readonly string[];
  readonly parts?: { readonly done: number; readonly all: number };
  readonly step: number;
  readonly outside: boolean;
  readonly late: boolean;
  column: number;
  row: number;
}

interface RawEdge {
  readonly from: string;
  readonly to: string;
  readonly src: string;
  readonly dst: string;
  readonly deciding: boolean;
  readonly late: boolean;
}

interface PlaceEdge {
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

function placeRows(
  nodes: RawNode[],
  edges: readonly PlaceEdge[],
  spine: ReadonlySet<number>,
  prevRow: ReadonlyMap<string, number>,
) {
  const m = nodes.length;
  if (m === 0) return;

  const cols = Int32Array.from(nodes, n => n.column);
  const rows = new Int32Array(m).fill(-1);
  const prevRows = new Int32Array(m).fill(-1);
  for (let i = 0; i < m; i += 1) {
    const pr = prevRow.get(nodes[i]!.key);
    if (pr !== undefined) prevRows[i] = pr;
  }
  const edgeCount = edges.length;
  const eA = new Int32Array(edgeCount);
  const eB = new Int32Array(edgeCount);
  const eX1 = new Int32Array(edgeCount);
  const eX2 = new Int32Array(edgeCount);
  const eW = new Int32Array(edgeCount);
  const near: number[][] = Array.from({ length: m }, () => []);

  let numCols = 0;
  for (let i = 0; i < m; i += 1) if (cols[i]! + 1 > numCols) numCols = cols[i]! + 1;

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
  const ensureRowCap = (r: number) => {
    if (r < rowCap) return;
    let nextCap = rowCap;
    while (nextCap <= r) nextCap *= 2;
    const next = new Uint8Array(numCols * nextCap);
    for (let c = 0; c < numCols; c += 1) {
      next.set(occ.subarray(c * rowCap, c * rowCap + rowCap), c * nextCap);
    }
    occ = next;
    rowCap = nextCap;
  };
  const hasOcc = (c: number, r: number) => r < rowCap && occ[c * rowCap + r] !== 0;
  const setOcc = (c: number, r: number, v: 0 | 1) => {
    ensureRowCap(r);
    occ[c * rowCap + r] = v;
  };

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
  rest.sort((a, b) => {
    const pa = prevRows[a]!, pb = prevRows[b]!;
    const sa = near[a]!.some(k => rows[eA[k] === a ? eB[k]! : eA[k]!]! >= 0) ? 0 : 1;
    const sb = near[b]!.some(k => rows[eA[k] === b ? eB[k]! : eA[k]!]! >= 0) ? 0 : 1;
    if (sa !== sb) return sa - sb;
    if (pa >= 0 && pb >= 0 && pa !== pb) return pa - pb;
    if (cols[a]! !== cols[b]!) return cols[a]! - cols[b]!;
    return compareStr(nodes[a]!.key, nodes[b]!.key);
  });

  const edgeActive = new Uint8Array(edgeCount);
  for (let k = 0; k < edgeCount; k += 1) if (rows[eA[k]!]! >= 0 && rows[eB[k]!]! >= 0) edgeActive[k] = 1;

  let maxRow = 0;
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

      for (let idx = 0; idx < inc.length; idx += 1) {
        const f = inc[idx]!;
        const fa = eA[f]!, fb = eB[f]!;
        const ro = rows[fa === i ? fb : fa]!;
        const w = eW[f]!;
        score += w * Math.abs(r - ro);
        const fx1 = eX1[f]!, fx2 = eX2[f]!;
        if (fx2 - fx1 > 1) {
          let bSrc = false, bDst = false;
          for (let c = fx1 + 1; c < fx2; c += 1) {
            const base = c * rowCap;
            if (occ[base + r]) bSrc = true;
            if (occ[base + ro]) bDst = true;
          }
          if (r === ro && bSrc) score += w * 2.5;
          else if (bSrc && bDst) score += w * 1.5;
        }
        const by1 = fa === i ? r : rows[fa]!;
        const by2 = fb === i ? r : rows[fb]!;
        const ov = overlapEdges[f]!;
        for (let j = 0; j < ov.length; j += 1) {
          const e = ov[j]!;
          if (!edgeActive[e]) continue;
          if (segmentsCross(eX1[e]!, rows[eA[e]!]!, eX2[e]!, rows[eB[e]!]!, fx1, by1, fx2, by2)) score += 6.0;
        }
      }

      for (let j = 0; j < passing.length; j += 1) {
        const e = passing[j]!;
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

  let deltaCross = 0;
  let deltaScore = 0;
  const evalDelta = (i: number, r: number, maxCross: number): boolean => {
    const ci = cols[i]!;
    const inc = near[i]!;
    let cross = 0, dist = 0, blocked = 0;

    for (let idx = 0; idx < inc.length; idx += 1) {
      const f = inc[idx]!;
      const fa = eA[f]!, fb = eB[f]!;
      const bx1 = eX1[f]!, bx2 = eX2[f]!;
      const by1 = fa === i ? r : rows[fa]!;
      const by2 = fb === i ? r : rows[fb]!;
      dist += eW[f]! * Math.abs(by1 - by2);
      if (bx2 - bx1 > 1) {
        let hitA = false, hitB = false;
        for (let c = bx1 + 1; c < bx2; c += 1) {
          const base = c * rowCap;
          if (occ[base + by1]) hitA = true;
          if (occ[base + by2]) hitB = true;
        }
        if (by1 === by2 && hitA) blocked += 2;
        else if (hitA && hitB) blocked += 1;
      }
      const ov = overlapEdges[f]!;
      for (let j = 0; j < ov.length; j += 1) {
        const e = ov[j]!;
        if (segmentsCross(eX1[e]!, rows[eA[e]!]!, eX2[e]!, rows[eB[e]!]!, bx1, by1, bx2, by2)) {
          cross += 1;
          if (cross > maxCross) return false;
        }
      }
    }

    const passing = passingCol[ci]!;
    for (let j = 0; j < passing.length; j += 1) {
      const e = passing[j]!;
      const ay1 = rows[eA[e]!]!;
      if (ay1 === rows[eB[e]!]! && r === ay1) blocked += 2;
    }

    const oldR = prevRows[i]!;
    const drift = oldR >= 0 ? Math.abs(r - oldR) : 0;
    deltaCross = cross;
    deltaScore = cross * 100 + blocked * 2 + dist + drift * 0.08 + r * 0.05;
    return true;
  };

  if (edgeCount <= 600 && m <= 200) {
    const passes = m > 40 ? 2 : 4;
    for (let pass = 0; pass < passes; pass += 1) {
      let improved = false;

      for (const i of rest) {
        const ci = cols[i]!;
        const oldR = rows[i]!;
        occ[ci * rowCap + oldR] = 0;
        ensureRowCap(maxRow + 1);
        let bestR = oldR;
        evalDelta(i, oldR, 0x7fffffff);
        let bestCross = deltaCross;
        let bestScore = deltaScore;
        const colBase = ci * rowCap;
        for (let r = 0; r <= maxRow + 1; r += 1) {
          if (r === oldR || occ[colBase + r]) continue;
          if (!evalDelta(i, r, bestCross)) continue;
          if (deltaCross < bestCross || (deltaCross === bestCross && deltaScore < bestScore - 1e-6)) {
            bestCross = deltaCross;
            bestScore = deltaScore;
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
          evalDelta(ia, ra, 0x7fffffff);
          let beforeACross = deltaCross;
          let beforeAScore = deltaScore;
          for (let b = a + 1; b < group.length; b += 1) {
            const ib = group[b]!;
            if (pinnedSpine[ib]) continue;
            const rb = rows[ib]!;
            evalDelta(ib, rb, 0x7fffffff);
            const beforeBCross = deltaCross;
            const beforeBScore = deltaScore;
            const totalBeforeCross = beforeACross + beforeBCross;
            rows[ia] = rb;
            rows[ib] = ra;
            if (!evalDelta(ia, rb, totalBeforeCross)) {
              rows[ia] = ra;
              rows[ib] = rb;
              continue;
            }
            const afterACross = deltaCross;
            const afterAScore = deltaScore;
            if (!evalDelta(ib, ra, totalBeforeCross - afterACross)) {
              rows[ia] = ra;
              rows[ib] = rb;
              continue;
            }
            const dc = (afterACross + deltaCross) - totalBeforeCross;
            const ds = (afterAScore + deltaScore) - (beforeAScore + beforeBScore);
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

  const used = [...new Set(rows)].sort((a, b) => a - b);
  const compact = new Map<number, number>();
  used.forEach((r, idx) => compact.set(r, idx));
  for (let i = 0; i < m; i += 1) rows[i] = compact.get(rows[i]!)!;

  const rowCount = used.length;
  if (rowCount >= 2 && rowCount <= 60 && edgeCount <= 600) {
    const byRowEdges: number[][] = Array.from({ length: rowCount }, () => []);
    for (let k = 0; k < edgeCount; k += 1) {
      const ra = rows[eA[k]!]!, rb = rows[eB[k]!]!;
      byRowEdges[ra]!.push(k);
      if (rb !== ra) byRowEdges[rb]!.push(k);
    }

    const touchFlag = new Uint8Array(edgeCount);
    const touched = new Int32Array(edgeCount);
    const swapDelta = (r1: number, r2: number) => {
      let tLen = 0;
      const list1 = byRowEdges[r1]!;
      for (let i = 0; i < list1.length; i += 1) {
        const k = list1[i]!;
        if (!touchFlag[k]) { touchFlag[k] = 1; touched[tLen++] = k; }
      }
      const list2 = byRowEdges[r2]!;
      for (let i = 0; i < list2.length; i += 1) {
        const k = list2[i]!;
        if (!touchFlag[k]) { touchFlag[k] = 1; touched[tLen++] = k; }
      }
      let beforeCross = 0, afterCross = 0;
      for (let ti = 0; ti < tLen; ti += 1) {
        const f = touched[ti]!;
        const fa = eA[f]!, fb = eB[f]!, fx1 = eX1[f]!, fx2 = eX2[f]!;
        const fy1 = rows[fa]!, fy2 = rows[fb]!;
        const nfy1 = fy1 === r1 ? r2 : fy1 === r2 ? r1 : fy1;
        const nfy2 = fy2 === r1 ? r2 : fy2 === r2 ? r1 : fy2;
        const ov = overlapEdges[f]!;
        for (let j = 0; j < ov.length; j += 1) {
          const e = ov[j]!;
          if (touchFlag[e] && e <= f) continue;
          const ea = eA[e]!, eb = eB[e]!;
          const ex1 = eX1[e]!, ex2 = eX2[e]!;
          const ey1 = rows[ea]!, ey2 = rows[eb]!;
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

  for (let i = 0; i < m; i += 1) nodes[i]!.row = rows[i]!;
}

export function arrangeMap(read: GraphRead, ask: MapAsk): CausesMap {
  const prep = prepare(read);
  const { tasks, index, parents, children, isFaulty, healthyOpen, hasHealthyOpenChild, openPrereqs, closedPrereqs, faultyPrereqs, isNow, partsDone, partsAll, faultByTask, steps } = prep;
  const goalIdx = index.get(ask.goal);

  if (goalIdx === undefined || isFaulty[goalIdx] || !healthyOpen[goalIdx] || !isOpen(tasks[goalIdx]!)) {
    const goalFaults = goalIdx !== undefined && isFaulty[goalIdx] ? [...(faultByTask.get(ask.goal) ?? [])] : [];
    const goal: MapGoal = {
      task: ask.goal,
      project: ask.project(ask.goal),
      due: ask.due(ask.goal),
      steps: 0,
      now: 0,
      parts: goalIdx !== undefined ? { done: partsDone[goalIdx]!, all: partsAll[goalIdx]! } : { done: 0, all: 0 },
      days: null,
      late: false,
    };
    return { goal, items: [], lines: [], chain: [], closed: [], faults: goalFaults };
  }

  const marks = new Int32Array(tasks.length);
  const wayList = collectWayArray(prep, goalIdx, marks, 1);
  const way = new Set<number>(wayList);
  const ancestorsOfG = new Set<number>();
  for (let p = parents[goalIdx]!; p >= 0; p = parents[p]!) ancestorsOfG.add(p);

  const dueCache = new Map<number, string | null>();
  const dueOf = (i: number) => {
    let d = dueCache.get(i);
    if (d === undefined) dueCache.set(i, d = ask.due(tasks[i]!.id));
    return d;
  };

  const goalDue = dueOf(goalIdx);
  let now = 0;
  let goalLate = false;
  const maxDescDue = new Map<number, string | null>();
  const visitMaxDesc = (u: number): string | null => {
    if (maxDescDue.has(u)) return maxDescDue.get(u)!;
    let best = dueOf(u);
    for (const c of children[u]!) {
      if (!way.has(c)) continue;
      const cd = visitMaxDesc(c);
      if (cd !== null && (best === null || cd > best)) best = cd;
    }
    maxDescDue.set(u, best);
    return best;
  };
  for (const u of way) {
    if (isNow[u]) now += 1;
    if (goalLate) continue;
    const du = dueOf(u);
    if (du !== null) {
      if (u !== goalIdx && goalDue !== null && du > goalDue) { goalLate = true; continue; }
      for (let a = u; a >= 0; a = parents[a]!) {
        if (a !== u && (isFaulty[a] || isDropped(tasks[a]!))) break;
        for (const pr of openPrereqs[a]!) {
          if (!way.has(pr)) continue;
          const dp = dueOf(pr);
          if (dp !== null && du < dp) { goalLate = true; break; }
        }
        if (goalLate) break;
      }
      if (!goalLate && children[u]!.length) {
        const md = visitMaxDesc(u);
        if (md !== null && du < md) goalLate = true;
      }
    }
  }

  const { chain, days } = buildChain(prep, goalIdx, way);
  const goal: MapGoal = {
    task: tasks[goalIdx]!.id,
    project: ask.project(tasks[goalIdx]!.id),
    due: goalDue,
    steps: steps[goalIdx]!.to,
    now,
    parts: { done: partsDone[goalIdx]!, all: partsAll[goalIdx]! },
    days,
    late: goalLate,
  };

  const shownSet = ask.shown === null ? null : new Set(ask.shown);

  const faultsSet = new Set<MapFault>();
  const addFaultsOf = (idx: number) => {
    const direct = faultByTask.get(tasks[idx]!.id);
    if (direct) { for (const f of direct) faultsSet.add(f); return; }
    const q = [idx];
    for (let head = 0; head < q.length; head += 1) {
      for (const c of children[q[head]!]!) {
        const cf = faultByTask.get(tasks[c]!.id);
        if (cf) for (const f of cf) faultsSet.add(f);
        else q.push(c);
      }
    }
  };
  for (const a of ancestorsOfG) {
    if (isFaulty[a]) addFaultsOf(a);
    else if (!isDropped(tasks[a]!)) for (const fp of faultyPrereqs[a]!) addFaultsOf(fp);
  }
  for (const u of way) {
    for (const fp of faultyPrereqs[u]!) addFaultsOf(fp);
    for (const c of children[u]!) if (isFaulty[c]) addFaultsOf(c);
    for (let a = parents[u]!; a >= 0; a = parents[a]!) {
      if (way.has(a) || ancestorsOfG.has(a)) continue;
      if (isFaulty[a]) { addFaultsOf(a); break; }
      if (isDropped(tasks[a]!)) break;
      for (const fp of faultyPrereqs[a]!) addFaultsOf(fp);
    }
  }
  const faults = [...faultsSet].sort(compareFaults);

  const closedSet = new Set<number>();
  const closedQueue: number[] = [];
  const addClosed = (idx: number) => {
    if (isFaulty[idx] || healthyOpen[idx] || closedSet.has(idx)) return;
    closedSet.add(idx);
    closedQueue.push(idx);
  };
  for (const u of way) {
    for (const c of children[u]!) if (!isFaulty[c] && !healthyOpen[c]) addClosed(c);
    for (const cp of closedPrereqs[u]!) addClosed(cp);
  }
  for (let head = 0; head < closedQueue.length; head += 1) {
    for (const cp of closedPrereqs[closedQueue[head]!]!) addClosed(cp);
  }
  const closed = [...closedSet].map(i => tasks[i]!.id).sort(compareStr);

  const subtreeCache = new Map<number, Set<number>>();
  const subtreeOf = (root: number): Set<number> => {
    let sub = subtreeCache.get(root);
    if (sub) return sub;
    sub = new Set([root]);
    const q = [root];
    for (let head = 0; head < q.length; head += 1) {
      for (const c of children[q[head]!]!) if (way.has(c)) { sub.add(c); q.push(c); }
    }
    subtreeCache.set(root, sub);
    return sub;
  };

  const effPrereqsAll = new Map<number, Set<number>>();
  const effFollowersAll = new Map<number, Set<number>>();
  for (const u of way) {
    effPrereqsAll.set(u, new Set());
    effFollowersAll.set(u, new Set());
  }
  for (const u of way) {
    const pset = effPrereqsAll.get(u)!;
    for (let a = u; a >= 0; a = parents[a]!) {
      if (a !== u && (isFaulty[a] || isDropped(tasks[a]!))) break;
      for (const pr of openPrereqs[a]!) {
        if (!way.has(pr)) continue;
        pset.add(pr);
        effFollowersAll.get(pr)!.add(u);
      }
    }
  }

  const canCollapse = new Map<number, boolean>();
  for (const u of way) {
    if (u === goalIdx || ancestorsOfG.has(u) || !isOpen(tasks[u]!) || !hasHealthyOpenChild[u]) {
      canCollapse.set(u, false);
      continue;
    }
    const sub = subtreeOf(u);
    const uStep = steps[u]!.to;
    let ok = true;
    for (const x of sub) {
      for (const y of effFollowersAll.get(x)!) {
        if (y === goalIdx || sub.has(y)) continue;
        if (steps[y]!.from <= uStep) { ok = false; break; }
      }
      if (!ok) break;
    }
    canCollapse.set(u, ok);
  }

  const collapsedParents = new Set<number>();
  for (const u of way) {
    if (!canCollapse.get(u)) continue;
    let hasCollapsedAnc = false;
    for (let a = parents[u]!; a >= 0; a = parents[a]!) {
      if (a === goalIdx || ancestorsOfG.has(a)) break;
      if (canCollapse.get(a)) { hasCollapsedAnc = true; break; }
    }
    if (!hasCollapsedAnc) collapsedParents.add(u);
  }

  const ownerOf = new Map<number, number>();
  for (const p of collapsedParents) {
    for (const x of subtreeOf(p)) ownerOf.set(x, p);
  }
  ownerOf.set(goalIdx, goalIdx);
  for (const u of way) {
    if (!ownerOf.has(u) && !hasHealthyOpenChild[u]) ownerOf.set(u, u);
  }

  const owners = new Set<number>(ownerOf.values());
  const goalIsParent = Boolean(hasHealthyOpenChild[goalIdx]);
  const ownerStep = (o: number) => o === goalIdx ? (goalIsParent ? steps[o]!.to + 1 : steps[o]!.to) : steps[o]!.to;

  const isTaskLate = (u: number): boolean => {
    const du = dueOf(u);
    if (du === null) return false;
    for (const pr of effPrereqsAll.get(u)!) {
      const dp = dueOf(pr);
      if (dp !== null && du < dp) return true;
    }
    if (hasHealthyOpenChild[u]) {
      for (const d of subtreeOf(u)) {
        if (d === u) continue;
        const dd = dueOf(d);
        if (dd !== null && du < dd) return true;
      }
    }
    if (u === goalIdx) {
      for (const t of way) {
        if (t === goalIdx) continue;
        const dt = dueOf(t);
        if (dt !== null && du < dt) return true;
      }
    }
    return false;
  };

  const maxSubDue = (u: number): string | null => {
    let best = dueOf(u);
    if (collapsedParents.has(u)) {
      for (const d of subtreeOf(u)) {
        const dd = dueOf(d);
        if (dd !== null && (best === null || dd > best)) best = dd;
      }
    }
    return best;
  };

  const minSubDue = (u: number): string | null => {
    let best = dueOf(u);
    if (collapsedParents.has(u)) {
      for (const d of subtreeOf(u)) {
        const dd = dueOf(d);
        if (dd !== null && (best === null || dd < best)) best = dd;
      }
    }
    return best;
  };

  const isOwnerOutside = (o: number): boolean => {
    const task = tasks[o]!;
    if (isExternal(task.id, task)) return true;
    if (shownSet === null) return false;
    if (collapsedParents.has(o)) {
      for (const d of subtreeOf(o)) if (shownSet.has(tasks[d]!.id)) return false;
      return true;
    }
    return !shownSet.has(task.id);
  };

  const unpackedMembers = (p: number): Set<number> => {
    const members = new Set<number>();
    for (const x of subtreeOf(p)) {
      const o = ownerOf.get(x);
      if (o !== undefined && o !== goalIdx) members.add(o);
    }
    return members;
  };

  const ownerAdj = new Map<number, Set<number>>();
  const ownerRev = new Map<number, Set<number>>();
  for (const o of owners) {
    ownerAdj.set(o, new Set());
    ownerRev.set(o, new Set());
  }

  const directRaw: { readonly fromIdx: number; readonly toIdx: number; readonly src: number; readonly dst: number }[] = [];

  const attachPrereq = (pr: number, targetOwner: number, toIdx: number) => {
    const po = ownerOf.get(pr);
    if (po !== undefined) {
      if (po !== targetOwner && ownerStep(po) < ownerStep(targetOwner)) {
        directRaw.push({ fromIdx: pr, toIdx, src: po, dst: targetOwner });
        ownerAdj.get(po)!.add(targetOwner);
        ownerRev.get(targetOwner)!.add(po);
      }
      return;
    }
    const subOwners = unpackedMembers(pr);
    for (const so of subOwners) {
      let hasInternalFollower = false;
      for (const x of collapsedParents.has(so) ? subtreeOf(so) : [so]) {
        for (const y of effFollowersAll.get(x)!) {
          const yo = ownerOf.get(y);
          if (yo !== undefined && yo !== so && subOwners.has(yo)) { hasInternalFollower = true; break; }
        }
        if (hasInternalFollower) break;
      }
      if (!hasInternalFollower && so !== targetOwner && ownerStep(so) < ownerStep(targetOwner)) {
        directRaw.push({ fromIdx: so, toIdx, src: so, dst: targetOwner });
        ownerAdj.get(so)!.add(targetOwner);
        ownerRev.get(targetOwner)!.add(so);
      }
    }
  };

  for (const o of owners) {
    if (o === goalIdx && goalIsParent) continue;
    const tasksInO = collapsedParents.has(o) ? [...subtreeOf(o)] : [o];
    const directPrereqs = new Set<number>();
    for (const u of tasksInO) {
      for (const pr of openPrereqs[u]!) {
        if (way.has(pr) && ownerOf.get(pr) !== o) directPrereqs.add(pr);
      }
    }
    for (const pr of directPrereqs) {
      const targetTask = openPrereqs[o]!.includes(pr)
        ? o
        : tasksInO.find(u => openPrereqs[u]!.includes(pr)) ?? o;
      attachPrereq(pr, o, targetTask);
    }
  }

  for (const o of owners) {
    if (o === goalIdx && goalIsParent) continue;
    let anc: number = parents[o]!;
    while (anc >= 0) {
      if (isFaulty[anc] || isDropped(tasks[anc]!)) break;
      if (ownerOf.has(anc) && anc !== goalIdx) break;
      const ancPrereqs = openPrereqs[anc]!.filter(pr => way.has(pr) && ownerOf.get(pr) !== o);
      if (ancPrereqs.length) {
        const subOwners = unpackedMembers(anc);
        let hasInternalPred = false;
        for (const pred of ownerRev.get(o)!) {
          if (pred !== goalIdx && subOwners.has(pred)) { hasInternalPred = true; break; }
        }
        if (!hasInternalPred) for (const pr of ancPrereqs) attachPrereq(pr, o, o);
      }
      anc = parents[anc]!;
    }
  }

  if (goalIsParent) {
    for (const o of owners) {
      if (o === goalIdx) continue;
      if (ownerAdj.get(o)!.size === 0) {
        directRaw.push({ fromIdx: o, toIdx: goalIdx, src: o, dst: goalIdx });
        ownerAdj.get(o)!.add(goalIdx);
        ownerRev.get(goalIdx)!.add(o);
      }
    }
  }

  const chainOwners: number[] = [];
  for (const id of chain) {
    const idx = index.get(id);
    if (idx === undefined) continue;
    const o = ownerOf.get(idx);
    if (o !== undefined && chainOwners.at(-1) !== o) chainOwners.push(o);
  }
  if (goalIsParent && chainOwners.length > 0 && chainOwners.at(-1) !== goalIdx) chainOwners.push(goalIdx);

  const decidingOwnerPairs = new Set<string>();
  for (let k = 0; k + 1 < chainOwners.length; k += 1) {
    decidingOwnerPairs.add(chainOwners[k]! + "\0" + chainOwners[k + 1]!);
  }

  const bundleGroups = new Map<string, number[]>();
  for (const o of owners) {
    if (o === goalIdx || collapsedParents.has(o)) continue;
    const out: Set<number> = ownerAdj.get(o)!;
    if (out.size !== 1 || !out.has(goalIdx)) continue;
    const preds = [...ownerRev.get(o)!].map(p => tasks[p]!.id).sort(compareStr).join(",");
    const key = ownerStep(o) + "|" + preds;
    let list = bundleGroups.get(key);
    if (!list) bundleGroups.set(key, list = []);
    list.push(o);
  }

  const keyOfOwner = new Map<number, string>();
  const nodes: RawNode[] = [];
  const bundled = new Set<number>();

  for (const list of bundleGroups.values()) {
    if (list.length < MORE_MIN) continue;
    list.sort((a, b) => compareStr(tasks[a]!.id, tasks[b]!.id));
    const ids = list.map(i => tasks[i]!.id);
    const key = "more:" + ids[0]!;
    for (const o of list) { bundled.add(o); keyOfOwner.set(o, key); }
    nodes.push({
      key, is: "more", task: ids[0]!, tasks: ids, step: ownerStep(list[0]!),
      outside: list.every(isOwnerOutside), late: list.some(isTaskLate), column: 0, row: 0,
    });
  }

  const sortedOwners = [...owners].sort((a, b) => compareStr(tasks[a]!.id, tasks[b]!.id));
  for (const o of sortedOwners) {
    if (bundled.has(o)) continue;
    const id = tasks[o]!.id;
    keyOfOwner.set(o, id);
    if (o === goalIdx) {
      nodes.push({ key: id, is: "goal", task: id, step: ownerStep(o), outside: isOwnerOutside(o), late: isTaskLate(o), column: 0, row: 0 });
    } else if (collapsedParents.has(o)) {
      nodes.push({ key: id, is: "parent", task: id, parts: { done: partsDone[o]!, all: partsAll[o]! }, step: ownerStep(o), outside: isOwnerOutside(o), late: isTaskLate(o), column: 0, row: 0 });
    } else {
      nodes.push({ key: id, is: "task", task: id, step: ownerStep(o), outside: isOwnerOutside(o), late: isTaskLate(o), column: 0, row: 0 });
    }
  }

  const stepsUsed = [...new Set(nodes.map(n => n.step))].sort((a, b) => a - b);
  const stepToCol = new Map<number, number>();
  stepsUsed.forEach((s, col) => stepToCol.set(s, col));
  for (const node of nodes) node.column = stepToCol.get(node.step)!;

  const lineMap = new Map<string, RawEdge>();
  for (const edge of directRaw) {
    const srcKey = keyOfOwner.get(edge.src)!;
    const dstKey = keyOfOwner.get(edge.dst)!;
    if (srcKey === dstKey) continue;
    const deciding = decidingOwnerPairs.has(edge.src + "\0" + edge.dst);
    let late = false;
    if (edge.dst === goalIdx && goalIsParent) {
      const gDue = dueOf(goalIdx);
      const sDue = collapsedParents.has(edge.src) ? maxSubDue(edge.src) : dueOf(edge.fromIdx);
      late = gDue !== null && sDue !== null && sDue > gDue;
    } else {
      const sDue = collapsedParents.has(edge.src) && edge.fromIdx === edge.src ? maxSubDue(edge.src) : dueOf(edge.fromIdx);
      const tDue = collapsedParents.has(edge.dst) && edge.toIdx === edge.dst ? minSubDue(edge.dst) : dueOf(edge.toIdx);
      late = sDue !== null && tDue !== null && tDue < sDue;
    }
    const pairKey = srcKey + "\0" + dstKey;
    const fromId = tasks[edge.fromIdx]!.id;
    const toId = tasks[edge.toIdx]!.id;
    const prev = lineMap.get(pairKey);
    if (!prev) {
      lineMap.set(pairKey, { from: fromId, to: toId, src: srcKey, dst: dstKey, deciding, late });
    } else {
      const chooseNew = (deciding && !prev.deciding)
        || (deciding === prev.deciding && compareStr(fromId, prev.from) < 0)
        || (deciding === prev.deciding && fromId === prev.from && compareStr(toId, prev.to) < 0);
      lineMap.set(pairKey, {
        from: chooseNew ? fromId : prev.from,
        to: chooseNew ? toId : prev.to,
        src: srcKey,
        dst: dstKey,
        deciding: prev.deciding || deciding,
        late: prev.late || late,
      });
    }
  }

  const lines: MapLine[] = [...lineMap.values()]
    .map(e => ({ from: e.from, to: e.to, source: e.src, target: e.dst, deciding: e.deciding, late: e.late }))
    .sort((a, b) => compareStr(a.source, b.source) || compareStr(a.target, b.target));

  const nodeIdx = new Map<string, number>();
  nodes.forEach((n, i) => nodeIdx.set(n.key, i));

  const spineIdx = new Set<number>();
  for (const o of chainOwners) {
    const key = keyOfOwner.get(o);
    if (key !== undefined) {
      const idx = nodeIdx.get(key);
      if (idx !== undefined) spineIdx.add(idx);
    }
  }
  if (!spineIdx.size) {
    const gNode = nodeIdx.get(tasks[goalIdx]!.id);
    if (gNode !== undefined) spineIdx.add(gNode);
  }

  const placeEdges: PlaceEdge[] = lines.map(l => ({
    a: nodeIdx.get(l.source)!,
    b: nodeIdx.get(l.target)!,
    weight: l.deciding ? 4 : 1,
  }));

  const prevRow = new Map<string, number>();
  if (ask.before) for (const item of ask.before.items) prevRow.set(item.key, item.row);

  placeRows(nodes, placeEdges, spineIdx, prevRow);

  nodes.sort((a, b) => a.row - b.row || a.column - b.column || compareStr(a.key, b.key));
  const items: MapItem[] = nodes.map(n => {
    const base = { key: n.key, step: n.step, column: n.column, row: n.row, outside: n.outside, late: n.late };
    if (n.is === "parent") return { ...base, is: "parent", task: n.task, parts: n.parts! };
    if (n.is === "more") return { ...base, is: "more", tasks: n.tasks! };
    if (n.is === "goal") return { ...base, is: "goal", task: n.task };
    return { ...base, is: "task", task: n.task };
  });

  return { goal, items, lines, chain, closed, faults };
}
