import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { arrangeMap, faultsOf, goalsOf, type CausesMap, type GoalsAsk, type MapAsk, type MapGoal } from "../../../src/modules/graph/map/arrange.ts";
import { readGraph, type GraphRead, type GraphTask } from "../../../src/shared/graph/read.ts";

type FixtureTask = {
  id: string;
  parent?: string;
  blockedBy?: string[];
  related?: string[];
  status: string;
  project?: string;
  owner?: string;
  start?: string;
  due?: string;
  estimate?: number;
};

const statuses: Record<string, GraphTask["state"]> = {
  todo: "open",
  backlog: "open",
  "in-progress": "running",
  "in-review": "running",
  done: "done",
  canceled: "dropped",
};

function loadFixture(name: "ugly" | "broken" | "solo") {
  const raw = JSON.parse(readFileSync(new URL(`../../shared/graph/fixtures/${name}.json`, import.meta.url), "utf8")) as {
    today: string;
    tasks: FixtureTask[];
  };
  const byId = new Map<string, FixtureTask>();
  for (const t of raw.tasks) if (!byId.has(t.id)) byId.set(t.id, t);
  const tasks: GraphTask[] = raw.tasks.map(t => ({
    id: t.id,
    state: (statuses[t.status] ?? t.status) as GraphTask["state"],
    ...(t.parent !== undefined ? { parent: t.parent } : {}),
    ...(t.blockedBy !== undefined ? { prerequisites: t.blockedBy } : {}),
    ...(t.related !== undefined ? { related: t.related } : {}),
    ...(t.status === "backlog" ? { planned: false } : {}),
    ...(t.owner !== undefined ? { assignees: [t.owner] } : {}),
    ...(t.start !== undefined ? { start: t.start } : {}),
    ...(t.due !== undefined ? { due: t.due } : {}),
    ...(t.estimate !== undefined ? { estimate: t.estimate } : {}),
  }));
  const ask: GoalsAsk = {
    shown: null,
    project: id => byId.get(id)?.project ?? null,
    due: id => byId.get(id)?.due ?? null,
  };
  return { today: raw.today, tasks, rawTasks: raw.tasks, byId, ask };
}

function segmentsCross(
  ax1: number, ay1: number, ax2: number, ay2: number,
  bx1: number, by1: number, bx2: number, by2: number,
): boolean {
  const left = Math.max(ax1, bx1);
  const right = Math.min(ax2, bx2);
  if (left >= right) return false;
  const da = ax2 - ax1;
  const db = bx2 - bx1;
  const dLeft = (ay1 * da + (ay2 - ay1) * (left - ax1)) * db - (by1 * db + (by2 - by1) * (left - bx1)) * da;
  const dRight = (ay1 * da + (ay2 - ay1) * (right - ax1)) * db - (by1 * db + (by2 - by1) * (right - bx1)) * da;
  return (dLeft < 0 && dRight > 0) || (dLeft > 0 && dRight < 0);
}

function countCrossings(map: CausesMap, rowOverride?: Map<string, number>): number {
  const byKey = new Map(map.items.map(i => [i.key, i]));
  const rowOf = (k: string) => rowOverride?.get(k) ?? byKey.get(k)!.row;
  let cross = 0;
  for (let i = 0; i < map.lines.length; i += 1) {
    const e = map.lines[i]!;
    const es = byKey.get(e.source)!, et = byKey.get(e.target)!;
    for (let j = i + 1; j < map.lines.length; j += 1) {
      const f = map.lines[j]!;
      if (e.source === f.source || e.source === f.target || e.target === f.source || e.target === f.target) continue;
      const fs = byKey.get(f.source)!, ft = byKey.get(f.target)!;
      if (segmentsCross(es.column, rowOf(es.key), et.column, rowOf(et.key), fs.column, rowOf(fs.key), ft.column, rowOf(ft.key))) {
        cross += 1;
      }
    }
  }
  return cross;
}

