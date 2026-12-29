import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { gitEnvironment } from "../../../orbit-testkit/quiet-git.cjs";
import { fixture, pluginManifest } from "./fixture.ts";

test("the npm commands fail on broken inputs and only a successful default build replaces dist", t => {
  const root = fixture(t, {
    ".gitignore": "node_modules\n",
    "package.json": readFileSync(new URL("../../../../package.json", import.meta.url)),
    "Obsidian/orbit/package.json": readFileSync(new URL("../../package.json", import.meta.url)),
    "Obsidian/orbit/tsconfig.json": readFileSync(new URL("../../tsconfig.json", import.meta.url)),
    "Obsidian/orbit/tsconfig.mobile.json": readFileSync(new URL("../../tsconfig.mobile.json", import.meta.url)),
    "Obsidian/orbit/manifest.json": pluginManifest,
    "Obsidian/orbit/src/main.ts": 'export default "桌面"',
    "Obsidian/orbit/src/modules/index.ts": 'import type { Module } from "../kernel/index.ts";\nexport const modules: readonly Module[] = [];',
    "Obsidian/orbit/src/modules/usage.ts": "export declare function usageBuild(parts: readonly unknown[], version: string): { version: string };",
    "Obsidian/orbit/src/modules/config/finds.ts": "export const FINDS: readonly unknown[] = [];",
    "Obsidian/orbit/src/modules/config/pages.ts": "export const PAGES: readonly unknown[] = [];",
    "Obsidian/orbit/src/ui/styles.css": '@import "./missing.css";',
    "Obsidian/orbit/src/ui/probe.ts": 'import type { Port } from "../platform/port.ts"; export const bad = process.pid',
    "Obsidian/orbit/src/ui/builtin.ts": '(globalThis as any).process.getBuiltinModule("fs")',
    "Obsidian/orbit/src/platform/port.ts": "export type Port = string",
    "Obsidian/orbit/src/shared/compressed-bytes.ts": readFileSync(new URL("../../src/shared/compressed-bytes.ts", import.meta.url)),
    "Obsidian/orbit/src/shared/guide/book.ts": readFileSync(new URL("../../src/shared/guide/book.ts", import.meta.url)),
    "Obsidian/orbit/src/shared/model/routes.ts": "export const routerModels: readonly string[] = [];",
    "Obsidian/orbit/src/shared/day.ts": readFileSync(new URL("../../src/shared/day.ts", import.meta.url)),
    "Obsidian/orbit/src/shared/registry.ts": readFileSync(new URL("../../src/shared/registry.ts", import.meta.url)),
    "Obsidian/orbit/src/shared/usage.ts": readFileSync(new URL("../../src/shared/usage.ts", import.meta.url)),
    "Obsidian/orbit/src/shared/match/pinyin-data.ts": "export const PINYIN_TABLE = '';",
    "Obsidian/orbit/src/shared/match/t2s-data.ts": "export const T2S_SIMP = ''; export const T2S_TRAD = '';",
    "Obsidian/orbit/src/modules/config/speaks.ts": readFileSync(new URL("../../src/modules/config/speaks.ts", import.meta.url)),
    "Obsidian/orbit/test/e2e/legacy-e2e.d.ts": readFileSync(new URL("../e2e/legacy-e2e.d.ts", import.meta.url)),
    "Obsidian/orbit/test/kit/two-host/legacy.d.ts": readFileSync(new URL("../kit/two-host/legacy.d.ts", import.meta.url)),
    "Obsidian/orbit/test/kit/two-host/day-of-work.ts": readFileSync(new URL("../kit/two-host/day-of-work.ts", import.meta.url)),
    "Obsidian/orbit/test/kit/two-host/identity.ts": readFileSync(new URL("../kit/two-host/identity.ts", import.meta.url)),
    "Obsidian/orbit/test/kit/two-host/journeys.ts": readFileSync(new URL("../kit/two-host/journeys.ts", import.meta.url)),
    "Obsidian/orbit/test/kit/two-host/moves-later.ts": readFileSync(new URL("../kit/two-host/moves-later.ts", import.meta.url)),
    "Obsidian/orbit/test/kit/two-host/seed.ts": readFileSync(new URL("../kit/two-host/seed.ts", import.meta.url)),
    "Obsidian/orbit/test/kit/two-host/types.ts": readFileSync(new URL("../kit/two-host/types.ts", import.meta.url)),
    "Obsidian/orbit/test/kit/features.ts": readFileSync(new URL("../kit/features.ts", import.meta.url)),
    "Obsidian/orbit/test/e2e/app.ts": readFileSync(new URL("../e2e/app.ts", import.meta.url)),
    "Obsidian/orbit/test/e2e/cleanup.ts": readFileSync(new URL("../e2e/cleanup.ts", import.meta.url)),
    "Obsidian/orbit/test/e2e/hand.ts": readFileSync(new URL("../e2e/hand.ts", import.meta.url)),
    "Obsidian/orbit-collab-core/e2e/host.mjs": readFileSync(new URL("../../../orbit-collab-core/e2e/host.mjs", import.meta.url)),
    "Obsidian/orbit-collab-core/plugins.mjs": readFileSync(new URL("../../../orbit-collab-core/plugins.mjs", import.meta.url)),
    "Obsidian/orbit-collab-core/test/rule-docs-broken.test.mjs": 'throw new Error("broken docs")',
    "Obsidian/orbit/test/first.test.mjs": 'throw new Error("first batch failed")',
  });
  const dir = join(root, "Obsidian/orbit");
  cpSync(new URL("../../src/kernel", import.meta.url), join(dir, "src/kernel"), { recursive: true });
  cpSync(new URL("../../src/shared/orbit-root.ts", import.meta.url), join(dir, "src/shared/orbit-root.ts"));
  cpSync(new URL("../../scripts/", import.meta.url), join(dir, "scripts"), { recursive: true, filter: path => !path.endsWith("check-web.ts") });
  cpSync(new URL("../../../orbit-testkit/process-guard.mjs", import.meta.url), join(root, "Obsidian/orbit-testkit/process-guard.mjs"));
  symlinkSync(fileURLToPath(new URL("../../../../node_modules", import.meta.url)), join(root, "node_modules"), "junction");
  const options = { cwd: root, env: gitEnvironment(), encoding: "utf8", timeout: 20_000 };
  const git = (...args) => execFileSync("git", args, options);
  git("init", "-q");
  git("add", ".");
  git("-c", "user.name=Orbit", "-c", "user.email=orbit@example.invalid", "commit", "-qm", "fixture");
  const npm = (command, expected, ...args) => {
    const run = spawnSync("npm", ["run", "--silent", command, "--", ...args], options);
    if (run.error) throw run.error;
    const output = run.stdout + run.stderr;
    assert.equal(run.status, expected ? 1 : 0, `${command}: ${output.slice(-1200)}`);
    if (expected) assert.match(output, expected);
    return output;
  };

  npm("typecheck", /Cannot find name 'process'/);
  const boundaries = npm("check:boundaries", /probe\.ts: .*port\.ts: ui permits/);
  assert.match(boundaries, /builtin\.ts: fs: use an ES module import/);
  npm("check:budgets", /missing\.css/);
  npm("build", /missing\.css/);
  assert.ok(!existsSync(join(dir, "dist")));
  npm("check:docs", /broken docs/);
  npm("measure", /No idle receipts/, "--mode", "combine");

  writeFileSync(join(dir, "src/orphan.ts"), "export const orphan = 1");
  const unread = npm("test:changed", null, "--base", "HEAD");
  assert.match(unread, /src\/orphan\.ts/);
  assert.match(unread, /No Orbit tests affected/);
  rmSync(join(dir, "src/orphan.ts"));

  writeFileSync(join(dir, "test/untracked.test.js"), 'throw new Error("untracked test failed")');
  const changed = npm("test:changed", /untracked test failed/, "--base", "HEAD");
  assert.doesNotMatch(changed, /first batch failed/);
  writeFileSync(join(dir, "test/untracked.test.js"), 'import { test } from "node:test"; test("is good again", () => {})');
  const all = npm("test", /first batch failed/);
  assert.match(all, /ℹ tests 1\n[^]*ℹ 2 files in \d+ s: 1 red, 0 slow, 0 not judged/);

  writeFileSync(join(dir, "src/ui/styles.css"), ".orbit {color: red}");
  npm("build");
  const css = join(dir, "dist/styles.css");
  assert.match(readFileSync(css, "utf8"), /\.orbit/);
  rmSync(join(dir, "src/ui/styles.css"));
  npm("build", /empty output folder/, "--out", "Obsidian/orbit/dist");
  assert.ok(existsSync(css));
  npm("build");
  assert.ok(!existsSync(css));
  assert.match(readFileSync(join(dir, "dist/main.js"), "utf8"), /桌面/);
});
