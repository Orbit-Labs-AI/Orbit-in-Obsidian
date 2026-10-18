import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const manifest = JSON.parse(read("manifest.json"));
const pkg = JSON.parse(read("package.json"));

test("manifest.json and package.json carry the same version", () => {
  assert.equal(manifest.version, pkg.version);
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
});

test("the version stays below 1.0.0 until the maintainer approves a milestone", () => {
  assert.equal(manifest.version.split(".")[0], "0", "1.0.0 and later need yhyfhgs's explicit approval");
});

test("both changelogs describe the current version or an unreleased change", () => {
  for (const file of ["CHANGELOG.md", "CHANGELOG.zh-CN.md"]) {
    const text = read(file);
    assert.ok(text.includes(`## ${manifest.version} — `) || text.includes("## Unreleased"), file);
  }
});

test("the plugin ID is stable", () => {
  assert.equal(manifest.id, "orbit-split-explorer");
});
