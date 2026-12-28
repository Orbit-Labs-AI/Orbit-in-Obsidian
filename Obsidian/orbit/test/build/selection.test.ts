import assert from "node:assert/strict";
import { test } from "node:test";
import { affectedTests, namedTests } from "../../scripts/test.ts";
import { fixture } from "./fixture.ts";

test("changed tests follow re-exports, type and dynamic imports, helper cycles, and deletions, never unrelated tests", t => {
  const first = "test/modules/a/read.test.ts", other = "test/modules/b/edit.test.ts";
  const root = fixture(t, {
    [first]: 'import "../../kit/clock.ts"',
    [other]: 'import type { Page } from "../../../src/kernel/page.ts"',
    "test/kit/clock.ts": 'export * from "./kit.ts"',
    "test/kit/kit.ts": 'import "./clock.ts"; import("../../src/kernel/timer.ts");',
    "src/kernel/timer.ts": 'import type { Port } from "./removed.ts"',
    "src/kernel/page.ts": "export type Page = string",
  });
  for (const file of [first, "test/kit/clock.ts", "test/kit/kit.ts", "src/kernel/timer.ts", "src/kernel/removed.ts"]) {
    assert.deepEqual(affectedTests(root, [file]), [first]);
  }
  assert.deepEqual(affectedTests(root, ["src/kernel/page.ts"]), [other]);
  assert.deepEqual(affectedTests(root, ["README.md", "src/modules/c/other.ts"]), []);
  assert.deepEqual(affectedTests(root, ["../../package-lock.json"]), [first, other]);
});

test("test filters select a filename fragment or one exact path and reject typos", t => {
  const root = fixture(t, { "test/a/unit.test.ts": "", "test/b/unit.test.ts": "", "test/b/extra.test.ts": "" });
  assert.deepEqual(namedTests(root, ["unit"]), ["test/a/unit.test.ts", "test/b/unit.test.ts"]);
  assert.deepEqual(namedTests(root, ["test/b/unit.test.ts", "extra"]), ["test/b/extra.test.ts", "test/b/unit.test.ts"]);
  assert.throws(() => namedTests(root, ["unit", "missing"]), /missing/);
});
