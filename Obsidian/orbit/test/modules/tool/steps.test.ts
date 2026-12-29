import assert from "node:assert/strict";
import { test } from "node:test";
import { limits, type Change } from "../../../src/contracts/tool.ts";
import type { Json } from "../../../src/kernel/index.ts";
import { inputsFor } from "../../../src/modules/tool/plans.ts";

const step = (input: Json): Change => ({ operation: "task.create", input });
const ref = (n: number, get = "task") => ({ $step: n, get });
const invalid = { code: "invalid" };

test("the whole list is checked before a valid first change can hide a bad later reference", { tags: ["tool.changes"] }, () => {
  for (const bad of [ref(0), ref(1.5), ref(2), ref(3), ref(1, ""), { $step: 1 }, { ...ref(1), extra: true }]) {
    assert.throws(() => inputsFor([step({}), step({ nested: [bad] })]), invalid);
  }
});

test("only what needs a decision waits for it; leaving a step out also omits its dependants", { tags: ["tool.changes", "agent.approval"] }, () => {
  const inputs = inputsFor([step({}), step({ on: [ref(1)] }), step({ title: "independent" }), step(ref(2))]);
  const next = { state: "next", out: null } as const, skipped = { state: "left-out", out: null } as const;
  assert.deepEqual(inputs[1]!([next]), { is: "waits" });
  assert.deepEqual(inputs[2]!([next, next]), { is: "ready", input: { title: "independent" } });
  assert.deepEqual(inputs[1]!([skipped]), { is: "left-out" });
  assert.deepEqual(inputs[3]!([skipped, skipped, next]), { is: "left-out" });
  assert.deepEqual(inputs[1]!([{ state: "done", out: { task: "task:one" } }]), { is: "ready", input: { on: ["task:one"] } });
});

test("a result is data, not another instruction; inherited, absent and oversized values are refused", { tags: ["tool.changes"] }, () => {
  const take = (input: Json, out: Json) => inputsFor([step({}), step(input)])[1]!([{ state: "done", out }]);
  assert.deepEqual(take(ref(1), { task: ref(2) }), { is: "ready", input: ref(2) });
  assert.deepEqual(take(ref(1), { task: null }), { is: "ready", input: null });
  assert.throws(() => take(ref(1, "toString"), {}), invalid);
  assert.throws(() => take(ref(1), { title: "No task" }), invalid);
  assert.throws(() => take([ref(1), ref(1)], { task: "字".repeat(Math.ceil(limits.input / 5)) }), invalid);
});
