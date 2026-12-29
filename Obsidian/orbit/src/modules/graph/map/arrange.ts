import type {
  CausesMap, GoalsAsk, MapAsk, MapFault, MapGoal, MapItem, MapLine, Tie,
} from "../../../shared/graph/map.ts";
import type { GraphRead } from "../../../shared/graph/read.ts";
import { isDropped, isOpen } from "../../../shared/graph/relations.ts";
import { placeRows, type PlaceEdge, type RowNode } from "./place.ts";
import {
  buildChain, collectWayArray, compareDue, compareFaults, compareStr, isExternal, prepare,
  type Prepared,
} from "./prepare.ts";

export type { CausesMap, GoalsAsk, MapAsk, MapFault, MapGoal, MapItem, MapLine, Tie };

const MORE_MIN = 3;

interface RawNode extends RowNode {
  readonly is: MapItem["is"];
  readonly task: string;
  readonly tasks?: readonly string[];
  readonly parts?: { readonly done: number; readonly all: number };
  readonly step: number;
  readonly outside: boolean;
  readonly late: boolean;
  column: number;
}

interface RawEdge {
  readonly from: string;
  readonly to: string;
  readonly src: string;
  readonly dst: string;
  readonly deciding: boolean;
  readonly late: boolean;
}

export function faultsOf(read: GraphRead): readonly MapFault[] {
  return prepare(read).allFaults;
}

export function goalsOf(read: GraphRead, ask: GoalsAsk): readonly MapGoal[] {
  const prep = prepare(read);
  const {
    tasks, parents, treeOrder, children, isFaulty, healthyOpen, openPrereqs, isNow,
    steps, partsDone, partsAll, daysKnown, daysValue, goalIndices,
  } = prep;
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
    if (shownSet !== null && !way.some(u => shownSet.has(tasks[u]!.id))) continue;

    const goalDue = dues[goalIdx]!;
    let now = 0;
    let asks = 0;
    let late = false;
    for (const u of way) {
      if (isNow[u]) now += 1;
      if (isExternal(tasks[u]!.id, tasks[u])) asks += 1;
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
      ...asks > 0 && { asks },
      parts: { done: partsDone[goalIdx]!, all: partsAll[goalIdx]! },
      days: daysKnown[goalIdx] ? daysValue[goalIdx]! : null,
      late,
    });
  }

  goals.sort((a, b) => compareDue(a.due, b.due) || compareStr(a.task, b.task));
  return goals;
}

function collectWayFaults(prep: Prepared, way: ReadonlySet<number>, ancestorsOfG: ReadonlySet<number>): readonly MapFault[] {
  const { tasks, parents, children, isFaulty, faultyPrereqs, faultByTask } = prep;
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
  return [...faultsSet].sort(compareFaults);
}

function collectWayClosed(prep: Prepared, way: ReadonlySet<number>): readonly string[] {
  const { tasks, children, isFaulty, healthyOpen, closedPrereqs } = prep;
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
  return [...closedSet].map(i => tasks[i]!.id).sort(compareStr);
}

export function arrangeMap(read: GraphRead, ask: MapAsk): CausesMap {
  const prep = prepare(read);
  const {
    tasks, index, parents, children, isFaulty, healthyOpen, hasHealthyOpenChild,
    openPrereqs, isNow, partsDone, partsAll, faultByTask, steps,
  } = prep;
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

  const goalDue = dueOf(goalIdx);
  let now = 0;
  let asks = 0;
  let goalLate = false;
  for (const u of way) {
    if (isNow[u]) now += 1;
    if (isExternal(tasks[u]!.id, tasks[u])) asks += 1;
    if (!goalLate && (isTaskLate(u) || (u !== goalIdx && goalDue !== null && dueOf(u) !== null && dueOf(u)! > goalDue))) {
      goalLate = true;
    }
  }

  const { chain, days } = buildChain(prep, goalIdx, way);
  const goal: MapGoal = {
    task: tasks[goalIdx]!.id,
    project: ask.project(tasks[goalIdx]!.id),
    due: goalDue,
    steps: steps[goalIdx]!.to,
    now,
    ...asks > 0 && { asks },
    parts: { done: partsDone[goalIdx]!, all: partsAll[goalIdx]! },
    days,
    late: goalLate,
  };

  const shownSet = ask.shown === null ? null : new Set(ask.shown);
  const faults = collectWayFaults(prep, way, ancestorsOfG);
  const closed = collectWayClosed(prep, way);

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

  const extremeSubDue = (u: number, pickMax: boolean): string | null => {
    let best = dueOf(u);
    if (collapsedParents.has(u)) {
      for (const d of subtreeOf(u)) {
        const dd = dueOf(d);
        if (dd !== null && (best === null || (pickMax ? dd > best : dd < best))) best = dd;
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
    const common = { key: id, task: id, step: ownerStep(o), outside: isOwnerOutside(o), late: isTaskLate(o), column: 0, row: 0 };
    if (o === goalIdx) nodes.push({ ...common, is: "goal" });
    else if (collapsedParents.has(o)) nodes.push({ ...common, is: "parent", parts: { done: partsDone[o]!, all: partsAll[o]! } });
    else nodes.push({ ...common, is: "task" });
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
      const sDue = collapsedParents.has(edge.src) ? extremeSubDue(edge.src, true) : dueOf(edge.fromIdx);
      late = gDue !== null && sDue !== null && sDue > gDue;
    } else {
      const sDue = collapsedParents.has(edge.src) && edge.fromIdx === edge.src ? extremeSubDue(edge.src, true) : dueOf(edge.fromIdx);
      const tDue = collapsedParents.has(edge.dst) && edge.toIdx === edge.dst ? extremeSubDue(edge.dst, false) : dueOf(edge.toIdx);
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
