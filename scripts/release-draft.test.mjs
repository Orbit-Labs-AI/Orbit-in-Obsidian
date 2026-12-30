import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { INSTALLER_FILES, OFFLINE_INSTALLER } from "../Obsidian/installer/editions.mjs";
import { packageRelease } from "../Obsidian/installer/package-release.mjs";
import { releaseVersion, verifyFiles, verifySource } from "./release-draft.mjs";

const sha256 = data => createHash("sha256").update(data).digest("hex");

function writeChecksums(dir) {
  const files = readdirSync(dir).filter(file => file !== "SHA256SUMS").sort();
  const lines = files.map(file => `${sha256(readFileSync(join(dir, file)))}  ${file}`);
  writeFileSync(join(dir, "SHA256SUMS"), `${lines.join("\n")}\n`);
}

test("unified Orbit tags use orbit-v<version>: all tags target main, only stable tags require a merge", () => {
  const devTag = "orbit-v0.1.0-dev.24";
  const stableTag = "orbit-v0.1.1";
  assert.equal(releaseVersion(devTag), "0.1.0-dev.24");
  assert.equal(releaseVersion(stableTag), "0.1.1");
  assert.equal(releaseVersion("orbit-v0.1.0"), "0.1.0");
  for (const bad of ["0.1.0-dev.24", "0.1.1", "main", "v0.1.0", "orbit-v0.2.0", "orbit-v0.1.0-dev.0", "orbit-v0.1.0-rc.1", "orbit-collab-v0.1.0"]) {
    assert.throws(() => releaseVersion(bad));
  }
  const source = (tag, previous) => (command, ...args) => {
    const version = releaseVersion(tag);
    const ref = args.at(-1);
    if (command === "rev-list") return args[0] === "--first-parent" && ref === "refs/remotes/origin/main" ? "tip\nhead\nbase" : "other";
    if (command === "tag") return [previous, tag].join("\n");
    if (command === "diff") return "";
    if (command === "show") {
      if (ref === "head") return tag === devTag ? "base" : "base topic";
      if (ref === "head:Obsidian/orbit/manifest.json") return JSON.stringify({ id: "orbit", name: "Orbit in Obsidian", version });
      if (ref === "head:CHANGELOG.md") return `## [${version}] — 2026-10-09\n\n### Added\n\n- Release.`;
      if (ref === "head:CHANGELOG.zh-CN.md") return `## [${version}] — 2026-10-09\n\n### 新增\n\n- 发布。`;
      throw new Error(`Unexpected show ref: ${ref}`);
    }
    return "head";
  };
  const read = source(devTag, "orbit-v0.1.0-dev.9");
  verifySource(devTag, read);
  for (const tag of [devTag, stableTag]) {
    assert.throws(() => verifySource(tag, (command, ...args) => command === "rev-list" ? "other" : read(command, ...args)), /first-parent history of main/);
  }
  assert.throws(() => verifySource(stableTag, () => "head"), /merge commit/);
  assert.throws(() => verifySource(devTag, (_, ref) => ref === "HEAD" ? "head" : "new"), /differs/);
  verifySource(stableTag, source(stableTag, "orbit-v0.1.1-dev.101"));
  assert.throws(() => verifySource(stableTag, source(stableTag, "orbit-v0.1.2-dev.1")), /increase/);
});

