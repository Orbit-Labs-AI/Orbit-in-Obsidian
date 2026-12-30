import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { API } from "typescript/sync";
import { gitEnvironment } from "../../../orbit-testkit/quiet-git.cjs";
import { imports, paths } from "../../scripts/imports.ts";
import { fixture, pluginManifest } from "./fixture.ts";

const orbit = fileURLToPath(new URL("../../", import.meta.url));

/** The scripts come whole, and with them what they import from the tests, followed to the end: a list kept by hand was short after each new import. */
function testsOfScripts() {
  const api = new API(), found = new Set(), open = paths(orbit, "scripts/**/*.ts");
  try {
    for (const file of open) {
      for (const { target } of imports(api, orbit, file)) {
        if (!target?.startsWith("test/") || found.has(target)) continue;
        found.add(target);
        open.push(target);
      }
    }
  } finally { api.close(); }
  return Object.fromEntries([...found].map(file => ["Obsidian/orbit/" + file, readFileSync(join(orbit, file))]));
}

function commands(t, files) {
  const root = fixture(t, {
    ".gitignore": "node_modules\n",
    "package.json": readFileSync(new URL("../../../../package.json", import.meta.url)),
    "Obsidian/orbit/package.json": readFileSync(new URL("../../package.json", import.meta.url)),
    "Obsidian/orbit/src/shared/guide/book.ts": readFileSync(new URL("../../src/shared/guide/book.ts", import.meta.url)),
    "Obsidian/orbit/src/shared/model/routes.ts": "export const routerModels: readonly string[] = [];",
    ...files,
  });
  const dir = join(root, "Obsidian/orbit");
  cpSync(new URL("../../src/kernel", import.meta.url), join(dir, "src/kernel"), { recursive: true });
  cpSync(new URL("../../skills/", import.meta.url), join(dir, "skills"), { recursive: true });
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

  return { dir, npm, git };
}

test("changed tests stop a landing on either side of the quick-file cutoff", async t => {
  const scripts = JSON.parse(readFileSync(new URL("../../../../package.json", import.meta.url))).scripts;
  const checks = ["typecheck", "check:boundaries", "check:registry", "check:settings", "check:docs", "check:budgets", "check:craft"];
  const kernel = "src/kernel/flag.ts", page = "src/modules/story/line.ts";
  const shared = [kernel, "src/contracts/terms.ts", "src/shared/values.ts", "src/platform/ports.ts"];
  const { dir, npm, git } = commands(t, {
    "package.json": JSON.stringify({ scripts: {
      test: scripts.test, "test:changed": scripts["test:changed"],
      ...Object.fromEntries(checks.map(name => [name, 'node -p "process.env.npm_lifecycle_event"'])),
    } }),
    ...Object.fromEntries(shared.map(file => ["Obsidian/orbit/" + file, "export default true"])),
    ["Obsidian/orbit/" + page]: "export default 'whole'",
    "Obsidian/orbit/test/modules/view/flag.test.ts": [
      'import { test } from "node:test";',
      'test("other module sees the kernel flag", async () => {',
      '  const name = "flag";',
      '  if (!(await import(`../../../src/kernel/${name}.ts`)).default) throw Error("hidden kernel failure");',
      '});',
    ].join("\n"),
    "Obsidian/orbit/test/modules/story/read.ts": 'export { default } from "../../../src/modules/story/line.ts";',
    "Obsidian/orbit/test/modules/story/page.test.ts": [
      'import line from "./read.ts";',
      'if (line !== "whole") throw Error("long page failure");',
    ].join("\n"),
    "Obsidian/orbit/test/modules/story/slow.test.ts": 'throw Error("unrelated long test")',
    "Obsidian/orbit/skills/example.md": "current",
    "Obsidian/orbit/test/docs/disk.test.ts": [
      'import { join } from "node:path";',
      'import { readFileSync } from "node:fs";',
      'if (readFileSync(join(import.meta.dirname, "../../skills/example.md"), "utf8") !== "current") throw Error("skill stale");',
    ].join("\n"),
    "times.json": JSON.stringify({ files: [
      { file: "test/modules/view/flag.test.ts", durationMs: 10_000 },
      { file: "test/modules/story/slow.test.ts", durationMs: 10_001 },
      { file: "test/modules/story/page.test.ts", durationMs: 25_000 },
    ] }),
  });
  git("update-ref", "refs/remotes/origin/next", "HEAD");
  await t.test("the list for CI widens on all four shared layers without running checks or unrelated long files", () => {
    for (const file of shared) {
      writeFileSync(join(dir, file), "export default false");
      const list = npm("test:changed", null, "--list", "--times", "times.json");
      assert.equal(list.trim(), "test/modules/view/flag.test.ts", file);
      writeFileSync(join(dir, file), "export default true");
    }
  });
  await t.test("a kernel change breaks another module without a static import", () => {
    writeFileSync(join(dir, kernel), "export default false");
    const first = npm("test:changed", /hidden kernel failure/, "--base", "HEAD", "--times", "times.json");
    assert.doesNotMatch(first, /unrelated long test/);
    for (const check of checks) assert.ok(first.includes(check), check);
  });
  writeFileSync(join(dir, kernel), "export default true");
  await t.test("only a long page sees a module change through a helper", () => {
    writeFileSync(join(dir, page), "export default 'cut'");
    const next = npm("test:changed", /long page failure/, "--times", "times.json");
    assert.doesNotMatch(next, /unrelated long test/);
  });
  writeFileSync(join(dir, page), "export default 'whole'");
  npm("test:changed");
  const skill = join(dir, "skills/example.md");
  await t.test("a change to a skill reaches a reader using join and import.meta.dirname", () => {
    writeFileSync(skill, "outdated");
    npm("test", /skill stale/, "--changed", "--base", "HEAD");
  });
  writeFileSync(skill, "current");
  const skipped = join(dir, "test/skipped.test.ts");
  await t.test("a nonempty selection with every case skipped is incomplete", () => {
    writeFileSync(skipped, 'import { test } from "node:test"; test.skip("not run", () => {});');
    npm("test:changed", /incomplete: no tests executed/i, "--base", "HEAD");
  });
  rmSync(skipped);
  await t.test("a clean checkout without origin/next must not hide the last commit", () => {
    git("update-ref", "-d", "refs/remotes/origin/next");
    writeFileSync(join(dir, page), "export default 'cut'");
    git("-c", "user.name=Orbit", "-c", "user.email=orbit@example.invalid", "commit", "-qam", "broken page");
    npm("test", /long page failure/, "--changed", "--base", "HEAD^");
    npm("test:changed", /--base/);
  });
});

