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
  partitionLegacyTests,
  partitionPackageTests,
  plan
} from "./ci-plan.mjs";
import {
  checkLineEndings,
  discoverPackageTests,
  fingerprints,
  packageGroupArgs,
  packageTestArgs,
  parseCli,
  reproduce,
  testAnnotations,
  verify
} from "./ci.mjs";
import { stageNextPackage } from "./stage-next-package.mjs";

const linuxParts = Array.from({ length: 18 }, (_, i) => String(i + 1));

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

test("installer entry points exercise installers and release checks, not whole editions", () => {
  const entries = [
    "Obsidian/orbit-collab-core/install.mjs",
    "Obsidian/orbit-core/build/install-lib.mjs",
    "Obsidian/orbit-personal/install.mjs",
    "Obsidian/orbit/install.mjs"
  ];
  const checks = [
    "Obsidian/orbit-collab-core/test/installer-personal.test.mjs",
    "Obsidian/orbit-collab-core/test/rule-installers.test.mjs",
    "Obsidian/orbit-collab-core/test/startup-budget.test.mjs",
    "Obsidian/orbit-core/test/install-lib.test.mjs",
    "Obsidian/orbit-core/test/install-lib-faults.test.mjs",
    "scripts/release-draft.test.mjs",
    "scripts/release-policy.test.mjs"
  ];
  const unrelated = ["orbit-core", "orbit-collab-core", "orbit-personal"].map(name => `Obsidian/${name}/test/unrelated.test.mjs`);
  const repo = [
    "package.json", "Obsidian/orbit/tsconfig.json", "Obsidian/orbit-collab-core/test/run-suites.mjs",
    "Obsidian/orbit-personal/build.mjs", "Obsidian/orbit-personal/src/editor.js", "scripts/ci.test.mjs",
    ...entries, ...checks, ...unrelated
  ];
  for (const file of entries) {
    const job = plan(repo, [file]);
    assert.deepEqual(job.tests, [...checks].sort(), file);
    assert.ok(job.windowsChecks && !job.fullTests, file);
  }
  const mixed = plan(repo, [...entries, "Obsidian/orbit-personal/src/editor.js"]);
  assert.deepEqual(mixed.tests, [...checks, unrelated[2]].sort());
});

