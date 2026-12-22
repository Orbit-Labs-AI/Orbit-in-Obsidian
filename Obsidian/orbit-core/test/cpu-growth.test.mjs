import test from "node:test";
import assert from "node:assert/strict";
import { assertLinearCost } from "./helpers/cpu-growth.mjs";

test("the CPU check accepts linear work, rejects quadratic work and ignores one noisy sample", t => {
  let used = 0, calls = 0;
  t.mock.method(process, "cpuUsage", (start = {}) => ({ user: 0, system: used - (start.system ?? 0) }));
  const linear = size => () => {
    used += size;
    if (size === 8000 && ++calls === 2) used += 500000;
    return size;
  };
  assert.equal(assertLinearCost("one pass", 1000, 8000, linear), 8000);
  assert.throws(() => assertLinearCost("nested scan", 1000, 8000, size => () => { used += size * size; }), /nested scan: CPU per call grew/);
});
