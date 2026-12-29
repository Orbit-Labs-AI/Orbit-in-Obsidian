import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { packageRelease } from "../Obsidian/installer/package-release.mjs";
import { releaseLine, releaseVersion, verifyFiles, verifySource } from "./release-draft.mjs";

const sha256 = data => createHash("sha256").update(data).digest("hex");

function writeChecksums(dir) {
  const files = readdirSync(dir).filter(file => file !== "SHA256SUMS").sort();
  const lines = files.map(file => `${sha256(readFileSync(join(dir, file)))}  ${file}`);
  writeFileSync(join(dir, "SHA256SUMS"), `${lines.join("\n")}\n`);
}

test("unified Orbit tags use orbit-v<version>: development tags target next, stable tags require a main merge", () => {
  const devTag = "orbit-v0.1.0-dev.24";
  const stableTag = "orbit-v0.1.1";
  assert.equal(releaseVersion(devTag), "0.1.0-dev.24");
  assert.equal(releaseVersion(stableTag), "0.1.1");
  assert.equal(releaseLine(devTag), "next");
  assert.equal(releaseLine(stableTag), "main");
  assert.equal(releaseLine("orbit-v0.1.0"), "main");
  for (const bad of ["0.1.0-dev.24", "0.1.1", "next", "v0.1.0", "orbit-v0.2.0", "orbit-v0.1.0-dev.0", "orbit-v0.1.0-rc.1", "orbit-collab-v0.1.0"]) {
    assert.throws(() => releaseLine(bad));
  }
  const source = (tag, previous) => (command, ...args) => {
    const version = releaseVersion(tag);
    const ref = args.at(-1);
    if (command === "rev-list") return ref.endsWith("/" + releaseLine(tag)) ? "tip\nhead\nbase" : "other";
    if (command === "tag") return [previous, tag].join("\n");
    if (command === "diff") return "";
    if (command === "show") {
      if (ref === "head") return "base topic";
      if (ref === "head:Obsidian/orbit/manifest.json") return JSON.stringify({ id: "orbit", name: "Orbit in Obsidian", version });
      if (ref === "head:CHANGELOG.md") return `## [${version}] — 2026-10-09\n\n### Added\n\n- Release.`;
      if (ref === "head:CHANGELOG.zh-CN.md") return `## [${version}] — 2026-10-09\n\n### 新增\n\n- 发布。`;
      throw new Error(`Unexpected show ref: ${ref}`);
    }
    return "head";
  };
  const read = source(devTag, "orbit-v0.1.0-dev.9");
  verifySource(devTag, read);
  assert.throws(() => verifySource(stableTag, read), /first-parent/);
  assert.throws(() => verifySource(stableTag, () => "head"), /merge commit/);
  assert.throws(() => verifySource(devTag, (_, ref) => ref === "HEAD" ? "head" : "new"), /differs/);
  verifySource(stableTag, source(stableTag, "orbit-v0.1.1-dev.101"));
  assert.throws(() => verifySource(stableTag, source(stableTag, "orbit-v0.1.2-dev.1")), /increase/);
});