test("legacy shards are stable, bounded and spread heavy suites without omissions or repeats", () => {
  assert.deepEqual(partitionLegacyTests([]), []);
  for (const bad of [0, -1, 1.5, Infinity]) assert.throws(() => partitionLegacyTests(["file"], bad), /maxPerShard/);
  for (const [count, limit] of [[328, 40], [147, 40], [117, 40], [41, 7], [40, 40], [1, 1]]) {
    const files = Array.from({ length: count }, (_, i) => {
      const area = ["orbit-core", "orbit-sync", "orbit-testkit"][i % 3];
      return `Obsidian/${area}/test/frontmatter-${i}.test.mjs`;
    });
    const shards = partitionLegacyTests([...files, files[0]], limit);
    assert.equal(shards.length, Math.ceil(count / limit));
    assert.ok(shards.every(shard => shard.length > 0 && shard.length <= limit));
    assert.deepEqual(shards.flat().sort(), [...files].sort());
    assert.deepEqual(partitionLegacyTests([...files].reverse(), limit), shards);
    for (const area of ["orbit-core", "orbit-sync", "orbit-testkit"]) {
      const sizes = shards.map(shard => shard.filter(file => file.includes(area)).length);
      assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1, area);
    }
  }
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
  assert.equal(seen.get("test/ui/proofs/actions.test.ts"), "ui-1");
  assert.equal(seen.get("test/ui/proofs/parts.test.ts"), "ui-2");
  assert.equal(seen.get("test/ui/proofs/window.test.ts"), "ui-3");
  assert.ok(groups["ui-1"].every(file => file.startsWith("test/ui/proofs/")));
  assert.ok(groups["ui-2"].every(file => file.startsWith("test/ui/proofs/")));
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

test("windowsChecks automatically triggers on platform, installer, scripts, and EOL/workflow changes only", () => {
  const repo = [
    ...old,
    "package.json",
    ".gitattributes",
    ".github/workflows/verify.yml",
    ".github/workflows/next-daily.yml",
    ".github/workflows/next-package.yml",
    ".github/labels.json",
    "Obsidian/install.sh",
    "Obsidian/installer/install.ps1",
    "Obsidian/installer/package-release.mjs",
    "Obsidian/orbit-collab-core/test/run-suites.mjs",
    "Obsidian/orbit-collab-core/test/startup-budget.test.mjs",
    "Obsidian/orbit-collab-core/test/installer-one-step.test.mjs",
    "Obsidian/orbit/tsconfig.json",
    "Obsidian/orbit/src/platform/desktop/disk.ts",
    "Obsidian/orbit/src/platform/README.md",
    "Obsidian/orbit/test/platform/desktop/disk.test.ts",
    "Obsidian/orbit/src/ui/button.ts",
    "Obsidian/orbit/src/modules/board/view.ts",
    "Obsidian/orbit/src/kernel/store.ts",
    "Obsidian/orbit/test/ui/page-actions.test.ts"
  ];
  for (const file of [
    "Obsidian/orbit/src/platform/desktop/disk.ts",
    "Obsidian/orbit/test/platform/desktop/disk.test.ts",
    "Obsidian/installer/install.ps1",
    "Obsidian/installer/package-release.mjs",
    "Obsidian/install.sh",
    "scripts/ci.mjs",
    "scripts/stage-next-package.mjs",
    ".gitattributes",
    ".github/workflows/verify.yml",
    ".github/workflows/next-daily.yml"
  ]) {
    assert.equal(plan(repo, [file]).windowsChecks, true, `expected windowsChecks for ${file}`);
  }
  for (const file of [
    "README.md",
    "docs/releases.md",
    "Obsidian/orbit/src/platform/README.md",
    "Obsidian/orbit/src/ui/button.ts",
    "Obsidian/orbit/src/modules/board/view.ts",
    "Obsidian/orbit/src/kernel/store.ts",
    "Obsidian/orbit/test/ui/page-actions.test.ts",
    ".github/labels.json",
    ".github/workflows/next-package.yml"
  ]) {
    assert.equal(plan(repo, [file]).windowsChecks, false, `expected no windowsChecks for ${file}`);
  }
  assert.equal(plan(old, ["scripts/ci.mjs"]).windowsChecks, false);
});

test("parseCli supports default, fast, changed, windows, daily, group:<name>, CI_TEST_GROUP and CI_TEST_MODE and rejects invalid flags", () => {
  assert.deepEqual(parseCli([], {}), { ref: "origin/next", phase: "all", group: null, mode: null });
  assert.deepEqual(parseCli(["HEAD~1"], { PR_BASE: "base1" }), { ref: "HEAD~1", phase: "all", group: null, mode: null });
  assert.deepEqual(parseCli([], { PR_BASE: "base1" }), { ref: "base1", phase: "all", group: null, mode: null });
  assert.deepEqual(parseCli(["--phase", "fast", "next"], {}), { ref: "next", phase: "fast", group: null, mode: null });
  assert.deepEqual(parseCli(["--phase=changed"], { PR_BASE: "base1" }), { ref: "base1", phase: "changed", group: null, mode: null });
  assert.deepEqual(parseCli(["--phase", "windows"], { PR_BASE: "base1" }), { ref: "base1", phase: "windows", group: null, mode: null });
  assert.deepEqual(parseCli(["--phase", "daily"], {}), { ref: "origin/next", phase: "daily", group: null, mode: null });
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
  assert.throws(() => parseCli(["--phase", "windows", "--mode", "changed"], {}), /--mode is only valid/);
  assert.throws(() => parseCli(["--phase", "unknown"], {}), /Unknown phase/);
  assert.throws(() => parseCli(["--phase", "group:other"], {}), /Unknown package test group/);
  assert.throws(() => parseCli(["--phase", "group"], {}), /Unknown package test group/);
  assert.throws(() => parseCli(["--phase", "group:ui-1", "--mode", "bogus"], {}), /Unknown package test mode/);
  assert.throws(() => parseCli(["--phase", "fast", "--mode", "changed"], {}), /--mode is only valid/);
  assert.deepEqual(parseCli(["--ledger", "ledger.md"], {}), { ref: "origin/next", phase: "all", group: null, mode: null, ledgerPath: "ledger.md" });
  assert.deepEqual(parseCli(["--ledger=ledger.md", "--phase", "fast"], {}), { ref: "origin/next", phase: "fast", group: null, mode: null, ledgerPath: "ledger.md" });
  assert.deepEqual(parseCli([], { ORBIT_PROVENANCE_LEDGER: "env-ledger.md" }), { ref: "origin/next", phase: "all", group: null, mode: null, ledgerPath: "env-ledger.md" });
  assert.deepEqual(parseCli(["--ledger", "cli.md"], { ORBIT_PROVENANCE_LEDGER: "env.md" }), { ref: "origin/next", phase: "all", group: null, mode: null, ledgerPath: "cli.md" });
  assert.throws(() => parseCli(["--ledger", ""], { ORBIT_PROVENANCE_LEDGER: "env.md" }), /--ledger/);
  assert.throws(() => parseCli(["--ledger="], { ORBIT_PROVENANCE_LEDGER: "env.md" }), /--ledger/);
  for (const phase of ["changed", "windows", "daily", "coverage", "group:kernel"]) {
    assert.throws(() => parseCli(["--phase", phase, "--ledger", "ledger.md"], {}), /--ledger is only valid/);
  }
  assert.throws(() => parseCli(["--phase", "group", "--ledger", "ledger.md"], { CI_TEST_GROUP: "kernel" }), /--ledger is only valid/);
  assert.throws(() => parseCli(["--phase", "changed"], { ORBIT_PROVENANCE_LEDGER: "env.md" }), /--ledger is only valid/);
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
    "Obsidian/orbit/src/platform/desktop/disk.ts",
    "Obsidian/orbit/test/kernel/a.test.ts",
    "Obsidian/orbit/test/modules/b.test.ts",
    "Obsidian/orbit/test/ui/page-actions.test.ts",
    "Obsidian/orbit/test/ui/page-layers.test.ts",
    "Obsidian/orbit/test/ui/page-parts.test.ts",
    "Obsidian/orbit/test/ui/page-views.test.ts",
    "Obsidian/orbit/test/ui/c.test.ts",
    "Obsidian/orbit/test/platform/desktop/disk.test.ts",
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
    "test/platform/desktop/disk.test.ts",
    "test/registry/repo.test.ts"
  ];
  const manifestText = JSON.stringify({ name: "@orbit-labs-ai/orbit-in-obsidian", license: "MIT" });
  const lockText = JSON.stringify({ packages: { "": { license: "MIT" } } });

  function runRecorded(changed, options = {}) {
    const steps = [];
    const outputs = [];
    const env = options.env ?? { GITHUB_ACTIONS: "true", PR_TITLE: "fix(core): keep check order" };
    verify(env.PR_BASE ?? "origin/next", {
      env,
      phase: options.phase,
      group: options.group,
      mode: options.mode,
      ledgerPath: options.ledgerPath,
      execPath: "node",
      log: options.log ?? (() => {}),
      discoverPackageTests: options.discoverPackageTests ?? (() => samplePackageTests),
      selectPackageTests: options.selectPackageTests ?? (() => []),
      writeOutput: (key, value) => outputs.push(`${key}=${value}`),
      git: (...args) => {
        if (args[0] === "merge-base") return (args[2] === "prhead99" ? "forkbase77" : "base123") + "\n";
        if (args[0] === "ls-files") return [...repoFiles, ...(options.extraFiles ?? [])].join("\0") + "\0";
        if (args[0] === "diff") return changed.join("\0") + "\0";
        if (args[0] === "log") return "fix(core): fallback subject\n";
        throw new Error(`Unexpected git: ${args.join(" ")}`);
      },
      read: file => file === "package.json" ? manifestText : file === "package-lock.json" ? lockText : "",
      checkTitle: title => steps.push(`checkTitle:${title}`),
      checkRange: (base, head) => steps.push(`checkRange:${base}..${head}`),
      checkLicenses: manifests => steps.push(`checkLicenses:${manifests.map(([name]) => name).join(",")}`),
      checkProvenance: call => {
        steps.push(call?.ledgerPath ? "checkProvenance:" + call.ledgerPath : "checkProvenance");
        return options.provenance ?? { ok: true, errors: [] };
      },
      checkLineEndings: () => {
        steps.push("checkLineEndings");
        return { total: repoFiles.length, lf: repoFiles.length, crlf: 0, none: 0 };
      },
      run: (program, ...args) => steps.push(`run:${program} ${args.join(" ")}`),
      runWithEnv: (env, program, ...args) => steps.push(`runWithEnv:${Object.entries(env).map(([key, value]) => `${key}=${value}`).join(",")} ${program} ${args.join(" ")}`),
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
    "checkProvenance",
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
    "npm:run check:craft",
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
        "checkProvenance",
        "npm:ci --ignore-scripts --no-audit --no-fund",
        "npm:run check:docs",
        "npm:run check:registry",
        "npm:run typecheck",
        "npm:run check:boundaries",
        "npm:run check:craft",
        "reproduce:begin",
        "npm:run build -- --out TMP",
        "reproduce:end",
        "npm:run check:budgets",
        "npm:run test:changed -- --base base123",
        "npm:test -- test/registry/"
      ],
      outputs: ["test_groups=[]", "test_mode=inline", "windows_checks=false"]
    }
  );

  assert.throws(() => runRecorded(["README.md"], {
    phase: "fast", provenance: { ok: false, errors: ["unapproved package", "missing attribution"] }
  }), /unapproved package[\s\S]*missing attribution/);
  const fastInputs = { phase: "fast", env: { GITHUB_ACTIONS: "true", PR_HEAD: "prhead99", PR_TITLE: "docs(registry): add term" } };
  const ledgerDir = mkdtempSync(join(tmpdir(), "orbit-ci-ledger-"));
  const ledgerFile = join(ledgerDir, "provenance.md");
  writeFileSync(ledgerFile, "## 7. Adapted-File Ledger\n");
  try {
    const words = ["Obsidian/orbit/registry/words.jsonl"];
    const withCliLedger = runRecorded(words, { ...fastInputs, ledgerPath: ledgerFile });
    assert.ok(withCliLedger.steps.includes("checkProvenance:" + ledgerFile));
    const withEnvLedger = runRecorded(words, { phase: "fast", env: { ...fastInputs.env, ORBIT_PROVENANCE_LEDGER: ledgerFile } });
    assert.ok(withEnvLedger.steps.includes("checkProvenance:" + ledgerFile));
    const withAllLedger = runRecorded(words, { phase: "all", env: fastInputs.env, ledgerPath: ledgerFile });
    assert.ok(withAllLedger.steps.includes("checkProvenance:" + ledgerFile));
    const withAllEnvLedger = runRecorded(words, { phase: "all", env: { ...fastInputs.env, ORBIT_PROVENANCE_LEDGER: ledgerFile } });
    assert.ok(withAllEnvLedger.steps.includes("checkProvenance:" + ledgerFile));
    assert.throws(() => runRecorded(words, { ...fastInputs, ledgerPath: join(ledgerDir, "missing.md") }), /Ledger file not found/);
    assert.throws(() => runRecorded(words, { phase: "all", env: fastInputs.env, ledgerPath: join(ledgerDir, "missing.md") }), /Ledger file not found/);
    assert.throws(() => runRecorded(words, { ...fastInputs, ledgerPath: ledgerDir }), /Ledger file not found/);
    assert.throws(() => runRecorded(words, { phase: "all", env: fastInputs.env, ledgerPath: ledgerDir }), /Ledger file not found/);
    assert.throws(() => runRecorded(words, { ...fastInputs, ledgerPath: "" }), /--ledger/);
    assert.throws(() => runRecorded([], { phase: "changed", ledgerPath: ledgerFile }), /--ledger is only valid/);
    assert.throws(() => runRecorded([], { phase: "daily", env: { ...fastInputs.env, ORBIT_PROVENANCE_LEDGER: ledgerFile } }), /--ledger is only valid/);
  } finally {
    rmSync(ledgerDir, { recursive: true, force: true });
  }
  const pushed = runRecorded(["scripts/ci.mjs"], {
    phase: "fast",
    env: { GITHUB_EVENT_NAME: "push", PR_TITLE: "", PR_HEAD: "", PR_BASE: "before99" }
  });
  assert.equal(pushed.steps[0], "checkRange:before99..HEAD");
  assert.ok(!pushed.steps.some(step => step.startsWith("checkTitle:")));
  assert.ok(pushed.outputs.includes("test_mode=full") && pushed.outputs.includes("windows_checks=false"));
  const marker = { GITHUB_EVENT_NAME: "push", GITHUB_REF: "refs/heads/ci/next", PR_BASE: "0".repeat(40) };
  const bootstrap = runRecorded(["README.md"], { phase: "fast", env: marker });
  assert.equal(bootstrap.steps[0], "checkRange:HEAD^1..HEAD");
  const roundOutputs = [`test_groups=${JSON.stringify(linuxParts)}`, "test_mode=full", "windows_checks=false"];
  assert.deepEqual(bootstrap.outputs, roundOutputs);
  const later = runRecorded([".gitignore"], { phase: "fast", env: { ...marker, PR_BASE: "before99" } });
  assert.equal(later.steps[0], "checkRange:before99..HEAD");
  assert.deepEqual(later.steps.filter(step => step.startsWith("npm:")), bootstrap.steps.filter(step => step.startsWith("npm:")),
    "A policy-only marker must rerun the same product checks as the baseline");
  assert.deepEqual(later.outputs, roundOutputs);
  assert.deepEqual(pushed.outputs, roundOutputs);
  assert.ok(!bootstrap.steps.some(step => step.startsWith("run:node --test") || step.startsWith("npm:test")));
  assert.ok(runRecorded(["README.md"], { phase: "group", group: "1", mode: "full",
    env: { ...marker, CI_ROUND_OUT: "out" } }).steps.some(step => step.includes("kit/beta/test/display.test.mjs")));
  assert.deepEqual(runRecorded(["scripts/ci.mjs"], { phase: "fast", env: marker }).outputs, roundOutputs);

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
        "checkProvenance",
        "npm:ci --ignore-scripts --no-audit --no-fund",
        "npm:run check:docs",
        "npm:run check:registry",
        "npm:run typecheck",
        "npm:run check:boundaries",
        "npm:run check:craft",
        "reproduce:begin",
        "npm:run build -- --out TMP",
        "reproduce:end",
        "npm:run check:budgets"
      ],
      outputs: ['test_groups=["modules","ui-1","ui-2","ui-3"]', "test_mode=changed", "windows_checks=false"]
    }
  );

  const logs = [];
  const empty = runRecorded(["Obsidian/orbit/test/ui/page-actions.test.ts"], {
    phase: "group", group: "ui-2", mode: "changed",
    selectPackageTests: () => ["test/ui/page-actions.test.ts"],
    log: line => logs.push(line)
  });
  assert.deepEqual(empty.steps, ["npm:ci --ignore-scripts --no-audit --no-fund"]);
  assert.deepEqual(logs, ["Package test group ui-2 (changed): 0 files"]);

  const extraFiles = Array.from({ length: 79 }, (_, i) => `kit/alpha/test/regression-${i}.test.cjs`);
  const legacy = ["kit/alpha/src/input.js"];
  const hosted = runRecorded(legacy, { phase: "fast", extraFiles, selectPackageTests: () => affectedUiSet });
  assert.ok(!hosted.steps.some(line => line.startsWith("run:node --test")));
  const groupNames = JSON.parse(hosted.outputs[0].slice("test_groups=".length));
  assert.deepEqual(groupNames, ["modules", "ui-1", "ui-2", "ui-3", "legacy-1", "legacy-2", "legacy-3"]);
  assert.ok(hosted.outputs.includes("test_mode=changed"));
  const expected = plan([...repoFiles, ...extraFiles], legacy).tests;
  const batches = partitionLegacyTests(expected);
  const commands = batches.map(files => "run:node --test --test-timeout=60000 --test-concurrency=2 " + files.join(" "));
  for (const [i, group] of groupNames.slice(-3).entries()) {
    const cli = parseCli(["--phase", "group"], { CI_TEST_GROUP: group, CI_TEST_MODE: "changed" });
    const result = runRecorded(legacy, { ...cli, extraFiles, log: line => logs.push(line) });
    assert.deepEqual(result.steps, ["npm:ci --ignore-scripts --no-audit --no-fund", commands[i]]);
    assert.ok(logs.some(line => line.includes(`Legacy shard ${i + 1}/3: 27 files`)));
  }
  assert.deepEqual(runRecorded(legacy, { extraFiles }).steps.slice(-3), commands);
  assert.throws(() => runRecorded(legacy, { extraFiles, phase: "group", group: "legacy-4" }), /No legacy shard/);

  const pushEnv = { ...marker, PR_BASE: "before99", CI_ROUND_OUT: "out", GITHUB_ACTIONS: "true" };
  const round = runRecorded(legacy, { phase: "fast", extraFiles, env: pushEnv,
    selectPackageTests: () => assert.fail("a Linux round must not select a second affected suite") });
  assert.deepEqual(round.outputs, roundOutputs);
  assert.ok(!round.steps.some(step => step.startsWith("npm:test") || step.includes("test:changed") || step.startsWith("run:node --test")));
  const linuxCommands = [];
  for (const part of JSON.parse(round.outputs[0].slice("test_groups=".length))) {
    const cli = parseCli(["--phase", "group"], { ...pushEnv, CI_TEST_GROUP: part, CI_TEST_MODE: "full" });
    const { steps } = runRecorded(legacy, { ...cli, extraFiles, env: pushEnv });
    assert.deepEqual(steps.slice(0, 2), ["npm:ci --ignore-scripts --no-audit --no-fund", `npm:test -- --share ${part}/${linuxParts.length} --out out`]);
    linuxCommands.push(...steps.slice(2));
  }
  assert.deepEqual(linuxCommands.sort(), [...commands].sort());
  assert.throws(() => parseCli(["--phase", `group:${linuxParts.length + 1}`], pushEnv), /Unknown/);
  assert.throws(() => parseCli(["--phase", "group:1"], {}), /Unknown/);
  assert.throws(() => runRecorded(legacy, { phase: "group", group: "1", env: marker }), /CI_ROUND_OUT/);
  assert.throws(() => runRecorded(legacy, { phase: "group", group: "1", mode: "changed", env: pushEnv }), /full/);

  assert.deepEqual(
    runRecorded(["Obsidian/orbit/test/ui/page-actions.test.ts"], {
      phase: "group",
      group: "modules",
      mode: "changed",
      discoverPackageTests: () => [...samplePackageTests, "test/modules/unaffected.test.ts"],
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
    ['test_groups=["ui-1","ui-3","rest"]', "test_mode=changed", "windows_checks=false"]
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
      "checkProvenance",
      "run:node --check scripts/ci.mjs",
      "run:node kit/tools/build.mjs --check",
      "reproduce:begin",
      "run:node kit/tools/build.mjs --out TMP",
      "reproduce:end",
      "npm:run check:docs",
      "npm:run check:registry",
      "npm:run typecheck",
      "npm:run check:boundaries",
      "npm:run check:craft",
      "reproduce:begin",
      "npm:run build -- --out TMP",
      "reproduce:end",
      "npm:run check:budgets",
      "npm:test -- test/kernel/a.test.ts",
      "npm:test -- test/modules/b.test.ts",
      "npm:test -- test/ui/page-actions.test.ts",
      "npm:test -- test/ui/page-parts.test.ts",
      "npm:test -- test/ui/c.test.ts test/ui/page-layers.test.ts test/ui/page-views.test.ts",
      "npm:test -- test/platform/desktop/disk.test.ts test/registry/repo.test.ts",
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
        "checkProvenance",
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
        "npm:run check:craft",
        "reproduce:begin",
        "npm:run build -- --out TMP",
        "reproduce:end",
        "npm:run check:budgets",
        "run:node --test --test-timeout=60000 --test-concurrency=2 kit/tools/test/startup-budget.test.mjs scripts/ci.test.mjs"
      ],
      outputs: ['test_groups=["kernel","modules","ui-1","ui-2","ui-3","rest"]', "test_mode=full", "windows_checks=true"]
    }
  );

  assert.deepEqual(
    runRecorded([], { phase: "group", group: "rest", env: { GITHUB_ACTIONS: "true" } }).steps,
    [
      "npm:ci --ignore-scripts --no-audit --no-fund",
      "npm:test -- test/platform/desktop/disk.test.ts test/registry/repo.test.ts"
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

  assert.deepEqual(
    runRecorded(["Obsidian/orbit/src/platform/desktop/disk.ts"], {
      phase: "fast",
      env: { GITHUB_ACTIONS: "true", PR_TITLE: "fix(platform): retry rename" }
    }).outputs,
    ["test_groups=[]", "test_mode=inline", "windows_checks=true"]
  );

  assert.deepEqual(
    runRecorded(["Obsidian/orbit/src/platform/desktop/disk.ts"], {
      phase: "windows",
      env: { GITHUB_ACTIONS: "true" }
    }).steps,
    [
      "checkLineEndings",
      "npm:ci --ignore-scripts --no-audit --no-fund",
      "npm:run check:registry",
      "npm:run typecheck",
      "npm:run check:boundaries",
      "npm:run check:budgets",
      "npm:test -- test/platform/desktop/disk.test.ts"
    ]
  );

  assert.deepEqual(
    runRecorded(["Obsidian/orbit/src/main.ts"], {
      phase: "windows",
      env: { GITHUB_ACTIONS: "true" }
    }).steps,
    [
      "checkLineEndings",
      "npm:ci --ignore-scripts --no-audit --no-fund",
      "npm:run check:registry",
      "npm:run typecheck",
      "npm:run check:boundaries",
      "npm:run check:budgets",
      "npm:run test:changed -- --base base123"
    ]
  );

  assert.deepEqual(
    runRecorded([], {
      phase: "daily",
      env: { GITHUB_ACTIONS: "true" }
    }).steps,
    [
      "checkLineEndings",
      "checkLicenses:package.json",
      "npm:ci --ignore-scripts --no-audit --no-fund",
      "npm:run check:docs",
      "npm:run check:registry",
      "npm:run typecheck",
      "npm:run check:boundaries",
      "npm:run check:budgets",
      "run:node --test --test-timeout=60000 --test-concurrency=2 scripts/ci.test.mjs",
      "runWithEnv:ORBIT_RACE_COUNT=2000 node --test Obsidian/orbit/test/kernel/races/histories.test.ts"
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

test("daily phase runs the 2000-seed race histories sweep while fast and group keep the default seeds", () => {
  const repoFiles = [
    ...old,
    "kit/alpha/src/input.js",
    "scripts/ci.mjs",
    "package.json",
    "package-lock.json",
    "Obsidian/orbit/tsconfig.json"
  ];
  const manifestText = JSON.stringify({ name: "orbit", license: "MIT" });
  const lockText = JSON.stringify({ packages: { "": { license: "MIT" } } });
  const record = (phase, extra = {}) => {
    const calls = [];
    const env = { GITHUB_ACTIONS: "true", PR_TITLE: "fix(core): race sweep" };
    verify("origin/next", {
      env,
      phase,
      group: extra.group ?? null,
      execPath: "node",
      log: () => {},
      git: (...args) => {
        if (args[0] === "merge-base") return "base123\n";
        if (args[0] === "ls-files") return repoFiles.join("\0") + "\0";
        if (args[0] === "diff") return "scripts/ci.mjs\0";
        if (args[0] === "log") return "fix(core): race sweep\n";
        if (args[0] === "rev-parse") return "current\n";
        throw new Error(`Unexpected git: ${args.join(" ")}`);
      },
      read: file => file === "package.json" ? manifestText : file === "package-lock.json" ? lockText : "{}",
      checkTitle: () => {},
      checkRange: () => {},
      checkLicenses: () => {},
      checkLineEndings: () => ({ total: repoFiles.length, lf: repoFiles.length, crlf: 0, none: 0 }),
      checkProvenance: () => ({ ok: true, errors: [] }),
      discoverPackageTests: () => ["test/kernel/a.test.ts"],
      selectPackageTests: () => [],
      writeOutput: () => {},
      run: (program, ...args) => calls.push({ kind: "run", env: null, program, args }),
      runWithEnv: (childEnv, program, ...args) => calls.push({ kind: "runWithEnv", env: childEnv, program, args }),
      npm: (...args) => calls.push({ kind: "npm", env: null, program: "npm", args }),
      reproduce: build => build("TMP")
    });
    return calls;
  };
  const daily = record("daily");
  const raceCalls = daily.filter(call => call.args.some(arg => arg.endsWith("Obsidian/orbit/test/kernel/races/histories.test.ts")));
  assert.deepEqual(raceCalls, [{
    kind: "runWithEnv",
    env: { ORBIT_RACE_COUNT: "2000" },
    program: "node",
    args: ["--test", "Obsidian/orbit/test/kernel/races/histories.test.ts"]
  }]);
  for (const phase of ["fast", "group"]) {
    const calls = record(phase, phase === "group" ? { group: "kernel" } : {});
    assert.ok(!calls.some(call => call.env?.ORBIT_RACE_COUNT === "2000"), `${phase} must not force 2000 seeds`);
    assert.ok(!calls.some(call => call.args.some(arg => arg.endsWith("Obsidian/orbit/test/kernel/races/histories.test.ts"))), `${phase} must not run the daily race sweep`);
  }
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
    "./provenance-guard.mjs",
    "./stage-next-package.mjs",
    "./package-budget.mjs",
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
        reproduce: build => build("TMP"),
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
  const newer = git("commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "chore(repo): advance next during checkout");
  git("update-ref", "refs/remotes/origin/next", newer);
  const pushCalls = runVerify({ GITHUB_EVENT_NAME: "push", GITHUB_REF: "refs/heads/ci/next", PR_BASE: nextHead, PR_HEAD: "", PR_TITLE: "" });
  assert.deepEqual(pushCalls, [
    "run check:docs", "run check:registry", "run typecheck", "run check:boundaries", "run check:craft",
    "run build -- --out TMP", "run check:budgets",
    `output:test_groups=${JSON.stringify(linuxParts)}`, "output:test_mode=full", "output:windows_checks=false"
  ], "a docs-only marker checks its own commit and schedules every Linux share even after next advances");
  assert.deepEqual(localCalls, ["run check:docs", "run check:registry", "output:test_groups=[]", "output:test_mode=inline", "output:windows_checks=false"]);
  assert.deepEqual(hostedCalls, [
    "ci --ignore-scripts --no-audit --no-fund",
    "run check:docs",
    "run check:registry",
    "output:test_groups=[]",
    "output:test_mode=inline",
    "output:windows_checks=false"
  ]);
});

test("hosted test commands get nine minutes so long shards still write their round report", () => {
  const source = readFileSync(new URL("./ci.mjs", import.meta.url), "utf8");
  const declared = /^const commandTimeout = ([0-9_]+);$/m.exec(source);
  assert.ok(declared, "commandTimeout declared");
  assert.equal(Number(declared[1].replaceAll("_", "")), 540_000);
});

test("CLI failures print a clean message without a stack trace", () => {
  const ciScript = fileURLToPath(new URL("./ci.mjs", import.meta.url));
  for (const args of [["HEAD"], ["--phase", "bogus"], ["--phase", "group:bogus"], ["--phase", "group:ui-1", "--mode", "bogus"]]) {
    const result = spawnSync(process.execPath, [ciScript, ...args], {
      env: { ...process.env, GITHUB_EVENT_NAME: "pull_request", PR_TITLE: "bad title" },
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

test("only a complete set of clean Linux manifests for the tested revision reach the shared coverage checker", () => {
  const env = { CI_ROUND_DIR: "results", GITHUB_EVENT_NAME: "push" };
  const { phase } = parseCli(["--phase", "coverage"], env);
  const sha = "c".repeat(40);
  const files = linuxParts.map(part => join("results", `orbit-linux-${sha}-${part}`, "round.json"));
  const run = (change = () => {}, npm = () => {}) => {
    const messages = [];
    verify("HEAD", {
      phase, env, git: () => sha + "\n", npm, log: text => messages.push(text),
      read: file => {
        const data = { commit: sha, clean: true, files: [] };
        if (file === files.at(-1)) change(data);
        return JSON.stringify(data);
      }
    });
    return messages;
  };
  const calls = [];
  const messages = run(data => {
    data.files.push({ red: [{ at: "test/one.test.ts:18:9", text: "not for the annotation" }] });
  }, (...args) => calls.push(args));
  assert.deepEqual(calls, [["test", "--", ...files.flatMap(file => ["--join", file]), "--out", join("results", "joined")]]);
  assert.deepEqual(messages, ["::error file=Obsidian/orbit/test/one.test.ts,line=18,col=9::Test failed at Obsidian/orbit/test/one.test.ts:18"]);
  assert.throws(() => run(data => { data.commit = "other"; }), /Incomplete coverage/);
  assert.throws(() => run(data => { data.clean = false; }), /Incomplete coverage/);
  assert.throws(() => run(() => { throw new Error("Missing manifest"); }), /Incomplete coverage.*cannot read/);
  assert.throws(() => run(undefined, () => { throw new Error("In two shares"); }), /In two shares/);
});

test("hosted failures report only repository file and line, including Windows and package test paths", () => {
  const log = [
    "test at test\\ui\\page-actions.test.ts:18:3",
    "test at scripts/ci.test.mjs:421:1",
    "test at scripts/ci.test.mjs:421:1",
    "\x1b[31mtest at Obsidian/orbit-core/test/install-lib.test.mjs:12:4\x1b[0m",
    "test at ../private.test.ts:88:1",
    "test at test/../../outside.test.ts:9:1",
    "test at scripts/x,property=invalid:9:1",
    "an assertion with private values"
  ].join("\r\n");
  assert.deepEqual(testAnnotations(log), [
    "::error file=Obsidian/orbit/test/ui/page-actions.test.ts,line=18,col=3::Test failed at Obsidian/orbit/test/ui/page-actions.test.ts:18",
    "::error file=scripts/ci.test.mjs,line=421,col=1::Test failed at scripts/ci.test.mjs:421",
    "::error file=Obsidian/orbit-core/test/install-lib.test.mjs,line=12,col=4::Test failed at Obsidian/orbit-core/test/install-lib.test.mjs:12"
  ]);
});

test("two fresh builds must produce identical non-empty files and clean up even after a mismatch", () => {
  const dirs = [];
  const build = (out, value) => {
    dirs.push(out);
    mkdirSync(join(out, "plugin"), { recursive: true });
    writeFileSync(join(out, "plugin", "main.js"), value);
    assert.deepEqual(Object.keys(fingerprints(out)), ["plugin/main.js"]);
  };
  reproduce(out => build(out, "same"));
  assert.throws(() => reproduce(out => build(out, String(dirs.length))), /Build output changed/);
  assert.throws(() => reproduce(out => mkdirSync(out)), /no files/);
  assert.ok(dirs.every(dir => !existsSync(dir)));
});

test("gitattributes enforces LF on source/markdown/jsonl fixtures while preserving intentional CRLF under core.autocrlf", t => {
  const attrsText = readFileSync(new URL("../.gitattributes", import.meta.url), "utf8");
  for (const rule of ["*.ts text eol=lf", "*.md text eol=lf", "*.jsonl text eol=lf", "*.store text eol=lf", "*.cmd text eol=crlf"]) {
    assert.ok(attrsText.split(/\r?\n/).includes(rule), `missing .gitattributes rule: ${rule}`);
  }

  const dir = mkdtempSync(join(tmpdir(), "orbit-eol-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  Object.assign(gitEnv, { GIT_CONFIG_GLOBAL: join(dir, "empty"), GIT_CONFIG_NOSYSTEM: "1" });
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: gitEnv, timeout: 20000 });

  git("init", "-q", "-b", "next");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  git("config", "core.autocrlf", "true");
  writeFileSync(join(dir, ".gitattributes"), attrsText + "fixtures/mixed.txt -text\n");
  mkdirSync(join(dir, "fixtures"), { recursive: true });
  writeFileSync(join(dir, "sample.ts"), "export const a = 1;\n");
  writeFileSync(join(dir, "note.md"), "# Title\nBody\n");
  writeFileSync(join(dir, "records.jsonl"), '{"id":1}\n{"id":2}\n');
  writeFileSync(join(dir, "snapshot.store"), "ORBIT-STORE v1\nline2\n");
  writeFileSync(join(dir, "launch.cmd"), "@echo off\r\necho hi\r\n");
  writeFileSync(join(dir, "fixtures/mixed.txt"), "lf\ncrlf\r\n");
  git("add", ".");
  git("commit", "-qm", "test(repo): seed eol fixtures");

  for (const file of ["sample.ts", "note.md", "records.jsonl", "snapshot.store", "launch.cmd", "fixtures/mixed.txt"]) {
    rmSync(join(dir, file));
  }
  git("checkout", "--", ".");

  for (const file of ["sample.ts", "note.md", "records.jsonl", "snapshot.store"]) {
    const raw = readFileSync(join(dir, file));
    assert.equal(raw.includes(13), false, `${file} must stay LF even with core.autocrlf=true`);
  }
  assert.equal(readFileSync(join(dir, "launch.cmd"), "utf8"), "@echo off\r\necho hi\r\n");
  assert.equal(readFileSync(join(dir, "fixtures/mixed.txt"), "utf8"), "lf\ncrlf\r\n");
  const summary = checkLineEndings((...args) => git(...args), () => {});
  assert.equal(summary.crlf, 1);

  assert.throws(
    () => checkLineEndings(() => "i/lf    w/crlf  attr/text eol=lf      \tsrc/a.ts\0", () => {}),
    /expected LF worktree line endings/
  );
  assert.throws(
    () => checkLineEndings(() => "i/lf    w/lf    attr/                 \tsrc/a.ts\0", () => {}),
    /missing explicit \.gitattributes eol rule/
  );
  assert.throws(
    () => checkLineEndings(() => "i/lf    w/lf    attr/text eol=crlf    \tObsidian/installer/Install-Orbit.cmd\0", () => {}),
    /expected CRLF worktree line endings/
  );

  const repoRoot = fileURLToPath(new URL("..", import.meta.url));
  if (existsSync(join(repoRoot, ".git"))) {
    const real = checkLineEndings(
      (...args) => execFileSync("git", args, { cwd: repoRoot, encoding: "utf8", timeout: 20000 }),
      () => {}
    );
    assert.ok(real.total > 100 && real.lf > 100 && real.crlf >= 1);
  }
});

test("stageNextPackage builds a clean, deterministic staging folder and rejects missing or invalid assets", async t => {
  const root = mkdtempSync(join(tmpdir(), "orbit-stage-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dist = join(root, "dist");
  const notices = join(root, "THIRD_PARTY_NOTICES.txt");
  const out1 = join(root, "stage1");
  const out2 = join(root, "stage2");
  mkdirSync(dist, { recursive: true });
  writeFileSync(join(dist, "main.js"), "module.exports = {};\n");
  writeFileSync(join(dist, "manifest.json"), JSON.stringify({ id: "orbit", version: "0.1.0-dev.24" }) + "\n");
  writeFileSync(join(dist, "styles.css"), ".orbit{}\n");
  writeFileSync(notices, "MIT Notice\n");

  const outputs = [];
  const res1 = stageNextPackage({
    out: out1,
    from: dist,
    notices,
    sha: "a9fef3178deadbeef",
    allowInsideRepo: true,
    writeOutput: (k, v) => outputs.push(`${k}=${v}`),
    log: () => {}
  });
  const res2 = stageNextPackage({
    out: out2,
    from: dist,
    notices,
    sha: "a9fef3178deadbeef",
    allowInsideRepo: true,
    writeOutput: () => {},
    log: () => {}
  });

  assert.equal(res1.shortSha, "a9fef3178");
  assert.equal(res1.artifactName, "orbit-next-a9fef3178");
  assert.deepEqual(outputs, ["short_sha=a9fef3178", "artifact_name=orbit-next-a9fef3178"]);
  assert.deepEqual(res1.files, [
    "THIRD_PARTY_NOTICES.txt",
    "main.js",
    "manifest.json",
    "orbit-next-a9fef3178.zip",
    "styles.css",
    "SHA256SUMS"
  ]);
  assert.deepEqual(
    readFileSync(join(out1, res1.zipName)),
    readFileSync(join(out2, res2.zipName)),
    "staged zip must be reproducible byte for byte"
  );
  assert.equal(readFileSync(join(out1, "SHA256SUMS"), "utf8"), readFileSync(join(out2, "SHA256SUMS"), "utf8"));
  const { extractPackage } = await import("../Obsidian/orbit/test/e2e/windows-app.mjs");
  const work = join(root, "hosted");
  await extractPackage(out1, res1.artifactName, work);
  assert.deepEqual(readFileSync(join(work, "orbit", "main.js")), readFileSync(join(dist, "main.js")));
  assert.deepEqual(readFileSync(join(work, "orbit", "THIRD_PARTY_NOTICES.txt")), readFileSync(notices));
  writeFileSync(join(out2, res2.zipName), "modified archive");
  await assert.rejects(extractPackage(out2, res2.artifactName, join(root, "bad")), /SHA-256 mismatch/);

  assert.throws(
    () => stageNextPackage({ out: out1, from: dist, notices, sha: "a9fef3178", allowInsideRepo: true, log: () => {} }),
    /Expected an empty staging folder/
  );
  writeFileSync(join(dist, "styles.css"), "");
  assert.throws(
    () => stageNextPackage({ out: join(root, "empty-css"), from: dist, notices, sha: "a9fef3178", allowInsideRepo: true, log: () => {} }),
    /Empty built package file/
  );
  writeFileSync(join(dist, "styles.css"), ".orbit{}\n");
  writeFileSync(join(dist, "manifest.json"), JSON.stringify({ id: "wrong", version: "0.1.0" }));
  assert.throws(
    () => stageNextPackage({ out: join(root, "bad-id"), from: dist, notices, sha: "a9fef3178", allowInsideRepo: true, log: () => {} }),
    /Unexpected manifest metadata/
  );
});

test("workflows enforce read-only permissions, pinned actions, full-history checkouts, safe run steps, Windows/daily/artifact jobs, no-op names and Verify gate", () => {
  const workflow = readFileSync(new URL("../.github/workflows/verify.yml", import.meta.url), "utf8");
  const appWorkflow = readFileSync(new URL("../.github/workflows/windows-app.yml", import.meta.url), "utf8");
  const dailyWorkflow = readFileSync(new URL("../.github/workflows/next-daily.yml", import.meta.url), "utf8");
  const packageWorkflow = readFileSync(new URL("../.github/workflows/next-package.yml", import.meta.url), "utf8");
  const ruleset = JSON.parse(readFileSync(new URL("../.github/rulesets/next.json", import.meta.url), "utf8"));
  const requiredContexts = ruleset.rules
    .filter(rule => rule.type === "required_status_checks")
    .flatMap(rule => rule.parameters.required_status_checks.map(check => check.context));
  assert.deepEqual(requiredContexts, ["Verify"]);

  function auditWorkflow(name, text, expectedCheckouts, expectedRuns, maxTimeout = 6, stepTimeouts = 0, expectedPermissions = ["contents: read"]) {
    const actions = [...text.matchAll(/^\s*-\s*uses:\s*(\S+)/gm)].map(match => match[1]);
    assert.ok(actions.length > 0, name);
    for (const ref of actions) assert.match(ref, /^actions\/[a-z-]+@[a-f0-9]{40}$/, `${name}: ${ref}`);
    assert.doesNotMatch(text, /pull_request_target/, name);

    const checkoutCount = actions.filter(ref => ref.startsWith("actions/checkout@")).length;
    assert.equal(checkoutCount, expectedCheckouts, name);
    assert.equal([...text.matchAll(/persist-credentials:\s*false/g)].length, checkoutCount, name);
    assert.equal([...text.matchAll(/fetch-depth:\s*0/g)].length, checkoutCount, name);
    assert.doesNotMatch(text, /fetch-depth:\s*1\b/, name);

    const permissionBlocks = [...text.matchAll(/^[ \t]*permissions:/gm)];
    assert.equal(permissionBlocks.length, 1, name);
    const topPermissions = text.match(/^permissions:\n((?:  [^\n]+\n)*)/m);
    assert.ok(topPermissions, name);
    assert.deepEqual(topPermissions[1].trim().split("\n").map(line => line.trim()), expectedPermissions, name);
    for (const line of expectedPermissions) assert.match(line, /^[a-z-]+: read$/, name);
    assert.doesNotMatch(text, /:\s*write\b/, name);

    const lines = text.split(/\r?\n/);
    let runSteps = 0;
    for (let i = 0; i < lines.length; i++) {
      assert.ok(lines[i].length <= 120, `${name} line ${i + 1} exceeds 120 chars`);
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
      assert.doesNotMatch(body.join("\n"), /\$\{\{/, `${name} run step interpolates expression`);
    }
    assert.equal(runSteps, expectedRuns, name);

    const jobsSection = text.slice(text.indexOf("\njobs:\n") + "\njobs:\n".length);
    const jobBlocks = Object.fromEntries(
      [...jobsSection.matchAll(/^  ([a-z_][a-z0-9_-]*):\n([\s\S]*?)(?=^  [a-z_][a-z0-9_-]*:\n|(?![\s\S]))/gm)].map(match => [match[1], match[2]])
    );
    const timeouts = [...text.matchAll(/^\s*timeout-minutes:\s*(.+)$/gm)].map(match => match[1].trim());
    const runners = Object.values(jobBlocks).filter(job => !/^    uses: /m.test(job));
    assert.equal(timeouts.length, runners.length + stepTimeouts, name);
    for (const job of runners) assert.match(job, /^    timeout-minutes: (?:\d+|\$\{\{ fromJSON\(inputs\.[a-z_]+\) \}\})$/m, name);
    for (const value of timeouts) {
      if (/^\d+$/.test(value)) assert.ok(Number(value) >= 1 && Number(value) <= maxTimeout, `${name} timeout ${value} exceeds ${maxTimeout} min`);
      else assert.match(value, /^\$\{\{ fromJSON\(inputs\.[a-z_]+\) \}\}$/, name);
    }
    return { actions, jobBlocks };
  }

  const { actions, jobBlocks } = auditWorkflow("verify.yml", workflow, 5, 7, 10);
  assert.ok(actions.some(ref => ref.startsWith("actions/upload-artifact@")));
  assert.ok(actions.some(ref => ref.startsWith("actions/download-artifact@")));
  assert.doesNotMatch(workflow, /^\s*ref:/m);
  assert.deepEqual(Object.keys(jobBlocks), ["fast", "package-tests", "windows", "cross-platform", "verify"]);

  const cancellations = [...workflow.matchAll(/^\s*cancel-in-progress:\s*(.+)$/gm)].map(match => match[1].trim());
  assert.deepEqual(cancellations, ["true"]);
  assert.match(workflow, /format\('noop-\{0\}', github\.run_id\)/);

  assert.equal(
    workflow.match(/^on:\n(?:  .*\n)+/m)?.[0],
    "on:\n  push:\n    branches: [ci/next]\n  pull_request:\n    branches: [next]\n    types: [opened, reopened, synchronize, ready_for_review, labeled]\n"
  );
  assert.match(workflow, /PR_BASE:\s*\$\{\{\s*github\.event\.pull_request\.base\.sha \|\| github\.event\.before\s*\}\}/);
  assert.match(workflow, /PR_HEAD:\s*\$\{\{\s*github\.event\.pull_request\.head\.sha\s*\}\}/);
  assert.match(workflow, /PR_TITLE:\s*\$\{\{\s*github\.event\.pull_request\.title\s*\}\}/);
  assert.match(jobBlocks.fast, /fetch-depth:\s*0/);
  assert.doesNotMatch(jobBlocks.fast, /\bstale\b/);
  assert.match(jobBlocks.fast, /run:\s*node scripts\/ci\.mjs --phase fast/);
  assert.match(jobBlocks.fast, /runs-on:\s*ubuntu-latest/);
  assert.match(jobBlocks.fast, /test_groups:\s*\$\{\{\s*steps\.check\.outputs\.test_groups\s*\}\}/);
  assert.match(jobBlocks.fast, /test_mode:\s*\$\{\{\s*steps\.check\.outputs\.test_mode\s*\}\}/);
  assert.match(jobBlocks.fast, /windows_checks:\s*\$\{\{\s*steps\.check\.outputs\.windows_checks\s*\}\}/);

  assert.match(jobBlocks["package-tests"], /needs:\s*\[fast\]/);
  assert.match(jobBlocks["package-tests"], /if:\s*needs\.fast\.outputs\.test_groups != '\[\]' && needs\.fast\.outputs\.test_groups != ''/);
  assert.match(jobBlocks["package-tests"], /fail-fast:\s*false/);
  assert.match(jobBlocks["package-tests"], /group:\s*\$\{\{\s*fromJSON\(needs\.fast\.outputs\.test_groups\)\s*\}\}/);
  assert.match(jobBlocks["package-tests"], /runs-on:\s*ubuntu-latest/);
  assert.match(jobBlocks["package-tests"], /^    timeout-minutes: 10$/m);
  assert.match(jobBlocks["package-tests"], /CI_TEST_GROUP:\s*\$\{\{\s*matrix\.group\s*\}\}/);
  assert.match(jobBlocks["package-tests"], /CI_TEST_MODE:\s*\$\{\{\s*needs\.fast\.outputs\.test_mode\s*\}\}/);
  assert.match(jobBlocks["package-tests"], /run:\s*node scripts\/ci\.mjs --phase group/);
  assert.match(jobBlocks["package-tests"], /name: orbit-linux-\$\{\{ github\.sha \}\}-\$\{\{ matrix\.group \}\}/);
  assert.match(jobBlocks["package-tests"], /if:.*!cancelled\(\).*github\.event_name == 'push'/);
  assert.match(jobBlocks["package-tests"], /if-no-files-found: error/);
  assert.match(jobBlocks["package-tests"], /path: .*\/orbit-round\/round\.json/);
  assert.match(jobBlocks["package-tests"], /--no-install-recommends fonts-wqy-zenhei/);
  assert.match(jobBlocks["package-tests"], /fonts-noto-cjk/);
  const fontInstallAt = jobBlocks["package-tests"].indexOf("fonts-wqy-zenhei");
  const fontCacheAt = jobBlocks["package-tests"].indexOf("fc-cache -f");
  const packageRunAt = jobBlocks["package-tests"].indexOf("Run package test group");
  assert.ok(fontInstallAt >= 0 && fontInstallAt < fontCacheAt && fontCacheAt < packageRunAt);
  assert.match(jobBlocks.verify, /pattern: orbit-linux-\$\{\{ github\.sha \}\}-\*/);
  assert.match(jobBlocks.verify, /run: node scripts\/ci\.mjs --phase coverage/);

  assert.match(jobBlocks.windows, /needs:\s*\[fast\]/);
  assert.match(jobBlocks.windows, /runs-on:\s*windows-latest/);
  assert.match(jobBlocks.windows, /fetch-depth:\s*0/);
  assert.match(jobBlocks.windows, /run:\s*node scripts\/ci\.mjs --phase windows/);

  assert.match(jobBlocks.windows, /needs\.fast\.outputs\.windows_checks == 'true'/);
  assert.match(jobBlocks.windows, /contains\(github\.event\.pull_request\.labels\.\*\.name, 'ci: cross-platform'\)/);
  assert.match(jobBlocks["cross-platform"], /needs:\s*\[fast\]/);
  assert.match(jobBlocks["cross-platform"], /runs-on:\s*macos-latest/);
  assert.match(jobBlocks["cross-platform"], /contains\(github\.event\.pull_request\.labels\.\*\.name, 'ci: cross-platform'\)/);
  assert.doesNotMatch(jobBlocks["cross-platform"], /windows_checks/);

  assert.match(jobBlocks.verify, /needs:\s*\[fast, package-tests, windows, cross-platform\]/);
  assert.match(jobBlocks.verify, /always\(\) && !cancelled\(\)/);
  assert.match(jobBlocks.verify, /runs-on:\s*ubuntu-latest/);
  assert.match(jobBlocks.verify, /TEST_GROUPS:\s*\$\{\{\s*needs\.fast\.outputs\.test_groups\s*\}\}/);
  assert.match(jobBlocks.verify, /TEST_MODE:\s*\$\{\{\s*needs\.fast\.outputs\.test_mode\s*\}\}/);
  assert.match(jobBlocks.verify, /WINDOWS_RESULT:\s*\$\{\{\s*needs\.windows\.result\s*\}\}/);
  assert.match(jobBlocks.verify, /WINDOWS_CHECKS:\s*\$\{\{\s*needs\.fast\.outputs\.windows_checks\s*\}\}/);
  assert.match(jobBlocks.verify, /CROSS_PLATFORM_RESULT:\s*\$\{\{\s*needs\.cross-platform\.result\s*\}\}/);
  assert.match(jobBlocks.verify, /contains\(github\.event\.pull_request\.labels\.\*\.name, 'ci: cross-platform'\)/);

  const linuxOnly = [jobBlocks.fast, jobBlocks["package-tests"], jobBlocks.verify].join("\n");
  assert.doesNotMatch(linuxOnly, /windows-latest|macos-latest/);

  const daily = auditWorkflow("next-daily.yml", dailyWorkflow, 2, 2, 10);
  assert.deepEqual(Object.keys(daily.jobBlocks), ["checks", "package-tests"]);
  assert.match(dailyWorkflow, /on:\n  workflow_dispatch:/);
  assert.doesNotMatch(dailyWorkflow, /schedule:|push:|pull_request:/);
  assert.match(daily.jobBlocks.checks, /os:\s*\[ubuntu-latest, windows-latest\]/);
  assert.match(daily.jobBlocks.checks, /run:\s*node scripts\/ci\.mjs --phase daily/);
  assert.match(daily.jobBlocks["package-tests"], /os:\s*\[ubuntu-latest, windows-latest\]/);
  assert.match(daily.jobBlocks["package-tests"], new RegExp(`group:\\s*\\[${PACKAGE_TEST_GROUPS.join(", ")}\\]`));
  assert.match(daily.jobBlocks["package-tests"], /run:\s*node scripts\/ci\.mjs --phase group/);

  const packaged = auditWorkflow("windows-app.yml", appWorkflow, 4, 7, 10, 3, ["actions: read", "contents: read"]);
  assert.deepEqual(Object.keys(packaged.jobBlocks), ["installer", "app", "budget", "app_rest"]);
  assert.match(packaged.jobBlocks.installer, /run: node Obsidian\/orbit\/test\/e2e\/installer-app\.mjs "\$RUNNER_TEMP\/orbit"/);
  assert.match(packaged.jobBlocks.installer, /ORBIT_PACKAGE_ONLY: '1'/);
  assert.doesNotMatch(packaged.jobBlocks.app, /ORBIT_PACKAGE_ONLY/);
  assert.match(packaged.jobBlocks.installer, /if: inputs\.installer_os != '\[\]'/);
  assert.match(packaged.jobBlocks.installer, /timeout-minutes: \$\{\{ fromJSON\(inputs\.installer_job_timeout\) \}\}/);
  assert.match(packaged.jobBlocks.installer, /timeout-minutes: \$\{\{ fromJSON\(inputs\.installer_step_timeout\) \}\}/);
  assert.match(packaged.jobBlocks.app, /- name: Run packaged app checks\n        timeout-minutes: \$\{\{ fromJSON\(inputs\.app_step_timeout\) \}\}/);
  assert.match(packaged.jobBlocks.app, /timeout-minutes: \$\{\{ fromJSON\(inputs\.app_job_timeout\) \}\}/);
  assert.doesNotMatch(packaged.jobBlocks.app, /installer-app\.mjs/);
  assert.match(appWorkflow, /^on:\n  workflow_call:\n    inputs:\n      artifact_name:\n        required: true\n        type: string\n      app_jobs:\n        required: true\n        type: string\n      rest_jobs:\n        required: true\n        type: string\n      budget_minutes:\n        required: true\n        type: string\n      installer_os:\n        required: true\n        type: string\n/m);
  assert.match(appWorkflow, /include: \$\{\{ fromJSON\(inputs\.app_jobs\) \}\}/);
  assert.match(appWorkflow, /SHARD: \$\{\{ matrix\.index \}\}\/\$\{\{ matrix\.of \}\}/);
  assert.match(appWorkflow, /name: orbit-app-\$\{\{ runner\.os \}\}-\$\{\{ matrix\.index \}\}-\$\{\{ github\.run_attempt \}\}/);
  assert.match(appWorkflow, /actions\/download-artifact@[a-f0-9]{40}[^\n]*\n        with:\n          name: \$\{\{ inputs\.artifact_name \}\}/);
  assert.doesNotMatch(appWorkflow, /concurrency:|cancel-in-progress:\s*true/);
  const budget = packaged.jobBlocks.budget;
  assert.match(budget, /needs: \[installer, app\]/);
  assert.match(budget, /if: \$\{\{ !cancelled\(\) && inputs\.rest_jobs != '\[\]' \}\}/);
  assert.match(budget, /runs-on: ubuntu-latest/);
  assert.match(budget, /timeout-minutes: 2/);
  assert.match(budget, /outputs:\n      rest_jobs: \$\{\{ steps\.gate\.outputs\.rest_jobs \}\}/);
  assert.match(budget, /actions\/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1[^\n]*\n        with:\n          fetch-depth: 0\n          persist-credentials: false/);
  assert.match(budget, /actions\/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce[^\n]*\n        with:\n          node-version: '26'\n          package-manager-cache: false/);
  assert.doesNotMatch(budget, /npm ci/);
  assert.match(budget, /- id: gate\n/);
  assert.match(budget, /run: node scripts\/package-budget\.mjs/);
  assert.match(budget, /REST_JOBS: \$\{\{ inputs\.rest_jobs \}\}/);
  assert.match(budget, /BUDGET_MINUTES: \$\{\{ inputs\.budget_minutes \}\}/);
  assert.match(budget, /GITHUB_TOKEN: \$\{\{ secrets\.GITHUB_TOKEN \}\}/);
  const appRest = packaged.jobBlocks.app_rest;
  assert.match(appRest, /needs: \[budget\]/);
  assert.match(appRest, /if: >-\n\s+\$\{\{ !cancelled\(\) && needs\.budget\.result == 'success'\n\s+&& needs\.budget\.outputs\.rest_jobs != '\[\]' && needs\.budget\.outputs\.rest_jobs != '' \}\}/);
  assert.match(appRest, /name: Obsidian on \$\{\{ matrix\.os \}\} \(shard \$\{\{ matrix\.index \}\}\/\$\{\{ matrix\.of \}\}\)/);
  assert.match(appRest, /fail-fast: false/);
  assert.match(appRest, /include: \$\{\{ fromJSON\(needs\.budget\.outputs\.rest_jobs\) \}\}/);
  assert.match(appRest, /runs-on: \$\{\{ matrix\.os \}\}/);
  assert.match(appRest, /timeout-minutes: \$\{\{ fromJSON\(inputs\.app_job_timeout\) \}\}/);
  assert.match(appRest, /- name: Run packaged app checks\n        timeout-minutes: \$\{\{ fromJSON\(inputs\.app_step_timeout\) \}\}/);
  assert.match(appRest, /node Obsidian\/orbit\/test\/e2e\/windows-app\.mjs/);
  assert.match(appRest, /ORBIT_E2E_VISIBLE: '1'/);
  assert.doesNotMatch(appRest, /ORBIT_PACKAGE_ONLY/);
  assert.match(appRest, /actions\/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333[^\n]*\n        with:\n          name: \$\{\{ inputs\.artifact_name \}\}/);
  assert.match(appRest, /actions\/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9/);
  assert.match(packageWorkflow, /outputs:\n      artifact_name: \$\{\{ steps\.stage\.outputs\.artifact_name \}\}\n      app_jobs:/);
  assert.match(packageWorkflow, /rest_jobs: \$\{\{ steps\.stage\.outputs\.rest_jobs \}\}/);
  assert.match(packageWorkflow, /budget_minutes: \$\{\{ steps\.stage\.outputs\.budget_minutes \}\}/);
  assert.match(packageWorkflow, /node Obsidian\/orbit\/scripts\/apps\.ts --workflow "\$GITHUB_REF_NAME" >> "\$GITHUB_OUTPUT"/);
  assert.match(packageWorkflow, /uses: \.\/\.github\/workflows\/windows-app\.yml\n    with:\n      artifact_name: \$\{\{ needs\.package\.outputs\.artifact_name \}\}\n      app_jobs: \$\{\{ needs\.package\.outputs\.app_jobs \}\}/);
  assert.match(packageWorkflow, /rest_jobs: \$\{\{ needs\.package\.outputs\.rest_jobs \}\}/);
  assert.match(packageWorkflow, /budget_minutes: \$\{\{ needs\.package\.outputs\.budget_minutes \}\}/);
  assert.doesNotMatch(appWorkflow, /^  (?:workflow_dispatch|push|schedule|pull_request):/m);
  assert.doesNotMatch(workflow, /^\s*actions:\s*read\b/m);
  assert.doesNotMatch(dailyWorkflow, /^\s*actions:\s*read\b/m);
  const pkg = auditWorkflow("next-package.yml", packageWorkflow, 1, 1, 6, 0, ["actions: read", "contents: read"]);
  assert.deepEqual(Object.keys(pkg.jobBlocks), ["package", "app"]);
  assert.match(packageWorkflow, /push:\n\s+branches:\s*\[ci\/package, ci\/package-try, ci\/package-all\]/);
  assert.doesNotMatch(packageWorkflow, /workflow_dispatch:|schedule:|pull_request:/);
  assert.match(packageWorkflow, /cancel-in-progress:\s*false/);
  assert.match(packageWorkflow, /group: next-package-\$\{\{ github\.ref_name \}\}-\$\{\{ github\.sha \}\}-\$\{\{ github\.run_attempt \}\}/);
  assert.match(pkg.jobBlocks.app, /needs: \[package\]\n    uses: \.\/\.github\/workflows\/windows-app\.yml/);
  assert.match(pkg.jobBlocks.package, /!github\.event\.deleted && !github\.event\.forced/);
  assert.match(packageWorkflow, /npm ci --ignore-scripts --no-audit --no-fund/);
  assert.match(packageWorkflow, /npm run build/);
  assert.match(packageWorkflow, /npm run check:budgets/);
  assert.match(packageWorkflow, /node scripts\/stage-next-package\.mjs --out "\$STAGE_DIR"/);
  assert.ok(pkg.actions.some(ref => /^actions\/upload-artifact@[a-f0-9]{40}$/.test(ref)));
  assert.match(packageWorkflow, /retention-days:\s*7/);
  assert.match(packageWorkflow, /if-no-files-found:\s*error/);
  assert.doesNotMatch(packageWorkflow, /gh release|git tag|git push|\bmain\b|orbit-collab|orbit-personal/);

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
  const windowsIf = readYamlField(jobBlocks.windows, "if", 4);
  const crossPlatformIf = readYamlField(jobBlocks["cross-platform"], "if", 4);
  const verifyNameExpr = readYamlField(jobBlocks.verify, "name", 4);
  assert.notEqual(verifyNameExpr, "Verify", "unevaluated skipped verify name must not collide with Verify");
  assert.doesNotMatch(verifyNameExpr, /\n/, "verify job name expression must stay single-line");
  const verifyIf = readYamlField(jobBlocks.verify, "if", 4);
  const crossPlatformRequestedExpr = readYamlField(jobBlocks.verify, "CROSS_PLATFORM_REQUESTED", 10);

  const allGroupsJson = JSON.stringify(PACKAGE_TEST_GROUPS);
  const changedGroupsJson = JSON.stringify(["modules", "ui-1", "ui-2", "ui-3"]);
  const verifyScript = readYamlField(jobBlocks.verify, "run", 8);
  const shBin = process.platform === "win32"
    ? ["C:\\Program Files\\Git\\bin\\sh.exe", "C:\\Program Files\\Git\\usr\\bin\\sh.exe", "sh"].find(candidate => candidate === "sh" || existsSync(candidate))
    : "sh";
  const checkGate = (FAST_RESULT, TEST_MODE, TEST_GROUPS, TESTS_RESULT, WINDOWS_CHECKS, WINDOWS_RESULT, CROSS_PLATFORM_REQUESTED, CROSS_PLATFORM_RESULT) => {
    const res = spawnSync(shBin, ["-c", verifyScript], {
      env: {
        PATH: process.env.PATH,
        FAST_RESULT,
        TEST_MODE,
        TEST_GROUPS,
        TESTS_RESULT,
        WINDOWS_CHECKS,
        WINDOWS_RESULT,
        CROSS_PLATFORM_REQUESTED,
        CROSS_PLATFORM_RESULT
      },
      encoding: "utf8"
    });
    assert.equal(res.error, undefined, `failed to run ${shBin}: ${res.error?.message}`);
    return res.status;
  };
  const simulateWorkflow = ({
    eventName = "pull_request",
    ref = undefined,
    runId = "9001",
    draft = false,
    deleted = false,
    forced = false,
    action,
    label = undefined,
    labels = [],
    testGroups = "[]",
    testMode = "inline",
    windowsChecks = "false",
    fastResult = "success",
    testsResult = "success",
    windowsResult = "success",
    crossPlatformResult = "success",
    cancelled = false
  }) => {
    const github = {
      event_name: eventName,
      ref: ref ?? (eventName === "push" ? "refs/heads/ci/next" : "refs/pull/42/merge"),
      run_id: runId,
      event: {
        deleted,
        forced,
        action,
        label: label ? { name: label } : undefined,
        pull_request: eventName === "push" ? undefined : { number: 42, draft, labels: labels.map(name => ({ name })) }
      }
    };
    const group = evalTemplate(concurrencyGroupExpr, { github, cancelled });
    const fastRuns = evalJobIf(fastIf, { github, needs: {}, cancelled });
    const fast = fastRuns
      ? {
        result: fastResult,
        outputs: {
          test_groups: fastResult === "success" ? testGroups : "",
          test_mode: fastResult === "success" ? testMode : "",
          windows_checks: fastResult === "success" ? windowsChecks : ""
        }
      }
      : { result: "skipped", outputs: { test_groups: "", test_mode: "", windows_checks: "" } };
    const packageTestsRuns = evalJobIf(packageTestsIf, { github, needs: { fast }, cancelled });
    const packageTests = packageTestsRuns ? { result: testsResult } : { result: "skipped" };
    const windowsRuns = evalJobIf(windowsIf, { github, needs: { fast }, cancelled });
    const windows = windowsRuns ? { result: windowsResult } : { result: "skipped" };
    const crossPlatformRuns = evalJobIf(crossPlatformIf, { github, needs: { fast }, cancelled });
    const crossPlatform = crossPlatformRuns ? { result: crossPlatformResult } : { result: "skipped" };
    const needs = { fast, "package-tests": packageTests, windows, "cross-platform": crossPlatform };
    const verifyName = evalTemplate(verifyNameExpr, { github, needs, cancelled });
    const verifyRuns = evalJobIf(verifyIf, { github, needs, cancelled });
    const crossPlatformRequested = verifyRuns ? evalTemplate(crossPlatformRequestedExpr, { github, needs, cancelled }) : "false";
    const answer = !verifyRuns
      ? "skipped"
      : checkGate(
          fast.result,
          fast.outputs.test_mode,
          fast.outputs.test_groups,
          packageTests.result,
          fast.outputs.windows_checks,
          windows.result,
          crossPlatformRequested,
          crossPlatform.result
        ) === 0 ? "pass" : "fail";
    return { group, fastRuns, packageTestsRuns, windowsRuns, crossPlatformRuns, verifyName, verifyRuns, answer };
  };

  const skipped = {
    group: "verify-noop-9001",
    fastRuns: false,
    packageTestsRuns: false,
    windowsRuns: false,
    crossPlatformRuns: false,
    verifyName: "Verify (no-op)",
    verifyRuns: false,
    answer: "skipped"
  };
  const normal = {
    group: "verify-refs/pull/42/merge",
    fastRuns: true,
    packageTestsRuns: false,
    windowsRuns: false,
    crossPlatformRuns: false,
    verifyName: "Verify",
    verifyRuns: true,
    answer: "pass"
  };
  const pushed = {
    ...normal,
    group: "verify-refs/heads/ci/next"
  };
  const wide = {
    ...normal,
    windowsRuns: true,
    crossPlatformRuns: true
  };
  const windowsOnly = {
    ...normal,
    windowsRuns: true
  };
  const full = { testGroups: allGroupsJson, testMode: "full" };
  const affected = { testGroups: changedGroupsJson, testMode: "changed" };
  const readyAndCross = ["state: ready", "ci: cross-platform"];
  const crossRequest = { action: "labeled", label: "ci: cross-platform", labels: readyAndCross };

  for (const event of [
    { action: "opened", draft: true, labels: readyAndCross },
    { action: "reopened", draft: true, labels: readyAndCross },
    { action: "synchronize", draft: true, labels: readyAndCross },
    { action: "ready_for_review", draft: true, labels: readyAndCross },
    { ...crossRequest, draft: true },
    { ...crossRequest, labels: ["ci: cross-platform"] },
    { ...crossRequest, labels: ["state: review", "ci: cross-platform"] },
    ...["zone: repo", "kind: fix", "risk: low", "size: M", "state: ready", "state: review"].map(name => ({
      action: "labeled", label: name, labels: [...readyAndCross, name]
    })),
    { action: "edited", changes: { body: { from: "old" } }, labels: readyAndCross },
    { action: "edited", changes: { title: { from: "old" } }, labels: readyAndCross },
    { action: "edited", changes: { base: { ref: { from: "main" } } }, labels: readyAndCross },
    { eventName: "push", deleted: true },
    { eventName: "push", forced: true }
  ]) {
    assert.deepEqual(simulateWorkflow(event), skipped, JSON.stringify(event));
  }

  for (const action of ["opened", "reopened", "synchronize", "ready_for_review"]) {
    assert.deepEqual(simulateWorkflow({ action }), normal, action);
    assert.deepEqual(simulateWorkflow({ action, ...affected }), { ...normal, packageTestsRuns: true }, action);
    assert.deepEqual(simulateWorkflow({ action, ...full }), { ...normal, packageTestsRuns: true }, action);
  }
  assert.deepEqual(simulateWorkflow({ action: "opened", windowsChecks: "true" }), windowsOnly);
  assert.deepEqual(simulateWorkflow({ action: "opened", windowsChecks: "true", labels: readyAndCross }), wide);
  assert.deepEqual(simulateWorkflow({ action: "opened", labels: readyAndCross }), wide);
  assert.deepEqual(simulateWorkflow({ action: "opened", labels: ["ci: cross-platform"] }), wide);
  assert.deepEqual(simulateWorkflow({ action: "synchronize", labels: ["ci: cross-platform"] }), wide);
  assert.deepEqual(simulateWorkflow(crossRequest), wide);
  assert.deepEqual(simulateWorkflow({ ...crossRequest, ...full }), { ...wide, packageTestsRuns: true });
  assert.deepEqual(simulateWorkflow({ ...crossRequest, ...affected, windowsChecks: "true" }), { ...wide, packageTestsRuns: true });

  assert.deepEqual(simulateWorkflow({ action: "opened", fastResult: "failure" }), { ...normal, answer: "fail" });
  assert.equal(simulateWorkflow({ action: "opened", ...full, testsResult: "failure" }).answer, "fail");
  assert.equal(simulateWorkflow({ action: "opened", ...affected, testsResult: "cancelled" }).answer, "fail");
  assert.equal(simulateWorkflow({ action: "opened", windowsChecks: "true", windowsResult: "failure" }).answer, "fail");
  assert.equal(simulateWorkflow({ action: "opened", windowsChecks: "true", windowsResult: "skipped" }).answer, "fail");
  assert.equal(simulateWorkflow({ ...crossRequest, crossPlatformResult: "failure" }).answer, "fail");
  assert.equal(simulateWorkflow({ ...crossRequest, windowsResult: "skipped" }).answer, "fail");
  assert.equal(simulateWorkflow({ action: "opened", cancelled: true }).verifyRuns, false);

  assert.deepEqual(simulateWorkflow({ eventName: "push" }), pushed);
  for (const mode of [full, affected]) {
    assert.deepEqual(simulateWorkflow({ eventName: "push", ...mode }), { ...pushed, packageTestsRuns: true });
  }
  assert.deepEqual(simulateWorkflow({ eventName: "push", fastResult: "failure" }), { ...pushed, answer: "fail" });
  assert.equal(simulateWorkflow({ eventName: "push", windowsChecks: "true", labels: readyAndCross }).windowsRuns, false);
  assert.equal(simulateWorkflow({ eventName: "push", windowsChecks: "true", labels: readyAndCross }).crossPlatformRuns, false);

  const opened = simulateWorkflow({ action: "opened", runId: "9001" });
  const synced = simulateWorkflow({ action: "synchronize", runId: "9002" });
  assert.equal(opened.group, "verify-refs/pull/42/merge");
  assert.equal(synced.group, opened.group);
  assert.equal(simulateWorkflow({ action: "opened", ref: "refs/pull/43/merge" }).group, "verify-refs/pull/43/merge");
  assert.equal(simulateWorkflow({ action: "labeled", label: "kind: fix", labels: ["kind: fix"], runId: "9002" }).group, "verify-noop-9002");
  assert.equal(simulateWorkflow({ action: "opened", draft: true, runId: "9003" }).group, "verify-noop-9003");
  assert.equal(simulateWorkflow({ ...crossRequest, runId: "9004" }).group, opened.group);
  assert.equal(checkGate("success", "inline", "[]", "skipped", "false", "skipped", "false", "skipped"), 0);
  assert.equal(checkGate("success", "full", allGroupsJson, "success", "false", "skipped", "false", "skipped"), 0);
  assert.equal(checkGate("success", "changed", changedGroupsJson, "success", "false", "skipped", "false", "skipped"), 0);
  assert.equal(checkGate("success", "inline", "[]", "skipped", "true", "success", "false", "skipped"), 0);
  assert.equal(checkGate("success", "full", allGroupsJson, "success", "true", "success", "false", "skipped"), 0);
  assert.equal(checkGate("success", "changed", changedGroupsJson, "success", "true", "success", "false", "skipped"), 0);
  assert.equal(checkGate("success", "inline", "[]", "skipped", "false", "success", "true", "success"), 0);
  assert.equal(checkGate("success", "full", allGroupsJson, "success", "false", "success", "true", "success"), 0);
  assert.equal(checkGate("success", "changed", changedGroupsJson, "success", "false", "success", "true", "success"), 0);
  assert.equal(checkGate("success", "inline", "[]", "skipped", "true", "success", "true", "success"), 0);
  assert.equal(checkGate("success", "full", allGroupsJson, "success", "true", "success", "true", "success"), 0);
  for (const [fast, mode, groups, tests, winChk, winRes, cpReq, cpRes] of [
    ["failure", "inline", "[]", "skipped", "false", "skipped", "false", "skipped"],
    ["failure", "full", allGroupsJson, "skipped", "true", "skipped", "true", "skipped"],
    ["cancelled", "inline", "[]", "skipped", "false", "skipped", "false", "skipped"],
    ["skipped", "inline", "[]", "skipped", "false", "skipped", "false", "skipped"],
    ["success", "full", allGroupsJson, "failure", "false", "skipped", "false", "skipped"],
    ["success", "full", allGroupsJson, "cancelled", "false", "skipped", "false", "skipped"],
    ["success", "full", allGroupsJson, "skipped", "false", "skipped", "false", "skipped"],
    ["success", "full", "[]", "success", "false", "skipped", "false", "skipped"],
    ["success", "full", "", "success", "false", "skipped", "false", "skipped"],
    ["success", "changed", changedGroupsJson, "failure", "false", "skipped", "false", "skipped"],
    ["success", "changed", changedGroupsJson, "cancelled", "false", "skipped", "false", "skipped"],
    ["success", "changed", changedGroupsJson, "skipped", "false", "skipped", "false", "skipped"],
    ["success", "changed", "[]", "success", "false", "skipped", "false", "skipped"],
    ["success", "changed", "", "success", "false", "skipped", "false", "skipped"],
    ["success", "inline", "[]", "failure", "false", "skipped", "false", "skipped"],
    ["success", "inline", "[]", "cancelled", "false", "skipped", "false", "skipped"],
    ["success", "inline", "[]", "success", "false", "skipped", "false", "skipped"],
    ["success", "inline", changedGroupsJson, "skipped", "false", "skipped", "false", "skipped"],
    ["success", "", "[]", "skipped", "false", "skipped", "false", "skipped"],
    ["success", "bogus", "[]", "skipped", "false", "skipped", "false", "skipped"],
    ["success", "inline", "[]", "skipped", "", "skipped", "false", "skipped"],
    ["success", "inline", "[]", "skipped", "true", "failure", "false", "skipped"],
    ["success", "inline", "[]", "skipped", "true", "cancelled", "false", "skipped"],
    ["success", "inline", "[]", "skipped", "true", "skipped", "false", "skipped"],
    ["success", "inline", "[]", "skipped", "false", "failure", "false", "skipped"],
    ["success", "inline", "[]", "skipped", "false", "success", "false", "skipped"],
    ["success", "inline", "[]", "skipped", "false", "skipped", "true", "success"],
    ["success", "inline", "[]", "skipped", "false", "failure", "true", "success"],
    ["success", "inline", "[]", "skipped", "false", "success", "true", "failure"],
    ["success", "inline", "[]", "skipped", "false", "success", "true", "cancelled"],
    ["success", "inline", "[]", "skipped", "false", "success", "true", "skipped"],
    ["success", "full", allGroupsJson, "success", "true", "success", "true", "failure"],
    ["success", "full", allGroupsJson, "success", "true", "success", "true", "cancelled"],
    ["success", "full", allGroupsJson, "success", "true", "success", "true", "skipped"],
    ["success", "inline", "[]", "skipped", "false", "skipped", "false", "failure"],
    ["success", "inline", "[]", "skipped", "false", "skipped", "false", "cancelled"],
    ["success", "inline", "[]", "skipped", "false", "skipped", "false", "success"],
    ["success", "inline", "[]", "skipped", "false", "skipped", "", "skipped"]
  ]) {
    assert.notEqual(
      checkGate(fast, mode, groups, tests, winChk, winRes, cpReq, cpRes),
      0,
      `expected Verify gate to fail for ${fast}/${mode}/${groups}/${tests}/${winChk}/${winRes}/${cpReq}/${cpRes}`
    );
  }
});
