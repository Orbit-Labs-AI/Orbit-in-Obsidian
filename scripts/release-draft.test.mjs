import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { releaseLine, verifyFiles, verifySource } from "./release-draft.mjs";

test("development tags name commits integrated on next, stable tags require a main merge", () => {
  const tag = "0.1.0-dev.24";
  assert.equal(releaseLine(tag), "next");
  assert.equal(releaseLine("0.1.1"), "main");
  for (const bad of ["next", "v0.1.0", "0.2.0", "0.1.0-dev.0", "0.1.0-rc.1"]) {
    assert.throws(() => releaseLine(bad));
  }
  const read = (command, ...args) => {
    if (command === "rev-list") return args.at(-1).endsWith("/next") ? "tip\nhead\nbase" : "other";
    return "head";
  };
  verifySource(tag, read);
  assert.throws(() => verifySource("0.1.1", read), /first-parent/);
  assert.throws(() => verifySource("0.1.1", () => "head"), /merge commit/);
  assert.throws(() => verifySource(tag, (_, ref) => ref === "HEAD" ? "head" : "new"), /differs/);
  verifySource("0.1.1", command => command === "show" ? "base topic" : "head");
});

test("only the matching unified plugin and installation files can leave the builder", t => {
  const dir = mkdtempSync(join(tmpdir(), "orbit-draft-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const write = (name, value) => writeFileSync(join(dir, name), value);
  const version = "0.1.0-dev.24";
  write("manifest.json", JSON.stringify({ id: "orbit", version }));
  assert.throws(() => verifyFiles(version, dir), /Missing main/);
  write("main.js", "example");
  verifyFiles(version, dir);
  write("styles.css", "body {}");
  verifyFiles(version, dir);
  assert.throws(() => verifyFiles("0.1.1", dir), /Wrong plugin or version/);
  write("manifest.json", JSON.stringify({ id: "another", version }));
  assert.throws(() => verifyFiles(version, dir), /Wrong plugin/);
  write("extra.txt", "private");
  assert.throws(() => verifyFiles(version, dir), /Unexpected/);
});

test("only a manual attested draft may use write permissions; the privileged job executes no checkout", () => {
  const text = readFileSync(new URL("../.github/workflows/draft-release.yml", import.meta.url), "utf8");
  const [build, draft] = text.split("\n  draft:\n");
  assert.match(build, /workflow_dispatch:/);
  assert.doesNotMatch(build, /(?:push|pull_request):|: write/);
  assert.doesNotMatch(draft, /actions\/checkout|npm |--draft=false|gh release (?:edit|delete)/);
  assert.match(draft, /actions\/attest@[a-f0-9]{40}[^]*flags=\(--draft --verify-tag --latest=false\)[^]*gh release create[^]*flags\[@\]/);
  for (const match of text.matchAll(/uses:\s*(\S+)/g)) assert.match(match[1], /^actions\/[a-z-]+@[a-f0-9]{40}$/);
});
