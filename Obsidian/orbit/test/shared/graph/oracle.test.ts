import assert from "node:assert/strict";
import { test } from "node:test";
import { readGraph, type GraphTask } from "../../../src/shared/graph/read.ts";

function random(seed: number) {
  return (limit: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 4294967296 * limit);
  };
}

function closure(arcs: number[][]) {
  const paths = arcs.map((edges) => arcs.map((_, j) => edges.includes(j)));
  for (let k = 0; k < paths.length; k++) {
    for (const row of paths) if (row[k]) for (let j = 0; j < row.length; j++) if (paths[k]![j]) row[j] = true;
  }
  return paths;
}

function gates(tasks: GraphTask[]) {
  const arcs = Array.from({ length: tasks.length * 2 }, () => [] as number[]);
  tasks.forEach(({ parent, prerequisites }, i) => {
    const start = 2 * i, end = start + 1;
    arcs[end]!.push(start);
    if (parent !== undefined) {
      arcs[start]!.push(2 * Number(parent));
      arcs[2 * Number(parent) + 1]!.push(end);
    }
    for (const id of prerequisites!) if (id !== "missing") arcs[start]!.push(2 * Number(id) + 1);
  });
  return closure(arcs);
}

function slow(tasks: GraphTask[]) {
  const ids = tasks.map((_, i) => i);
  const open = (i: number) => tasks[i]!.state === "open" || tasks[i]!.state === "running";
  const parents = tasks.map(t => t.parent === undefined ? -1 : Number(t.parent));
  const detached = new Set<number>();
  function lineage(i: number) {
    const result: number[] = [];
    while (i !== -1 && !result.includes(i)) {
      result.push(i);
      i = parents[i]!;
    }
    if (i !== -1) {
      const first = Math.min(...result.slice(result.indexOf(i)));
      detached.add(first);
      parents[first] = -1;
    }
    return result;
  }
  ids.forEach(lineage);
  const ancestors = ids.map(lineage);
  const actions = ids.filter(i => open(i) && !ids.some(j => j !== i && open(j) && ancestors[j]!.includes(i)));
  const waits = ancestors.map(line => [...new Set(line.filter(j => tasks[j]!.state !== "dropped").flatMap(j => tasks[j]!.prerequisites!))].filter(id => id === "missing" || open(Number(id))));
  const gaps = ancestors.map((line, i) => [
    ...line.filter(j => tasks[j]!.state !== "dropped" && detached.has(j)).map(String), ...waits[i]!.filter(id => id === "missing"),
  ]);
  const before = ids.map(i => actions.includes(i)
    ? actions.filter(j => ancestors[j]!.some(p => waits[i]!.includes(String(p)))) : []);
  const paths = closure(before);
  const beginnings = actions.filter(i => !before[i]!.length && !gaps[i]!.length);
  const ends = actions.filter(i => !actions.some(j => before[j]!.includes(i)));
  const ready = ids.filter(i => tasks[i]!.state === "open" && !waits[i]!.length && !gaps[i]!.length);
  const next = actions.filter(i => ready.includes(i) || tasks[i]!.state === "running" && !waits[i]!.length && !gaps[i]!.length);
  function length(i: number): number {
    if (paths[i]![i] || actions.some(j => paths[i]![j] && paths[j]![j])) return 0;
    return 1 + Math.max(0, ...before[i]!.map(length));
  }
  function focus(i: number) {
    const followers = actions.filter(j => i !== j && before[j]!.includes(i));
    const downstream = actions.filter(j => i !== j && paths[j]![i]);
    const roots = actions.filter(j => paths[i]![j] && (paths[j]![j] || beginnings.includes(j))).map(String);
    for (const j of actions) if (i === j || paths[i]![j]) roots.push(...gaps[j]!);
    const unlocks = followers.filter(j => !gaps[j]!.length && tasks[j]!.state === "open" && waits[j]!.length === 1 && waits[j]![0] === String(i));
    return {
      roots: [...new Set(roots)].sort(), followers: followers.map(String), downstream: downstream.map(String),
      goals: ends.filter(j => i === j || downstream.includes(j)).map(String), unlocks: unlocks.map(String),
    };
  }
  return {
    actions, ready: ready.map(String), next: next.map(String), beginnings: beginnings.map(String), ends: ends.map(String),
    length: Math.max(0, ...actions.map(length)), focus,
  };
}

