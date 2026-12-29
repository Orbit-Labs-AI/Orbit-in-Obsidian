import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { readGraph, type GraphTask } from "../../../src/shared/graph/read.ts";

type FixtureTask = {
  id: string;
  parent?: string;
  blockedBy?: string[];
  related?: string[];
  status: string;
  owner?: string;
  start?: string;
  due?: string;
  estimate?: number;
};

type FixtureWorkspace = {
  today: string;
  tasks: FixtureTask[];
};

const statuses: Record<string, GraphTask["state"]> = {
  todo: "open",
  backlog: "open",
  "in-progress": "running",
  "in-review": "running",
  done: "done",
  canceled: "dropped",
};

function load(name: "ugly" | "broken" | "solo"): { today: string; tasks: GraphTask[] } {
  const data = JSON.parse(
    readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8"),
  ) as FixtureWorkspace;
  const tasks: GraphTask[] = data.tasks.map(t => ({
    id: t.id,
    state: (statuses[t.status] ?? t.status) as GraphTask["state"],
    ...(t.parent !== undefined ? { parent: t.parent } : {}),
    ...(t.blockedBy !== undefined ? { prerequisites: t.blockedBy } : {}),
    ...(t.related !== undefined ? { related: t.related } : {}),
    ...(t.status === "backlog" ? { planned: false } : {}),
    ...(t.status === "in-review" ? { accept: true } : {}),
    ...(t.owner !== undefined ? { assignees: [t.owner] } : {}),
    ...(t.start !== undefined ? { start: t.start } : {}),
    ...(t.due !== undefined ? { due: t.due } : {}),
    ...(t.estimate !== undefined ? { estimate: t.estimate } : {}),
  }));
  return { today: data.today, tasks };
}

function calendar(day: string, offset: number): string {
  return new Date(Date.parse(day + "T00:00:00Z") + offset * 86_400_000).toISOString().slice(0, 10);
}

test("ugly.json is order-independent, respects frames, and emits no day contradictions on closed tasks", () => {
  const { today, tasks } = load("ugly");
  const options = { today, calendar };
  const graph = readGraph(tasks, options);
  const reversed = readGraph([...tasks].reverse(), options);
  assert.deepEqual(graph.issues, reversed.issues);
  assert.deepEqual(graph.beginnings, reversed.beginnings);
  assert.deepEqual(graph.ends, reversed.ends);
  assert.deepEqual(graph.ready, reversed.ready);
  assert.deepEqual(graph.waiting, reversed.waiting);
  assert.deepEqual(graph.next(), reversed.next());
  assert.deepEqual(graph.plan().chain, reversed.plan().chain);
  assert.equal(graph.relations.cycles.length, 0);
  assert.equal(graph.plan().chain.length, 9);
  assert.equal(graph.plan("U-014").kind, "criticalPath");
  assert.equal(graph.plan("U-093").kind, "longestOpenChain");
  assert.deepEqual(graph.task("U-093")?.roots, ["U-090"]);
  assert.equal(graph.relations.edges.filter(e => e.kind === "parent" && e.from === "U-015").length, 31);
  assert.equal(graph.relations.edges.filter(e => e.kind === "blocks" && e.from === "U-056").length, 11);
  assert.ok(graph.issues.some(x => x.code === "dueBeforePrerequisite" && x.id === "U-008" && x.other === "U-007"));
  assert.ok(graph.issues.some(x => x.code === "parentDueBeforePart" && x.id === "U-002" && x.other === "U-003"));
  const closed = new Set(tasks.filter(t => t.state === "done" || t.state === "dropped").map(t => t.id));
  const dayIssuesOnClosed = graph.issues.filter(
    x => (x.code === "dueBeforePrerequisite" || x.code === "parentDueBeforePart")
      && (closed.has(x.id) || (x.other !== undefined && closed.has(x.other))),
  );
  assert.deepEqual(dayIssuesOnClosed, []);
  assert.equal(graph.task("U-003")?.ready, true);
  assert.equal(graph.next().some(x => x.id === "U-003"), false);
  assert.deepEqual(
    graph.next().map(x => x.id).sort(),
    ["U-005", "U-006", "U-056", "U-090", "U-111", "U-121", "U-123", "U-125", "U-131"],
  );
  assert.equal(graph.next().filter(x => x.reasons.some(r => r.code === "going")).length, 5);
  assert.equal(graph.next().filter(x => x.reasons.some(r => r.code === "accept")).length, 2);
  assert.equal(graph.ready.length, 3);
});