function assertMapInvariants(read: GraphRead, map: CausesMap, label = "") {
  const byKey = new Map(map.items.map(item => [item.key, item]));
  assert.equal(byKey.size, map.items.length, `${label} duplicate item keys`);
  const cells = new Set<string>();
  const stepsUsed = [...new Set(map.items.map(i => i.step))].sort((a, b) => a - b);
  const faulty = new Set<string>();
  for (const c of read.relations.cycles) for (const m of c.members) faulty.add(m);
  for (const d of read.relations.duplicates) faulty.add(d);
  for (const t of read.relations.tasks) if (t.conflicted || (t.state !== "open" && t.state !== "running" && t.state !== "done" && t.state !== "dropped")) faulty.add(t.id);

  for (const item of map.items) {
    const cell = `${item.column},${item.row}`;
    assert.ok(!cells.has(cell), `${label} overlap at ${cell}`);
    cells.add(cell);
    assert.equal(item.column, stepsUsed.indexOf(item.step), `${label} dense column for ${item.key}`);
    assert.ok(item.row >= 0, `${label} negative row for ${item.key}`);
    if (item.is === "more") {
      assert.ok(item.tasks.length >= 3, `${label} more card < 3 tasks`);
      for (const id of item.tasks) {
        assert.ok(!faulty.has(id), `${label} faulty task ${id} in more`);
        assert.equal(item.step, read.steps(id)!.to, `${label} step mismatch for ${id}`);
      }
    } else {
      assert.ok(!faulty.has(item.task), `${label} faulty task ${item.task} in items`);
      if (item.is === "task" || item.is === "parent") {
        assert.equal(item.step, read.steps(item.task)!.to, `${label} step mismatch for ${item.key}`);
      }
    }
  }
  for (const id of map.chain) assert.ok(!faulty.has(id), `${label} faulty task ${id} in chain`);
  const seenLines = new Set<string>();
  for (const line of map.lines) {
    const lk = `${line.source}\0${line.target}`;
    assert.ok(!seenLines.has(lk), `${label} duplicate line ${line.source} -> ${line.target}`);
    seenLines.add(lk);
    const s = byKey.get(line.source), t = byKey.get(line.target);
    assert.ok(s && t, `${label} dangling line ${line.source} -> ${line.target}`);
    assert.ok(s.step < t.step && s.column < t.column, `${label} non-rightward line ${line.source}(${s.step}) -> ${line.target}(${t.step})`);
  }
  const decidingRows = new Set<number>();
  for (const line of map.lines) {
    if (line.deciding) {
      decidingRows.add(byKey.get(line.source)!.row);
      decidingRows.add(byKey.get(line.target)!.row);
    }
  }
  assert.ok(decidingRows.size <= 1, `${label} deciding chain split across rows: ${[...decidingRows]}`);

  const distinctRows = [...new Set(map.items.map(i => i.row))];
  if (distinctRows.length <= 40 && map.lines.length <= 200) {
    const base = countCrossings(map);
    for (let a = 0; a < distinctRows.length; a += 1) {
      for (let b = a + 1; b < distinctRows.length; b += 1) {
        const r1 = distinctRows[a]!, r2 = distinctRows[b]!;
        const swapped = new Map(map.items.map(i => [i.key, i.row === r1 ? r2 : i.row === r2 ? r1 : i.row]));
        assert.ok(countCrossings(map, swapped) >= base, `${label} swapping rows ${r1} and ${r2} reduced crossings`);
      }
    }
  }
}

test("goalsOf lists the four goals of ugly.json in due-first order and filters by shown", { tags: ["graph.collapse"] }, () => {
  const { today, tasks, rawTasks, ask } = loadFixture("ugly");
  const read = readGraph(tasks, { today });
  const fixture = JSON.parse(readFileSync(new URL("../../shared/graph/fixtures/ugly-map.json", import.meta.url), "utf8")) as {
    goals: MapGoal[];
    maps: Record<string, CausesMap>;
  };
  const goals = goalsOf(read, ask);
  assert.deepEqual(goals, fixture.goals);

  const guideIds = rawTasks.filter(t => t.project === "guide").map(t => t.id);
  assert.deepEqual(goalsOf(read, { ...ask, shown: guideIds }).map(g => g.task), ["U-001"]);
  assert.deepEqual(goalsOf(read, { ...ask, shown: ["U-017"] }).map(g => g.task), ["U-001"]);
  assert.deepEqual(goalsOf(read, { ...ask, shown: ["U-121"] }), []);
  assert.deepEqual(goalsOf(read, { ...ask, shown: [] }), []);
});

