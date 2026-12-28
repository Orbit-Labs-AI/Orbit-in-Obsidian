import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { checkLicenses, plan } from "./ci-plan.mjs";
import { packageTestArgs, reproduce, verify } from "./ci.mjs";

const old = [
  "kit/tools/test/run-suites.mjs", "kit/tools/test/startup-budget.test.mjs",
  "kit/tools/test/rule-docs-pairs.test.mjs", "kit/alpha/test/input.test.cjs",
  "kit/beta/test/display.test.mjs", "scripts/ci.test.mjs"
];

test("a documentation change need not rebuild; an implementation change exercises its owning package and budgets", () => {
  const docs = plan(old, ["README.md", "README.zh-CN.md"]);
  assert.deepEqual(docs.tests, [old[2]]);
  assert.equal(docs.oldBuild, null);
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
  assert.equal(source.oldBuild, null);
  const tooling = plan([...old, "package.json"], [".github/workflows/verify.yml"]);
  assert.ok(tooling.scripts && tooling.docs && tooling.oldBuild);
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
  assert.ok(unified.scripts && unified.docs);
  assert.equal(unified.fullTests, false);
  assert.deepEqual(packageTestArgs(unified, "base123"), ["run", "test:changed", "--", "--base", "base123"]);
  assert.equal(unified.oldBuild, null);
  assert.deepEqual(unified.tests, []);
  const legacy = plan(mixed, ["kit/alpha/src/input.js"]);
  assert.equal(legacy.oldBuild, "kit/tools/build.mjs");
  assert.ok(legacy.scripts && legacy.docs);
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
    assert.equal(job.fullTests, true, file);
    assert.deepEqual(packageTestArgs(job, "base123"), ["test"], file);
  }
  for (const file of ["Obsidian/orbit/src/main.ts", "Obsidian/orbit/test/main.test.ts"]) {
    const job = plan(repo, [file]);
    assert.equal(job.scripts, true, file);
    assert.equal(job.fullTests, false, file);
    assert.deepEqual(packageTestArgs(job, "base123"), ["run", "test:changed", "--", "--base", "base123"], file);
  }
  const docsOnly = plan(repo, ["README.md", "README.zh-CN.md"]);
  assert.equal(docsOnly.scripts, false);
  assert.equal(docsOnly.fullTests, false);
  assert.equal(docsOnly.docs, true);
  const withoutRoot = plan(old, ["scripts/ci.mjs"]);
  assert.equal(withoutRoot.scripts, false);
  assert.equal(withoutRoot.fullTests, false);
});

