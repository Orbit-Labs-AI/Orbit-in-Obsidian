import test from "node:test";
import assert from "node:assert/strict";
import loader from "../../orbit-testkit/loader.cjs";

const { cacheAge } = loader.createSandbox({}).source("orbit-core/runtime/cache-age.js");

test("a missing, invalid or future device timestamp never makes a cached answer look recent", () => {
  for (const at of [undefined, null, 0, NaN, Infinity, "11", 13]) assert.equal(cacheAge(at, 12), Infinity);
  assert.equal(cacheAge(12, 12), 0);
  assert.equal(cacheAge(7, 12), 5);
});
