import assert from "node:assert/strict";
import { test } from "node:test";
import { readGraph, type GraphTask } from "../../../src/modules/graph/read.ts";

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
  const graph = readGraph([task("planned"), task("backlog", { planned: false }), task("after", { prerequisites: ["backlog"] })]);
  assert.deepEqual(graph.ready, ["planned"]);
  assert.deepEqual(graph.beginnings, ["backlog", "planned"]);
  assert.deepEqual(graph.waiting, ["after"]);
});

test("a diamond has one root and one goal; finishing one arm alone does not unlock the join", () => {
  const graph = readGraph([
    task("a"), task("b", { prerequisites: ["a"] }), task("c", { prerequisites: ["a"] }),
    task("d", { prerequisites: ["b", "c"] }), task("e", { prerequisites: ["d"] }),
  ]);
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
  const graph = readGraph(records);
  assert.deepEqual(graph.ready, ["b"]);
  assert.deepEqual(graph.task("b")?.unlocks, []);
  assert.deepEqual(graph.task("goal")?.roots, ["b"]);
  assert.deepEqual(graph.task("frame")?.waitingFor, []);
  assert.deepEqual(graph.task("frame")?.unlocks, ["goal"]);
  records[2] = task("b", { parent: "frame", state: "done" });
  assert.deepEqual(readGraph(records).ready, ["frame"]);
  records[0] = task("frame", { state: "done" });
  assert.deepEqual(readGraph(records).ready, ["goal"]);
  records[2] = task("b", { parent: "frame" });
  const early = readGraph(records);
  assert.deepEqual(early.issues, [{ code: "doneWithOpenParts", id: "frame" }]);
  assert.deepEqual(early.ready, ["b", "goal"]);
});

test("unknown prerequisites hold work until sync arrives; deleted and dropped ones only warn", () => {
  const graph = readGraph([
    task("a", { prerequisites: ["deleted", "gone", "missing"] }), task("b", { prerequisites: ["a"] }),
    task("gone", { state: "dropped" }), task("orphan", { parent: "p" }),
  ], { deleted: new Set(["deleted"]) });
  assert.deepEqual(graph.ready, ["orphan"]);
  assert.deepEqual(graph.task("a")?.waitingFor, [{ id: "missing", reason: "missing" }]);
  assert.deepEqual(graph.task("b")?.roots, ["missing"]);
  const resolved = readGraph([task("a", { prerequisites: ["deleted", "gone"] }), task("gone", { state: "dropped" })],
    { deleted: new Set(["deleted"]) });
  assert.deepEqual(resolved.ready, ["a"]);
  assert.deepEqual(graph.task("orphan")?.roots, []);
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
  ]);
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
  ]);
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
  const graph = readGraph(records);
  assert.deepEqual(graph.ready, ["ok"]);
  assert.deepEqual(graph.task("c")?.roots, ["a", "b"]);
  assert.deepEqual(graph.issues.map(x => x.code).sort(), ["cycle", "cycle", "duplicate", "unknownState"]);
  assert.deepEqual(graph.issues, readGraph(records.reverse()).issues);
  assert.deepEqual(graph.task("d")?.roots, ["d"]);
  assert.deepEqual(graph.task("x")?.roots, ["x"]);
  assert.equal(graph.task("c")?.end, true);
});

test("a closed part has no actionable wait even though inherited waits still apply to its open sibling", () => {
  const graph = readGraph([
    task("a"), task("frame", { prerequisites: ["a"] }),
    task("closed", { state: "done", parent: "frame", prerequisites: ["a"] }), task("sibling", { parent: "frame" }),
  ]);
  assert.deepEqual(graph.task("closed")?.waitingFor, []);
  assert.deepEqual(graph.task("sibling")?.roots, ["a"]);
});

test("a finished frame is not itself holding anyone up, even inside another unfinished frame", () => {
  const graph = readGraph([
    task("outer"), task("inner", { parent: "outer", state: "done" }),
    task("part", { parent: "inner" }), task("later", { prerequisites: ["outer"] }),
  ]);
  assert.deepEqual(graph.task("inner")?.downstream, []);
  assert.deepEqual(graph.task("part")?.downstream, ["later"]);
  assert.deepEqual(graph.task("later")?.roots, ["part"]);
});

test("only active cycles are root causes; resolving a loop member can unlock someone outside the loop", () => {
  const graph = readGraph([
    task("a", { prerequisites: ["a"] }), task("done", { state: "done", prerequisites: ["b"] }),
    task("b", { prerequisites: ["done", "a"] }),
  ]);
  assert.deepEqual(graph.task("b")?.roots, ["a"]);
  assert.deepEqual(graph.task("a")?.unlocks, ["b"]);
});

test("a task waiting for a parent can form a circle through an inner part, separate work is unaffected", () => {
  const graph = readGraph([
    task("p"), task("a", { parent: "p", prerequisites: ["b"] }), task("b", { prerequisites: ["p"] }), task("ok"),
  ]);
  assert.deepEqual(graph.issues.map(i => i.code), ["cycle"]);
  assert.deepEqual(graph.ready, ["ok"]);
  assert.deepEqual(graph.ends, ["ok"]);
  assert.deepEqual(graph.task("a")?.downstream, ["b"]);
});
