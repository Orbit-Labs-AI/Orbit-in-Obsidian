import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fixture } from "../Obsidian/orbit/test/build/fixture.ts";
import { FORBIDDEN_TOKENS } from "./provenance-guard.mjs";

function repository(t, files = {}) {
  const root = fixture(t, {
    "package.json": JSON.stringify({ name: "fixture", license: "MIT" }),
    "package-lock.json": JSON.stringify({ lockfileVersion: 3, packages: { "": { name: "fixture", license: "MIT" } } }),
    "Obsidian/orbit/manifest.json": JSON.stringify({ name: "Orbit in Obsidian", version: "1.0.0" }),
    "Obsidian/orbit/src/main.ts": "export default 1;",
    ...files,
  });
  for (const file of ["public-readiness.mjs", "provenance-guard.mjs", "rulesets.mjs"]) {
    cpSync(join(import.meta.dirname, file), join(root, "scripts", file));
  }
  cpSync(resolve(import.meta.dirname, "../.github/rulesets"), join(root, ".github/rulesets"), { recursive: true });
  symlinkSync(resolve(import.meta.dirname, "../Obsidian/orbit/scripts"), join(root, "Obsidian/orbit/scripts"), "junction");
  const run = (...args) => spawnSync(process.execPath, ["scripts/public-readiness.mjs", ...args],
    { cwd: root, encoding: "utf8", timeout: 15000 });
  return { root, run };
}

test("the public check validates a local ledger, both rulesets and the build without changing a ruleset", t => {
  const { root, run } = repository(t, {
    "ledger.md": [
      "## 7. Adapted-File Ledger",
      "| Target Path | Source Path | Source Commit | Provenance Class | Beaver Imports Stripped? | PR / Branch | MIT Consent Recorded? |",
      "| --- | --- | --- | --- | --- | --- | --- |",
      "| *(none yet)* | — | — | — | — | — | — |",
    ].join("\n"),
  });
  const rules = join(root, ".github/rulesets/next.json");
  const before = readFileSync(rules, "utf8");
  const result = run("--check-public", "--ledger", "ledger.md", "--json");
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, true);
  assert.deepEqual(report.errors, []);
  assert.equal(readFileSync(rules, "utf8"), before);
  writeFileSync(join(root, "ledger.md"), "Missing ledger section");
  const broken = run("--check-public", "--ledger", "ledger.md");
  assert.equal(broken.status, 1);
  assert.match(broken.stderr, /ledger/i);
});

test("a forbidden reference and a leaked Community address both block publication", t => {
  const { run } = repository(t, {
    "Obsidian/orbit/src/main.ts": 'console.log("https://pulse.fhxgs.cc/v1/days");',
    "Obsidian/orbit/src/unused.ts": `export default "${FORBIDDEN_TOKENS[0].label}example";`,
  });
  const result = run("--check-public", "--json");
  assert.equal(result.status, 1);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, false);
  assert.match(report.errors.join("\n"), /unused\.ts/);
  assert.match(report.errors.join("\n"), /Community main\.js/);
});

test("invalid JSON and a missing Verify check are gate failures, never an instruction to update GitHub", t => {
  const { root, run } = repository(t);
  const rules = join(root, ".github/rulesets/next.json");
  for (const content of [readFileSync(rules, "utf8").replace("Verify", "Other"), "{"]) {
    writeFileSync(rules, content);
    const result = run("--check-public", "--json");
    assert.equal(result.status, 1);
    assert.match(JSON.parse(result.stdout).errors.join("\n"), /rulesets/i);
  }
});

test("a missing mode, an apply request and a missing ledger argument are usage errors", t => {
  const { run } = repository(t);
  for (const args of [[], ["--check-public", "--apply"], ["--check-public", "--ledger"]]) {
    const result = run(...args);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /Usage:/);
  }
});
