import assert from "node:assert/strict";
import { join } from "node:path";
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
  for (const file of ["../../package.json", "../../package-lock.json", "package.json", "tsconfig.json", "scripts/test.ts"]) {
    assert.deepEqual(affectedTests(root, [file]), [first, other], file);
  }
});

test("changed tests follow JavaScript helpers into sibling packages and read Markdown fixtures by URL", t => {
  const local = "test/helpers/read.test.ts", legacy = "test/old/edit.test.mjs", note = "test/notes/open.test.js";
  const root = join(fixture(t, {
    [`orbit/${local}`]: 'import "./helper.mjs"',
    "orbit/test/helpers/helper.mjs": 'export * from "./deep.mjs"',
    "orbit/test/helpers/deep.mjs": "",
    [`orbit/${legacy}`]: 'import "../../../orbit-testkit/probe.mjs"',
    "orbit-testkit/probe.mjs": 'export * from "./nested.js"',
    "orbit-testkit/nested.js": 'import "./kit.cjs"',
    "orbit-testkit/kit.cjs": "",
    [`orbit/${note}`]: 'new URL("./note.md", import.meta.url); new URL("./store/", import.meta.url)',
    "orbit/test/notes/other.test.ts": "",
    "orbit/test/notes/note.md": "",
  }), "orbit");
  assert.deepEqual(namedTests(root, ["edit.test.mjs", "open.test.js"]), [note, legacy]);
  for (const file of [local, "test/helpers/helper.mjs", "test/helpers/deep.mjs"]) {
    assert.deepEqual(affectedTests(root, [file]), [local], file);
  }
  for (const file of [legacy, "../orbit-testkit/probe.mjs", "../orbit-testkit/nested.js", "../orbit-testkit/kit.cjs"]) {
    assert.deepEqual(affectedTests(root, [file]), [legacy], file);
  }
  assert.deepEqual(affectedTests(root, ["test/notes/note.md"]), [note]);
  assert.deepEqual(affectedTests(root, ["test/notes/store/more.canvas"]), [note]);
  assert.deepEqual(affectedTests(root, ["../orbit-collab-core/e2e/env.mjs"]), []);
});

test("changed tests follow extensionless legacy require() and helper URLs including slashless directories", t => {
  const merge = "test/shared/merge/legacy.test.ts";
  const ext = "test/ext/run.test.ts";
  const other = "test/ext/other.test.ts";
  const root = join(fixture(t, {
    [`orbit/${merge}`]: 'import "./legacy.ts"',
    "orbit/test/shared/merge/legacy.ts": 'const require = createRequire(import.meta.url); require("../../../../orbit-core/collab/task-note-merge.js")',
    "orbit-core/collab/task-note-merge.js": 'const f = require("./task-note-format"); const d = require("./sub"); const c = require("./data"); const g = require("./gone");',
    "orbit-core/collab/task-note-format.js": 'require("./common")',
    "orbit-core/collab/common.cjs": "",
    "orbit-core/collab/sub/index.js": "",
    "orbit-core/collab/data.json": "{}",
    [`orbit/${ext}`]: 'import "../../../orbit-testkit/ext-helper.mjs"; new URL("./local-dir", import.meta.url)',
    "orbit/test/ext/local-dir/a.md": "",
    [`orbit/${other}`]: "",
    "orbit-testkit/ext-helper.mjs": 'new URL("./ext-nested.json", import.meta.url); new URL("ext-bare.json", import.meta.url); new URL("./ext-dir-noslash", import.meta.url); new URL("https://example.invalid/x", import.meta.url);',
    "orbit-testkit/ext-nested.json": "{}",
    "orbit-testkit/ext-bare.json": "{}",
    "orbit-testkit/ext-dir-noslash/item.json": "{}",
    "orbit-testkit/ext-dir-noslash-other/item.json": "{}",
  }), "orbit");
  for (const file of [
    "../orbit-core/collab/task-note-format.js",
    "../orbit-core/collab/common.cjs",
    "../orbit-core/collab/sub/index.js",
    "../orbit-core/collab/data.json",
    "../orbit-core/collab/gone.js",
  ]) {
    assert.deepEqual(affectedTests(root, [file]), [merge], file);
  }
  for (const file of [
    "../orbit-testkit/ext-nested.json",
    "../orbit-testkit/ext-bare.json",
    "../orbit-testkit/ext-dir-noslash/item.json",
    "test/ext/local-dir/a.md",
  ]) {
    assert.deepEqual(affectedTests(root, [file]), [ext], file);
  }
  assert.deepEqual(affectedTests(root, ["../orbit-testkit/ext-dir-noslash-other/item.json"]), []);
});

test("snapshots select their test and unknown fixtures select the nearest enclosing suite only", t => {
  const selected = ["test/content/list.test.ts", "test/content/模块/名称 有空格.test.ts"] as const;
  const root = fixture(t, { [selected[0]]: "", [selected[1]]: "", "test/work/other.test.ts": "" });
  assert.deepEqual(affectedTests(root, ["test/content/list.test.ts.snapshot"]), [selected[0]]);
  for (const file of ["test/content/store/more.canvas", "test/content/fixtures/a.json"]) {
    assert.deepEqual(affectedTests(root, [file]), selected, file);
  }
  assert.deepEqual(affectedTests(root, [selected[1]]), [selected[1]]);
});

test("a plugin entry, worker, or manifest change selects the bundle test without unrelated tests", t => {
  const target = "test/build/bundle.test.ts";
  const root = fixture(t, {
    [target]: 'import "../../scripts/build.ts"',
    "scripts/build.ts": "",
    "test/kit/other.test.ts": "",
    "src/main.ts": 'import "./kernel/task.ts"',
    "src/workers/work.ts": 'import "../shared/math.ts"',
  });
  for (const file of ["src/main.ts", "src/kernel/task.ts", "src/shared/math.ts", "src/workers/removed.ts", "manifest.json", "src/ui/part.css"]) {
    assert.deepEqual(affectedTests(root, [file]), [target]);
  }
});

test("test filters select a filename fragment or one exact path and reject typos", t => {
  const root = fixture(t, { "test/a/unit.test.ts": "", "test/b/unit.test.ts": "", "test/b/extra.test.ts": "" });
  assert.deepEqual(namedTests(root, ["unit"]), ["test/a/unit.test.ts", "test/b/unit.test.ts"]);
  assert.deepEqual(namedTests(root, ["test/b/unit.test.ts", "extra"]), ["test/b/extra.test.ts", "test/b/unit.test.ts"]);
  assert.throws(() => namedTests(root, ["unit", "missing"]), /missing/);
});
