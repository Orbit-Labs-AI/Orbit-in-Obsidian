import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { APPROVED_LICENSES as ORBIT_APPROVED_LICENSES } from "../Obsidian/orbit/scripts/licenses.ts";
import { namedTests } from "../Obsidian/orbit/scripts/test-files.ts";
import {
  APPROVED_LICENSES,
  checkLicenses,
  hostedTestGroups,
  PACKAGE_TEST_GROUPS,
  packageTestGroupOf,
  partitionPackageTests,
  plan
} from "./ci-plan.mjs";
import {
  discoverPackageTests,
  packageGroupArgs,
  packageTestArgs,
  parseCli,
  reproduce,
  verify
} from "./ci.mjs";

const old = [
  "kit/tools/test/run-suites.mjs", "kit/tools/test/startup-budget.test.mjs",
  "kit/tools/test/rule-docs-pairs.test.mjs", "kit/alpha/test/input.test.cjs",
  "kit/beta/test/display.test.mjs", "scripts/ci.test.mjs"
];

test("a documentation change need not rebuild; an implementation change exercises its owning package and budgets", () => {
  const docs = plan(old, ["README.md", "README.zh-CN.md"]);
  assert.deepEqual(docs.tests, [old[2]]);
  assert.equal(docs.oldBuild, null);
  assert.equal(docs.registry, false);
  const code = plan([...old, "kit/alpha/src/input.js", "kit/beta/main.js"], ["kit/alpha/src/input.js", "kit/beta/main.js"]);
  assert.deepEqual(code.tests, [old[3], old[2], old[1]]);
  assert.equal(code.oldBuild, "kit/tools/build.mjs");
  assert.equal(code.scripts, false);
  assert.throws(() => plan([...old, "kit/gamma/src/input.js"], ["kit/gamma/src/input.js"]), /No checks for kit\/gamma/);
  assert.throws(() => plan([...old, "shared/hooks.js"], ["shared/hooks.js"]), /No checks/);
  const indirect = plan(
    [...old, "shared/hooks.js"],
    ["shared/hooks.js"],
    file => file === old[3] ? 'const hooks = require("../../../shared/hooks.js");' : ""
  );
  assert.deepEqual(indirect.tests, [old[3], old[2]]);
});

test("runner changes select the discovery and recorder regressions without running every package", () => {
  const fixtures = ["kit/tools/test/run-suites.test.mjs", "kit/tools/test/run-impact.test.mjs"];
  const other = "kit/tools/test/unrelated.test.mjs";
  const runner = plan([...old, ...fixtures, other], [old[0], "kit/testkit/impact.mjs"]);
  assert.ok(fixtures.every(file => runner.tests.includes(file)));
  assert.ok(!runner.tests.includes(other));
  assert.throws(() => plan(old, [old[0]]), /discovery and impact/);
});

test("package migration and CI changes never silently turn off checks", () => {
  const modern = ["package.json", "package-lock.json", "src/main.ts", old[5]];
  const source = plan(modern, ["src/main.ts"]);
  assert.equal(source.scripts, true);
  assert.equal(source.docs, true);
  assert.equal(source.registry, true);
  assert.equal(source.oldBuild, null);
  const tooling = plan([...old, "package.json"], [".github/workflows/verify.yml"]);
  assert.ok(tooling.scripts && tooling.docs && tooling.registry && tooling.oldBuild);
  assert.ok(!tooling.tests.includes(old[2]));
  assert.ok(tooling.tests.includes(old[5]));
});

test("changed TypeScript tests outside the unified package are discovered directly", () => {
  for (const extension of ["ts", "cts", "mts"]) {
    const file = "kit/alpha/test/features.test." + extension;
    const job = plan([...old, file], [file]);
    assert.ok(job.tests.includes(file));
    assert.ok(!job.tests.includes(old[3]));
  }
});

test("a TypeScript package beside the old suite runs its own changed tests, not every old plugin", () => {
  const mixed = [...old, "kit/alpha/src/input.js", "package.json", "kit/unified/tsconfig.json", "kit/unified/test/features.test.ts"];
  const unified = plan(mixed, ["kit/unified/src/main.ts", "kit/unified/test/features.test.ts"]);
  assert.ok(unified.scripts && unified.docs && unified.registry);
  assert.equal(unified.fullTests, false);
  assert.deepEqual(packageTestArgs(unified, "base123"), ["run", "test:changed", "--", "--base", "base123"]);
  assert.equal(unified.oldBuild, null);
  assert.deepEqual(unified.tests, []);
  const legacy = plan(mixed, ["kit/alpha/src/input.js"]);
  assert.equal(legacy.oldBuild, "kit/tools/build.mjs");
  assert.ok(legacy.scripts && legacy.docs && legacy.registry);
  assert.equal(legacy.fullTests, false);
  assert.deepEqual(legacy.tests, [old[3], old[1]]);
});

test("legacy core changes with a root package.json still select cross-package tests via static imports", () => {
  const repo = [
    "package.json",
    "Obsidian/orbit/tsconfig.json",
    "Obsidian/orbit/test/main.test.ts",
    "Obsidian/orbit-collab-core/test/run-suites.mjs",
    "Obsidian/orbit-collab-core/test/startup-budget.test.mjs",
    "Obsidian/orbit-collab-core/test/comments-follow.test.cjs",
    "Obsidian/orbit-collab-core/test/comment-service-fixture.cjs",
    "Obsidian/orbit-core/collab/anchor-follow.js",
    "Obsidian/orbit-core/test/anchor.test.cjs",
    "Obsidian/orbit-notify/test/plugin-refresh.test.cjs",
    "Obsidian/orbit-board/test/unrelated.test.cjs",
    "Obsidian/orbit-personal/build.mjs",
    "Obsidian/orbit-personal/test/build-and-core.test.mjs"
  ];
  const sources = {
    "Obsidian/orbit-collab-core/test/comments-follow.test.cjs":
      'const { createAnchorFollower } = require("../../orbit-core/collab/anchor-follow");',
    "Obsidian/orbit-collab-core/test/comment-service-fixture.cjs":
      'const { standsIn } = require("../../orbit-core/collab/anchor-follow");',
    "Obsidian/orbit-notify/test/plugin-refresh.test.cjs":
      'const fixture = require("../../orbit-collab-core/test/comment-service-fixture.cjs");',
    "Obsidian/orbit-personal/test/build-and-core.test.mjs":
      'import "../../orbit-core/collab/anchor-follow.js";'
  };
  const job = plan(repo, ["Obsidian/orbit-core/collab/anchor-follow.js"], file => sources[file] ?? "");
  assert.equal(job.oldBuild, "Obsidian/orbit-collab-core/build.mjs");
  assert.ok(job.tests.includes("Obsidian/orbit-core/test/anchor.test.cjs"));
  assert.ok(job.tests.includes("Obsidian/orbit-collab-core/test/comments-follow.test.cjs"));
  assert.ok(job.tests.includes("Obsidian/orbit-notify/test/plugin-refresh.test.cjs"));
  assert.ok(job.tests.includes("Obsidian/orbit-collab-core/test/startup-budget.test.mjs"));
  assert.ok(!job.tests.includes("Obsidian/orbit-board/test/unrelated.test.cjs"));
  assert.ok(!job.tests.includes("Obsidian/orbit-personal/test/build-and-core.test.mjs"));
  assert.ok(!job.tests.includes("Obsidian/orbit/test/main.test.ts"));
});

test("deleting an old package skips its own folder test while running importing tests, budgets and build", () => {
  const remaining = [
    "package.json",
    "Obsidian/orbit-collab-core/test/run-suites.mjs",
    "Obsidian/orbit-collab-core/test/startup-budget.test.mjs",
    "Obsidian/orbit-collab-core/test/bridge.test.cjs",
    "Obsidian/orbit-core/test/core.test.cjs"
  ];
  const deletedBoard = [
    "Obsidian/orbit-board/src/view.js",
    "Obsidian/orbit-board/test/view.test.cjs",
    "Obsidian/orbit-board/main.js"
  ];
  const cleanDelete = plan(remaining, deletedBoard);
  assert.equal(cleanDelete.oldBuild, "Obsidian/orbit-collab-core/build.mjs");
  assert.deepEqual(cleanDelete.tests, ["Obsidian/orbit-collab-core/test/startup-budget.test.mjs"]);

  const danglingImport = plan(
    remaining,
    deletedBoard,
    file => file === "Obsidian/orbit-collab-core/test/bridge.test.cjs"
      ? 'const view = require("../../orbit-board/src/view");'
      : ""
  );
  assert.ok(danglingImport.tests.includes("Obsidian/orbit-collab-core/test/bridge.test.cjs"));
  assert.ok(danglingImport.tests.includes("Obsidian/orbit-collab-core/test/startup-budget.test.mjs"));

  assert.throws(
    () => plan([...remaining, "Obsidian/orbit-board/src/view.js"], ["Obsidian/orbit-board/src/view.js"]),
    /No checks for Obsidian\/orbit-board/
  );
});

