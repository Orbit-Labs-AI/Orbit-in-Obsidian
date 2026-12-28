import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { packageRelease } from "../Obsidian/installer/package-release.mjs";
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

test("packaged unified releases must match SHA256SUMS, release.json and manifest metadata", t => {
  const root = mkdtempSync(join(tmpdir(), "orbit-draft-pkg-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const version = "0.1.0-dev.24";
  const built = join(root, "build");
  const write = (dir, name, value) => writeFileSync(join(dir, name), value);
  mkdtempSync(join(root, "pad-"));
  const out = join(root, "release");
  const buildDir = mkdtempSync(join(root, "src-"));
  write(buildDir, "manifest.json", JSON.stringify({ id: "orbit", name: "Orbit in Obsidian", version, minAppVersion: "1.15.0" }));
  write(buildDir, "main.js", "// orbit bundle\n");
  write(buildDir, "styles.css", ".orbit {}\n");
  packageRelease({ out, label: version, from: buildDir, edition: "orbit" });
  verifyFiles(version, out);
  assert.throws(() => verifyFiles("0.1.1", out), /Unexpected|Missing|Wrong/);

  const copy = name => {
    const dir = join(root, name);
    cpSync(out, dir, { recursive: true });
    return dir;
  };
  const badSum = copy("bad-sum");
  write(badSum, "main.js", "// tampered\n");
  assert.throws(() => verifyFiles(version, badSum), /SHA256SUMS mismatch/);

  const badDesc = copy("bad-desc");
  const desc = JSON.parse(readFileSync(join(badDesc, "release.json"), "utf8"));
  desc.version = "0.1.1";
  write(badDesc, "release.json", JSON.stringify(desc, null, 2) + "\n");
  assert.throws(() => verifyFiles(version, badDesc), /SHA256SUMS mismatch/);

  const extra = copy("extra");
  write(extra, "extra.txt", "unexpected");
  assert.throws(() => verifyFiles(version, extra), /Unexpected/);

  const missing = copy("missing");
  rmSync(join(missing, "release.json"));
  assert.throws(() => verifyFiles(version, missing), /Missing release\.json/);
  void built;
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
