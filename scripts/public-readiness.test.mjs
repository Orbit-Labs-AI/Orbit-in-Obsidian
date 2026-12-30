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
  for (const path of [".github/rulesets", "Obsidian/orbit/skills", "Obsidian/orbit/THIRD_PARTY_NOTICES.txt"]) {
    cpSync(resolve(import.meta.dirname, "..", path), join(root, path), { recursive: true });
  }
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

test("the committed provenance ledger validates through the public readiness check on the real repository", () => {
  const repoRoot = resolve(import.meta.dirname, "..");
  const manifest = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
  assert.match(manifest.scripts["check:public"], /--ledger docs\/provenance\.md\b/);
  const result = spawnSync(process.execPath, ["scripts/public-readiness.mjs", "--check-public", "--ledger", "docs/provenance.md", "--json"], {
    cwd: repoRoot, encoding: "utf8", timeout: 30000,
  });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.deepEqual(JSON.parse(result.stdout), { ok: true, errors: [] });
});

test("public readiness fails when an adapted-file row loses consent or is omitted", t => {
  const repoRoot = resolve(import.meta.dirname, "..");
  const ledger = readFileSync(join(repoRoot, "docs/provenance.md"), "utf8");
  const targets = {
    "Obsidian/orbit/src/modules/alphaino/kept-passage.ts": "export const kept = true;\n",
    "Obsidian/orbit/src/shared/rewrite.ts": "export const risk = true;\n",
  };
  const clean = repository(t, { ...targets, "docs/provenance.md": ledger }).run("--check-public", "--json");
  assert.equal(clean.status, 0, clean.stderr + clean.stdout);

  const unconsented = repository(t, {
    ...targets,
    "docs/provenance.md": ledger.replace("Yes (`PR #23 #issuecomment-8173720791`, 2026-12-29)", "pending"),
  }).run("--check-public", "--json");
  assert.equal(unconsented.status, 1, unconsented.stderr + unconsented.stdout);
  assert.match(JSON.parse(unconsented.stdout).errors.join("\n"), /MIT Consent Recorded/);

  const omitted = repository(t, {
    ...targets,
    "docs/provenance.md": ledger.split("\n").filter(line => !line.startsWith("| `Obsidian/orbit/src/shared/rewrite.ts`")).join("\n"),
  }).run("--check-public", "--json");
  assert.equal(omitted.status, 1, omitted.stderr + omitted.stdout);
  assert.match(JSON.parse(omitted.stdout).errors.join("\n"), /missing adapted file "Obsidian\/orbit\/src\/shared\/rewrite\.ts"/);
});

test("a forbidden token outside the committed ledger still blocks publication", t => {
  const beaverPkg = FORBIDDEN_TOKENS.find(rule => rule.id === "beaver-pkg").label;
  const beaverCss = FORBIDDEN_TOKENS.find(rule => rule.id === "beaver-css").label;
  const ledger = [
    `Mentions ${beaverPkg}* and ${beaverCss} intentionally.`,
    "",
    "## 7. Adapted-File Ledger",
    "| Target Path | Source Path | Source Commit | Provenance Class | Beaver Imports Stripped? | PR / Branch | MIT Consent Recorded? |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    "| *(none yet)* | — | — | — | — | — | — |",
  ].join("\n");
  const clean = repository(t, { "docs/provenance.md": ledger }).run("--check-public", "--json");
  assert.equal(clean.status, 0, clean.stderr + clean.stdout);
  const blocked = repository(t, {
    "docs/provenance.md": ledger,
    "docs/notes.md": `Use ${beaverPkg}core from now on.\n`,
  }).run("--check-public", "--json");
  assert.equal(blocked.status, 1, blocked.stderr + blocked.stdout);
  assert.match(JSON.parse(blocked.stdout).errors.join("\n"), new RegExp(`docs/notes\\.md:1: forbidden provenance reference "${beaverPkg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`));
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