test("installer edits map to the installer test suite while deleting installer files does not fail", () => {
  const repo = [
    "package.json",
    "Obsidian/install.sh",
    "Obsidian/installer/editions.mjs",
    "Obsidian/installer/install.sh",
    "Obsidian/orbit-collab-core/test/run-suites.mjs",
    "Obsidian/orbit-collab-core/test/startup-budget.test.mjs",
    "Obsidian/orbit-collab-core/test/installer-one-step.test.mjs",
    "Obsidian/orbit-collab-core/test/installer-personal.test.mjs",
    "Obsidian/orbit-collab-core/test/unrelated.test.mjs"
  ];
  for (const changed of ["Obsidian/installer/editions.mjs", "Obsidian/installer/install.sh", "Obsidian/install.sh"]) {
    const job = plan(repo, [changed]);
    assert.equal(job.oldBuild, "Obsidian/orbit-collab-core/build.mjs", changed);
    assert.ok(job.tests.includes("Obsidian/orbit-collab-core/test/installer-one-step.test.mjs"), changed);
    assert.ok(job.tests.includes("Obsidian/orbit-collab-core/test/installer-personal.test.mjs"), changed);
    assert.ok(job.tests.includes("Obsidian/orbit-collab-core/test/startup-budget.test.mjs"), changed);
    assert.ok(!job.tests.includes("Obsidian/orbit-collab-core/test/unrelated.test.mjs"), changed);
  }
  const withoutInstaller = repo.filter(file => file !== "Obsidian/install.sh" && !file.startsWith("Obsidian/installer/"));
  const removed = plan(withoutInstaller, ["Obsidian/install.sh", "Obsidian/installer/editions.mjs"]);
  assert.equal(removed.oldBuild, "Obsidian/orbit-collab-core/build.mjs");
  assert.deepEqual(removed.tests, ["Obsidian/orbit-collab-core/test/startup-budget.test.mjs"]);
});

test("changing scripts, manifests, lockfiles or TypeScript configs switches unified checks to full npm test", () => {
  const repo = [
    ...old, "package.json", "package-lock.json",
    "Obsidian/orbit/package.json", "Obsidian/orbit/tsconfig.json", "Obsidian/orbit/tsconfig.mobile.json",
    "Obsidian/orbit/scripts/test.ts", "Obsidian/orbit/src/main.ts", "Obsidian/orbit/test/main.test.ts"
  ];
  const triggers = [
    "scripts/ci.mjs",
    "scripts/repo-check.mjs",
    "Obsidian/orbit/scripts/test.ts",
    "package.json",
    "package-lock.json",
    "Obsidian/orbit/package.json",
    "tsconfig.json",
    "Obsidian/orbit/tsconfig.json",
    "Obsidian/orbit/tsconfig.mobile.json"
  ];
  for (const file of triggers) {
    const job = plan(repo, [file]);
    assert.equal(job.scripts, true, file);
    assert.equal(job.registry, true, file);
    assert.equal(job.fullTests, true, file);
    assert.equal(job.registryTests, false, file);
    assert.deepEqual(packageTestArgs(job, "base123"), ["test"], file);
  }
  for (const file of ["Obsidian/orbit/src/main.ts", "Obsidian/orbit/test/main.test.ts"]) {
    const job = plan(repo, [file]);
    assert.equal(job.scripts, true, file);
    assert.equal(job.registry, true, file);
    assert.equal(job.fullTests, false, file);
    assert.equal(job.registryTests, false, file);
    assert.deepEqual(packageTestArgs(job, "base123"), ["run", "test:changed", "--", "--base", "base123"], file);
  }
  const docsOnly = plan(repo, ["README.md", "README.zh-CN.md"]);
  assert.equal(docsOnly.scripts, false);
  assert.equal(docsOnly.fullTests, false);
  assert.equal(docsOnly.docs, true);
  assert.equal(docsOnly.registry, true);
  assert.equal(docsOnly.registryTests, false);
  const withoutRoot = plan(old, ["scripts/ci.mjs"]);
  assert.equal(withoutRoot.scripts, false);
  assert.equal(withoutRoot.registry, false);
  assert.equal(withoutRoot.fullTests, false);
});

test("registry, contract and module feature changes trigger check:registry and test/registry/*.test.ts", () => {
  const repo = [
    ...old,
    "package.json",
    "Obsidian/orbit/tsconfig.json",
    "Obsidian/orbit/registry/words.jsonl",
    "Obsidian/orbit/registry/old/task.jsonl",
    "Obsidian/orbit/registry/README.md",
    "Obsidian/orbit/src/modules/task/features.ts",
    "Obsidian/orbit/src/contracts/task.ts",
    "Obsidian/orbit/src/kernel/own.ts",
    "Obsidian/orbit/test/registry/repo.test.ts"
  ];
  for (const file of [
    "Obsidian/orbit/registry/words.jsonl",
    "Obsidian/orbit/registry/old/task.jsonl",
    "Obsidian/orbit/src/modules/task/features.ts",
    "Obsidian/orbit/src/contracts/task.ts",
    "Obsidian/orbit/src/kernel/own.ts",
    "Obsidian/orbit/test/registry/repo.test.ts"
  ]) {
    const job = plan(repo, [file]);
    assert.equal(job.scripts, true, file);
    assert.equal(job.registry, true, file);
    assert.equal(job.fullTests, false, file);
    assert.equal(job.registryTests, true, file);
  }
  const readmeOnly = plan(repo, ["Obsidian/orbit/registry/README.md"]);
  assert.equal(readmeOnly.docs, true);
  assert.equal(readmeOnly.registry, true);
  assert.equal(readmeOnly.scripts, false);
  assert.equal(readmeOnly.registryTests, false);
});

