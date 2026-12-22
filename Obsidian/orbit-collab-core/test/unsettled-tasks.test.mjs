import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { UnsettledTasks } = require("../unsettled-tasks.js");

const DONE = { x: "done", " ": "todo" };
const task = (checkbox, status, section = null) => ({ id: "task", values: { status }, source: { checkbox, checkStatus: DONE[checkbox], personal: section !== null, section, path: "note.md" } });
const HERE = { madeHere: true }, ARRIVED = { madeHere: false };

function wanted(before, now, options = HERE, tracker = new UnsettledTasks({ now: () => 0 })) {
  if (!tracker.read(now, before, options)) return "clash";
  return tracker.open(new Map([[now.id, now]]))[0]?.status ?? "";
}

describe("what a change by hand means for a task", () => {
  const todo = task(" ", "todo", "todo"), finished = task("x", "done", "done"), started = task(" ", "in-progress", "in-progress");
  const cases = [
    ["a box ticked", todo, task("x", "todo", "todo"), "done"],
    ["a box cleared", finished, task(" ", "done", "done"), "todo"],
    ["a status typed into the data", todo, task(" ", "done", "todo"), "done"],
    ["a status that leaves the box right but the block in the old section", todo, task(" ", "in-progress", "todo"), "in-progress"],
    ["box and status changed to the same", todo, task("x", "done", "todo"), "done"],
    ["a status typed and the block moved, the box forgotten", todo, task(" ", "done", "done"), "done"],
    ["a block moved to another section, nothing else", todo, task(" ", "todo", "in-progress"), ""],
    ["a block moved to another section and its box ticked", todo, task("x", "todo", "in-progress"), "done"],
    ["an earlier task note: its box", task(" ", "todo"), task("x", "todo"), "done"],
    ["an earlier task note: its status", task(" ", "todo"), task(" ", "done"), "done"],
    ["nothing", todo, todo, ""],
  ];
  for (const [what, before, now, status] of cases) it(`${what}: ${status || "nothing to do"}`, () => assert.equal(wanted(before, now), status));

  it("box and status changed against each other here: nobody guesses", () => {
    assert.equal(wanted(started, task("x", "in-review", "in-progress")), "clash");
    assert.equal(wanted(task(" ", "todo"), task("x", "in-review")), "clash");
  });

  it("the same state from a pull locks nothing, and when the section names the last status, the box is what was changed", () => {
    assert.equal(wanted(started, task("x", "in-review", "in-progress"), ARRIVED), "");
    assert.equal(wanted(task(" ", "todo"), task("x", "in-review"), ARRIVED), "");
    assert.equal(wanted(todo, task("x", "in-progress", "in-progress"), ARRIVED), "done");
  });

  it("without an earlier state only a box against its own section and status is certain", () => {
    for (const before of [undefined, "itself"]) {
      const seen = now => wanted(before && now, now, ARRIVED);
      assert.equal(seen(task("x", "todo", "todo")), "done");
      assert.equal(seen(task(" ", "done", "done")), "todo");
      assert.equal(seen(task(" ", "done", "todo")), "");
      assert.equal(seen(task("x", "todo")), "");
    }
  });
});

describe("when a change is finished, and by whom", () => {
  const todo = task(" ", "todo", "todo"), ticked = task("x", "todo", "todo"), minutes = count => count * 60000;
  function at(clock = { now: 0 }) { const tracker = new UnsettledTasks({ now: () => clock.now }); return { clock, tracker, entry: () => tracker.tasks.get("task") }; }

  it("a change made here at once; one that arrived after two minutes in which the device was awake", () => {
    const here = at(), there = at();
    here.tracker.read(ticked, todo, HERE);
    assert.equal(here.tracker.waits(here.entry()), 0);
    there.tracker.read(ticked, todo, ARRIVED);
    assert.equal(there.tracker.waits(there.entry()), minutes(2));
    there.clock.now = minutes(2);
    assert.equal(there.tracker.waits(there.entry()), 0);
    there.clock.now = minutes(480);
    assert.equal(there.tracker.waits(there.entry()), minutes(2), "a device that slept gives the pull two minutes again");
  });

  it("a second change by hand counts as made here, a later scan of the same state does not", () => {
    const { tracker, entry } = at();
    tracker.read(ticked, todo, ARRIVED);
    tracker.read(ticked, ticked, HERE);
    assert.equal(entry().madeHere, false);
    assert.equal(tracker.read(task("x", "in-review", "todo"), ticked, HERE), false);
    assert.equal(entry().madeHere, true);
  });

  it("a write that fails is tried eight times, ever later", () => {
    const { clock, tracker, entry } = at(), waits = [];
    tracker.read(ticked, todo, HERE);
    for (let attempt = 0; attempt < 8; attempt++) { tracker.tried(entry()); waits.push(tracker.waits(entry())); clock.now += waits.at(-1); }
    assert.deepEqual(waits, [5000, 10000, 20000, 40000, 80000, 160000, 320000, Infinity]);
    tracker.read(todo, ticked, HERE);
    assert.equal(tracker.tasks.size, 0, "a settled task is forgotten");
    tracker.read(ticked, todo, HERE);
    tracker.keep(new Map());
    assert.equal(tracker.tasks.size, 0, "a task that left its note too");
  });

  it("a note counts as arrived from the start of a pull until a scan that began after its end has read it", () => {
    const { tracker } = at();
    tracker.pullBegins(["a.md", "b.md"]);
    assert.deepEqual([tracker.arrived("a.md"), tracker.arrived("c.md"), tracker.landed()], [true, false, []]);
    tracker.pullEnds(["a.md", "b.md"]);
    const first = tracker.landed();
    tracker.pullBegins(["b.md"]);
    tracker.pullEnds(["b.md"]);
    tracker.indexed(first);
    assert.deepEqual([tracker.arrived("a.md"), tracker.arrived("b.md")], [false, true], "a second pull of the same note waits for the next scan");
    tracker.pullBegins(["a.md"]);
    tracker.pullEnds(null, { failed: true });
    assert.equal(tracker.arrived("a.md"), false, "a failed pull brought nothing");
    tracker.pullBegins(null);
    assert.equal(tracker.arrived("anything.md"), true, "a pull that cannot name its files may have brought any");
    tracker.pullBegins(["a.md"]);
    tracker.indexed(tracker.landed());
    assert.deepEqual([tracker.arrived("anything.md"), tracker.arrived("a.md")], [false, true], "a pull whose end was never told ends with the next one");
  });
});
