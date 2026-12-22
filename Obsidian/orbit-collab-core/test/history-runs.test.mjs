import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { ChangeRuns } = createRequire(import.meta.url)("../history-runs.js");
const HOUR = 36e5;

describe("a run of observations of one change", () => {
  it("goes on while every observation of the item says the same, whoever recorded it", () => {
    const runs = new ChangeRuns();
    assert.deepEqual([1, 2, 3].map(at => runs.repeats("task", "todo>done", at)), [false, true, true]);
    assert.equal(runs.repeats("other", "todo>done", 4), false, "each item has its own run");
  });

  it("ends with a different change, so that the first change counts again afterwards", () => {
    const runs = new ChangeRuns();
    assert.deepEqual(["todo>done", "done>todo", "todo>done"].map((change, at) => runs.repeats("task", change, at)), [false, false, false]);
  });

  it("ends with any other record that names the item as its task or among its items", () => {
    for (const record of [{ taskId: "task", items: [] }, { taskId: "", items: ["other", "task"] }]) {
      const runs = new ChangeRuns();
      runs.repeats("task", "todo>done", 1);
      runs.end({ taskId: "elsewhere", items: ["other"] });
      assert.equal(runs.repeats("task", "todo>done", 2), true);
      runs.end(record);
      assert.equal(runs.repeats("task", "todo>done", 3), false);
    }
  });

  it("lasts from its first observation for as long as it was asked to", () => {
    const runs = new ChangeRuns(HOUR);
    assert.deepEqual([0, HOUR / 2, HOUR, HOUR + 1].map(at => runs.repeats("task", "todo>done", at)), [false, true, true, false]);
  });
});
