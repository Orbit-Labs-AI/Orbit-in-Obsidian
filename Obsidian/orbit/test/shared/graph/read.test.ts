import assert from "node:assert/strict";
import { test } from "node:test";
import {
  readGraph,
  type Cycle,
  type Edge,
  type GraphOptions,
  type GraphRead,
  type GraphTask,
  type Issue,
  type NextTask,
  type Plan,
  type PlanMissing,
  type Reason,
  type Refusal,
  type Relations,
  type TaskRead,
  type Timing,
  type Wait,
  type WaitingUntil,
  type WorkingDay,
} from "../../../src/shared/graph/read.ts";

const today = "2027-01-02";

function task(id: string, fields: Partial<GraphTask> = {}): GraphTask {
  return { id, state: "open", ...fields };
}

test("what can start now differs from beginnings: running and future work are not suggestions", () => {
  const graph = readGraph([
    task("closed", { state: "done" }), task("gone", { state: "dropped" }), task("underway", { state: "running" }),
    task("later", { start: "2027-01-03" }), task("now", { prerequisites: ["closed"], start: "2027-01-02" }),
    task("then", { prerequisites: ["underway"] }), task("first", { rank: "abc", related: ["now"] }),
  ], { today: "2027-01-02" });
  assert.deepEqual(graph.beginnings, ["first", "later", "now", "underway"]);
  assert.deepEqual(graph.ready, ["first", "now"]);
  assert.deepEqual(graph.waiting, ["later", "then"]);
  assert.deepEqual(graph.ends, ["first", "later", "now", "then"]);
  assert.deepEqual(graph.task("then")?.waitingFor, [{ id: "underway", reason: "running" }]);
  assert.equal(graph.task("now")?.end, true);
  assert.equal(graph.task("closed")?.ready, false);
  assert.equal(graph.task("unavailable"), undefined);
});

test("someone can begin only a planned task, never an item still in the backlog", () => {
  const graph = readGraph([task("planned"), task("backlog", { planned: false }), task("after", { prerequisites: ["backlog"] })], { today });
  assert.deepEqual(graph.ready, ["planned"]);
  assert.deepEqual(graph.beginnings, ["backlog", "planned"]);
  assert.deepEqual(graph.waiting, ["after"]);
});

test("a diamond has one root and one goal; finishing one arm alone does not unlock the join", () => {
  const graph = readGraph([
    task("a"), task("b", { prerequisites: ["a"] }), task("c", { prerequisites: ["a"] }),
    task("d", { prerequisites: ["b", "c"] }), task("e", { prerequisites: ["d"] }),
  ], { today });
  assert.deepEqual(graph.ready, ["a"]);
  assert.deepEqual(graph.waiting, ["b", "c", "d", "e"]);
  assert.deepEqual(graph.task("a")?.roots, []);
  assert.deepEqual(graph.task("d")?.roots, ["a"]);
  assert.deepEqual(graph.task("a")?.unlocks, ["b", "c"]);
  assert.deepEqual(graph.task("a")?.downstream, ["b", "c", "d", "e"]);
  assert.deepEqual(graph.task("a")?.goals, ["e"]);
  assert.deepEqual(graph.task("b")?.followers, ["d"]);
  assert.deepEqual(graph.task("b")?.unlocks, []);
  assert.deepEqual(graph.task("e")?.goals, ["e"]);
});

test("a parent is a frame, not a step: its waits and start apply to parts, never the other way round", () => {
  const graph = readGraph([
    task("a"), task("frame", { prerequisites: ["a"], start: "2027-01-03" }), task("nested", { parent: "frame" }),
    task("b", { parent: "nested" }), task("c", { parent: "frame", prerequisites: ["a"] }),
    task("goal", { prerequisites: ["frame"] }),
  ], { today: "2027-01-02" });
  assert.deepEqual(graph.beginnings, ["a"]);
  assert.deepEqual(graph.ends, ["goal"]);
  assert.deepEqual(graph.task("frame")?.waitingFor, [{ id: "a", reason: "open" }]);
  assert.deepEqual(graph.task("b")?.waitingFor, [{ id: "a", reason: "open", inheritedFrom: "frame" }]);
  assert.deepEqual(graph.task("c")?.waitingFor, [{ id: "a", reason: "open" }]);
  assert.equal(graph.task("b")?.start, "2027-01-03");
  assert.deepEqual(graph.task("b")?.waitingUntil, { day: "2027-01-03", inheritedFrom: "frame" });
  assert.deepEqual(graph.task("a")?.followers, ["b", "c"]);
  assert.deepEqual(graph.task("a")?.unlocks, []);
  assert.deepEqual(graph.task("goal")?.waitingFor, [{ id: "frame", reason: "parts" }]);
  assert.deepEqual(graph.task("goal")?.roots, ["a"]);
  assert.deepEqual(graph.task("a")?.downstream, ["b", "c", "goal"]);
});

