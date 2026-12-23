import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { isInlineTask, parentsOf, depthIn } = require("../tasks/task-tree.js");
const task = (id, parentId = "") => ({ id, values: { parentId } });
const tree = (tasks, find) => { const parents = parentsOf(tasks, find); return Object.fromEntries(tasks.map(({ id }) => [id, [parents.get(id), depthIn(parents, id)]])); };
const orders = list => list.length < 2 ? [list] : list.flatMap((item, at) => orders([...list.slice(0, at), ...list.slice(at + 1)]).map(rest => [item, ...rest]));

describe("the task that a task hangs under", () => {
  it("is its stored parent, and a task whose parent is not there stands at the top", () => {
    assert.deepEqual(tree([task("a"), task("b", "a"), task("c", "b"), task("d", "gone"), task("e", "d")]), { a: ["", 0], b: ["a", 1], c: ["b", 2], d: ["", 0], e: ["d", 1] });
  });

  it("may be a task from outside the list", () => {
    const outside = new Map([["old", task("old", "older")], ["older", task("older")]]);
    assert.deepEqual(tree([task("a", "old")], id => outside.get(id)), { a: ["old", 2] });
  });

  it("is never the task itself", () => assert.deepEqual(tree([task("a", "a")]), { a: ["", 0] }));

  it("is missing for the task with the smallest ID of a loop, whatever the order of the list", () => {
    for (const tasks of orders([task("c", "b"), task("b", "d"), task("d", "c"), task("a", "d"), task("e")])) {
      assert.deepEqual(Object.entries(tree(tasks)).sort(), [["a", ["d", 3]], ["b", ["", 0]], ["c", ["b", 1]], ["d", ["c", 2]], ["e", ["", 0]]]);
    }
  });

  it("is found in one pass over a chain of ten thousand tasks", () => {
    const chain = Array.from({ length: 10000 }, (_, n) => task(String(n).padStart(5, "0"), n ? String(n - 1).padStart(5, "0") : "09999")), parents = parentsOf(chain);
    assert.equal(parents.get("00000"), "");
    assert.equal(depthIn(parents, "09999"), 9999);
  });
});

it("a task is inline when it is a line of a page: not in a task note, among the tasks of a member or a person, as a whole page, or without a page", () => {
  const sources = { line: { line: 3 }, note: { managed: true }, member: { managed: true, personal: true }, person: { personal: true }, page: { documentTask: true } };
  assert.deepEqual(Object.keys(sources).filter(name => isInlineTask({ ...task("t"), source: { path: "Notes/Week.md", ...sources[name] } })), ["line"]);
  assert.deepEqual([isInlineTask(task("t")), isInlineTask(null)], [false, false]);
});