test("six test groups partition every file discovered by Obsidian/orbit/scripts/test-files.ts with zero overlap and zero omissions", () => {
  const orbitDir = fileURLToPath(new URL("../Obsidian/orbit", import.meta.url));
  const runnerSource = readFileSync(new URL("../Obsidian/orbit/scripts/test.ts", import.meta.url), "utf8");
  assert.match(runnerSource, /from\s+"\.\/test-files\.ts"/);
  assert.doesNotMatch(runnerSource, /test\/\*\*\/\*\.test\./);
  const expected = namedTests(orbitDir, []);
  const discovered = discoverPackageTests(orbitDir);
  assert.ok(expected.length > 0);
  assert.deepEqual(discovered, expected);

  const groups = partitionPackageTests(discovered);
  assert.deepEqual(Object.keys(groups), PACKAGE_TEST_GROUPS);
  assert.deepEqual(PACKAGE_TEST_GROUPS, ["kernel", "modules", "ui-1", "ui-2", "ui-3", "rest"]);

  const seen = new Map();
  for (const name of PACKAGE_TEST_GROUPS) {
    const files = groups[name];
    assert.ok(files.length > 0, `expected non-empty group: ${name}`);
    assert.deepEqual(files, [...files].sort(), `group ${name} must be sorted`);
    for (const file of files) {
      assert.ok(!seen.has(file), `duplicate test file ${file} in ${seen.get(file)} and ${name}`);
      seen.set(file, name);
      if (name === "rest") {
        assert.ok(!file.startsWith("test/kernel/") && !file.startsWith("test/modules/") && !file.startsWith("test/ui/"), file);
      } else if (name.startsWith("ui-")) {
        assert.ok(file.startsWith("test/ui/"), `expected ${file} under test/ui/`);
      } else {
        assert.ok(file.startsWith(`test/${name}/`), `expected ${file} under test/${name}/`);
      }
    }
  }

  assert.equal(seen.size, expected.length);
  assert.deepEqual([...seen.keys()].sort(), expected);
  assert.deepEqual(groups["ui-1"], ["test/ui/page-actions.test.ts"]);
  assert.deepEqual(groups["ui-2"], ["test/ui/page-parts.test.ts"]);
  assert.equal(seen.get("test/ui/page-layers.test.ts"), "ui-3");
  assert.equal(seen.get("test/ui/page-views.test.ts"), "ui-3");
  assert.equal(seen.get("test/ui/chrome.test.ts"), "ui-3");
  assert.equal(seen.get("test/ui/gallery.test.ts"), "ui-3");
  assert.equal(seen.get("test/registry/check.test.ts"), "rest");
  assert.equal(seen.get("test/registry/repo.test.ts"), "rest");
  assert.equal(seen.get("test/registry/words.test.ts"), "rest");

  assert.equal(packageTestGroupOf("test/root.test.ts"), "rest");
  assert.equal(packageTestGroupOf("test/future-zone/new.test.ts"), "rest");
  assert.equal(packageTestGroupOf("test/ui/future-page.test.ts"), "ui-3");
  assert.equal(packageTestGroupOf("test/kernel/nested/a.test.mts"), "kernel");
  assert.throws(() => packageTestGroupOf("src/main.ts"), /Expected path under test\//);
  assert.throws(() => packageGroupArgs("unknown", discovered), /Unknown package test group/);
  assert.equal(packageGroupArgs("ui-1", ["test/kernel/a.test.ts"]), null);
  assert.equal(packageGroupArgs("ui-2", ["test/kernel/a.test.ts"]), null);
  assert.equal(packageGroupArgs("ui-3", ["test/kernel/a.test.ts"]), null);

  assert.deepEqual(hostedTestGroups([], true), PACKAGE_TEST_GROUPS);
  assert.deepEqual(hostedTestGroups([], false), []);
  assert.deepEqual(hostedTestGroups(["test/kernel/a.test.ts", "test/modules/b.test.ts"], false), []);
  assert.deepEqual(hostedTestGroups(["test/ui/widths.test.ts"], false), []);
  assert.deepEqual(hostedTestGroups(["test/ui/page-views.test.ts"], false), []);
  assert.deepEqual(hostedTestGroups(["test/ui/page-actions.test.ts", "test/ui/page-parts.test.ts"], false), ["ui-1", "ui-2"]);
  assert.deepEqual(hostedTestGroups(["test/ui/page-layers.test.ts", "test/ui/page-views.test.ts"], false), ["ui-3"]);
  assert.deepEqual(
    hostedTestGroups([
      "test/modules/config/pages.test.ts",
      "test/ui/chrome.test.ts",
      "test/ui/page-actions.test.ts",
      "test/ui/page-layers.test.ts",
      "test/ui/page-parts.test.ts",
      "test/ui/page-views.test.ts"
    ], false),
    ["modules", "ui-1", "ui-2", "ui-3"]
  );
  assert.deepEqual(
    hostedTestGroups(["test/modules/board/page.test.ts", "test/ui/chrome.test.ts"], false),
    ["modules", "ui-3"]
  );
});

test("parseCli supports default, fast, changed, group:<name>, CI_TEST_GROUP and CI_TEST_MODE and rejects invalid flags", () => {
  assert.deepEqual(parseCli([], {}), { ref: "origin/next", phase: "all", group: null, mode: null });
  assert.deepEqual(parseCli(["HEAD~1"], { PR_BASE: "base1" }), { ref: "HEAD~1", phase: "all", group: null, mode: null });
  assert.deepEqual(parseCli([], { PR_BASE: "base1" }), { ref: "base1", phase: "all", group: null, mode: null });
  assert.deepEqual(parseCli(["--phase", "fast", "next"], {}), { ref: "next", phase: "fast", group: null, mode: null });
  assert.deepEqual(parseCli(["--phase=changed"], { PR_BASE: "base1" }), { ref: "base1", phase: "changed", group: null, mode: null });
  assert.deepEqual(parseCli(["--phase", "group:kernel"], {}), { ref: "origin/next", phase: "group", group: "kernel", mode: "full" });
  assert.deepEqual(parseCli(["--phase", "group:ui-1", "--mode", "changed"], {}), { ref: "origin/next", phase: "group", group: "ui-1", mode: "changed" });
  assert.deepEqual(
    parseCli(["--phase", "group"], { CI_TEST_GROUP: "ui-2", CI_TEST_MODE: "changed" }),
    { ref: "origin/next", phase: "group", group: "ui-2", mode: "changed" }
  );
  assert.deepEqual(
    parseCli(["--phase", "group"], { CI_TEST_GROUP: "rest" }),
    { ref: "origin/next", phase: "group", group: "rest", mode: "full" }
  );
  assert.throws(() => parseCli(["--phase", "unknown"], {}), /Unknown phase/);
  assert.throws(() => parseCli(["--phase", "group:other"], {}), /Unknown package test group/);
  assert.throws(() => parseCli(["--phase", "group"], {}), /Unknown package test group/);
  assert.throws(() => parseCli(["--phase", "group:ui-1", "--mode", "bogus"], {}), /Unknown package test mode/);
  assert.throws(() => parseCli(["--phase", "fast", "--mode", "changed"], {}), /--mode is only valid/);
  assert.throws(() => parseCli(["a", "b"], {}), /Usage:/);
});

test("verify executes title, range, license, syntax, build, docs, registry, type, boundary, budget and test checks in order", () => {
  const repoFiles = [
    ...old,
    "kit/alpha/src/input.js",
    "scripts/ci.mjs",
    "package.json",
    "package-lock.json",
    "Obsidian/orbit/tsconfig.json",
    "Obsidian/orbit/registry/words.jsonl",
    "Obsidian/orbit/src/main.ts",
    "Obsidian/orbit/test/kernel/a.test.ts",
    "Obsidian/orbit/test/modules/b.test.ts",
    "Obsidian/orbit/test/ui/page-actions.test.ts",
    "Obsidian/orbit/test/ui/page-layers.test.ts",
    "Obsidian/orbit/test/ui/page-parts.test.ts",
    "Obsidian/orbit/test/ui/page-views.test.ts",
    "Obsidian/orbit/test/ui/c.test.ts",
    "Obsidian/orbit/test/registry/repo.test.ts"
  ];
  const samplePackageTests = [
    "test/kernel/a.test.ts",
    "test/modules/b.test.ts",
    "test/ui/c.test.ts",
    "test/ui/page-actions.test.ts",
    "test/ui/page-layers.test.ts",
    "test/ui/page-parts.test.ts",
    "test/ui/page-views.test.ts",
    "test/registry/repo.test.ts"
  ];
  const manifestText = JSON.stringify({ name: "@orbit-labs-ai/orbit-in-obsidian", license: "MIT" });
  const lockText = JSON.stringify({ packages: { "": { license: "MIT" } } });

  function runRecorded(changed, options = {}) {
    const steps = [];
    const outputs = [];
    const env = options.env ?? { GITHUB_ACTIONS: "true", PR_TITLE: "fix(core): keep check order" };
    verify("origin/next", {
      env,
      phase: options.phase,
      group: options.group,
      mode: options.mode,
      execPath: "node",
      log: () => {},
      discoverPackageTests: options.discoverPackageTests ?? (() => samplePackageTests),
      selectPackageTests: options.selectPackageTests ?? (() => []),
      writeOutput: (key, value) => outputs.push(`${key}=${value}`),
      git: (...args) => {
        if (args[0] === "merge-base") return (args[2] === "prhead99" ? "forkbase77" : "base123") + "\n";
        if (args[0] === "ls-files") return repoFiles.join("\0") + "\0";
        if (args[0] === "diff") return changed.join("\0") + "\0";
        if (args[0] === "log") return "fix(core): fallback subject\n";
        throw new Error(`Unexpected git: ${args.join(" ")}`);
      },
      read: file => file === "package.json" ? manifestText : file === "package-lock.json" ? lockText : "",
      checkTitle: title => steps.push(`checkTitle:${title}`),
      checkRange: (base, head) => steps.push(`checkRange:${base}..${head}`),
      checkLicenses: manifests => steps.push(`checkLicenses:${manifests.map(([name]) => name).join(",")}`),
      run: (program, ...args) => steps.push(`run:${program} ${args.join(" ")}`),
      npm: (...args) => steps.push(`npm:${args.join(" ")}`),
      reproduce: build => {
        steps.push("reproduce:begin");
        build("TMP");
        steps.push("reproduce:end");
      }
    });
    return { steps, outputs };
  }

  assert.deepEqual(runRecorded(["kit/alpha/src/input.js"]).steps, [
    "checkTitle:fix(core): keep check order",
    "checkRange:base123..HEAD",
    "checkLicenses:package.json",
    "run:node --check kit/alpha/src/input.js",
    "run:node kit/tools/build.mjs --check",
    "reproduce:begin",
    "run:node kit/tools/build.mjs --out TMP",
    "reproduce:end",
    "npm:ci --ignore-scripts --no-audit --no-fund",
    "npm:run check:docs",
    "npm:run check:registry",
    "npm:run typecheck",
    "npm:run check:boundaries",
    "reproduce:begin",
    "npm:run build -- --out TMP",
    "reproduce:end",
    "npm:run check:budgets",
    "npm:run test:changed -- --base base123",
    "run:node --test --test-timeout=60000 --test-concurrency=2 kit/alpha/test/input.test.cjs kit/tools/test/startup-budget.test.mjs"
  ]);

  assert.deepEqual(
    runRecorded(["Obsidian/orbit/registry/words.jsonl"], {
      phase: "fast",
      env: { GITHUB_ACTIONS: "true", PR_HEAD: "prhead99", PR_TITLE: "docs(registry): add term" }
    }),
    {
      steps: [
        "checkTitle:docs(registry): add term",
        "checkRange:forkbase77..prhead99",
        "checkLicenses:package.json",
        "npm:ci --ignore-scripts --no-audit --no-fund",
        "npm:run check:docs",
        "npm:run check:registry",
        "npm:run typecheck",
        "npm:run check:boundaries",
        "reproduce:begin",
        "npm:run build -- --out TMP",
        "reproduce:end",
        "npm:run check:budgets",
        "npm:run test:changed -- --base base123",
        "npm:test -- test/registry/"
      ],
      outputs: ["test_groups=[]", "test_mode=inline"]
    }
  );

  const affectedUiSet = [
    "test/modules/b.test.ts",
    "test/ui/c.test.ts",
    "test/ui/page-actions.test.ts",
    "test/ui/page-layers.test.ts",
    "test/ui/page-parts.test.ts",
    "test/ui/page-views.test.ts"
  ];
  assert.deepEqual(
    runRecorded(["Obsidian/orbit/test/ui/page-actions.test.ts"], {
      phase: "fast",
      selectPackageTests: () => affectedUiSet,
      env: { GITHUB_ACTIONS: "true", PR_HEAD: "prhead99", PR_TITLE: "test(ui): shard browser pages" }
    }),
    {
      steps: [
        "checkTitle:test(ui): shard browser pages",
        "checkRange:forkbase77..prhead99",
        "checkLicenses:package.json",
        "npm:ci --ignore-scripts --no-audit --no-fund",
        "npm:run check:docs",
        "npm:run check:registry",
        "npm:run typecheck",
        "npm:run check:boundaries",
        "reproduce:begin",
        "npm:run build -- --out TMP",
        "reproduce:end",
        "npm:run check:budgets"
      ],
      outputs: ['test_groups=["modules","ui-1","ui-2","ui-3"]', "test_mode=changed"]
    }
  );

  assert.deepEqual(
    runRecorded(["Obsidian/orbit/test/ui/page-actions.test.ts"], {
      phase: "group",
      group: "modules",
      mode: "changed",
      selectPackageTests: () => affectedUiSet,
      env: { GITHUB_ACTIONS: "true" }
    }).steps,
    [
      "npm:ci --ignore-scripts --no-audit --no-fund",
      "npm:test -- test/modules/b.test.ts"
    ]
  );

  assert.deepEqual(
    runRecorded(["Obsidian/orbit/test/ui/page-actions.test.ts"], {
      phase: "group",
      group: "ui-1",
      mode: "changed",
      selectPackageTests: () => affectedUiSet,
      env: { GITHUB_ACTIONS: "true" }
    }).steps,
    [
      "npm:ci --ignore-scripts --no-audit --no-fund",
      "npm:test -- test/ui/page-actions.test.ts"
    ]
  );

  assert.deepEqual(
    runRecorded(["Obsidian/orbit/test/ui/page-actions.test.ts"], {
      phase: "group",
      group: "ui-2",
      mode: "changed",
      selectPackageTests: () => affectedUiSet,
      env: { GITHUB_ACTIONS: "true" }
    }).steps,
    [
      "npm:ci --ignore-scripts --no-audit --no-fund",
      "npm:test -- test/ui/page-parts.test.ts"
    ]
  );

  assert.deepEqual(
    runRecorded(["Obsidian/orbit/test/ui/page-actions.test.ts"], {
      phase: "group",
      group: "ui-3",
      mode: "changed",
      selectPackageTests: () => affectedUiSet,
      env: { GITHUB_ACTIONS: "true" }
    }).steps,
    [
      "npm:ci --ignore-scripts --no-audit --no-fund",
      "npm:test -- test/ui/c.test.ts test/ui/page-layers.test.ts test/ui/page-views.test.ts"
    ]
  );

  assert.deepEqual(
    runRecorded(["Obsidian/orbit/registry/words.jsonl", "Obsidian/orbit/test/ui/page-actions.test.ts"], {
      phase: "fast",
      selectPackageTests: () => ["test/ui/page-actions.test.ts", "test/ui/page-layers.test.ts"],
      env: { GITHUB_ACTIONS: "true", PR_TITLE: "feat(ui): update contract words" }
    }).outputs,
    ['test_groups=["ui-1","ui-3","rest"]', "test_mode=changed"]
  );

  assert.deepEqual(
    runRecorded(["Obsidian/orbit/registry/words.jsonl", "Obsidian/orbit/test/ui/page-actions.test.ts"], {
      phase: "group",
      group: "rest",
      mode: "changed",
      selectPackageTests: () => ["test/ui/page-actions.test.ts", "test/ui/page-layers.test.ts"],
      env: { GITHUB_ACTIONS: "true" }
    }).steps,
    [
      "npm:ci --ignore-scripts --no-audit --no-fund",
      "npm:test -- test/registry/repo.test.ts"
    ]
  );

  assert.deepEqual(
    runRecorded(["Obsidian/orbit/test/ui/page-actions.test.ts"], {
      selectPackageTests: () => affectedUiSet,
      env: { PR_TITLE: "test(ui): shard browser pages" }
    }).steps.slice(-4),
    [
      "npm:test -- test/modules/b.test.ts",
      "npm:test -- test/ui/page-actions.test.ts",
      "npm:test -- test/ui/page-parts.test.ts",
      "npm:test -- test/ui/c.test.ts test/ui/page-layers.test.ts test/ui/page-views.test.ts"
    ]
  );

  assert.deepEqual(
    runRecorded(["Obsidian/orbit/test/ui/page-actions.test.ts"], {
      phase: "changed",
      selectPackageTests: () => affectedUiSet,
      env: { GITHUB_ACTIONS: "true" }
    }).steps,
    [
      "npm:ci --ignore-scripts --no-audit --no-fund",
      "npm:test -- test/modules/b.test.ts",
      "npm:test -- test/ui/page-actions.test.ts",
      "npm:test -- test/ui/page-parts.test.ts",
      "npm:test -- test/ui/c.test.ts test/ui/page-layers.test.ts test/ui/page-views.test.ts"
    ]
  );

  assert.deepEqual(
    runRecorded(["scripts/ci.mjs"], { env: { PR_TITLE: "ci(repo): run full suite" } }).steps,
    [
      "checkTitle:ci(repo): run full suite",
      "checkRange:base123..HEAD",
      "checkLicenses:package.json",
      "run:node --check scripts/ci.mjs",
      "run:node kit/tools/build.mjs --check",
      "reproduce:begin",
      "run:node kit/tools/build.mjs --out TMP",
      "reproduce:end",
      "npm:run check:docs",
      "npm:run check:registry",
      "npm:run typecheck",
      "npm:run check:boundaries",
      "reproduce:begin",
      "npm:run build -- --out TMP",
      "reproduce:end",
      "npm:run check:budgets",
      "npm:test -- test/kernel/a.test.ts",
      "npm:test -- test/modules/b.test.ts",
      "npm:test -- test/ui/page-actions.test.ts",
      "npm:test -- test/ui/page-parts.test.ts",
      "npm:test -- test/ui/c.test.ts test/ui/page-layers.test.ts test/ui/page-views.test.ts",
      "npm:test -- test/registry/repo.test.ts",
      "run:node --test --test-timeout=60000 --test-concurrency=2 kit/tools/test/startup-budget.test.mjs scripts/ci.test.mjs"
    ]
  );

  assert.deepEqual(
    runRecorded(["scripts/ci.mjs"], {
      phase: "fast",
      env: { GITHUB_ACTIONS: "true", PR_HEAD: "prhead99", PR_TITLE: "ci(repo): split tests" }
    }),
    {
      steps: [
        "checkTitle:ci(repo): split tests",
        "checkRange:forkbase77..prhead99",
        "checkLicenses:package.json",
        "run:node --check scripts/ci.mjs",
        "run:node kit/tools/build.mjs --check",
        "reproduce:begin",
        "run:node kit/tools/build.mjs --out TMP",
        "reproduce:end",
        "npm:ci --ignore-scripts --no-audit --no-fund",
        "npm:run check:docs",
        "npm:run check:registry",
        "npm:run typecheck",
        "npm:run check:boundaries",
        "reproduce:begin",
        "npm:run build -- --out TMP",
        "reproduce:end",
        "npm:run check:budgets",
        "run:node --test --test-timeout=60000 --test-concurrency=2 kit/tools/test/startup-budget.test.mjs scripts/ci.test.mjs"
      ],
      outputs: ['test_groups=["kernel","modules","ui-1","ui-2","ui-3","rest"]', "test_mode=full"]
    }
  );

  assert.deepEqual(
    runRecorded([], { phase: "group", group: "rest", env: { GITHUB_ACTIONS: "true" } }).steps,
    [
      "npm:ci --ignore-scripts --no-audit --no-fund",
      "npm:test -- test/registry/repo.test.ts"
    ]
  );

  assert.deepEqual(
    runRecorded(["Obsidian/orbit/registry/words.jsonl"], { phase: "changed", env: { GITHUB_ACTIONS: "true" } }).steps,
    [
      "npm:ci --ignore-scripts --no-audit --no-fund",
      "npm:run test:changed -- --base base123",
      "npm:test -- test/registry/"
    ]
  );

  assert.throws(
    () => runRecorded(["scripts/ci.mjs"], { discoverPackageTests: () => [] }),
    /No package tests discovered/
  );
  assert.throws(
    () => runRecorded([], { phase: "group", group: "kernel", discoverPackageTests: () => [] }),
    /No package tests discovered/
  );

  const baseIo = (manifest, title) => ({
    env: { PR_TITLE: title },
    log: () => {},
    git: (...args) => {
      if (args[0] === "merge-base") return "base123\n";
      if (args[0] === "ls-files") return "package.json\0";
      if (args[0] === "diff") return "README.md\0";
      throw new Error(`Unexpected git: ${args.join(" ")}`);
    },
    read: () => JSON.stringify(manifest),
    checkRange: () => {},
    run: () => {},
    npm: () => {},
    reproduce: () => {}
  });
  assert.throws(() => verify("origin/next", baseIo({ name: "orbit", license: "MIT" }, "bad title")), /type\(scope\)/);
  assert.throws(() => verify("origin/next", baseIo({ name: "orbit", license: "GPL-3.0" }, "docs(repo): note")), /Check license/);
});

test("policy-only changes run scripts/ci.test.mjs with zero third-party dependencies", () => {
  const repoFiles = [...old, "package.json", ".github/labels.json", "Obsidian/orbit/tsconfig.json"];
  const job = plan(repoFiles, [".github/labels.json"]);
  assert.equal(job.scripts, false);
  assert.equal(job.docs, false);
  assert.equal(job.registry, false);
  assert.deepEqual(job.tests, ["scripts/ci.test.mjs"]);

  for (const rel of [
    "./ci-plan.mjs",
    "./ci.mjs",
    "./ci.test.mjs",
    "./repo-check.mjs",
    "../Obsidian/orbit/scripts/licenses.ts",
    "../Obsidian/orbit/scripts/test-files.ts"
  ]) {
    const source = readFileSync(new URL(rel, import.meta.url), "utf8");
    const specs = [...source.matchAll(/^\s*(?:import|export)\s+[^\n]*?\s+from\s+["']([^"']+)["']/gm)].map(m => m[1]);
    for (const spec of specs) {
      assert.ok(spec.startsWith("node:") || spec.startsWith("."), `${rel} must not import external package ${spec}`);
    }
  }
});

test("PR_HEAD on a merge commit verifies PR commits against fork base and checks merged tree against base", t => {
  const dir = mkdtempSync(join(tmpdir(), "orbit-ci-merge-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  Object.assign(gitEnv, { GIT_CONFIG_GLOBAL: join(dir, "empty"), GIT_CONFIG_NOSYSTEM: "1" });
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: gitEnv, timeout: 20000 }).trim();
  const commitFile = (name, text, message) => {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), text);
    git("add", name);
    git("commit", "-qm", message);
  };

  git("init", "-q", "-b", "next");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  commitFile("package.json", JSON.stringify({ name: "orbit", license: "MIT" }) + "\n", "chore(repo): base");
  const forkBase = git("rev-parse", "HEAD");

  git("switch", "-q", "-c", "topic/early");
  commitFile("README.md", "# Topic change\n", "docs(repo): update readme on old base");
  const prHead = git("rev-parse", "HEAD");

  git("switch", "-q", "next");
  commitFile("scripts/from-next.mjs", "export const onNext = 1;\n", "ci(repo): add ci script on next");
  const nextHead = git("rev-parse", "HEAD");

  git("checkout", "-q", "--detach", nextHead);
  git("merge", "--no-ff", "-m", "Merge pull request", prHead);

  const runVerify = verifyEnv => {
    const calls = [];
    const prevCwd = process.cwd();
    process.chdir(dir);
    try {
      verify(nextHead, {
        phase: "fast",
        env: verifyEnv,
        git: (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: gitEnv, timeout: 20000 }),
        log: () => {},
        run: () => {},
        npm: (...args) => calls.push(args.join(" ")),
        reproduce: () => {},
        writeOutput: (key, value) => calls.push(`output:${key}=${value}`)
      });
    } finally {
      process.chdir(prevCwd);
    }
    return calls;
  };

  const localCalls = runVerify({ PR_BASE: nextHead, PR_HEAD: prHead, PR_TITLE: "docs(repo): update readme" });
  const hostedCalls = runVerify({
    GITHUB_ACTIONS: "true",
    PR_BASE: nextHead,
    PR_HEAD: prHead,
    PR_TITLE: "docs(repo): update readme"
  });

  assert.notEqual(forkBase, nextHead);
  assert.deepEqual(localCalls, ["run check:docs", "run check:registry", "output:test_groups=[]", "output:test_mode=inline"]);
  assert.deepEqual(hostedCalls, [
    "ci --ignore-scripts --no-audit --no-fund",
    "run check:docs",
    "run check:registry",
    "output:test_groups=[]",
    "output:test_mode=inline"
  ]);
});