test("only a person's Done releases a frame, without hiding unfinished parts or adding an automatic step", () => {
  const records = [
    task("frame"), task("a", { parent: "frame", state: "done" }),
    task("b", { parent: "frame" }), task("goal", { prerequisites: ["frame"] }),
  ];
  const graph = readGraph(records, { today });
  assert.deepEqual(graph.ready, ["b", "frame"]);
  assert.equal(graph.task("frame")?.ready, true);
  assert.deepEqual(graph.next().map(x => x.id), ["b"]);
  assert.deepEqual(graph.task("b")?.unlocks, []);
  assert.deepEqual(graph.task("goal")?.roots, ["b"]);
  assert.deepEqual(graph.task("frame")?.waitingFor, []);
  assert.deepEqual(graph.task("frame")?.unlocks, ["goal"]);
  records[2] = task("b", { parent: "frame", state: "done" });
  const doneParts = readGraph(records, { today });
  assert.deepEqual(doneParts.ready, ["frame"]);
  assert.deepEqual(doneParts.next().map(x => x.id), ["frame"]);
  records[0] = task("frame", { state: "done" });
  assert.deepEqual(readGraph(records, { today }).ready, ["goal"]);
  records[2] = task("b", { parent: "frame" });
  const early = readGraph(records, { today });
  assert.deepEqual(early.issues, [{ code: "doneWithOpenParts", id: "frame" }]);
  assert.deepEqual(early.ready, ["b", "goal"]);
});

test("unknown prerequisites and missing parents hold work until sync arrives; deleted and dropped ones only warn", () => {
  const graph = readGraph([
    task("a", { prerequisites: ["deleted", "gone", "missing"] }), task("b", { prerequisites: ["a"] }),
    task("gone", { state: "dropped" }), task("orphan", { parent: "p", assignees: ["agent:a"] }),
  ], { today, deleted: new Set(["deleted"]) });
  assert.deepEqual(graph.ready, []);
  assert.deepEqual(graph.next(), []);
  assert.deepEqual(graph.next("agent:a"), []);
  assert.deepEqual(graph.task("a")?.waitingFor, [{ id: "missing", reason: "missing" }]);
  assert.deepEqual(graph.task("b")?.roots, ["missing"]);
  assert.deepEqual(graph.task("orphan")?.waitingFor, [{ id: "p", reason: "missing" }]);
  const resolved = readGraph([
    task("a", { prerequisites: ["deleted", "gone"] }), task("gone", { state: "dropped" }),
    task("orphan", { parent: "p", assignees: ["agent:a"] }),
  ], { today, deleted: new Set(["deleted", "p"]) });
  assert.deepEqual(resolved.ready, ["a", "orphan"]);
  assert.deepEqual(resolved.next("agent:a").map(x => x.id), ["orphan"]);
  assert.deepEqual(resolved.task("orphan")?.waitingFor, []);
  assert.deepEqual(resolved.task("orphan")?.roots, []);
  assert.deepEqual(graph.task("orphan")?.roots, ["p"]);
  assert.deepEqual(graph.issues, [
    { code: "deleted", id: "a", other: "deleted" }, { code: "dropped", id: "a", other: "gone" },
    { code: "missing", id: "a", other: "missing" },
    { code: "missingParent", id: "orphan", other: "p" },
  ]);
});

test("a parent due before a part and a task due before its prerequisite are both contradictions", () => {
  const graph = readGraph([
    task("a", { due: "2027-01-04" }), task("b", { due: "2027-01-02", prerequisites: ["a"] }),
    task("c", { due: "2027-01-03", parent: "b" }),
  ], { today });
  assert.deepEqual(graph.issues, [
    { code: "dueBeforePrerequisite", id: "b", other: "a" },
    { code: "parentDueBeforePart", id: "b", other: "c" },
    { code: "dueBeforePrerequisite", id: "c", other: "a", inheritedFrom: "b" },
  ]);
  assert.equal(graph.task("b")?.issues.length, 2);
  assert.ok(graph.task("c")?.issues.some(issue => issue.code === "parentDueBeforePart"));
});