test("packaged unified releases require all three plugin files, exact assets, SHA256SUMS and strict release.json schema", t => {
  const root = mkdtempSync(join(tmpdir(), "orbit-draft-pkg-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const version = "0.1.0-dev.24";
  const tag = `orbit-v${version}`;
  const write = (dir, name, value) => writeFileSync(join(dir, name), value);

  const buildDir = mkdtempSync(join(root, "src-"));
  write(buildDir, "manifest.json", JSON.stringify({ id: "orbit", name: "Orbit in Obsidian", version, minAppVersion: "1.15.0" }));
  write(buildDir, "main.js", "// orbit bundle\n");
  write(buildDir, "styles.css", ".orbit {}\n");
  assert.throws(() => verifyFiles(tag, buildDir), /Missing/);

  const out = join(root, "release");
  packageRelease({ out, label: version, from: buildDir, edition: "orbit" });
  verifyFiles(tag, out);
  assert.throws(() => verifyFiles("orbit-v0.1.1", out), /Unexpected|Missing|Wrong/);
  assert.throws(() => verifyFiles(version, out), /orbit-v/);

  const copy = name => {
    const dir = join(root, name);
    cpSync(out, dir, { recursive: true });
    return dir;
  };

  const differentZip = copy("other-archive");
  const descriptor = JSON.parse(readFileSync(join(differentZip, "release.json"), "utf8"));
  const replacement = readFileSync(join(differentZip, "install.sh"));
  write(differentZip, descriptor.archive, replacement);
  descriptor.assets[descriptor.archive] = { size: replacement.length, sha256: sha256(replacement) };
  write(differentZip, "release.json", JSON.stringify(descriptor));
  writeChecksums(differentZip);
  assert.throws(() => verifyFiles(tag, differentZip), /archive.*built files/);

  const badSum = copy("bad-sum");
  write(badSum, "main.js", "// tampered\n");
  assert.throws(() => verifyFiles(tag, badSum), /SHA256SUMS mismatch/);

  const extra = copy("extra");
  write(extra, "extra.txt", "unexpected");
  assert.throws(() => verifyFiles(tag, extra), /Unexpected/);

  const missingDesc = copy("missing-desc");
  rmSync(join(missingDesc, "release.json"));
  assert.throws(() => verifyFiles(tag, missingDesc), /Missing release\.json/);

  const missingStyles = copy("missing-styles");
  rmSync(join(missingStyles, "styles.css"));
  const noStylesDesc = JSON.parse(readFileSync(join(missingStyles, "release.json"), "utf8"));
  delete noStylesDesc.pluginFiles["styles.css"];
  delete noStylesDesc.assets["styles.css"];
  write(missingStyles, "release.json", JSON.stringify(noStylesDesc, null, 2) + "\n");
  writeChecksums(missingStyles);
  assert.throws(() => verifyFiles(tag, missingStyles), /Missing styles\.css/);

  const linked = copy("linked");
  rmSync(join(linked, "styles.css"));
  symlinkSync(join(buildDir, "styles.css"), join(linked, "styles.css"));
  assert.throws(() => verifyFiles(tag, linked), /Unexpected, empty or linked asset: styles\.css/);

  const tamperDescriptor = (name, mutate, pattern) => {
    const dir = copy(`schema-${name}`);
    const desc = JSON.parse(readFileSync(join(dir, "release.json"), "utf8"));
    mutate(desc);
    write(dir, "release.json", JSON.stringify(desc, null, 2) + "\n");
    writeChecksums(dir);
    assert.throws(() => verifyFiles(tag, dir), pattern, name);
  };

  tamperDescriptor("schema", d => { d.schema = 2; }, /Invalid schema in release\.json/);
  tamperDescriptor("id", d => { d.id = "other"; }, /Invalid id in release\.json/);
  tamperDescriptor("name", d => { d.name = "Wrong Product"; }, /Mismatched name in release\.json/);
  tamperDescriptor("version", d => { d.version = "0.1.1"; }, /Invalid version in release\.json/);
  tamperDescriptor("tag", d => { d.tag = version; }, /Invalid tag in release\.json/);
  tamperDescriptor("minAppVersion", d => { d.minAppVersion = "1.0.0"; }, /Mismatched minAppVersion in release\.json/);
  tamperDescriptor("prerelease", d => { d.prerelease = false; }, /Invalid prerelease in release\.json/);
  tamperDescriptor("archive", d => { d.archive = "orbit.zip"; }, /Invalid archive in release\.json/);
  tamperDescriptor("pluginFiles-keys", d => { delete d.pluginFiles["styles.css"]; }, /Mismatched pluginFiles entries in release\.json/);
  tamperDescriptor("pluginFiles-digest", d => { d.pluginFiles["main.js"].size += 1; }, /Mismatched pluginFiles digest for main\.js in release\.json/);
  tamperDescriptor("assets-digest", d => { d.assets["install.sh"].sha256 = "0".repeat(64); }, /Mismatched assets digest for install\.sh in release\.json/);
  tamperDescriptor("pluginFiles-extra-key", d => { d.pluginFiles["styles.css"].extra = true; }, /Mismatched pluginFiles digest for styles\.css in release\.json/);
  tamperDescriptor("assets-extra-key", d => { d.assets["install.sh"].extra = true; }, /Mismatched assets digest for install\.sh in release\.json/);
  tamperDescriptor("extra-key", d => { d.extra = true; }, /Invalid release\.json keys/);
});

test("only a manual attested draft may use write permissions; build packages outside worktree and draft qualifies tag ref before attestation", () => {
  const text = readFileSync(new URL("../.github/workflows/draft-release.yml", import.meta.url), "utf8");
  const [build, draft] = text.split("\n  draft:\n");
  assert.match(build, /workflow_dispatch:/);
  assert.doesNotMatch(build, /(?:push|pull_request):|: write/);
  const checks = build.match(/^ +npm ci [^\n]*\n([^]*?)^ +npm run build --/m)?.[1];
  assert.match(checks, /^ +npm run check:public$/m);
  assert.match(checks, /^ +npm run check:notices$/m);
  assert.match(build, /package-release\.mjs --edition orbit --label "\$VERSION" --from "\$BUILD_DIR" --out "\$RELEASE_DIR"/);
  assert.match(build, /RELEASE_DIR="\$RUNNER_TEMP\/orbit-release"/);
  assert.match(build, /node scripts\/release-draft\.mjs files "\$GITHUB_REF_NAME" "\$RELEASE_DIR"/);
  assert.match(build, /path: \$\{\{ runner\.temp \}\}\/orbit-release\//);
  assert.doesNotMatch(draft, /actions\/checkout|npm |--draft=false|gh release (?:edit|delete)/);
  assert.match(draft, /commits\/refs\/tags\/\$GITHUB_REF_NAME[^]*actions\/attest@[a-f0-9]{40}[^]*commits\/refs\/tags\/\$GITHUB_REF_NAME[^]*flags=\(--draft --verify-tag --latest=false\)[^]*gh release create[^]*flags\[@\]/);
  for (const match of text.matchAll(/uses:\s*(\S+)/g)) assert.match(match[1], /^actions\/[a-z-]+@[a-f0-9]{40}$/);
});