test("arrangeMap matches all three ugly-map.json fixtures and handles tidelog bundling and water-lab late cards", { tags: ["graph.collapse", "graph.map"] }, () => {
  const { today, tasks, ask } = loadFixture("ugly");
  const read = readGraph(tasks, { today });
  const fixture = JSON.parse(readFileSync(new URL("../../shared/graph/fixtures/ugly-map.json", import.meta.url), "utf8")) as {
    goals: MapGoal[];
    maps: Record<string, CausesMap>;
  };
  for (const goal of ["U-001", "U-109", "U-015"] as const) {
    const actual = arrangeMap(read, { ...ask, goal });
    assertMapInvariants(read, actual, goal);
    assert.deepEqual(actual, fixture.maps[goal]);
  }

  const tidelog = arrangeMap(read, { ...ask, goal: "U-051" });
  assertMapInvariants(read, tidelog, "U-051");
  const more = tidelog.items.find(i => i.is === "more");
  assert.ok(more && more.is === "more" && more.tasks.length === 8 && more.late);
  assert.ok(tidelog.lines.some(l => l.source === "U-056" && l.target === more.key && l.deciding && l.late));

  const water = arrangeMap(read, { ...ask, goal: "U-085" });
  assertMapInvariants(read, water, "U-085");
  assert.equal(water.goal.late, true);
  assert.equal(water.items.find(i => i.key === "U-085")?.late, false);
  assert.equal(water.items.find(i => i.key === "U-093")?.late, true);

  const nested = arrangeMap(read, { ...ask, goal: "U-002" });
  assertMapInvariants(read, nested, "U-002");
  assert.equal(nested.goal.late, true);
  assert.equal(nested.items.find(i => i.key === "U-002")?.late, true);
});

test("an interrupted parent is unpacked into its parts so every line runs right, while uninterrupted parents stay one card", { tags: ["graph.collapse"] }, () => {
  const tasks: GraphTask[] = [
    { id: "G", state: "open" },
    { id: "P", state: "open", parent: "G" },
    { id: "A", state: "open", parent: "P" },
    { id: "E", state: "open", prerequisites: ["A"] },
    { id: "B", state: "open", parent: "P", prerequisites: ["E"] },
    { id: "Q", state: "open", parent: "G" },
    { id: "Q1", state: "open", parent: "Q" },
    { id: "Q2", state: "open", parent: "Q", prerequisites: ["Q1"] },
  ];
  const read = readGraph(tasks, { today: "2026-12-29" });
  const map = arrangeMap(read, { goal: "G", shown: null, project: () => null, due: () => null });
  assertMapInvariants(read, map, "interrupted");
  assert.equal(map.items.some(i => i.key === "P"), false);
  assert.deepEqual(map.items.filter(i => ["A", "E", "B", "G"].includes(i.key)).map(i => [i.key, i.step, i.column]), [["A", 1, 0], ["E", 2, 1], ["B", 3, 2], ["G", 4, 3]]);
  const qCard = map.items.find(i => i.key === "Q");
  assert.ok(qCard && qCard.is === "parent" && qCard.step === 2 && qCard.parts.all === 2 && qCard.parts.done === 0);

  const earlyExit: GraphTask[] = [
    { id: "G", state: "open" },
    { id: "P", state: "open", parent: "G" },
    { id: "X1", state: "open", parent: "P" },
    { id: "X2", state: "open", parent: "P", prerequisites: ["X1"] },
    { id: "X3", state: "open", parent: "P", prerequisites: ["X2"] },
    { id: "Y", state: "open", parent: "G", prerequisites: ["X1"] },
  ];
  const read2 = readGraph(earlyExit, { today: "2026-12-29" });
  const map2 = arrangeMap(read2, { goal: "G", shown: null, project: () => null, due: () => null });
  assertMapInvariants(read2, map2, "early-exit");
  assert.equal(map2.items.some(i => i.key === "P"), false);
  assert.ok(map2.lines.some(l => l.source === "X1" && l.target === "Y"));

  const collapsedMultiStep: GraphTask[] = [
    { id: "P", state: "open" },
    { id: "P1", state: "open", parent: "P" },
    { id: "P2", state: "open", parent: "P", prerequisites: ["P1"] },
    { id: "P3", state: "open", parent: "P", prerequisites: ["P2"] },
    { id: "G", state: "open", prerequisites: ["P"] },
  ];
  const read3 = readGraph(collapsedMultiStep, { today: "2026-12-29" });
  const map3 = arrangeMap(read3, { goal: "G", shown: null, project: () => null, due: () => null });
  assertMapInvariants(read3, map3, "dense-cols");
  assert.deepEqual(map3.items.map(i => [i.key, i.is, i.step, i.column]), [["P", "parent", 3, 0], ["G", "goal", 4, 1]]);
});