test("a nested part names every inherited deadline conflict once, even across an undated frame", () => {
  const graph = readGraph([
    task("early", { due: "2027-01-01", prerequisites: ["first", "last", "closed"] }),
    task("middle", { parent: "early", prerequisites: ["first"] }),
    task("part", { parent: "middle", due: "2027-01-03" }),
    task("first", { due: "2027-01-04" }), task("last", { due: "2027-01-05" }),
    task("closed", { state: "dropped", due: "2027-01-31" }),
  ], { today });
  const issues = graph.issues.filter(issue => issue.id === "part" || issue.other === "part");
  assert.deepEqual(issues, [
    { code: "parentDueBeforePart", id: "early", other: "part" },
    { code: "dueBeforePrerequisite", id: "part", other: "first", inheritedFrom: "middle" },
    { code: "dueBeforePrerequisite", id: "part", other: "last", inheritedFrom: "early" },
  ]);
});

test("merged circles, duplicate IDs and unknown states are visible and deterministic, not fake beginnings", () => {
  const records = [
    task("a", { prerequisites: ["b"] }), task("b", { prerequisites: ["a"] }), task("c", { prerequisites: ["b"] }),
    task("d", { parent: "e" }), task("e", { parent: "d" }), task("x"), task("x", { state: "done" }),
    task("bad", { state: "future-format" as GraphTask["state"] }), task("ok"),
  ];
  const graph = readGraph(records, { today });
  assert.deepEqual(graph.ready, ["ok"]);
  assert.deepEqual(graph.task("c")?.roots, ["a", "b"]);
  assert.deepEqual(graph.issues.map(x => x.code).sort(), ["cycle", "cycle", "duplicate", "unknownState"]);
  assert.deepEqual(graph.issues, readGraph(records.reverse(), { today }).issues);
  assert.deepEqual(graph.task("d")?.roots, ["d"]);
  assert.deepEqual(graph.task("x")?.roots, ["x"]);
  assert.equal(graph.task("c")?.end, true);
});

test("a closed part has no actionable wait even though inherited waits still apply to its open sibling", () => {
  const graph = readGraph([
    task("a"), task("frame", { prerequisites: ["a"] }),
    task("closed", { state: "done", parent: "frame", prerequisites: ["a"] }), task("sibling", { parent: "frame" }),
  ], { today });
  assert.deepEqual(graph.task("closed")?.waitingFor, []);
  assert.deepEqual(graph.task("sibling")?.roots, ["a"]);
});

test("a finished frame is not itself holding anyone up, even inside another unfinished frame", () => {
  const graph = readGraph([
    task("outer"), task("inner", { parent: "outer", state: "done" }),
    task("part", { parent: "inner" }), task("later", { prerequisites: ["outer"] }),
  ], { today });
  assert.deepEqual(graph.task("inner")?.downstream, []);
  assert.deepEqual(graph.task("part")?.downstream, ["later"]);
  assert.deepEqual(graph.task("later")?.roots, ["part"]);
});

test("only active cycles are root causes; resolving a loop member can unlock someone outside the loop", () => {
  const graph = readGraph([
    task("a", { prerequisites: ["a"] }), task("done", { state: "done", prerequisites: ["b"] }),
    task("b", { prerequisites: ["done", "a"] }),
  ], { today });
  assert.deepEqual(graph.task("b")?.roots, ["a"]);
  assert.deepEqual(graph.task("a")?.unlocks, ["b"]);
});

test("a task waiting for a parent can form a circle through an inner part, separate work is unaffected", () => {
  const graph = readGraph([
    task("p"), task("a", { parent: "p", prerequisites: ["b"] }), task("b", { prerequisites: ["p"] }), task("ok"),
  ], { today });
  assert.deepEqual(graph.issues.map(i => i.code), ["cycle"]);
  assert.deepEqual(graph.ready, ["ok", "p"]);
  assert.deepEqual(graph.next().map(x => x.id), ["ok"]);
  assert.deepEqual(graph.ends, ["ok"]);
  assert.deepEqual(graph.task("a")?.downstream, ["b"]);
});