test("broken.json surfaces cycles, duplicates, unknown states, and refuses only ties landing on a cycle", () => {
  const { today, tasks } = load("broken");
  const options = { today, calendar };
  const graph = readGraph(tasks, options);
  const reversed = readGraph([...tasks].reverse(), options);
  assert.deepEqual(graph.issues, reversed.issues);
  assert.deepEqual(graph.ready, reversed.ready);
  assert.deepEqual(graph.waiting, reversed.waiting);
  assert.ok(graph.relations.cycles.some(x => x.members.length === 2 && x.members.includes("B-001")));
  assert.ok(graph.relations.cycles.some(x => x.members.length === 5 && x.members.includes("B-003")));
  assert.ok(graph.relations.cycles.some(x => x.members.length === 3 && x.members.includes("B-015")));
  assert.ok(graph.relations.cycles.some(x => x.members.includes("B-023")));
  assert.ok(graph.relations.cycles.some(x => ["B-054", "B-055", "B-056"].every(id => x.members.includes(id))));
  assert.deepEqual(graph.task("B-010")?.roots, ["B-404"]);
  assert.equal(graph.ready.includes("B-040"), false);
  assert.equal(graph.ready.includes("B-036"), true);
  assert.ok(graph.issues.some(x => x.id === "B-037" && x.code === "doneWithOpenParts"));
  assert.equal(graph.issues.some(x => x.id === "B-037" && x.code === "parentDueBeforePart"), false);
  assert.equal(graph.issues.filter(x => x.code === "unknownState").length, 4);
  assert.equal(graph.issues.filter(x => x.code === "duplicate").length, 1);
  assert.equal(graph.issues.filter(x => x.code === "missingParent").length, 2);
  assert.equal(graph.ready.includes("B-008"), false);
  assert.equal(graph.ready.includes("B-009"), false);
  assert.equal(graph.next().some(x => x.id === "B-008" || x.id === "B-009"), false);
  assert.deepEqual(graph.task("B-008")?.waitingFor, [{ id: "B-999", reason: "missing" }]);
  assert.deepEqual(graph.task("B-009")?.waitingFor, [{ id: "B-998", reason: "missing" }]);
  const withDeletedParents = readGraph(tasks, { ...options, deleted: new Set(["B-404", "B-999", "B-998"]) });
  assert.equal(withDeletedParents.ready.includes("B-010"), true);
  assert.equal(withDeletedParents.ready.includes("B-008"), true);
  assert.equal(withDeletedParents.ready.includes("B-009"), true);
  assert.equal(withDeletedParents.next().some(x => x.id === "B-008"), true);
  assert.equal(withDeletedParents.next().some(x => x.id === "B-009"), true);
  assert.equal(graph.relations.refusal("parent", "B-001", "B-050")?.code, "cycle");
  assert.equal(graph.relations.refusal("parent", "B-050", "B-001"), undefined);
  assert.equal(graph.relations.refusal("blocks", "B-050", "B-013"), undefined);
});

test("solo.json is cycle-free, order-independent, and filters next() per agent cleanly", () => {
  const { today, tasks } = load("solo");
  const options = { today, calendar };
  const graph = readGraph(tasks, options);
  const reversed = readGraph([...tasks].reverse(), options);
  assert.deepEqual(graph.issues, reversed.issues);
  assert.deepEqual(graph.ready, reversed.ready);
  assert.deepEqual(graph.next(), reversed.next());
  assert.equal(graph.relations.cycles.length, 0);
  assert.deepEqual(graph.task("S-019")?.roots, ["S-017", "S-018"]);
  for (const agent of ["alphaino.field", "alphaino.lab", "alphaino.code"]) {
    assert.deepEqual(
      graph.next(agent),
      graph.next().filter(x => tasks.find(t => t.id === x.id)?.assignees?.includes(agent)),
    );
  }
});