test("CLI failures print a clean message without a stack trace", () => {
  const ciScript = fileURLToPath(new URL("./ci.mjs", import.meta.url));
  for (const args of [["HEAD"], ["--phase", "bogus"], ["--phase", "group:bogus"], ["--phase", "group:ui-1", "--mode", "bogus"]]) {
    const result = spawnSync(process.execPath, [ciScript, ...args], {
      env: { ...process.env, PR_TITLE: "bad title" },
      encoding: "utf8"
    });
    assert.equal(result.status, 1, args.join(" "));
    assert.ok(result.stderr.trim().length > 0, args.join(" "));
    assert.doesNotMatch(result.stderr, /^\s+at\s+/m, args.join(" "));
  }
});

test("unlocked, unlicensed and unapproved dependencies need explicit review, including transitive ones", () => {
  assert.equal(APPROVED_LICENSES, ORBIT_APPROVED_LICENSES);
  const manifests = [["package.json", { name: "orbit", license: "MIT", devDependencies: { tool: "1" } }]];
  const packages = { "node_modules/tool": { license: "Apache-2.0" } };
  checkLicenses(manifests, { packages });
  assert.throws(() => checkLicenses([["package.json", { name: "orbit", license: "ISC" }]], { packages }), /Check license/);
  assert.throws(() => checkLicenses([["package.json", { name: "orbit" }]], { packages }), /Check license/);
  assert.throws(() => checkLicenses(manifests, { packages: { "node_modules/tool": { link: true } } }), /local dependency/);
  assert.throws(() => checkLicenses(manifests), /lock entry/);
  for (const license of [undefined, "AGPL-3.0-only"]) {
    assert.throws(() => checkLicenses(manifests, { packages: { ...packages, "node_modules/tool/node_modules/extra": { license } } }), /Review license/);
  }
});

