import assert from "node:assert/strict";
import { test } from "node:test";
import { matrix, verify } from "./matrix.ts";

test("WebKit covers both appearances, including both iPad Split View widths; a stale window cannot pass", () => {
  assert.equal(matrix.length, 16);
  for (const theme of ["light", "dark"]) {
    assert.deepEqual(matrix.filter(row => row.theme === theme).map(row => row.width), [375, 390, 430, 507, 678, 820, 1024, 1366]);
  }
  const expected = matrix[0]!;
  const result = { ...expected, errors: [], controls: 2 };
  verify(expected, result);
  assert.throws(() => verify(expected, { ...result, width: 1024 }), /width/);
  assert.throws(() => verify(expected, { ...result, controls: 0 }), /controls/);
  assert.throws(() => verify(expected, { ...result, errors: ["clipped"] }), /clipped/);
});
