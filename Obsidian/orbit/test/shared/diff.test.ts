import assert from "node:assert/strict";
import { test } from "node:test";
import { diffKeys } from "../../src/shared/diff.ts";

test("a repeated separator keeps independent edits apart; an exhausted budget keeps the untouched ends", () => {
  const a = ["---", "one", "---", "two", "---"];
  const b = ["---", "一", "---", "二", "---"];
  assert.deepEqual(diffKeys(a, b), [{ a0: 1, a1: 2, b0: 1, b1: 2 }, { a0: 3, a1: 4, b0: 3, b1: 4 }]);
  assert.deepEqual(diffKeys(a, b, 1), [{ a0: 1, a1: 4, b0: 1, b1: 4 }]);
});