test("two fresh builds must produce identical non-empty files and clean up even after a mismatch", () => {
  const dirs = [];
  const build = (out, value) => {
    dirs.push(out);
    mkdirSync(join(out, "plugin"), { recursive: true });
    writeFileSync(join(out, "plugin", "main.js"), value);
  };
  reproduce(out => build(out, "same"));
  assert.throws(() => reproduce(out => build(out, String(dirs.length))), /Build output changed/);
  assert.throws(() => reproduce(out => mkdirSync(out)), /no files/);
  assert.ok(dirs.every(dir => !existsSync(dir)));
});

test("workflows enforce read-only permissions, pinned actions, safe run steps, timeouts, cancellation, parallel groups, merge checkout and Verify gate", () => {
  const workflow = readFileSync(new URL("../.github/workflows/verify.yml", import.meta.url), "utf8");
  const ruleset = JSON.parse(readFileSync(new URL("../.github/rulesets/next.json", import.meta.url), "utf8"));
  const requiredContexts = ruleset.rules
    .filter(rule => rule.type === "required_status_checks")
    .flatMap(rule => rule.parameters.required_status_checks.map(check => check.context));
  assert.deepEqual(requiredContexts, ["Verify"]);

  const actions = [...workflow.matchAll(/^\s*-\s*uses:\s*(\S+)/gm)].map(match => match[1]);
  assert.ok(actions.length > 0);
  for (const ref of actions) assert.match(ref, /^actions\/[a-z-]+@[a-f0-9]{40}$/);
  assert.doesNotMatch(workflow, /pull_request_target/);

  const checkoutCount = actions.filter(ref => ref.startsWith("actions/checkout@")).length;
  assert.equal(checkoutCount, 3);
  assert.equal([...workflow.matchAll(/persist-credentials:\s*false/g)].length, checkoutCount);
  assert.equal([...workflow.matchAll(/fetch-depth:\s*0/g)].length, checkoutCount);
  assert.doesNotMatch(workflow, /^\s*ref:/m);

  const permissionBlocks = [...workflow.matchAll(/^[ \t]*permissions:/gm)];
  assert.equal(permissionBlocks.length, 1);
  const topPermissions = workflow.match(/^permissions:\n((?:  [^\n]+\n)*)/m);
  assert.ok(topPermissions);
  assert.deepEqual(topPermissions[1].trim().split("\n").map(line => line.trim()), ["contents: read"]);
  assert.doesNotMatch(workflow, /:\s*write\b/);

  const lines = workflow.split(/\r?\n/);
  let runSteps = 0;
  const runBodies = [];
  for (let i = 0; i < lines.length; i++) {
    assert.ok(lines[i].length <= 120, `verify.yml line ${i + 1} exceeds 120 chars`);
    const match = lines[i].match(/^(\s*)run:\s*(.*)$/);
    if (!match) continue;
    runSteps++;
    const indent = match[1].length;
    const body = match[2] && !/^[|>][-+]?$/.test(match[2].trim()) ? [match[2]] : [];
    if (!match[2] || /^[|>][-+]?$/.test(match[2].trim())) {
      while (i + 1 < lines.length && (lines[i + 1].trim() === "" || lines[i + 1].search(/\S/) > indent)) {
        body.push(lines[++i]);
      }
    }
    const script = body.join("\n");
    assert.doesNotMatch(script, /\$\{\{/);
    runBodies.push(script);
  }
  assert.equal(runSteps, 4);

  const jobsSection = workflow.slice(workflow.indexOf("\njobs:\n") + "\njobs:\n".length);
  const jobBlocks = Object.fromEntries(
    [...jobsSection.matchAll(/^  ([a-z-]+):\n([\s\S]*?)(?=^  [a-z-]+:\n|(?![\s\S]))/gm)].map(match => [match[1], match[2]])
  );
  assert.deepEqual(Object.keys(jobBlocks), ["fast", "package-tests", "cross-platform", "verify"]);

  const timeouts = [...workflow.matchAll(/^\s*timeout-minutes:\s*(\d+)$/gm)].map(match => Number(match[1]));
  assert.equal(timeouts.length, Object.keys(jobBlocks).length);
  for (const minutes of timeouts) assert.ok(minutes >= 1 && minutes <= 6, `timeout ${minutes} exceeds 6 min`);

  const cancellations = [...workflow.matchAll(/^\s*cancel-in-progress:\s*(.+)$/gm)].map(match => match[1].trim());
  assert.deepEqual(cancellations, ["true"]);
  assert.match(workflow, /format\('noop-\{0\}', github\.run_id\)/);

  assert.match(jobBlocks.fast, /PR_BASE:\s*\$\{\{\s*github\.event\.pull_request\.base\.sha\s*\}\}/);
  assert.match(jobBlocks.fast, /PR_HEAD:\s*\$\{\{\s*github\.event\.pull_request\.head\.sha\s*\}\}/);
  assert.match(jobBlocks.fast, /run:\s*node scripts\/ci\.mjs --phase fast/);
  assert.match(jobBlocks.fast, /runs-on:\s*ubuntu-latest/);
  assert.match(jobBlocks.fast, /test_groups:\s*\$\{\{\s*steps\.check\.outputs\.test_groups\s*\}\}/);
  assert.match(jobBlocks.fast, /test_mode:\s*\$\{\{\s*steps\.check\.outputs\.test_mode\s*\}\}/);

  assert.match(jobBlocks["package-tests"], /needs:\s*\[fast\]/);
  assert.match(jobBlocks["package-tests"], /if:\s*needs\.fast\.outputs\.test_groups != '\[\]' && needs\.fast\.outputs\.test_groups != ''/);
  assert.match(jobBlocks["package-tests"], /fail-fast:\s*false/);
  assert.match(jobBlocks["package-tests"], /group:\s*\$\{\{\s*fromJSON\(needs\.fast\.outputs\.test_groups\)\s*\}\}/);
  assert.match(jobBlocks["package-tests"], /runs-on:\s*ubuntu-latest/);
  assert.match(jobBlocks["package-tests"], /PR_BASE:\s*\$\{\{\s*github\.event\.pull_request\.base\.sha\s*\}\}/);
  assert.match(jobBlocks["package-tests"], /CI_TEST_GROUP:\s*\$\{\{\s*matrix\.group\s*\}\}/);
  assert.match(jobBlocks["package-tests"], /CI_TEST_MODE:\s*\$\{\{\s*needs\.fast\.outputs\.test_mode\s*\}\}/);
  assert.match(jobBlocks["package-tests"], /run:\s*node scripts\/ci\.mjs --phase group/);

  assert.match(jobBlocks.verify, /^    name:\s*Verify$/m);
  assert.match(jobBlocks.verify, /needs:\s*\[fast, package-tests, cross-platform\]/);
  assert.match(jobBlocks.verify, /always\(\) && !cancelled\(\)/);
  assert.match(jobBlocks.verify, /runs-on:\s*ubuntu-latest/);
  assert.match(jobBlocks.verify, /CROSS_PLATFORM_RESULT:\s*\$\{\{\s*needs\.cross-platform\.result\s*\}\}/);

  const nonCrossPlatform = [jobBlocks.fast, jobBlocks["package-tests"], jobBlocks.verify].join("\n");
  assert.doesNotMatch(nonCrossPlatform, /windows-latest|macos-latest/);
  assert.match(jobBlocks["cross-platform"], /os:\s*\[windows-latest, macos-latest\]/);
  assert.match(jobBlocks["cross-platform"], /github\.event\.action == 'labeled' && github\.event\.label\.name == 'ci: cross-platform'/);
  assert.match(jobBlocks["cross-platform"], /contains\(github\.event\.pull_request\.labels\.\*\.name, 'ci: cross-platform'\)/);
  assert.match(jobBlocks["cross-platform"], /PR_HEAD:\s*\$\{\{\s*github\.event\.pull_request\.head\.sha\s*\}\}/);

  const readYamlField = (block, key, indent) => {
    const blockLines = block.split(/\r?\n/);
    const prefix = " ".repeat(indent) + key + ":";
    for (let i = 0; i < blockLines.length; i++) {
      if (!blockLines[i].startsWith(prefix)) continue;
      const rest = blockLines[i].slice(prefix.length).trim();
      if (rest && !/^[|>][-+]?$/.test(rest)) return rest;
      const folded = rest.startsWith(">");
      const collected = [];
      while (i + 1 < blockLines.length && (blockLines[i + 1].trim() === "" || blockLines[i + 1].search(/\S/) > indent)) {
        collected.push(blockLines[++i]);
      }
      return folded ? collected.map(line => line.trim()).filter(Boolean).join(" ") : collected.join("\n");
    }
    throw new Error(`Missing YAML field ${key} at indent ${indent}`);
  };

  const evalExpr = (source, ctx) => {
    const tokens = [];
    let i = 0;
    while (i < source.length) {
      if (/\s/.test(source[i])) { i++; continue; }
      const two = source.slice(i, i + 2);
      if (["||", "&&", "==", "!="].includes(two)) { tokens.push({ type: "op", value: two }); i += 2; continue; }
      if ("!(),".includes(source[i])) { tokens.push({ type: "punct", value: source[i] }); i++; continue; }
      if (source[i] === "'") {
        let value = "";
        i++;
        while (i < source.length) {
          if (source[i] === "'" && source[i + 1] === "'") { value += "'"; i += 2; continue; }
          if (source[i] === "'") { i++; break; }
          value += source[i++];
        }
        tokens.push({ type: "str", value });
        continue;
      }
      const ident = source.slice(i).match(/^[A-Za-z_][A-Za-z0-9_-]*(?:\.(?:[A-Za-z_*][A-Za-z0-9_-]*))*/);
      if (ident) { tokens.push({ type: "id", value: ident[0] }); i += ident[0].length; continue; }
      throw new Error(`Unexpected token in workflow expression: ${source.slice(i)}`);
    }
    let pos = 0;
    const peek = () => tokens[pos];
    const consume = value => {
      const tok = tokens[pos++];
      if (!tok || (value && tok.value !== value)) throw new Error(`Expected ${value ?? "token"} in ${source}`);
      return tok;
    };
    const resolvePath = path => {
      const parts = path.split(".");
      const step = (val, idx) => {
        if (val == null) return undefined;
        if (idx === parts.length) return val;
        const part = parts[idx];
        if (part === "*") {
          return Array.isArray(val) ? val.flatMap(item => {
            const next = step(item, idx + 1);
            return next === undefined ? [] : [next];
          }) : [];
        }
        return step(val[part], idx + 1);
      };
      return step(ctx, 0);
    };
    const parseOr = () => {
      let left = parseAnd();
      while (peek()?.value === "||") { consume("||"); const right = parseAnd(); left = left ? left : right; }
      return left;
    };
    const parseAnd = () => {
      let left = parseEq();
      while (peek()?.value === "&&") { consume("&&"); const right = parseEq(); left = left ? right : left; }
      return left;
    };
    const parseEq = () => {
      let left = parseUnary();
      while (peek()?.value === "==" || peek()?.value === "!=") {
        const op = consume().value;
        const right = parseUnary();
        const eq = (left ?? "") === (right ?? "");
        left = op === "==" ? eq : !eq;
      }
      return left;
    };
    const parseUnary = () => {
      if (peek()?.value === "!") { consume("!"); return !parseUnary(); }
      return parsePrimary();
    };
    const parsePrimary = () => {
      const tok = peek();
      if (!tok) throw new Error(`Unexpected end of workflow expression: ${source}`);
      if (tok.value === "(") { consume("("); const val = parseOr(); consume(")"); return val; }
      if (tok.type === "str") { consume(); return tok.value; }
      if (tok.type === "id") {
        consume();
        if (peek()?.value === "(") {
          consume("(");
          const args = [];
          if (peek()?.value !== ")") {
            args.push(parseOr());
            while (peek()?.value === ",") { consume(","); args.push(parseOr()); }
          }
          consume(")");
          if (tok.value === "always") return true;
          if (tok.value === "cancelled") return Boolean(ctx.cancelled);
          if (tok.value === "success") return !ctx.cancelled && Object.values(ctx.needs ?? {}).every(job => job.result === "success");
          if (tok.value === "contains") {
            const [haystack, needle] = args;
            if (Array.isArray(haystack)) return haystack.some(item => String(item).toLowerCase() === String(needle).toLowerCase());
            return String(haystack ?? "").toLowerCase().includes(String(needle ?? "").toLowerCase());
          }
          if (tok.value === "format") {
            const [tpl, ...rest] = args;
            return String(tpl).replace(/\{(\d+)\}/g, (_, idx) => String(rest[Number(idx)] ?? ""));
          }
          throw new Error(`Unsupported workflow function: ${tok.value}`);
        }
        if (tok.value === "true") return true;
        if (tok.value === "false") return false;
        return resolvePath(tok.value);
      }
      throw new Error(`Unexpected token ${tok.value} in ${source}`);
    };
    const result = parseOr();
    if (pos !== tokens.length) throw new Error(`Trailing tokens in workflow expression: ${source}`);
    return result;
  };

  const evalTemplate = (tpl, ctx) => tpl.replace(/\$\{\{([\s\S]*?)\}\}/g, (_, expr) => {
    const value = evalExpr(expr, ctx);
    return value == null ? "" : String(value);
  });
  const evalJobIf = (expr, ctx) => {
    const hasStatusFn = /\b(?:always|failure|cancelled|success)\s*\(/.test(expr);
    return Boolean(evalExpr(hasStatusFn ? expr : `success() && (${expr})`, ctx));
  };

  const concurrencyGroupExpr = readYamlField(workflow, "group", 2);
  const fastIf = readYamlField(jobBlocks.fast, "if", 4);
  const packageTestsIf = readYamlField(jobBlocks["package-tests"], "if", 4);
  const crossPlatformIf = readYamlField(jobBlocks["cross-platform"], "if", 4);
  const verifyIf = readYamlField(jobBlocks.verify, "if", 4);
  const crossPlatformRequestedExpr = readYamlField(jobBlocks.verify, "CROSS_PLATFORM_REQUESTED", 10);

  const allGroupsJson = JSON.stringify(PACKAGE_TEST_GROUPS);
  const changedGroupsJson = JSON.stringify(["modules", "ui-1", "ui-2", "ui-3"]);
  const simulateWorkflow = ({
    action,
    label = undefined,
    labels = [],
    changes = {},
    testGroups = "[]",
    testMode = "inline",
    fastResult = "success",
    testsResult = "success",
    crossPlatformResult = "success",
    cancelled = false
  }) => {
    const github = {
      run_id: "9001",
      event: {
        action,
        label: label ? { name: label } : undefined,
        changes,
        pull_request: { number: 42, labels: labels.map(name => ({ name })) }
      }
    };
    const group = evalTemplate(concurrencyGroupExpr, { github, cancelled });
    const fastRuns = evalJobIf(fastIf, { github, needs: {}, cancelled });
    const fast = fastRuns
      ? {
        result: fastResult,
        outputs: {
          test_groups: fastResult === "success" ? testGroups : "",
          test_mode: fastResult === "success" ? testMode : ""
        }
      }
      : { result: "skipped", outputs: { test_groups: "", test_mode: "" } };
    const packageTestsRuns = evalJobIf(packageTestsIf, { github, needs: { fast }, cancelled });
    const packageTests = packageTestsRuns ? { result: testsResult } : { result: "skipped" };
    const crossPlatformRuns = evalJobIf(crossPlatformIf, { github, needs: {}, cancelled });
    const crossPlatform = crossPlatformRuns ? { result: crossPlatformResult } : { result: "skipped" };
    const needs = { fast, "package-tests": packageTests, "cross-platform": crossPlatform };
    const verifyRuns = evalJobIf(verifyIf, { github, needs, cancelled });
    const crossPlatformRequested = evalTemplate(crossPlatformRequestedExpr, { github, needs, cancelled });
    return { group, fastRuns, packageTestsRuns, crossPlatformRuns, verifyRuns, crossPlatformRequested };
  };

  assert.deepEqual(simulateWorkflow({ action: "labeled", label: "bug", labels: ["bug"] }), {
    group: "verify-42-noop-9001",
    fastRuns: false,
    packageTestsRuns: false,
    crossPlatformRuns: false,
    verifyRuns: false,
    crossPlatformRequested: "false"
  });
  assert.deepEqual(simulateWorkflow({ action: "labeled", label: "bug", labels: ["bug", "ci: cross-platform"] }), {
    group: "verify-42-noop-9001",
    fastRuns: false,
    packageTestsRuns: false,
    crossPlatformRuns: false,
    verifyRuns: false,
    crossPlatformRequested: "false"
  });
  assert.deepEqual(
    simulateWorkflow({ action: "labeled", label: "ci: cross-platform", labels: ["ci: cross-platform"], testGroups: allGroupsJson, testMode: "full" }),
    {
      group: "verify-42-pr",
      fastRuns: true,
      packageTestsRuns: true,
      crossPlatformRuns: true,
      verifyRuns: true,
      crossPlatformRequested: "true"
    }
  );
  assert.deepEqual(simulateWorkflow({ action: "labeled", label: "ci: cross-platform", labels: ["ci: cross-platform"] }), {
    group: "verify-42-pr",
    fastRuns: true,
    packageTestsRuns: false,
    crossPlatformRuns: true,
    verifyRuns: true,
    crossPlatformRequested: "true"
  });
  assert.deepEqual(simulateWorkflow({ action: "edited", changes: { body: { from: "old" } }, labels: ["ci: cross-platform"] }), {
    group: "verify-42-noop-9001",
    fastRuns: false,
    packageTestsRuns: false,
    crossPlatformRuns: false,
    verifyRuns: false,
    crossPlatformRequested: "true"
  });
  assert.deepEqual(simulateWorkflow({ action: "edited", changes: { title: { from: "old" } }, labels: [] }), {
    group: "verify-42-pr",
    fastRuns: true,
    packageTestsRuns: false,
    crossPlatformRuns: false,
    verifyRuns: true,
    crossPlatformRequested: "false"
  });
  assert.deepEqual(simulateWorkflow({ action: "edited", changes: { base: { ref: { from: "main" } } }, labels: ["ci: cross-platform"] }), {
    group: "verify-42-pr",
    fastRuns: true,
    packageTestsRuns: false,
    crossPlatformRuns: true,
    verifyRuns: true,
    crossPlatformRequested: "true"
  });
  assert.deepEqual(simulateWorkflow({ action: "synchronize", labels: [] }), {
    group: "verify-42-pr",
    fastRuns: true,
    packageTestsRuns: false,
    crossPlatformRuns: false,
    verifyRuns: true,
    crossPlatformRequested: "false"
  });
  assert.deepEqual(simulateWorkflow({ action: "synchronize", labels: [], testGroups: changedGroupsJson, testMode: "changed" }), {
    group: "verify-42-pr",
    fastRuns: true,
    packageTestsRuns: true,
    crossPlatformRuns: false,
    verifyRuns: true,
    crossPlatformRequested: "false"
  });
  assert.deepEqual(simulateWorkflow({ action: "synchronize", labels: [], testGroups: allGroupsJson, testMode: "full" }), {
    group: "verify-42-pr",
    fastRuns: true,
    packageTestsRuns: true,
    crossPlatformRuns: false,
    verifyRuns: true,
    crossPlatformRequested: "false"
  });
  assert.deepEqual(simulateWorkflow({ action: "synchronize", labels: ["ci: cross-platform"], testGroups: allGroupsJson, testMode: "full", crossPlatformResult: "failure" }), {
    group: "verify-42-pr",
    fastRuns: true,
    packageTestsRuns: true,
    crossPlatformRuns: true,
    verifyRuns: true,
    crossPlatformRequested: "true"
  });
  assert.equal(
    simulateWorkflow({ action: "synchronize", labels: ["ci: cross-platform"], cancelled: true }).verifyRuns,
    false
  );

  const verifyScript = readYamlField(jobBlocks.verify, "run", 8);
  const checkGate = (FAST_RESULT, TEST_MODE, TEST_GROUPS, TESTS_RESULT, CROSS_PLATFORM_REQUESTED, CROSS_PLATFORM_RESULT) => spawnSync("sh", ["-c", verifyScript], {
    env: {
      PATH: process.env.PATH,
      FAST_RESULT,
      TEST_MODE,
      TEST_GROUPS,
      TESTS_RESULT,
      CROSS_PLATFORM_REQUESTED,
      CROSS_PLATFORM_RESULT
    },
    encoding: "utf8"
  }).status;
  assert.equal(checkGate("success", "inline", "[]", "skipped", "false", "skipped"), 0);
  assert.equal(checkGate("success", "full", allGroupsJson, "success", "false", "skipped"), 0);
  assert.equal(checkGate("success", "changed", changedGroupsJson, "success", "false", "skipped"), 0);
  assert.equal(checkGate("success", "inline", "[]", "skipped", "true", "success"), 0);
  assert.equal(checkGate("success", "full", allGroupsJson, "success", "true", "success"), 0);
  assert.equal(checkGate("success", "changed", changedGroupsJson, "success", "true", "success"), 0);
  for (const [fast, mode, groups, tests, cpReq, cpRes] of [
    ["failure", "inline", "[]", "skipped", "false", "skipped"],
    ["failure", "full", allGroupsJson, "skipped", "true", "success"],
    ["cancelled", "inline", "[]", "skipped", "false", "skipped"],
    ["skipped", "inline", "[]", "skipped", "false", "skipped"],
    ["success", "full", allGroupsJson, "failure", "false", "skipped"],
    ["success", "full", allGroupsJson, "cancelled", "false", "skipped"],
    ["success", "full", allGroupsJson, "skipped", "false", "skipped"],
    ["success", "full", "[]", "success", "false", "skipped"],
    ["success", "full", "", "success", "false", "skipped"],
    ["success", "changed", changedGroupsJson, "failure", "false", "skipped"],
    ["success", "changed", changedGroupsJson, "cancelled", "false", "skipped"],
    ["success", "changed", changedGroupsJson, "skipped", "false", "skipped"],
    ["success", "changed", "[]", "success", "false", "skipped"],
    ["success", "changed", "", "success", "false", "skipped"],
    ["success", "inline", "[]", "failure", "false", "skipped"],
    ["success", "inline", "[]", "cancelled", "false", "skipped"],
    ["success", "inline", "[]", "success", "false", "skipped"],
    ["success", "inline", changedGroupsJson, "skipped", "false", "skipped"],
    ["success", "", "[]", "skipped", "false", "skipped"],
    ["success", "bogus", "[]", "skipped", "false", "skipped"],
    ["success", "inline", "[]", "skipped", "true", "failure"],
    ["success", "inline", "[]", "skipped", "true", "cancelled"],
    ["success", "inline", "[]", "skipped", "true", "skipped"],
    ["success", "full", allGroupsJson, "success", "true", "failure"],
    ["success", "full", allGroupsJson, "success", "true", "cancelled"],
    ["success", "full", allGroupsJson, "success", "true", "skipped"],
    ["success", "inline", "[]", "skipped", "false", "failure"],
    ["success", "inline", "[]", "skipped", "false", "cancelled"],
    ["success", "inline", "[]", "skipped", "false", "success"],
    ["success", "inline", "[]", "skipped", "", "skipped"]
  ]) {
    assert.notEqual(
      checkGate(fast, mode, groups, tests, cpReq, cpRes),
      0,
      `expected Verify gate to fail for ${fast}/${mode}/${groups}/${tests}/${cpReq}/${cpRes}`
    );
  }
});