test("up to two unrelated or shared-cause parts stay cards and three or more merge into one more card", { tags: ["graph.collapse"] }, () => {
  const two = readGraph([{ id: "G", state: "open" }, { id: "A", state: "open", parent: "G" }, { id: "B", state: "open", parent: "G" }], { today: "2026-12-29" });
  const mapTwo = arrangeMap(two, { goal: "G", shown: null, project: () => null, due: () => null });
  assertMapInvariants(two, mapTwo, "two");
  assert.equal(mapTwo.items.filter(i => i.is === "task").length, 2);
  assert.equal(mapTwo.items.filter(i => i.is === "more").length, 0);

  const three = readGraph([{ id: "G", state: "open" }, { id: "A", state: "open", parent: "G" }, { id: "B", state: "open", parent: "G" }, { id: "C", state: "open", parent: "G" }], { today: "2026-12-29" });
  const mapThree = arrangeMap(three, { goal: "G", shown: null, project: () => null, due: () => null });
  assertMapInvariants(three, mapThree, "three");
  const more = mapThree.items.find(i => i.is === "more");
  assert.ok(more && more.is === "more");
  assert.deepEqual(more.tasks, ["A", "B", "C"]);

  const held = readGraph([
    { id: "G", state: "open" },
    { id: "X", state: "open", parent: "G" },
    { id: "A", state: "open", parent: "G", prerequisites: ["X"] },
    { id: "B", state: "open", parent: "G", prerequisites: ["X"] },
    { id: "C", state: "open", parent: "G", prerequisites: ["X"] },
    { id: "D", state: "open", parent: "G", prerequisites: ["C"] },
  ], { today: "2026-12-29" });
  const mapHeld = arrangeMap(held, { goal: "G", shown: null, project: () => null, due: () => null });
  assertMapInvariants(held, mapHeld, "held");
  assert.equal(mapHeld.items.filter(i => i.is === "more").length, 0);
});

test("shown marks filtered-out steps outside without dropping them, and decisions or reviews are always outside", { tags: ["graph.collapse"] }, () => {
  const tasks: GraphTask[] = [
    { id: "decision:d1", state: "open", planned: false },
    { id: "review:r1", state: "open", planned: false },
    { id: "T1", state: "open", prerequisites: ["decision:d1"] },
    { id: "T2", state: "open", prerequisites: ["T1", "review:r1"] },
  ];
  const read = readGraph(tasks, { today: "2026-12-29" });
  const goals = goalsOf(read, { shown: null, project: () => null, due: () => null });
  assert.deepEqual(goals.map(g => g.task), ["T2"]);
  assert.equal(goals[0]!.now, 0);
  assert.equal(goals[0]!.asks, 2);

  const allMap = arrangeMap(read, { goal: "T2", shown: null, project: () => null, due: () => null });
  assert.equal(allMap.goal.asks, 2);
  assertMapInvariants(read, allMap, "external-all");
  assert.equal(allMap.items.find(i => i.key === "decision:d1")?.outside, true);
  assert.equal(allMap.items.find(i => i.key === "review:r1")?.outside, true);
  assert.equal(allMap.items.find(i => i.key === "T1")?.outside, false);
  assert.equal(allMap.items.find(i => i.key === "T2")?.outside, false);

  const filtered = arrangeMap(read, { goal: "T2", shown: ["T2"], project: () => null, due: () => null });
  assert.equal(filtered.items.length, allMap.items.length);
  assert.equal(filtered.items.find(i => i.key === "T1")?.outside, true);
  assert.equal(filtered.items.find(i => i.key === "T2")?.outside, false);
});