test("conflicted done/dropped tasks and unknown-state prerequisites stay open and report exact wait reasons", () => {
  const calendar: WorkingDay = (day, offset) =>
    new Date(Date.parse(day + "T00:00:00Z") + offset * 86_400_000).toISOString().slice(0, 10);
  const conflictedDone = readGraph([
    task("a", { state: "done", conflicted: true, estimate: 1 }),
    task("b", { prerequisites: ["a"], estimate: 1 }),
  ], { today, calendar });
  assert.deepEqual(conflictedDone.ready, []);
  assert.deepEqual(conflictedDone.waiting, ["a", "b"]);
  assert.deepEqual(conflictedDone.task("a")?.waitingFor, [{ id: "a", reason: "conflicted" }]);
  assert.deepEqual(conflictedDone.task("a")?.roots, ["a"]);
  assert.deepEqual(conflictedDone.task("a")?.followers, ["b"]);
  assert.deepEqual(conflictedDone.task("a")?.downstream, ["b"]);
  assert.deepEqual(conflictedDone.task("a")?.goals, ["b"]);
  assert.deepEqual(conflictedDone.task("a")?.unlocks, ["b"]);
  assert.deepEqual(conflictedDone.task("b")?.waitingFor, [{ id: "a", reason: "conflicted" }]);
  assert.deepEqual(conflictedDone.plan("a").missing, [{ code: "unresolved", ids: ["a"] }]);
  assert.deepEqual(conflictedDone.plan().missing, [{ code: "unresolved", ids: ["a"] }]);

  const conflictedDropped = readGraph([
    task("a", { state: "dropped", conflicted: true }),
    task("b", { prerequisites: ["a"] }),
  ], { today });
  assert.deepEqual(conflictedDropped.ready, []);
  assert.deepEqual(conflictedDropped.waiting, ["a", "b"]);
  assert.deepEqual(conflictedDropped.task("b")?.waitingFor, [{ id: "a", reason: "conflicted" }]);
  assert.equal(conflictedDropped.issues.some(x => x.code === "dropped"), false);

  const unknownPrereq = readGraph([
    task("a", { state: "blocked" as GraphTask["state"] }),
    task("b", { prerequisites: ["a"] }),
  ], { today });
  assert.deepEqual(unknownPrereq.ready, []);
  assert.deepEqual(unknownPrereq.task("b")?.waitingFor, [{ id: "a", reason: "unknownState" }]);
});

test("a running task neither waits for nor passes on its future start day, while an open parent does", () => {
  const graph = readGraph([
    task("running", { state: "running", start: "2027-01-10" }),
    task("underRunning", { parent: "running" }),
    task("runningWaiting", { state: "running", start: "2027-01-10", prerequisites: ["dep"] }),
    task("dep"),
    task("parent", { start: "2027-01-10" }),
    task("child", { parent: "parent", start: "2027-01-03" }),
    task("openGrand", { start: "2027-01-12" }),
    task("runningMid", { state: "running", parent: "openGrand", start: "2027-01-12" }),
    task("leafUnderRunningMid", { parent: "runningMid" }),
  ], { today: "2027-01-05" });
  assert.equal(graph.waiting.includes("running"), false);
  assert.equal(graph.ready.includes("running"), false);
  assert.equal(graph.task("running")?.waitingUntil, undefined);
  assert.equal(graph.ready.includes("underRunning"), true);
  assert.equal(graph.next().some(x => x.id === "underRunning"), true);
  assert.equal(graph.task("underRunning")?.start, undefined);
  assert.equal(graph.task("underRunning")?.waitingUntil, undefined);
  assert.equal(graph.waiting.includes("runningWaiting"), true);
  assert.equal(graph.task("runningWaiting")?.waitingUntil, undefined);
  assert.equal(graph.task("child")?.start, "2027-01-10");
  assert.deepEqual(graph.task("child")?.waitingUntil, { day: "2027-01-10", inheritedFrom: "parent" });
  assert.equal(graph.ready.includes("child"), false);
  assert.equal(graph.ready.includes("leafUnderRunningMid"), false);
  assert.deepEqual(graph.task("leafUnderRunningMid")?.waitingUntil, { day: "2027-01-12", inheritedFrom: "openGrand" });
});

