import assert from "node:assert/strict";
import { test } from "node:test";
import { coalesceFileEvents } from "../../../src/platform/services/files.ts";

test("a batch that holds an arrived revision and a typed one isn't typed", () => {
  const change = coalesceFileEvents([
    { kind: "changed", path: "a.md", bytes: 40, changed: 1, origin: { is: "carrier" } },
    { kind: "changed", path: "a.md", bytes: 41, changed: 2, origin: { is: "typed" } },
  ]);
  assert.notEqual(change?.files[0]?.origin.is, "typed");
});