test("broken.json turns every loop and damaged record into a fault and no goal or chain touches one", { tags: ["graph.cycle-mark"] }, () => {
  const { today, tasks, ask } = loadFixture("broken");
  const read = readGraph(tasks, { today });
  const faults = faultsOf(read);
  const loops = faults.filter(f => f.is === "loop");
  assert.equal(loops.length, read.relations.cycles.length);
  assert.ok(loops.some(f => f.path.includes("B-003") && f.path.includes("B-007")));
  for (const loop of loops) assert.ok(loop.cut !== null);
  assert.ok(faults.some(f => f.is === "duplicate" && f.task === "B-040"));
  for (const id of ["B-024", "B-025", "B-026", "B-027"]) {
    assert.ok(faults.some(f => f.is === "unknownState" && f.task === id));
  }

  const goals = goalsOf(read, ask);
  const faultyIds = new Set([...read.relations.cycles.flatMap(c => c.members), "B-040", "B-024", "B-025", "B-026", "B-027"]);
  assert.deepEqual(goals.map(g => g.task).sort(), ["B-011", "B-039", "B-053"]);
  for (const g of goals) {
    assert.ok(!faultyIds.has(g.task));
    const map = arrangeMap(read, { ...ask, goal: g.task });
    assertMapInvariants(read, map, g.task);
    for (const id of map.chain) assert.ok(!faultyIds.has(id));
  }

  const loopGoal = arrangeMap(read, { ...ask, goal: "B-003" });
  assert.deepEqual(loopGoal.items, []);
  assert.deepEqual(loopGoal.chain, []);
  assert.equal(loopGoal.faults.length, 1);
  assert.equal(loopGoal.faults[0]!.is, "loop");

  const attached: GraphTask[] = [
    ...tasks,
    { id: "AFTER-LOOP", state: "open", prerequisites: ["B-004"] },
    { id: "AFTER-GOAL", state: "open", prerequisites: ["AFTER-LOOP"] },
  ];
  const readAttached = readGraph(attached, { today });
  const attachedMap = arrangeMap(readAttached, { ...ask, goal: "AFTER-GOAL" });
  assertMapInvariants(readAttached, attachedMap, "after-loop");
  assert.deepEqual(attachedMap.items.map(i => [i.key, i.step]), [["AFTER-LOOP", 1], ["AFTER-GOAL", 2]]);
  assert.ok(attachedMap.faults.some(f => f.is === "loop" && f.path.includes("B-003") && f.path.includes("B-007")));
});

test("input order changes nothing across ugly, solo, and broken, including loop cuts", { tags: ["graph.collapse"] }, () => {
  for (const name of ["ugly", "solo", "broken"] as const) {
    const { today, tasks, ask } = loadFixture(name);
    const forward = readGraph(tasks, { today });
    const reversed = readGraph([...tasks].reverse(), { today });
    const interleaved = readGraph(tasks.filter((_, i) => i % 2 === 0).concat(tasks.filter((_, i) => i % 2 === 1)), { today });
    assert.deepEqual(faultsOf(forward), faultsOf(reversed), `${name} faults reversed`);
    assert.deepEqual(faultsOf(forward), faultsOf(interleaved), `${name} faults interleaved`);
    const goalsF = goalsOf(forward, ask);
    assert.deepEqual(goalsF, goalsOf(reversed, ask), `${name} goals reversed`);
    assert.deepEqual(goalsF, goalsOf(interleaved, ask), `${name} goals interleaved`);
    for (const g of goalsF.slice(0, 6)) {
      const mapF = arrangeMap(forward, { ...ask, goal: g.task });
      assert.deepEqual(mapF, arrangeMap(reversed, { ...ask, goal: g.task }), `${name} ${g.task} reversed`);
      assert.deepEqual(mapF, arrangeMap(interleaved, { ...ask, goal: g.task }), `${name} ${g.task} interleaved`);
    }
  }
});