test("the npm commands fail on broken inputs and only a successful default build replaces dist", t => {
  const { dir, npm } = commands(t, {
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
    "Obsidian/orbit/src/shared/day.ts": readFileSync(new URL("../../src/shared/day.ts", import.meta.url)),
    "Obsidian/orbit/src/shared/registry.ts": readFileSync(new URL("../../src/shared/registry.ts", import.meta.url)),
    "Obsidian/orbit/src/shared/usage.ts": readFileSync(new URL("../../src/shared/usage.ts", import.meta.url)),
    "Obsidian/orbit/src/shared/match/pinyin-data.ts": "export const PINYIN_TABLE = '';",
    "Obsidian/orbit/src/shared/match/t2s-data.ts": "export const T2S_SIMP = ''; export const T2S_TRAD = '';",
    "Obsidian/orbit/src/modules/config/speaks.ts": readFileSync(new URL("../../src/modules/config/speaks.ts", import.meta.url)),
    "Obsidian/orbit/test/e2e/legacy-e2e.d.ts": readFileSync(new URL("../e2e/legacy-e2e.d.ts", import.meta.url)),
    "Obsidian/orbit/test/kit/two-host/legacy.d.ts": readFileSync(new URL("../kit/two-host/legacy.d.ts", import.meta.url)),
    ...testsOfScripts(),
    "Obsidian/orbit-collab-core/e2e/host.mjs": readFileSync(new URL("../../../orbit-collab-core/e2e/host.mjs", import.meta.url)),
    "Obsidian/orbit-collab-core/plugins.mjs": readFileSync(new URL("../../../orbit-collab-core/plugins.mjs", import.meta.url)),
    "Obsidian/orbit-collab-core/test/rule-docs-broken.test.mjs": 'throw new Error("broken docs")',
    "Obsidian/orbit/test/first.test.mjs": 'throw new Error("first batch failed")',
  });

  npm("test:changed", /Cannot find name 'process'/, "--base", "HEAD");
  const boundaries = npm("check:boundaries", /probe\.ts: .*port\.ts: ui permits/);
  assert.match(boundaries, /builtin\.ts: fs: use an ES module import/);
  npm("check:budgets", /missing\.css/);
  npm("build", /missing\.css/);
  assert.ok(!existsSync(join(dir, "dist")));
  npm("check:docs", /broken docs/);
  npm("measure", /No idle receipts/, "--mode", "combine");

  writeFileSync(join(dir, "src/orphan.ts"), "export const orphan = 1");
  const unread = npm("test", null, "--changed", "--base", "HEAD");
  assert.match(unread, /src\/orphan\.ts/);
  assert.match(unread, /No Orbit tests affected/);
  rmSync(join(dir, "src/orphan.ts"));

  writeFileSync(join(dir, "test/untracked.test.js"), 'throw new Error("untracked test failed")');
  const changed = npm("test", /untracked test failed/, "--changed", "--base", "HEAD");
  assert.doesNotMatch(changed, /first batch failed/);
  writeFileSync(join(dir, "test/untracked.test.js"), 'import { test } from "node:test"; test("is good again", () => {})');
  const all = npm("test", /first batch failed/, "first.test.mjs", "untracked.test.js");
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