const scriptToken = /(?:^|[\s`"'(=])((?:\.[\\/]|%~dp0)?[A-Za-z0-9._-]+\.(?:command|cmd|ps1|sh))(?=$|[\s`"'),.;。；，])/gm;
const scriptNames = text => [...new Set([...text.matchAll(scriptToken)].map(m => m[1].replace(/^(?:\.[\\/]|%~dp0)/, "")))].sort();
const archiveNames = text => [...new Set([...text.matchAll(/(?:^|[^A-Za-z0-9._-])([A-Za-z0-9][A-Za-z0-9._-]*\.zip)(?![A-Za-z0-9._-])/g)].map(m => m[1]))].sort();

function launcherDrift(text, contract, { requireAll = false, exactScripts = false } = {}) {
  const names = scriptNames(text);
  const sites = [
    ...names.filter(name => !contract.scripts.includes(name)).map(name => `unknown script ${name}`),
    ...archiveNames(text).filter(name => !contract.archives.includes(name)).map(name => `unknown archive ${name}`),
  ];
  for (const clause of text.split(/[。；;，]|\s+or\s+|\.\s+/)) {
    const local = scriptNames(clause);
    if (!local.length) continue;
    const countEnding = suffix => local.filter(name => name.endsWith(suffix)).length;
    if (clause.includes("macOS") && (!local.includes(contract.mac) || countEnding(".cmd") || countEnding(".ps1"))) sites.push(`macOS: ${local.join(", ")}`);
    if (clause.includes("Windows") && (!local.includes(contract.winCmd) || countEnding(".command"))) sites.push(`Windows: ${local.join(", ")}`);
    if (clause.includes("Linux") && (!local.includes(contract.sh) || countEnding(".command") || countEnding(".cmd"))) sites.push(`Linux: ${local.join(", ")}`);
  }
  if (requireAll) for (const name of [contract.mac, contract.winCmd, contract.sh]) if (!names.includes(name)) sites.push(`missing ${name}`);
  if (exactScripts && JSON.stringify(names) !== JSON.stringify(contract.scripts)) sites.push(`scripts: ${names.join(", ")}`);
  return sites;
}

test("English and Chinese installation fixtures name the exact OS launchers of the generated package contract", t => {
  const root = mkdtempSync(join(tmpdir(), "orbit-launcher-docs-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const version = "0.1.0-dev.24";
  const buildDir = join(root, "build");
  mkdirSync(buildDir, { recursive: true });
  writeFileSync(join(buildDir, "manifest.json"), JSON.stringify({ id: "orbit", name: "Orbit in Obsidian", version, minAppVersion: "1.15.0" }));
  writeFileSync(join(buildDir, "main.js"), "// orbit bundle\n");
  writeFileSync(join(buildDir, "styles.css"), ".orbit {}\n");
  const out = join(root, "release");
  packageRelease({ out, label: version, from: buildDir, edition: "orbit" });
  verifyFiles(`orbit-v${version}`, out);

  const onlyWith = suffix => {
    const found = INSTALLER_FILES.filter(name => name.endsWith(suffix));
    assert.equal(found.length, 1, suffix);
    return found[0];
  };
  const mac = onlyWith(".command"), winCmd = onlyWith(".cmd"), sh = onlyWith(".sh"), ps1 = onlyWith(".ps1");
  const descriptor = JSON.parse(readFileSync(join(out, "release.json"), "utf8"));
  const contract = { scripts: [...INSTALLER_FILES].sort(), archives: [OFFLINE_INSTALLER, descriptor.archive].sort(), mac, winCmd, sh };
  for (const name of [...contract.scripts, ...contract.archives]) {
    assert.ok(descriptor.assets[name], `${name} in release.json`);
    assert.ok(readFileSync(join(out, name)).length > 0, `${name} generated`);
  }
  assert.ok(readFileSync(join(out, mac), "utf8").includes(`/${sh}`));
  assert.ok(readFileSync(join(out, winCmd), "utf8").includes(ps1));

  const readDoc = file => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  const pairs = [
    ["README.md", "README.zh-CN.md", { requireAll: true }],
    ["docs/install.md", "docs/install.zh-CN.md", { requireAll: true }],
    ["docs/update.md", "docs/update.zh-CN.md", { requireAll: true }],
    ["docs/releases.md", "docs/releases.zh-CN.md", { exactScripts: true }],
  ];
  for (const [en, zh, options] of pairs) {
    const enText = readDoc(en), zhText = readDoc(zh);
    assert.deepEqual(launcherDrift(enText, contract, options), [], en);
    assert.deepEqual(launcherDrift(zhText, contract, options), [], zh);
    assert.deepEqual(scriptNames(enText), scriptNames(zhText), `${en} vs ${zh} scripts`);
    assert.deepEqual(archiveNames(enText), archiveNames(zhText), `${en} vs ${zh} archives`);
  }

  const enInstall = readDoc("docs/install.md"), zhInstall = readDoc("docs/install.zh-CN.md");
  for (const text of [enInstall.replaceAll(mac, "Orbit-Setup.command"), zhInstall.replaceAll(mac, "Orbit-Setup.command")]) {
    assert.ok(launcherDrift(text, contract, { requireAll: true }).length > 0, "macOS launcher renamed in both languages");
  }
  const swapPairs = [
    ["README.md", `On macOS, double-click \`${mac}\`. On Windows, double-click \`${winCmd}\`.`, `On macOS, double-click \`${winCmd}\`. On Windows, double-click \`${mac}\`.`],
    ["README.zh-CN.md", `macOS 上双击 \`${mac}\`，Windows 上双击 \`${winCmd}\``, `macOS 上双击 \`${winCmd}\`，Windows 上双击 \`${mac}\``],
  ];
  for (const [file, before, after] of swapPairs) {
    const swapped = readDoc(file).replace(before, after);
    assert.notEqual(swapped, readDoc(file), file);
    assert.ok(launcherDrift(swapped, contract, { requireAll: true }).length > 0, `${file} OS launchers swapped`);
  }
  const driftedMac = "Start-Orbit.command";
  const driftedContract = { ...contract, scripts: contract.scripts.map(n => (n === mac ? driftedMac : n)).sort(), mac: driftedMac };
  assert.ok(launcherDrift(enInstall, driftedContract, { requireAll: true }).length > 0, "contract renamed while docs unchanged");
  const withoutPs1 = readDoc("docs/releases.zh-CN.md").replace(`\`${ps1}\`、`, "");
  assert.notEqual(withoutPs1, readDoc("docs/releases.zh-CN.md"));
  assert.ok(launcherDrift(withoutPs1, contract, { exactScripts: true }).length > 0, "PowerShell script dropped from Chinese release inventory");
  assert.ok(launcherDrift(enInstall.replaceAll(OFFLINE_INSTALLER, "orbit-setup.zip"), contract, { requireAll: true }).length > 0, "offline archive renamed");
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
  assert.match(checks, /^ +npm run check:boundaries\n +npm run check:registry\n +npm run check:craft$/m);
  assert.match(build, /package-release\.mjs --edition orbit --label "\$VERSION" --from "\$BUILD_DIR" --out "\$RELEASE_DIR"/);
  assert.match(build, /RELEASE_DIR="\$RUNNER_TEMP\/orbit-release"/);
  assert.match(build, /node scripts\/release-draft\.mjs files "\$GITHUB_REF_NAME" "\$RELEASE_DIR"/);
  assert.match(build, /path: \$\{\{ runner\.temp \}\}\/orbit-release\//);
  assert.doesNotMatch(draft, /actions\/checkout|npm |--draft=false|gh release (?:edit|delete)/);
  assert.match(draft, /commits\/refs\/tags\/\$GITHUB_REF_NAME[^]*actions\/attest@[a-f0-9]{40}[^]*commits\/refs\/tags\/\$GITHUB_REF_NAME[^]*flags=\(--draft --verify-tag --latest=false\)[^]*gh release create[^]*flags\[@\]/);
  for (const match of text.matchAll(/uses:\s*(\S+)/g)) assert.match(match[1], /^actions\/[a-z-]+@[a-f0-9]{40}$/);
});
