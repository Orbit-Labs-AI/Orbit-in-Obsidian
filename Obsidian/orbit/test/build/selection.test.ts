import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { affectedTests, namedTests, selectTests } from "../../scripts/test.ts";
import { fixture } from "./fixture.ts";

test("changed tests follow re-exports, type and dynamic imports, helper cycles, and deletions, never unrelated tests", { tags: ["system.test-runners"] }, t => {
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
  for (const file of ["../../package.json", "../../package-lock.json", "package.json", "tsconfig.json", "scripts/test.ts", "scripts/test-files.ts"]) {
    assert.deepEqual(affectedTests(root, [file]), [first, other], file);
  }
});

test("a stylesheet or scanned module change selects the UI rules proof", () => {
  const orbit = join(import.meta.dirname, "../..");
  for (const file of ["src/ui/base.css", "src/modules/config/finder.ts"]) {
    const { tests } = selectTests(orbit, [file]);
    assert.ok(tests.includes("test/ui/rules.test.ts"), `${file} must select test/ui/rules.test.ts`);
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
    "orbit-core/collab/task-note-format.js": 'require("./common.cjs")',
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

test("changed snapshots select their owner alongside directory readers, never unrelated tests", t => {
  const root = fixture(t, {
    "test/data/read.test.mjs": 'import { readdirSync } from "node:fs"; readdirSync(new URL(".", import.meta.url))',
    "test/data/check.test.mjs": 'export const ok = true',
    "test/data/check.test.mjs.snapshot": "ok",
    "test/data/unrelated.test.mjs": "",
  });
  assert.deepEqual(
    affectedTests(root, ["test/data/check.test.mjs.snapshot"]),
    ["test/data/check.test.mjs", "test/data/read.test.mjs"],
  );
});

test("percent-encoded local URLs resolve to decoded paths without matching siblings", t => {
  const root = join(fixture(t, {
    "orbit/test/space.test.mjs": 'import "../../helper/space.mjs"',
    "orbit/test/other.test.mjs": "",
    "helper/space.mjs": 'import { readFileSync } from "node:fs"; readFileSync(new URL("some%20file.md", import.meta.url), "utf8")',
    "helper/some file.md": "ok",
  }), "orbit");
  assert.deepEqual(affectedTests(root, ["../helper/some file.md"]), ["test/space.test.mjs"]);
  assert.deepEqual(affectedTests(root, ["../helper/some file.md.bak"]), []);
});

test("template URLs with a literal leading folder watch that sibling folder, including deletions, without matching similarly named folders", t => {
  const root = join(fixture(t, {
    "orbit/test/styles.test.mjs": 'import "../../helper/test/styles.mjs"',
    "orbit/test/styles-other.test.mjs": 'import "../../helper/test/styles-other.mjs"',
    "orbit/test/prefix.test.mjs": 'import "../../helper/test/prefix.mjs"',
    "orbit/test/dynamic.test.mjs": 'export const read = (file) => new URL(`item-${file}`, import.meta.url)',
    "helper/test/styles.mjs": 'import { readFileSync } from "node:fs"; export const read = (file) => readFileSync(new URL(`../styles/${file}`, import.meta.url), "utf8")',
    "helper/test/styles-other.mjs": 'import { readFileSync } from "node:fs"; export const read = (file) => readFileSync(new URL(`../styles-other/${file}`, import.meta.url), "utf8")',
    "helper/test/prefix.mjs": 'import { readFileSync } from "node:fs"; export const read = (file) => readFileSync(new URL(`../themes/dark-${file}.css`, import.meta.url), "utf8")',
    "helper/styles/timeline.css": ".orbit-ui-row {}",
    "helper/styles-other/timeline.css": ".orbit-ui-row {}",
    "helper/themes/dark-base.css": ".orbit-ui-base {}",
  }), "orbit");
  assert.deepEqual(affectedTests(root, ["../helper/styles/timeline.css"]), ["test/styles.test.mjs"]);
  assert.deepEqual(affectedTests(root, ["../helper/styles-other/timeline.css"]), ["test/styles-other.test.mjs"]);
  assert.deepEqual(affectedTests(root, ["../helper/themes/dark-base.css"]), ["test/prefix.test.mjs"]);
  rmSync(join(root, "../helper/styles/timeline.css"));
  assert.deepEqual(affectedTests(root, ["../helper/styles/timeline.css"]), ["test/styles.test.mjs"]);
  assert.deepEqual(affectedTests(root, ["../helper/styles-other/missing.css"]), ["test/styles-other.test.mjs"]);
  assert.deepEqual(affectedTests(root, ["test/local.txt"]), ["test/dynamic.test.mjs"]);
});

test("URLs without a local disk path do not abort selection or match local files", t => {
  const root = fixture(t, {
    "test/link.test.mjs": 'export const href = new URL("./a%2Fb.md", import.meta.url).href',
    "test/other.test.mjs": 'import "../src/a.ts"',
    "src/a.ts": "export const a = 1",
  });
  assert.deepEqual(selectTests(root, ["src/a.ts"]), { tests: ["test/other.test.mjs"], unread: [] });
  assert.deepEqual(selectTests(root, ["test/link.test.mjs"]), { tests: ["test/link.test.mjs"], unread: [] });
  assert.deepEqual(selectTests(root, ["test/unrelated.md"]), {
    tests: ["test/link.test.mjs", "test/other.test.mjs"],
    unread: ["test/unrelated.md"],
  });
});

test("deleted slashless URL folders still select their reader without matching similarly named siblings", t => {
  const root = join(fixture(t, {
    "orbit/test/disk.test.mjs": 'import "../../helper/disk.mjs"',
    "orbit/test/other.test.mjs": "",
    "helper/disk.mjs": 'import { readdirSync } from "node:fs"; readdirSync(new URL("notes", import.meta.url))',
    "helper/notes/a.md": "ok",
  }), "orbit");
  assert.deepEqual(affectedTests(root, ["../helper/notes/a.md"]), ["test/disk.test.mjs"]);
  rmSync(join(root, "../helper/notes"), { recursive: true });
  assert.deepEqual(affectedTests(root, ["../helper/notes/a.md"]), ["test/disk.test.mjs"]);
  assert.deepEqual(affectedTests(root, ["../helper/notes-other/a.md"]), []);
});

test("CommonJS require uses Node resolution order and keeps deleted candidates when a fallback exists", t => {
  const order = join(fixture(t, {
    "orbit/test/legacy.test.cjs": 'require("../../helper/legacy.cjs")',
    "orbit/test/other.test.cjs": "",
    "helper/legacy.cjs": 'module.exports = require("./task")',
    "helper/task.cjs": 'module.exports = "cjs"',
    "helper/task.json": '"json"',
  }), "orbit");
  assert.equal(createRequire(join(order, "../helper/legacy.cjs"))("./task"), "json");
  assert.deepEqual(affectedTests(order, ["../helper/task.json"]), ["test/legacy.test.cjs"]);
  assert.deepEqual(affectedTests(order, ["../helper/task.cjs"]), []);

  const fallback = join(fixture(t, {
    "orbit/test/legacy.test.cjs": 'require("../../helper/legacy.cjs")',
    "orbit/test/other.test.cjs": "",
    "helper/legacy.cjs": 'module.exports = require("./task")',
    "helper/task.js": 'module.exports = "file"',
    "helper/task/index.js": 'module.exports = "dir"',
  }), "orbit");
  const req = createRequire(join(fallback, "../helper/legacy.cjs"));
  const before = req.resolve("./task");
  assert.equal(req(before), "file");
  assert.deepEqual(affectedTests(fallback, ["../helper/task.js"]), ["test/legacy.test.cjs"]);
  assert.deepEqual(affectedTests(fallback, ["../helper/task/index.js"]), []);
  delete req.cache[before];
  rmSync(join(fallback, "../helper/task.js"));
  assert.deepEqual(affectedTests(fallback, ["../helper/task.js"]), ["test/legacy.test.cjs"]);
  assert.equal(createRequire(join(fallback, "../helper/legacy.cjs"))("./task"), "dir");
  assert.deepEqual(affectedTests(fallback, ["../helper/task-other.js"]), []);
  assert.deepEqual(affectedTests(fallback, ["../helper/task.cjs"]), []);
});

test("in doubt selects the next larger suite and names changed files with no known reader", t => {
  const root = fixture(t, {
    "test/modules/a/read.test.ts": 'import "../../../src/modules/a/known.ts"',
    "test/modules/b/edit.test.ts": "",
    "test/dyn/load.test.ts": 'export const read = (name: string) => new URL(name, import.meta.url)',
    "src/modules/a/known.ts": "",
    "src/modules/a/sub/extra.ts": "",
    "src/modules/c/other.ts": "",
  });
  assert.deepEqual(selectTests(root, ["src/modules/a/known.ts"]), {
    tests: ["test/modules/a/read.test.ts"],
    unread: [],
  });
  assert.deepEqual(selectTests(root, ["src/modules/a/sub/extra.ts"]), {
    tests: ["test/modules/a/read.test.ts"],
    unread: ["src/modules/a/sub/extra.ts"],
  });
  assert.deepEqual(selectTests(root, ["src/modules/c/other.ts", "README.md"]), {
    tests: [],
    unread: ["src/modules/c/other.ts", "README.md"],
  });
  assert.deepEqual(selectTests(root, ["test/orphan/data.json"]), {
    tests: ["test/dyn/load.test.ts", "test/modules/a/read.test.ts", "test/modules/b/edit.test.ts"],
    unread: ["test/orphan/data.json"],
  });
  assert.deepEqual(selectTests(root, ["scripts/new.ts"]), {
    tests: ["test/dyn/load.test.ts", "test/modules/a/read.test.ts", "test/modules/b/edit.test.ts"],
    unread: ["scripts/new.ts"],
  });
  assert.deepEqual(selectTests(root, ["test/dyn/fixture.txt"]), {
    tests: ["test/dyn/load.test.ts"],
    unread: [],
  });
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

test("a plugin entry, worker, manifest or guide source change selects the bundle test without unrelated tests", t => {
  const target = "test/build/bundle.test.ts";
  const root = fixture(t, {
    [target]: 'import "../../scripts/build.ts"',
    "scripts/build.ts": "",
    "test/kit/other.test.ts": "",
    "src/main.ts": 'import "./kernel/task.ts"',
    "src/workers/work.ts": 'import "../shared/math.ts"',
  });
  for (const file of ["src/main.ts", "src/kernel/task.ts", "src/shared/math.ts", "src/workers/removed.ts", "manifest.json", "src/ui/part.css",
    "../../docs/guide/pages.json", "../../docs/guide/deleted.md", "../../docs/guide/drawing.zh-CN.svg"]) {
    assert.deepEqual(affectedTests(root, [file]), [target], file);
  }
  assert.deepEqual(affectedTests(root, ["../../docs/guide/notes.txt", "../../docs/other/page.md"]), []);
});

test("a skill change selects the disk checks and the tests of bundled skills", () => {
  const { tests } = selectTests(join(import.meta.dirname, "../.."), ["skills/orbit.md"]);
  for (const reader of ["test/docs/skills.test.ts", "test/modules/tool/help.test.ts", "test/modules/tool/settings.test.ts"]) {
    assert.ok(tests.includes(reader), reader);
  }
});

test("test filters select a filename fragment or one exact path and reject typos", { tags: ["system.test-runners"] }, t => {
  const root = fixture(t, { "test/a/unit.test.ts": "", "test/b/unit.test.ts": "", "test/b/extra.test.ts": "" });
  assert.deepEqual(namedTests(root, ["unit"]), ["test/a/unit.test.ts", "test/b/unit.test.ts"]);
  assert.deepEqual(namedTests(root, ["test/b/unit.test.ts", "extra"]), ["test/b/extra.test.ts", "test/b/unit.test.ts"]);
  assert.throws(() => namedTests(root, ["unit", "missing"]), /missing/);
});

test("CLI --list prints matching test paths without running them", () => {
  const script = join(import.meta.dirname, "../../scripts/test.ts");
  const out = execFileSync(process.execPath, [script, "--list", "test/build/selection.test.ts"], { encoding: "utf8" });
  assert.deepEqual(out.trim().split(/\r?\n/), ["test/build/selection.test.ts"]);
});