test("closed tasks get no day contradictions and a dropped parent puts no waits or start day on its open parts", () => {
  const graph = readGraph([
    task("openDep", { due: "2027-01-10" }),
    task("doneTask", { state: "done", due: "2027-01-01", prerequisites: ["openDep"] }),
    task("droppedTask", { state: "dropped", due: "2027-01-01", prerequisites: ["openDep"] }),
    task("doneDep", { state: "done", due: "2027-01-20" }),
    task("openAfterDone", { due: "2027-01-05", prerequisites: ["doneDep"] }),
    task("doneParent", { state: "done", due: "2027-01-01" }),
    task("openUnderDone", { parent: "doneParent", due: "2027-01-15" }),
    task("droppedParent", {
      state: "dropped",
      due: "2027-01-01",
      start: "2027-01-20",
      prerequisites: ["openDep", "ghost"],
    }),
    task("openUnderDropped", { parent: "droppedParent", due: "2027-01-15" }),
  ], { today: "2027-01-05" });
  const dayIssues = graph.issues.filter(x => x.code === "dueBeforePrerequisite" || x.code === "parentDueBeforePart");
  assert.deepEqual(dayIssues, []);
  assert.ok(graph.issues.some(x => x.code === "doneWithOpenParts" && x.id === "doneParent"));
  assert.ok(graph.issues.some(x => x.code === "droppedWithOpenParts" && x.id === "droppedParent"));
  assert.equal(graph.ready.includes("openUnderDropped"), true);
  assert.deepEqual(graph.task("openUnderDropped")?.waitingFor, []);
  assert.equal(graph.task("openUnderDropped")?.waitingUntil, undefined);
  assert.deepEqual(graph.task("openUnderDropped")?.roots, []);

  const nested = readGraph([
    task("blocker", { due: "2027-01-20" }),
    task("droppedDep", { due: "2027-01-25" }),
    task("grand", { start: "2027-01-12", prerequisites: ["blocker"] }),
    task("mid", { state: "dropped", parent: "grand", start: "2027-01-12", prerequisites: ["droppedDep", "ghost"] }),
    task("leaf", { parent: "mid", due: "2027-01-10" }),
  ], { today: "2027-01-05" });
  assert.equal(nested.ready.includes("leaf"), false);
  assert.deepEqual(nested.task("leaf")?.waitingFor, [{ id: "blocker", reason: "open", inheritedFrom: "grand" }]);
  assert.deepEqual(nested.task("leaf")?.waitingUntil, { day: "2027-01-12", inheritedFrom: "grand" });
  assert.deepEqual(
    nested.issues.filter(x => x.code === "dueBeforePrerequisite" && x.id === "leaf"),
    [{ code: "dueBeforePrerequisite", id: "leaf", other: "blocker", inheritedFrom: "grand" }],
  );
});

test("mixed task/other duplicate IDs are flagged as duplicate issues and quarantined", () => {
  const mixed = readGraph([task("mix"), task("mix", { kind: "other" })], { today });
  assert.deepEqual(mixed.issues, [{ code: "duplicate", id: "mix" }]);
  assert.deepEqual(mixed.ready, []);
  assert.deepEqual(mixed.waiting, ["mix"]);
  assert.deepEqual(mixed.task("mix")?.waitingFor, [{ id: "mix", reason: "conflicted" }]);
});

test("readGraph exports full readonly types and freezes shared returned arrays", () => {
  const calendar: WorkingDay = (day, signedOffset) =>
    new Date(Date.parse(day + "T00:00:00Z") + signedOffset * 86_400_000).toISOString().slice(0, 10);
  const options: GraphOptions = { today, calendar };
  const graph: GraphRead = readGraph([task("a", { estimate: 1 }), task("b", { prerequisites: ["a"], estimate: 1 })], options);
  const relations: Relations = graph.relations;
  const view: TaskRead | undefined = graph.task("a");
  const plan: Plan = graph.plan();
  const next: readonly NextTask[] = graph.next();
  const issues: readonly Issue[] = graph.issues;
  const waits: readonly Wait[] = view!.waitingFor;
  const until: WaitingUntil | undefined = view!.waitingUntil;
  const reasons: readonly Reason[] = next[0]!.reasons;
  const missing: readonly PlanMissing[] = plan.missing;
  const timing: Timing | undefined = plan.timing.get("a");
  const edges: readonly Edge[] = relations.edges;
  const cycles: readonly Cycle[] = relations.cycles;
  const refusal: Refusal | undefined = relations.refusal("blocks", "b", "a");
  assert.ok(view && timing && refusal && Array.isArray(issues) && Array.isArray(waits) && Array.isArray(reasons) && Array.isArray(missing) && Array.isArray(edges) && Array.isArray(cycles));
  assert.equal(until, undefined);
  assert.throws(() => (graph.ready as string[]).push("x"), TypeError);
  assert.throws(() => (graph.waiting as string[]).push("x"), TypeError);
  assert.throws(() => (graph.beginnings as string[]).push("x"), TypeError);
  assert.throws(() => (graph.ends as string[]).push("x"), TypeError);
  assert.throws(() => (graph.issues as Issue[]).push({ code: "duplicate", id: "x" }), TypeError);
  assert.throws(() => (plan.chain as string[]).push("x"), TypeError);
  assert.throws(() => (plan.deciding as string[]).push("x"), TypeError);
  assert.throws(() => (next as NextTask[]).push({ id: "x", reasons: [] }), TypeError);
  assert.throws(() => (view!.issues as Issue[]).push({ code: "duplicate", id: "x" }), TypeError);
});