test("verify executes title, range, license, syntax, build, docs, type, boundary, budget and test checks in order", () => {
  const repoFiles = [
    ...old,
    "kit/alpha/src/input.js",
    "scripts/ci.mjs",
    "package.json",
    "package-lock.json",
    "Obsidian/orbit/tsconfig.json",
    "Obsidian/orbit/src/main.ts",
    "Obsidian/orbit/test/main.test.ts"
  ];
  const manifestText = JSON.stringify({ name: "@orbit-labs-ai/orbit-in-obsidian", license: "MIT" });
  const lockText = JSON.stringify({ packages: { "": { license: "MIT" } } });

  function runRecorded(changed, env = { GITHUB_ACTIONS: "true", PR_TITLE: "fix(core): keep check order" }) {
    const steps = [];
    verify("origin/next", {
      env,
      execPath: "node",
      log: () => {},
      git: (...args) => {
        if (args[0] === "merge-base") return "base123\n";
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
    return steps;
  }

  assert.deepEqual(runRecorded(["kit/alpha/src/input.js"]), [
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
    "npm:run typecheck",
    "npm:run check:boundaries",
    "reproduce:begin",
    "npm:run build -- --out TMP",
    "reproduce:end",
    "npm:run check:budgets",
    "npm:run test:changed -- --base base123",
    "run:node --test --test-timeout=60000 --test-concurrency=2 kit/alpha/test/input.test.cjs kit/tools/test/startup-budget.test.mjs"
  ]);

  assert.deepEqual(runRecorded(["scripts/ci.mjs"], { PR_TITLE: "ci(repo): run full suite" }), [
    "checkTitle:ci(repo): run full suite",
    "checkRange:base123..HEAD",
    "checkLicenses:package.json",
    "run:node --check scripts/ci.mjs",
    "run:node kit/tools/build.mjs --check",
    "reproduce:begin",
    "run:node kit/tools/build.mjs --out TMP",
    "reproduce:end",
    "npm:run check:docs",
    "npm:run typecheck",
    "npm:run check:boundaries",
    "reproduce:begin",
    "npm:run build -- --out TMP",
    "reproduce:end",
    "npm:run check:budgets",
    "npm:test",
    "run:node --test --test-timeout=60000 --test-concurrency=2 kit/tools/test/startup-budget.test.mjs scripts/ci.test.mjs"
  ]);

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

test("CLI failures print a clean message without a stack trace", () => {
  const result = spawnSync(process.execPath, [new URL("./ci.mjs", import.meta.url).pathname, "HEAD"], {
    env: { ...process.env, PR_TITLE: "bad title" },
    encoding: "utf8"
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /type\(scope\)/);
  assert.doesNotMatch(result.stderr, /^\s+at\s+/m);
});

test("unlocked, unlicensed and unapproved dependencies need explicit review, including transitive ones", () => {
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

test("workflows enforce read-only permissions, pinned actions, safe run steps, timeouts, cancellation and Linux-only default", () => {
  const workflow = readFileSync(new URL("../.github/workflows/verify.yml", import.meta.url), "utf8");
  const actions = workflow.matchAll(/^\s*-\s*uses:\s*(\S+)/gm);
  const refs = [...actions].map(match => match[1]);
  assert.ok(refs.length > 0);
  for (const ref of refs) assert.match(ref, /^actions\/[a-z-]+@[a-f0-9]{40}$/);
  assert.doesNotMatch(workflow, /pull_request_target/);
  assert.match(workflow, /persist-credentials: false/);

  const permissionBlocks = [...workflow.matchAll(/^[ \t]*permissions:/gm)];
  assert.equal(permissionBlocks.length, 1);
  const topPermissions = workflow.match(/^permissions:\n((?:  [^\n]+\n)*)/m);
  assert.ok(topPermissions);
  assert.deepEqual(topPermissions[1].trim().split("\n").map(line => line.trim()), ["contents: read"]);
  assert.doesNotMatch(workflow, /:\s*write\b/);

  const lines = workflow.split(/\r?\n/);
  let runSteps = 0;
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(/^(\s*)run:\s*(.*)$/);
    if (!match) continue;
    runSteps++;
    const indent = match[1].length;
    const body = [match[2]];
    if (!match[2] || /^[|>][-+]?$/.test(match[2].trim())) {
      while (i + 1 < lines.length && (lines[i + 1].trim() === "" || lines[i + 1].search(/\S/) > indent)) {
        body.push(lines[++i]);
      }
    }
    assert.doesNotMatch(body.join("\n"), /\$\{\{/);
  }
  assert.ok(runSteps > 0);

  const timeouts = [...workflow.matchAll(/^\s*timeout-minutes:\s*(.+)$/gm)].map(match => match[1].trim());
  assert.deepEqual(timeouts, ["6"]);

  const cancellations = [...workflow.matchAll(/^\s*cancel-in-progress:\s*(.+)$/gm)].map(match => match[1].trim());
  assert.deepEqual(cancellations, ["true"]);

  const osBlock = workflow.match(/^(\s*)os:\s*(?:>-\n([\s\S]*?))(?=^\1\S|^ {0,6}\S|\Z)/m);
  assert.ok(osBlock);
  const osExpr = osBlock[2].replace(/\s+/g, " ").trim();
  assert.equal(
    osExpr,
    "$" + '{{ fromJSON(github.event.action == \'labeled\' && \'["windows-latest","macos-latest"]\' || contains(github.event.pull_request.labels.*.name, \'ci: cross-platform\') && \'["ubuntu-latest","windows-latest","macos-latest"]\' || \'["ubuntu-latest"]\') }}'
  );
  const withoutOsBlock = workflow.replace(osBlock[0], "");
  assert.doesNotMatch(withoutOsBlock, /windows-latest|macos-latest/);
  assert.match(workflow, /github\.event\.action != 'labeled' \|\| github\.event\.label\.name == 'ci: cross-platform'/);
});
