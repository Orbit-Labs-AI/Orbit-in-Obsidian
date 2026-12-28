import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { checkLicenses, plan } from "./ci-plan.mjs";
import { packageTestArgs, reproduce } from "./ci.mjs";

const old = [
  "kit/tools/test/run-suites.mjs", "kit/tools/test/startup-budget.test.mjs",
  "kit/tools/test/rule-docs-pairs.test.mjs", "kit/alpha/test/input.test.cjs",
  "kit/beta/test/display.test.mjs", "scripts/ci.test.mjs"
];

test("a documentation change need not rebuild; an implementation change exercises its owning package and budgets", () => {
  const docs = plan(old, ["README.md", "README.zh-CN.md"]);
  assert.deepEqual(docs.tests, [old[2]]);
  assert.equal(docs.oldBuild, null);
  const code = plan(old, ["kit/alpha/src/input.js", "kit/beta/main.js"]);
  assert.deepEqual(code.tests, [old[3], old[2], old[1]]);
  assert.equal(code.oldBuild, "kit/tools/build.mjs");
  assert.equal(code.scripts, false);
  assert.throws(() => plan(old, ["kit/gamma/src/input.js"]), /No checks/);
  assert.throws(() => plan(old, ["shared/hooks.js"]), /No checks/);
  const indirect = plan(old, ["shared/hooks.js"], file => file === old[3] ? "../shared/hooks.js" : "");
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
  const mixed = [...old, "package.json", "kit/unified/tsconfig.json", "kit/unified/test/features.test.ts"];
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

test("unlocked, unlicensed and unapproved dependencies need explicit review, including transitive ones", () => {
  const manifests = [["package.json", { license: "MIT", devDependencies: { tool: "1" } }]];
  const packages = { "node_modules/tool": { license: "Apache-2.0" } };
  checkLicenses(manifests, { packages });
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

test("workflows pin every external action to an immutable GitHub-owned commit", () => {
  const workflow = readFileSync(new URL("../.github/workflows/verify.yml", import.meta.url), "utf8");
  const actions = workflow.matchAll(/^\s*-\s*uses:\s*(\S+)/gm);
  const refs = [...actions].map(match => match[1]);
  assert.ok(refs.length > 0);
  for (const ref of refs) assert.match(ref, /^actions\/[a-z-]+@[a-f0-9]{40}$/);
  assert.doesNotMatch(workflow, /pull_request_target|contents:\s*write/);
  assert.match(workflow, /persist-credentials: false/);
});