test("adding, finishing, or editing one task moves no other goal and preserves rows with before", { tags: ["graph.collapse"] }, () => {
  const { today, tasks, ask } = loadFixture("ugly");
  const read1 = readGraph(tasks, { today });
  const beforeU001 = arrangeMap(read1, { ...ask, goal: "U-001" });
  const beforeU109 = arrangeMap(read1, { ...ask, goal: "U-109" });

  const withExtra: GraphTask[] = [...tasks, { id: "U-999", state: "open", parent: "U-001", prerequisites: ["U-006"] }];
  const read2 = readGraph(withExtra, { today });
  assert.deepEqual(arrangeMap(read2, { ...ask, goal: "U-109" }), beforeU109);
  const afterAdd = arrangeMap(read2, { ...ask, goal: "U-001", before: beforeU001 });
  assertMapInvariants(read2, afterAdd, "after-add");
  const prevRows = new Map(beforeU001.items.map(i => [i.key, i.row]));
  let moved = 0;
  for (const item of afterAdd.items) {
    const old = prevRows.get(item.key);
    if (old !== undefined && old !== item.row) moved += 1;
  }
  assert.ok(moved <= 1, `expected at most 1 neighbor moved, got ${moved}`);

  const finished = tasks.map(t => t.id === "U-006" ? { ...t, state: "done" as const } : t);
  const read3 = readGraph(finished, { today });
  assert.deepEqual(arrangeMap(read3, { ...ask, goal: "U-109" }), beforeU109);
  const afterFinish = arrangeMap(read3, { ...ask, goal: "U-001", before: beforeU001 });
  assertMapInvariants(read3, afterFinish, "after-finish");
  assert.ok(afterFinish.closed.includes("U-006"));
});

test("now counts exclude tasks waiting on a future start day", { tags: ["graph.collapse"] }, () => {
  const tasks: GraphTask[] = [
    { id: "G", state: "open" },
    { id: "A", state: "open", parent: "G" },
    { id: "B", state: "open", parent: "G", start: "2027-02-01" },
    { id: "C", state: "running", parent: "G", start: "2027-02-01" },
  ];
  const read = readGraph(tasks, { today: "2026-12-29" });
  const goals = goalsOf(read, { shown: null, project: () => null, due: () => null });
  assert.equal(goals.length, 1);
  assert.equal(goals[0]!.now, 2);
});

test("a thousand random graphs keep every line rightward, zero overlaps, full open coverage, and 2-row-swap optimality", { tags: ["graph.collapse"] }, () => {
  let seed = 0x51a7c0de;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const int = (max: number) => Math.floor(rand() * max);

  for (let trial = 0; trial < 1000; trial += 1) {
    const count = 4 + int(18);
    const tasks: GraphTask[] = [];
    const dueById = new Map<string, string | null>();
    const parentOf = new Map<string, string>();
    for (let i = 0; i < count; i += 1) {
      const id = `T${String(i).padStart(2, "0")}`;
      const stateRoll = rand();
      const state: GraphTask["state"] = stateRoll < 0.72 ? "open" : stateRoll < 0.85 ? "running" : stateRoll < 0.94 ? "done" : "dropped";
      let parent: string | undefined;
      if (i > 0 && rand() < 0.45) {
        parent = `T${String(int(i)).padStart(2, "0")}`;
        parentOf.set(id, parent);
      }
      const prerequisites: string[] = [];
      const edges = int(3);
      for (let e = 0; e < edges; e += 1) {
        const p = int(count);
        if (p !== i && (p < i || rand() < 0.04)) {
          const pid = `T${String(p).padStart(2, "0")}`;
          if (!prerequisites.includes(pid)) prerequisites.push(pid);
        }
      }
      const due = rand() < 0.5 ? `2027-01-${String(1 + int(28)).padStart(2, "0")}` : null;
      dueById.set(id, due);
      tasks.push({ id, state, ...(parent ? { parent } : {}), prerequisites, ...(due ? { due } : {}) });
    }

    const read = readGraph(tasks, { today: "2026-12-29" });
    const ask: GoalsAsk = { shown: null, project: () => null, due: id => dueById.get(id) ?? null };
    const goals = goalsOf(read, ask);
    const children = new Map<string, string[]>();
    for (let i = 0; i < read.relations.tasks.length; i += 1) {
      const p = read.relations.parents[i]!;
      if (p >= 0) {
        const pid = read.relations.tasks[p]!.id;
        let list = children.get(pid);
        if (!list) children.set(pid, list = []);
        list.push(read.relations.tasks[i]!.id);
      }
    }
    const faulty = new Set(read.relations.cycles.flatMap(c => c.members));

    for (const g of goals) {
      const map = arrangeMap(read, { ...ask, goal: g.task });
      assertMapInvariants(read, map, `trial-${trial}-${g.task}`);

      const covered = new Set<string>();
      const coverSub = (id: string) => {
        if (faulty.has(id) || !read.steps(id)) return;
        const kids = (children.get(id) ?? []).filter(c => !faulty.has(c) && read.steps(c));
        if (!kids.length) {
          assert.ok(!covered.has(id), `trial-${trial} ${g.task} double-covered ${id}`);
          covered.add(id);
          return;
        }
        for (const c of kids) coverSub(c);
      };
      for (const item of map.items) {
        if (item.is === "goal") {
          const kids = (children.get(item.task) ?? []).filter(c => !faulty.has(c) && read.steps(c));
          if (!kids.length) {
            assert.ok(!covered.has(item.task), `trial-${trial} ${g.task} double-covered goal ${item.task}`);
            covered.add(item.task);
          }
        } else if (item.is === "task") {
          assert.ok(!covered.has(item.task), `trial-${trial} ${g.task} double-covered ${item.task}`);
          covered.add(item.task);
        } else if (item.is === "more") {
          for (const id of item.tasks) {
            assert.ok(!covered.has(id), `trial-${trial} ${g.task} double-covered ${id}`);
            covered.add(id);
          }
        } else if (item.is === "parent") {
          coverSub(item.task);
        }
      }
      for (const id of map.chain) {
        assert.ok(covered.has(id), `trial-${trial} ${g.task} chain task ${id} not covered`);
      }
    }
  }
});