test("4,000 small merged graphs agree with explicit ancestors, all reachable pairs and exhaustive open paths", () => {
  const pick = random(3021);
  for (let sample = 0; sample < 4000; sample++) {
    const n = 1 + pick(8);
    const tasks: GraphTask[] = Array.from({ length: n }, (_, i) => ({
      id: String(i), state: (["open", "open", "running", "done", "dropped"] as const)[pick(5)]!,
      ...(pick(4) === 0 ? { parent: String(pick(n)) } : {}),
      prerequisites: Array.from({ length: pick(3) }, () => pick(8) === 0 ? "missing" : String(pick(n))),
    }));
    const graph = readGraph(tasks, { today: "2027-01-01" }), reference = slow(tasks), raw = gates(tasks);
    const note = `sample ${sample}: ${JSON.stringify(tasks)}`;
    assert.deepEqual(graph.ready, reference.ready, note);
    assert.deepEqual(graph.next().map(x => x.id).sort(), [...reference.next].sort(), note);
    assert.deepEqual(graph.beginnings, reference.beginnings, note);
    assert.deepEqual(graph.ends, reference.ends, note);
    assert.equal(graph.plan().chain.length, reference.length, note);
    for (const { from, to, kind, cycle } of graph.relations.edges) {
      const x = 2 * Number(from), y = 2 * Number(to);
      assert.equal(cycle, kind === "blocks" ? raw[x + 1]![y] : raw[x]![y] || raw[y + 1]![x + 1], note);
    }
    for (const i of reference.actions) {
      const { roots, followers, downstream, goals, unlocks } = graph.task(String(i))!;
      assert.deepEqual({ roots, followers, downstream, goals, unlocks }, reference.focus(i), note + " focus " + i);
    }
    for (const kind of ["blocks", "parent"] as const) {
      const from = String(pick(n)), to = String(pick(n));
      const existing = kind === "parent" ? tasks[Number(to)]!.parent === from : tasks[Number(to)]!.prerequisites!.includes(from);
      if (from === to || existing) continue;
      const after = tasks.map(t => t.id !== to ? t : kind === "blocks"
        ? { ...t, prerequisites: [...t.prerequisites!, from] } : { ...t, parent: from });
      const rawAfter = gates(after);
      const x = 2 * Number(from), y = 2 * Number(to);
      const addedOnCycle = kind === "blocks" ? rawAfter[x + 1]![y] : rawAfter[x]![y] || rawAfter[y + 1]![x + 1];
      assert.equal(!!graph.relations.refusal(kind, from, to), addedOnCycle, `${note} adding ${kind} ${from} to ${to}`);
    }
  }
});

test("500 dated DAGs agree with enumerating every path and delaying each task until the goal slips", () => {
  const pick = random(1951), day = (offset: number) => String(offset + 1000);
  const calendar = (start: string, offset: number) => String(Number(start) + offset);
  for (let sample = 0; sample < 500; sample++) {
    const tasks: GraphTask[] = Array.from({ length: 1 + pick(8) }, (_, i) => ({
      id: String(i), state: "open", estimate: pick(4) + 1, start: day(pick(8)),
      prerequisites: Array.from({ length: i }, (_, j) => j).filter(() => !pick(3)).map(String),
    }));
    function project(delayId?: string, delay = 0) {
      function end(id: string): number {
        const task = tasks[Number(id)]!;
        return Math.max(Number(task.start), ...task.prerequisites!.map(end)) + task.estimate! + (delayId === id ? delay : 0);
      }
      return Math.max(...tasks.map(t => end(t.id)));
    }
    const finish = project();
    const plan = readGraph(tasks, { today: day(0), calendar }).plan();
    assert.equal(plan.expectedEnd, String(finish - 1));
    for (const { id } of tasks) {
      let delay = 0;
      while (delay < 50 && project(id, delay + 1) === finish) delay++;
      assert.equal(plan.timing.get(id)?.slack, delay);
      assert.equal(plan.deciding.includes(id), delay === 0);
    }
  }
});

test("3,000 random graphs with conflicted and unknown states keep ready, waiting, task() and plan() consistent", () => {
  const pick = random(8813);
  const calendar = (day: string, offset: number) =>
    new Date(Date.parse(day + "T00:00:00Z") + offset * 86_400_000).toISOString().slice(0, 10);
  const states = ["open", "running", "done", "dropped", "blocked"] as const;
  for (let sample = 0; sample < 3000; sample++) {
    const n = 1 + pick(7);
    const tasks: GraphTask[] = Array.from({ length: n }, (_, i) => ({
      id: String(i),
      state: states[pick(states.length)]! as GraphTask["state"],
      estimate: 1,
      ...(pick(5) === 0 ? { conflicted: true } : {}),
      ...(pick(4) === 0 ? { parent: String(pick(n)) } : {}),
      prerequisites: Array.from({ length: pick(3) }, () => String(pick(n))),
    }));
    const graph = readGraph(tasks, { today: "2027-01-01", calendar });
    const byId = new Map(tasks.map(t => [t.id, t]));
    const readySet = new Set(graph.ready);
    const waitingSet = new Set(graph.waiting);
    for (const t of tasks) {
      const view = graph.task(t.id)!;
      const open = Boolean(t.conflicted) || (t.state !== "done" && t.state !== "dropped");
      assert.equal(view.ready, readySet.has(t.id), `sample ${sample} task ${t.id} ready`);
      if (readySet.has(t.id)) assert.equal(waitingSet.has(t.id), false, `sample ${sample} task ${t.id} both ready and waiting`);
      if (!open) {
        assert.equal(readySet.has(t.id), false);
        assert.equal(waitingSet.has(t.id), false);
        assert.deepEqual(view.waitingFor, []);
      } else if (t.conflicted || t.state === ("blocked" as GraphTask["state"])) {
        assert.equal(readySet.has(t.id), false);
        assert.equal(waitingSet.has(t.id), true);
        assert.ok(view.waitingFor.some(w => w.id === t.id && w.reason === (t.conflicted ? "conflicted" : "unknownState")));
        assert.ok(graph.plan(t.id).missing.some(m => m.code === "unresolved" && m.ids.includes(t.id)));
      }
      for (const wait of view.waitingFor) {
        const dep = byId.get(wait.id);
        if (!dep) continue;
        if (dep.conflicted) assert.equal(wait.reason, "conflicted");
        else if (dep.state === ("blocked" as GraphTask["state"])) assert.equal(wait.reason, "unknownState");
      }
    }
  }
});