test("reading and arranging fits within 12 ms for 200 tasks and 90 ms for 2,000 tasks", { tags: ["graph.collapse"] }, () => {
  const { today, tasks, ask } = loadFixture("ugly");
  const t0 = performance.now();
  const read200 = readGraph(tasks, { today });
  const map200 = arrangeMap(read200, { ...ask, goal: "U-001" });
  const elapsed200 = performance.now() - t0;
  assert.equal(map200.items.length, 12);
  assert.ok(elapsed200 <= 12, `200 tasks read+arrange took ${elapsed200.toFixed(2)} ms (> 12 ms)`);

  let seed = 20261229;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const largeTasks: GraphTask[] = [];
  const dueById = new Map<string, string | null>();
  const projById = new Map<string, string | null>();
  const groups = 160;
  let seq = 0;
  for (let g = 0; g < groups; g += 1) {
    const proj = `proj-${g % 12}`;
    const root = `L-${String(++seq).padStart(4, "0")}`;
    const rootDue = `2027-${String(1 + (g % 9)).padStart(2, "0")}-${String(1 + (g % 25)).padStart(2, "0")}`;
    dueById.set(root, rootDue);
    projById.set(root, proj);
    largeTasks.push({ id: root, state: "open", due: rootDue });
    let prev: string | undefined;
    for (let k = 0; k < 11; k += 1) {
      const id = `L-${String(++seq).padStart(4, "0")}`;
      const done = k < 3;
      const prereqs = !done && prev && k % 3 !== 0 ? [prev] : [];
      const due = rand() < 0.6 ? rootDue : null;
      dueById.set(id, due);
      projById.set(id, proj);
      largeTasks.push({ id, state: done ? "done" : "open", parent: root, prerequisites: prereqs, ...(due ? { due } : {}) });
      if (!done) prev = id;
    }
  }
  while (largeTasks.length < 2000) {
    const id = `L-${String(++seq).padStart(4, "0")}`;
    dueById.set(id, null);
    projById.set(id, null);
    largeTasks.push({ id, state: "open" });
  }
  const largeAsk: GoalsAsk = { shown: null, project: id => projById.get(id) ?? null, due: id => dueById.get(id) ?? null };
  const t1 = performance.now();
  const read2000 = readGraph(largeTasks, { today: "2026-12-29" });
  const goals2000 = goalsOf(read2000, largeAsk);
  const elapsedGoals = performance.now() - t1;
  assert.equal(goals2000.length, groups);
  assert.ok(elapsedGoals <= 90, `2,000 tasks read+goalsOf took ${elapsedGoals.toFixed(2)} ms (> 90 ms)`);

  const t2 = performance.now();
  const mapLarge = arrangeMap(read2000, { ...largeAsk, goal: goals2000[0]!.task });
  const elapsedOne = performance.now() - t2;
  assertMapInvariants(read2000, mapLarge, "large-first-goal");
  assert.ok(elapsedOne <= 12, `one goal in 2,000 tasks took ${elapsedOne.toFixed(2)} ms (> 12 ms)`);
});
