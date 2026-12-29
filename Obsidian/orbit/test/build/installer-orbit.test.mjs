import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:https";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { BUILD_FILES, EDITIONS, RELEASE_DESCRIPTOR_FILE } from "../../../installer/editions.mjs";
import { installerText, packageRelease, zipArchive } from "../../../installer/package-release.mjs";
import { verifyFiles, verifySource } from "../../../../scripts/release-draft.mjs";
import { readZipEntries } from "../modules/export/word/ooxml-validator.ts";
import { INSTALL, PS1, createInstaller, installerDir, run, supported, tree } from "../../../orbit-collab-core/test/helpers/one-step-installer.mjs";

const ORBIT = EDITIONS.orbit;
const LABEL = "0.1.0-dev.24";
const STABLE = "0.0.9";
const REPO_ROOT = path.resolve(installerDir, "../..");
const ROOT_WRAPPER = fileURLToPath(new URL("../../../install.sh", import.meta.url));
const BUILD_SCRIPT = path.resolve(installerDir, "../orbit/scripts/build.ts");
const PACKAGE_SCRIPT = path.resolve(installerDir, "package-release.mjs");
const RELEASE_DRAFT_SCRIPT = path.resolve(REPO_ROOT, "scripts/release-draft.mjs");
const NOWHERE = Object.freeze({ ORBIT_INSTALL_API: "https://127.0.0.1:9", ORBIT_INSTALL_WEB: "https://127.0.0.1:9" });

const sha256 = data => createHash("sha256").update(data).digest("hex");

function writeOrbitBuild(dir, version = LABEL, overrides = {}) {
  mkdirSync(dir, { recursive: true });
  const manifest = { id: "orbit", name: "Orbit in Obsidian", version, minAppVersion: "1.15.0", isDesktopOnly: false, ...overrides.manifest };
  writeFileSync(path.join(dir, "manifest.json"), overrides.manifestText ?? JSON.stringify(manifest, null, 2) + "\n");
  writeFileSync(path.join(dir, "main.js"), overrides.main ?? `// orbit ${version}\n`);
  writeFileSync(path.join(dir, "styles.css"), overrides.styles ?? `/* orbit ${version} */\n`);
  return dir;
}

function seedVaultData(target) {
  for (const folder of ["Orbit", "Orbit-Ob"]) {
    const dir = path.join(target, folder, "private");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "records.json"), JSON.stringify({ source: folder }));
  }
  writeFileSync(path.join(target, "Orbit", "Unrelated.md"), "My own note\n");
}

function writeSuiteBuilds(root, ids, version = LABEL) {
  const dir = path.join(root, "suite-" + version + "-" + ids.length);
  for (const id of ids) {
    const folder = path.join(dir, id);
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, "manifest.json"), JSON.stringify({ id, version }));
    writeFileSync(path.join(folder, "main.js"), `// ${id} ${version}\n`);
    writeFileSync(path.join(folder, "styles.css"), `/* ${id} */\n`);
  }
  return dir;
}

function copyDir(src, dst) {
  mkdirSync(dst, { recursive: true });
  for (const name of readdirSync(src)) copyFileSync(path.join(src, name), path.join(dst, name));
  return dst;
}

function resum(folder, file, data) {
  const hash = sha256(data);
  const lines = readFileSync(path.join(folder, "SHA256SUMS"), "utf8").split("\n");
  writeFileSync(path.join(folder, "SHA256SUMS"), lines.map(line => (line.endsWith(`  ${file}`) ? `${hash}  ${file}` : line)).join("\n"));
}

describe("unified Orbit in Obsidian packaging and release descriptor", () => {
  it("requires an increasing unified draft with matching manifest and dated bilingual evidence before packaging", { tags: ["system.release-packaging"] }, () => {
    const previous = "orbit-collab-v0.1.0-dev.23";
    const en = "## [0.1.0-dev.24] — 2026-12-29\r\n\r\n### Added\r\n\r\n- Update.";
    const zh = "## [0.1.0-dev.24] — 2026-12-29\r\n\r\n### 新增\r\n\r\n- 更新。";
    function verify({ tags = [previous], version = LABEL, id = "orbit", english = en, chinese = zh, legacy = "" } = {}) {
      const files = {
        "Obsidian/orbit/manifest.json": JSON.stringify({ id, name: "Orbit in Obsidian", version }),
        "CHANGELOG.md": english,
        "CHANGELOG.zh-CN.md": chinese,
      };
      verifySource(`orbit-v${LABEL}`, (command, ...args) => {
        if (command === "tag") return [...tags, `orbit-v${LABEL}`].join("\n");
        if (command === "show") return files[args.at(-1).slice("head:".length)];
        if (command === "diff") return legacy;
        if (command === "rev-list" || command === "rev-parse") return "head";
        throw Error(command);
      });
    }
    verify();
    assert.throws(() => verify({ id: "orbit-personal" }), /manifest\.json/);
    assert.throws(() => verify({ version: "0.1.0-dev.23" }), /manifest\.json/);
    assert.throws(() => verify({ tags: ["orbit-v0.1.0-dev.100"] }), /increase/);
    assert.throws(() => verify({ tags: ["orbit-v0.1.0"] }), /increase/);
    assert.throws(() => verify({ legacy: "Obsidian/orbit-personal/suite.json" }), /legacy/);
    assert.throws(() => verify({ english: en.replace("2026-12-29", "in preparation") }), /dated/);
    assert.throws(() => verify({ chinese: zh.replace("2026-12-29", "准备中") }), /dated/);
    assert.throws(() => verify({ chinese: "## [0.1.0-dev.24] — 2026-12-29\r\n\r\n## 早期版本线\r\n- 旧版。" }), /Empty/);
    assert.throws(() => verify({ chinese: "## [Unreleased]\r\n\r\n- 未发布。" }), /dated/);
    assert.throws(() => verify({ chinese: zh.replace("2026-12-29", "2026-12-30") }), /date/);
  });

  it("packages deterministic single-plugin outputs, launchers, release.json and SHA256SUMS verified by release-draft.mjs", { tags: ["system.bundle-build", "system.release-packaging"] }, t => {
    const { root } = createInstaller(t);
    const buildDir = writeOrbitBuild(path.join(root, "flat-build"), LABEL);
    const first = packageRelease({ out: path.join(root, "rel-1"), label: LABEL, from: buildDir });
    const second = packageRelease({ out: path.join(root, "rel-2"), label: LABEL, from: buildDir, edition: "orbit" });

    assert.equal(first.tag, `orbit-v${LABEL}`);
    assert.deepEqual(first.files, second.files);
    for (const file of first.files) {
      assert.ok(readFileSync(path.join(first.out, file)).equals(readFileSync(path.join(second.out, file))), file);
    }

    verifyFiles(`orbit-v${LABEL}`, first.out);

    const descriptor = JSON.parse(readFileSync(path.join(first.out, RELEASE_DESCRIPTOR_FILE), "utf8"));
    assert.equal(descriptor.schema, 1);
    assert.equal(descriptor.id, "orbit");
    assert.equal(descriptor.name, "Orbit in Obsidian");
    assert.equal(descriptor.version, LABEL);
    assert.equal(descriptor.tag, `orbit-v${LABEL}`);
    assert.equal(descriptor.minAppVersion, "1.15.0");
    assert.equal(descriptor.prerelease, true);
    assert.equal(descriptor.archive, `orbit-${LABEL}.zip`);
    assert.deepEqual(Object.keys(descriptor.pluginFiles).sort(), [...BUILD_FILES].sort());
    for (const name of BUILD_FILES) {
      const data = readFileSync(path.join(buildDir, name));
      assert.deepEqual(descriptor.pluginFiles[name], { size: data.length, sha256: sha256(data) });
    }
    assert.equal(descriptor.assets[RELEASE_DESCRIPTOR_FILE], undefined);
    assert.deepEqual(Object.keys(descriptor.assets).filter(name => name.startsWith("orbit-installer")), ["orbit-installer.zip"]);

    const sh = readFileSync(path.join(first.out, "install.sh"), "utf8");
    const ps1 = readFileSync(path.join(first.out, "install.ps1"), "utf8");
    assert.match(sh, /^EDITION_DEFAULT="orbit"$/m);
    assert.match(sh, new RegExp(`^PINNED_RELEASE="orbit-v${LABEL.replace(/\./g, "\\.")}"$`, "m"));
    assert.match(ps1, /^ {2}\[string\]\$Edition = 'orbit',\r?$/m);
    assert.ok(ps1.includes("$PinnedRelease = 'orbit-v" + LABEL + "'"));

    const stableBuild = writeOrbitBuild(path.join(root, "stable-build"), "0.1.0");
    const stableRel = packageRelease({ out: path.join(root, "rel-stable"), label: "0.1.0", from: stableBuild, edition: "orbit" });
    verifyFiles("orbit-v0.1.0", stableRel.out);
    assert.match(readFileSync(path.join(stableRel.out, "install.sh"), "utf8"), /^PINNED_RELEASE=""$/m);
    assert.equal(JSON.parse(readFileSync(path.join(stableRel.out, RELEASE_DESCRIPTOR_FILE), "utf8")).prerelease, false);

    const mismatched = writeOrbitBuild(path.join(root, "mismatch-build"), "0.9.9");
    assert.throws(() => packageRelease({ out: path.join(root, "rel-bad"), label: LABEL, from: mismatched, edition: "orbit" }), /expected 0.1.0-dev.24/);
  });

  it("the single offline installer keeps an exact flat inventory, platform line endings and no stray dotfiles or caches", t => {
    const { root } = createInstaller(t);
    const build = writeOrbitBuild(path.join(root, "build"));
    for (const stray of [".DS_Store", "._main.js", "Thumbs.db", "main.js.map", ".git/config", "__MACOSX/._main.js"]) {
      const file = path.join(build, stray);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, "stray");
    }
    const release = packageRelease({ out: path.join(root, "release"), from: build, label: LABEL });
    const archive = "orbit-" + LABEL + ".zip";
    const unix = ["install.sh", "Install-Orbit.command"];
    const windows = ["install.ps1", "Install-Orbit.cmd"];
    const launchers = [...unix, ...windows];

    assert.deepEqual(readdirSync(release.out).sort(), [
      ...BUILD_FILES, ...launchers, "SHA256SUMS", "THIRD_PARTY_NOTICES.txt", archive, "orbit-installer.zip", RELEASE_DESCRIPTOR_FILE,
    ].sort(), "the release folder carries the built plugin, launchers, notices, the single offline installer and metadata only");

    const zip = readZipEntries(readFileSync(path.join(release.out, "orbit-installer.zip")));
    assert.deepEqual([...zip.keys()].sort(), [...launchers, "SHA256SUMS", "THIRD_PARTY_NOTICES.txt", archive, RELEASE_DESCRIPTOR_FILE].sort(),
      "every entry of the offline installer sits at the ZIP root, with no folder or stray file");
    for (const name of zip.keys()) assert.ok(!name.startsWith(".") && !/[/\\]/.test(name), name + " is a plain root entry");
    const plugin = readZipEntries(readFileSync(path.join(release.out, archive)));
    assert.deepEqual([...plugin.keys()].sort(), ["orbit/", ...BUILD_FILES.map(name => "orbit/" + name)].sort(),
      "the plugin archive keeps its orbit/ root and only the built files despite stray files in the build folder");

    for (const [origin, read] of [
      ["release", name => readFileSync(path.join(release.out, name), "utf8")],
      ["offline installer", name => Buffer.from(zip.get(name)).toString("utf8")],
    ]) {
      for (const name of unix) {
        const text = read(name);
        assert.equal((text.match(/\r/g) || []).length, 0, origin + " " + name + " uses LF line endings");
        assert.ok(text.endsWith("\n"), origin + " " + name + " ends with a newline");
      }
      for (const name of windows) {
        const text = read(name);
        const wrong = (text.match(/(?<!\r)\n|\r(?!\n)/g) || []).length;
        assert.equal(wrong, 0, origin + " " + name + " uses CRLF line endings");
        assert.ok(text.endsWith("\r\n"), origin + " " + name + " ends with a CRLF newline");
      }
    }
  });

  it("one offline installer ZIP installs from any working directory, updates and removes only orbit", async t => {
    const { root, vault, install } = createInstaller(t);
    const build = writeOrbitBuild(path.join(root, "build"));
    const release = packageRelease({ out: path.join(root, "release"), from: build, label: LABEL });
    const extracted = path.join(root, "Orbit 安装");
    mkdirSync(extracted);
    const zip = path.join(release.out, "orbit-installer.zip");
    if (supported) await run("unzip", ["-q", zip, "-d", extracted]);
    else await run("tar.exe", ["-xf", zip, "-C", extracted]);
    const archive = "orbit-" + LABEL + ".zip";
    assert.deepEqual(readdirSync(extracted).sort(), [
      "Install-Orbit.cmd", "Install-Orbit.command", "SHA256SUMS", "THIRD_PARTY_NOTICES.txt",
      "install.ps1", "install.sh", archive, "release.json",
    ].sort());
    assert.ok(readFileSync(path.join(extracted, archive)).equals(readFileSync(path.join(release.out, archive))));
    for (const file of ["Install-Orbit.cmd", "install.ps1"]) assert.doesNotMatch(readFileSync(path.join(extracted, file), "utf8"), /(?<!\r)\n/);
    if (supported) assert.ok(statSync(path.join(extracted, "Install-Orbit.command")).mode & 0o100);
    const options = { script: path.join(extracted, supported ? "Install-Orbit.command" : "install.ps1"), env: NOWHERE };
    const target = vault("Example Vault", { files: { "plugins/orbit-personal/data.json": "keep" } });
    const args = ["--vault", target, "--yes"];
    const snapshot = () => {
      const state = tree(target);
      const config = state[".obsidian"];
      config["community-plugins.json"] = JSON.parse(config["community-plugins.json"]);
      return state;
    };
    const start = snapshot();
    for (const flags of [["--edition", "personal", "--uninstall"], ["--pre"], ["--version", "0.1.0"]]) {
      const rejected = await install([...args, ...flags], options);
      assert.notEqual(rejected.code, 0);
      assert.match(rejected.out, /only orbit-v0\.1\.0-dev\.24/);
      assert.deepEqual(snapshot(), start);
    }
    const added = await install(args, options);
    assert.equal(added.code, 0, added.out);
    assert.match(added.out, /\(offline\)/);
    assert.doesNotMatch(added.out, /\/dev\/tty/);
    const plugin = path.join(target, ".obsidian", "plugins", "orbit");
    const first = tree(target);
    writeFileSync(path.join(plugin, "main.js"), "old");
    const updated = await install(args, options);
    assert.equal(updated.code, 0, updated.out);
    assert.deepEqual(tree(target), first);
    const removed = await install([...args, "--uninstall"], options);
    assert.equal(removed.code, 0, removed.out);
    assert.deepEqual(snapshot(), start);
    rmSync(path.join(extracted, "release.json"));
    const incomplete = await install(args, options);
    assert.notEqual(incomplete.code, 0);
    assert.match(incomplete.out, /release\.json/);
    assert.deepEqual(snapshot(), start);
  });

  it("the downloaded Install-Orbit.command launcher runs directly from another directory, uses its own bundled archive, and reports actionable errors", { skip: !supported && "POSIX .command launcher" }, async t => {
    const { root, home, vault } = createInstaller(t);
    const realBuild = writeOrbitBuild(path.join(root, "real-build"));
    const realRelease = packageRelease({ out: path.join(root, "real-release"), from: realBuild, label: LABEL });
    const decoyBuild = writeOrbitBuild(path.join(root, "decoy-build"), LABEL, { main: `// decoy orbit ${LABEL}\n` });
    const decoyRelease = packageRelease({ out: path.join(root, "decoy-release"), from: decoyBuild, label: LABEL });
    const downloaded = path.join(root, "Downloads", "Orbit 安装");
    mkdirSync(downloaded, { recursive: true });
    await run("unzip", ["-q", path.join(realRelease.out, "orbit-installer.zip"), "-d", downloaded]);
    const launcher = path.join(downloaded, "Install-Orbit.command");
    assert.ok(statSync(launcher).mode & 0o100);
    const env = { PATH: path.join(root, "fake-bin") + path.delimiter + process.env.PATH, HOME: home("launcher-home"), TMPDIR: root, ...NOWHERE };
    const launch = async (args, cwd) => {
      try {
        const { stdout, stderr } = await run(launcher, args, { cwd, env, encoding: "utf8", timeout: 40000 });
        return { code: 0, out: stdout + stderr };
      } catch (error) {
        if (typeof error.code !== "number") throw error;
        return { code: error.code, out: error.stdout + error.stderr };
      }
    };
    const target = vault("Launcher Vault");
    const installed = await launch(["--vault", target, "--yes"], decoyRelease.out);
    assert.equal(installed.code, 0, installed.out);
    assert.match(installed.out, /\(offline\)/);
    const plugin = path.join(target, ".obsidian", "plugins", "orbit");
    for (const file of BUILD_FILES) assert.ok(readFileSync(path.join(plugin, file)).equals(readFileSync(path.join(realBuild, file))), file);
    assert.notEqual(readFileSync(path.join(plugin, "main.js"), "utf8"), `// decoy orbit ${LABEL}\n`);
    const caller = path.join(root, "Caller");
    const relativeTarget = vault("Caller/relative-vault");
    mkdirSync(path.join(downloaded, "relative-vault", ".obsidian"), { recursive: true });
    writeFileSync(path.join(downloaded, "relative-vault", ".obsidian", "community-plugins.json"), '["decoy"]\n');
    const decoyVault = tree(path.join(downloaded, "relative-vault"));
    const relative = await launch(["--vault", "relative-vault", "--yes"], caller);
    assert.equal(relative.code, 0, relative.out);
    assert.ok(readFileSync(path.join(relativeTarget, ".obsidian", "plugins", "orbit", "main.js")).equals(readFileSync(path.join(realBuild, "main.js"))));
    assert.deepEqual(tree(path.join(downloaded, "relative-vault")), decoyVault);
    const parent = path.dirname(downloaded);
    const cdpathVault = vault("CDPATH Vault");
    const withCdpath = await run("bash", [path.relative(parent, launcher), "--vault", cdpathVault, "--yes"], {
      cwd: parent, env: { ...env, CDPATH: "/tmp:" + parent }, encoding: "utf8", timeout: 40000,
    }).then(({ stdout, stderr }) => ({ code: 0, out: stdout + stderr }), error => ({ code: error.code, out: (error.stdout || "") + (error.stderr || "") }));
    assert.equal(withCdpath.code, 0, withCdpath.out);
    assert.ok(readFileSync(path.join(cdpathVault, ".obsidian", "plugins", "orbit", "main.js")).equals(readFileSync(path.join(realBuild, "main.js"))));
    const broken = vault("Launcher Broken", { files: { "plugins/orbit/data.json": '{"keep":1}\n' } });
    const before = tree(broken);
    rmSync(path.join(downloaded, "release.json"));
    const incomplete = await launch(["--vault", broken, "--yes"], decoyRelease.out);
    assert.notEqual(incomplete.code, 0);
    assert.match(incomplete.out, /release\.json is missing or linked\. Extract the complete installer ZIP and retry\. Nothing was changed\./);
    assert.deepEqual(tree(broken), before);
    const noVault = await launch([], decoyRelease.out);
    assert.notEqual(noVault.code, 0);
    assert.match(noVault.out, /Obsidian has no vault on this computer yet\. Open or create a vault in Obsidian once, or pass --vault <folder>\./);
    assert.doesNotMatch(noVault.out, /Press any key|\/dev\/tty/);
  });

  it("a packaged release with divergent metadata or payload never reaches the vault", async t => {
    const { root, vault, install } = createInstaller(t);
    const build = writeOrbitBuild(path.join(root, "build"));
    const release = packageRelease({ out: path.join(root, "release"), from: build, label: LABEL });
    const target = vault("Verified Vault");
    const before = tree(target);
    const descriptor = readFileSync(path.join(release.out, "release.json"), "utf8");
    for (const mutate of [
      d => { d.schema = 2; },
      d => { d.tag = "orbit-v0.1.0-dev.23"; },
      d => { d.pluginFiles["main.js"].sha256 = "0".repeat(64); },
      d => { d.assets[d.archive].size++; },
    ]) {
      const data = JSON.parse(descriptor);
      mutate(data);
      const bytes = JSON.stringify(data);
      writeFileSync(path.join(release.out, "release.json"), bytes);
      resum(release.out, "release.json", bytes);
      const result = await install(["--vault", target, "--offline", release.out, "--yes"], { env: NOWHERE });
      assert.equal(result.code, 5, result.out);
      assert.match(result.out, /release\.json/);
      assert.deepEqual(tree(target), before);
    }
  });

  it("the source installer validates a packaged --from release before applying its plan", async t => {
    const { root, vault } = createInstaller(t);
    const build = writeOrbitBuild(path.join(root, "build"));
    const release = packageRelease({ out: path.join(root, "release"), from: build, label: LABEL });
    const target = vault("Source Release");
    const args = [path.resolve(installerDir, "../orbit/install.mjs"), target, "--from", release.out, "--enable"];
    const before = tree(target);
    await run(process.execPath, [...args, "--dry-run"]);
    writeFileSync(path.join(release.out, "main.js"), "not the release");
    await assert.rejects(run(process.execPath, args), /SHA256SUMS mismatch/);
    assert.deepEqual(tree(target), before);
  });

  it("completes the full real build -> package-release -> release-draft -> offline install.sh pipeline end to end", { skip: !supported && "bash installer" }, async t => {
    const { install, root, vault } = createInstaller(t);
    const builtDir = path.join(root, "real-build");
    const releaseDir = path.join(root, "real-release");
    const manifest = JSON.parse(readFileSync(path.resolve(installerDir, "../orbit/manifest.json"), "utf8"));
    const tag = `orbit-v${manifest.version}`;

    await run(process.execPath, [BUILD_SCRIPT, "--out", builtDir], { cwd: REPO_ROOT });
    await run(process.execPath, [PACKAGE_SCRIPT, "--from", builtDir, "--out", releaseDir], { cwd: REPO_ROOT });
    await run(process.execPath, [RELEASE_DRAFT_SCRIPT, "files", tag, releaseDir], { cwd: REPO_ROOT });

    const target = vault("End To End Vault");
    const installed = await install(["--offline", releaseDir, "--vault", target, "--yes"], { script: path.join(releaseDir, "install.sh"), env: NOWHERE });
    assert.equal(installed.code, 0, installed.out);
    for (const file of BUILD_FILES) {
      assert.ok(readFileSync(path.join(target, ".obsidian", "plugins", "orbit", file)).equals(readFileSync(path.join(builtDir, file))), file);
    }
    assert.deepEqual(JSON.parse(readFileSync(path.join(target, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit"]);
  });

  it("defaults to one plugin, protects enabled dev.23 and leaves both data roots intact through install and removal", async t => {
    const { install, root, vault } = createInstaller(t);
    const release = packageRelease({ out: path.join(root, "release"), label: LABEL, from: writeOrbitBuild(path.join(root, "build")), edition: "orbit" }).out;
    const target = vault("Upgrade Test", {
      plugins: ["other-plugin", "orbit-identity"],
      files: {
        "plugins/orbit-identity/manifest.json": JSON.stringify({ id: "orbit-identity", version: "0.1.0-dev.23" }),
        "plugins/orbit-identity/main.js": "// legacy\n",
        "plugins/orbit-identity/data.json": '{"keep":1}\n',
        "plugins/orbit/data.json": '{"keep":2}\n',
      },
    });
    seedVaultData(target);
    const args = ["--vault", target, "--yes", "--offline", release];
    const enabled = tree(target);
    const blocked = await install(args);
    assert.equal(blocked.code, 1, blocked.out);
    assert.match(blocked.out, /legacy Orbit plugin orbit-identity enabled/);
    assert.deepEqual(tree(target), enabled);

    writeFileSync(path.join(target, ".obsidian", "community-plugins.json"), '["other-plugin"]\n');
    const before = tree(target);
    const added = await install(args);
    assert.equal(added.code, 0, added.out);
    assert.match(added.out, /one plugin with PDF export/i);
    assert.match(added.out, /Team spaces require Git/);
    assert.match(added.out, /Orbit\/ and Orbit-Ob\//);
    const installed = tree(target);
    assert.deepEqual(installed.Orbit, before.Orbit);
    assert.deepEqual(installed["Orbit-Ob"], before["Orbit-Ob"]);
    assert.deepEqual(installed[".obsidian"].plugins["orbit-identity"], before[".obsidian"].plugins["orbit-identity"]);
    assert.deepEqual(JSON.parse(installed[".obsidian"]["community-plugins.json"]), ["other-plugin", "orbit"]);
    const removed = await install(["--vault", target, "--yes", "--uninstall"]);
    assert.equal(removed.code, 0, removed.out);
    const after = tree(target);
    assert.deepEqual(JSON.parse(after[".obsidian"]["community-plugins.json"]), ["other-plugin"]);
    before[".obsidian"]["community-plugins.json"] = after[".obsidian"]["community-plugins.json"];
    assert.deepEqual(after, before);
  });

  it("Windows install.ps1 mirrors unified orbit edition without takeover, symmetric enabled-orbit guard, orbit.zip, manifest version check, dry-run preview and legacy hint", () => {
    const ps1 = readFileSync(PS1, "utf8");
    assert.ok(ps1.includes("[string]$Edition = 'orbit',"));
    assert.match(ps1, /one plugin with PDF export\. Team spaces require Git/);
    assert.ok(ps1.includes("orbit = [ordered]@{"));
    assert.ok(ps1.includes("TagPrefix = 'orbit-v'"));
    assert.ok(ps1.includes("Plugins = @('orbit')"));
    assert.ok(ps1.includes("RefusesEnabled = @('orbit')"));
    assert.ok(ps1.includes("function Assert-OrbitNoEnabledLegacy"));
    assert.equal(ps1.includes("Takeover"), false);
    assert.ok(ps1.includes('$_ -ceq "$id.zip"'));
    assert.ok(ps1.includes("carries manifest version"));
    assert.ok(ps1.includes("legacy single-archive release"));
    assert.ok(ps1.includes("community-plugins.json:"));
    assert.ok(ps1.includes("Assert-Vault $savedList"));
    assert.ok(ps1.includes("function Assert-EnabledUnchanged"));
    assert.ok(ps1.includes("function Stage-File"));
    assert.ok(ps1.includes("$script:PreservedList"));
    assert.ok(ps1.includes("keeping $enabledFile because it changed after the installer wrote it."));
    assert.ok(installerText("install.ps1", "orbit", `orbit-v${LABEL}`).includes(`\r\n$PinnedRelease = 'orbit-v${LABEL}'\r\n`));
  });
});

describe("unified Orbit in Obsidian dev source installer", () => {
  it("activates the built plugin only in the selected configuration folder", { tags: ["system.install-dev"] }, async t => {
    const { root, vault } = createInstaller(t);
    const build = writeOrbitBuild(path.join(root, "custom-build"));
    const target = vault("Custom Config");
    const original = tree(path.join(target, ".obsidian"));
    const config = path.join(target, ".dev");
    mkdirSync(config);
    const script = fileURLToPath(new URL("../../install.mjs", import.meta.url));
    await run(process.execPath, [script, target, "--config", ".dev", "--from", build, "--enable"]);
    assert.deepEqual(tree(path.join(target, ".obsidian")), original);
    assert.deepEqual(tree(path.join(config, "plugins", "orbit")), tree(build));
    assert.deepEqual(JSON.parse(readFileSync(path.join(config, "community-plugins.json"), "utf8")), ["orbit"]);
  });

  it("uses one read-only plan for dry-run and apply, preserves compact enabled lists, refuses enabled legacy plugins, leaves disabled legacy folders untouched, and enforces symmetric checkout guards", { tags: ["system.install-dev"] }, async t => {
    const { root, vault } = createInstaller(t);
    const buildV1 = writeOrbitBuild(path.join(root, "dev-v1"), LABEL);
    const buildV2 = writeOrbitBuild(path.join(root, "dev-v2"), "0.1.0-dev.25");

    await assert.rejects(run("/bin/bash", [ROOT_WRAPPER, "--suite", "orbit"]), error => /Usage: node install\.mjs/.test(error.stderr) && !error.stderr.includes("unbound"));
    await assert.rejects(
      run("/bin/bash", [ROOT_WRAPPER, "--suite", "orbit", vault("No Takeover Flag"), "--from", buildV1, "--takeover"]),
      error => /Usage: node install\.mjs/.test(error.stderr),
    );

    const target = vault("Dev Vault", { plugins: ["other-plugin"] });
    const dryBefore = tree(target);
    const dry = await run("/bin/bash", [ROOT_WRAPPER, target, "--from", buildV1, "--enable", "--dry-run"]);
    assert.match(dry.stdout, /Team spaces require Git/);
    assert.match(dry.stdout, /file {4}orbit\/main\.js/);
    assert.match(dry.stdout, /file {4}orbit\/manifest\.json/);
    assert.match(dry.stdout, /file {4}orbit\/styles\.css/);
    assert.match(dry.stdout, /community-plugins.json: enable orbit/);
    assert.match(dry.stdout, /Dry run: nothing was changed./);
    assert.deepEqual(tree(target), dryBefore);

    const fresh = await run("/bin/bash", [ROOT_WRAPPER, "--suite", "orbit", target, "--from", buildV1]);
    assert.match(fresh.stdout, /Installed orbit \(0\.1\.0-dev\.24\)/);
    assert.equal(readFileSync(path.join(target, ".obsidian", "plugins", "orbit", "main.js"), "utf8"), `// orbit ${LABEL}\n`);
    assert.equal(existsSync(path.join(target, ".obsidian", "plugins", "orbit", "data.json")), false);
    assert.deepEqual(JSON.parse(readFileSync(path.join(target, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin"]);

    const afterFresh = tree(target);
    await assert.rejects(
      run("/bin/bash", [ROOT_WRAPPER, "--suite", "orbit", target, "--from", buildV2, "--enable", "--dry-run"]),
      error => /Already installed/.test(error.stderr) && /--replace/.test(error.stderr),
    );
    await assert.rejects(
      run("/bin/bash", [ROOT_WRAPPER, "--suite", "orbit", target, "--from", buildV2, "--enable"]),
      error => /Already installed/.test(error.stderr) && /--replace/.test(error.stderr),
    );
    assert.deepEqual(tree(target), afterFresh);

    writeFileSync(path.join(target, ".obsidian", "plugins", "orbit", "data.json"), '{"networkOptIn":false,"keep":"yes"}\n');
    const compactEnabled = '["other-plugin","orbit"]';
    writeFileSync(path.join(target, ".obsidian", "community-plugins.json"), compactEnabled);
    const dryNoChange = await run("/bin/bash", [ROOT_WRAPPER, "--suite", "orbit", target, "--from", buildV2, "--replace", "--enable", "--dry-run"]);
    assert.match(dryNoChange.stdout, /community-plugins.json: no change/);
    const upgrade = await run("/bin/bash", [ROOT_WRAPPER, target, "--from", buildV2, "--replace", "--enable"]);
    assert.match(upgrade.stdout, /Installed orbit \(0\.1\.0-dev\.25\)/);
    assert.equal(readFileSync(path.join(target, ".obsidian", "plugins", "orbit", "main.js"), "utf8"), "// orbit 0.1.0-dev.25\n");
    assert.equal(readFileSync(path.join(target, ".obsidian", "plugins", "orbit", "data.json"), "utf8"), '{"networkOptIn":false,"keep":"yes"}\n');
    assert.equal(readFileSync(path.join(target, ".obsidian", "community-plugins.json"), "utf8"), compactEnabled);

    const enabledLegacyVault = vault("Dev Enabled Legacy", {
      plugins: ["other-plugin", "orbit-identity"],
      files: { "plugins/orbit-identity/main.js": "// team old\n", "plugins/orbit-identity/data.json": '{"identity":"kept"}\n' },
    });
    const enabledLegacyBefore = tree(enabledLegacyVault);
    for (const extra of [[], ["--dry-run"]]) {
      await assert.rejects(
        run("/bin/bash", [ROOT_WRAPPER, "--suite", "orbit", enabledLegacyVault, "--from", buildV1, "--enable", ...extra]),
        error => /legacy Orbit plugin orbit-identity enabled/.test(error.stderr) && /new vault/.test(error.stderr),
      );
      assert.deepEqual(tree(enabledLegacyVault), enabledLegacyBefore);
    }

    const disabledLegacyVault = vault("Dev Disabled Legacy", {
      plugins: ["other-plugin"],
      files: {
        "plugins/orbit-identity/main.js": "// disabled team\n",
        "plugins/orbit-identity/data.json": '{"team":"untouched"}\n',
        "plugins/orbit-personal/main.js": "// disabled personal\n",
        "plugins/orbit-personal/data.json": '{"personal":"untouched"}\n',
        "plugins/orbit-collab-extra/main.js": "// disabled extra\n",
      },
    });
    const disabledInstall = await run("/bin/bash", [ROOT_WRAPPER, "--suite", "orbit", disabledLegacyVault, "--from", buildV1, "--enable"]);
    assert.match(disabledInstall.stdout, /Installed orbit/);
    assert.deepEqual(tree(path.join(disabledLegacyVault, ".obsidian", "plugins", "orbit-identity")), {
      "data.json": '{"team":"untouched"}\n',
      "main.js": "// disabled team\n",
    });
    assert.deepEqual(tree(path.join(disabledLegacyVault, ".obsidian", "plugins", "orbit-personal")), {
      "data.json": '{"personal":"untouched"}\n',
      "main.js": "// disabled personal\n",
    });
    assert.deepEqual(tree(path.join(disabledLegacyVault, ".obsidian", "plugins", "orbit-collab-extra")), {
      "main.js": "// disabled extra\n",
    });
    assert.deepEqual(JSON.parse(readFileSync(path.join(disabledLegacyVault, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit"]);

    const teamBuilds = writeSuiteBuilds(root, EDITIONS.team.plugins);
    const personalBuilds = writeSuiteBuilds(root, ["orbit-personal", "orbit-board", "orbit-notify", "orbit-split-explorer", "orbit-pdf"]);
    const orbitEnabledVault = vault("Checkout Orbit Enabled", {
      plugins: ["other-plugin", "orbit"],
      files: { "plugins/orbit/main.js": "// orbit\n", "plugins/orbit/manifest.json": '{"id":"orbit","version":"0.1.0-dev.24"}', "plugins/orbit/styles.css": "/* css */\n" },
    });
    const orbitEnabledBefore = tree(orbitEnabledVault);
    await assert.rejects(
      run("/bin/bash", [ROOT_WRAPPER, "--suite", "collab", orbitEnabledVault, "--from", teamBuilds, "--replace", "--enable"]),
      error => /Orbit in Obsidian \(orbit\) enabled/.test(error.stderr),
    );
    assert.deepEqual(tree(orbitEnabledVault), orbitEnabledBefore);
    await assert.rejects(
      run("/bin/bash", [ROOT_WRAPPER, "--suite", "personal", orbitEnabledVault, "--from", personalBuilds, "--enable"]),
      error => /Orbit in Obsidian \(orbit\) enabled/.test(error.stderr),
    );
    assert.deepEqual(tree(orbitEnabledVault), orbitEnabledBefore);
  });

  it("a failed active-legacy preflight refuses the upgrade and leaves every vault file byte-identical", async t => {
    const { root, vault } = createInstaller(t);
    const build = writeOrbitBuild(path.join(root, "build"), "0.1.0-dev.25");
    const target = vault("Upgrade With Active Legacy", {
      plugins: ["other-plugin", "orbit-identity", "orbit-sync"],
      files: {
        "plugins/other-plugin/main.js": "// unrelated\n",
        "plugins/other-plugin/data.json": '{"custom":42}\n',
        "plugins/orbit-identity/main.js": "// legacy identity\n",
        "plugins/orbit-identity/data.json": '{"identity":"kept"}\n',
        "plugins/orbit-sync/main.js": "// legacy sync\n",
        "plugins/orbit/main.js": "// old orbit\n",
        "plugins/orbit/manifest.json": JSON.stringify({ id: "orbit", version: "0.1.0-dev.23" }),
        "plugins/orbit/styles.css": "/* old */\n",
        "plugins/orbit/data.json": '{"networkOptIn":true,"keep":"yes"}\n',
      },
    });
    mkdirSync(path.join(target, "Orbit", "private"), { recursive: true });
    mkdirSync(path.join(target, "Orbit-Ob", "private"), { recursive: true });
    mkdirSync(path.join(target, "Notes"), { recursive: true });
    writeFileSync(path.join(target, "Orbit", "private", "records.bin"), Buffer.from([0x00, 0xff, 0xfe, 0x80, 0x0a]));
    writeFileSync(path.join(target, "Orbit-Ob", "private", "local.bin"), Buffer.from([0xde, 0xad, 0xbe, 0xef]));
    writeFileSync(path.join(target, "Orbit", "Unrelated.md"), "My own note\n");
    writeFileSync(path.join(target, "Notes", "note.bin"), Buffer.from([0x80, 0xff, 0x00, 0x01]));

    const bytes = folder => {
      const out = {};
      for (const name of readdirSync(folder).sort()) {
        const full = path.join(folder, name);
        out[name] = statSync(full).isDirectory() ? bytes(full) : readFileSync(full).toString("base64");
      }
      return out;
    };
    const before = bytes(target);
    const installer = path.resolve(installerDir, "../orbit/install.mjs");
    for (const extra of [[], ["--dry-run"]]) {
      await assert.rejects(
        run(process.execPath, [installer, target, "--from", build, "--replace", "--enable", ...extra]),
        error => /legacy Orbit plugin orbit-identity enabled/.test(error.stderr)
          && /for a new vault/.test(error.stderr)
          && /Nothing was installed/.test(error.stderr),
      );
      assert.deepEqual(bytes(target), before);
    }
  });

  it("aborts and rolls back --suite personal --enable without discarding concurrent community-plugins.json edits", async t => {
    const { root, vault } = createInstaller(t);
    const personalIds = ["orbit-personal", "orbit-board", "orbit-notify", "orbit-split-explorer", "orbit-pdf"];
    const personalBuilds = writeSuiteBuilds(root, personalIds, "0.2.0");

    const freshVault = vault("Personal Sync Race Fresh", { plugins: ["other"] });
    const freshEnabled = path.join(freshVault, ".obsidian", "community-plugins.json");
    const syncedList = '["other","orbit","enabled-by-sync"]\n';
    const mkdirHook = [
      'import { renameSync, writeFileSync } from "node:fs"',
      'import files from "node:fs/promises"',
      'import { syncBuiltinESMExports } from "node:module"',
      "const { mkdir } = files",
      "let fired = false",
      'files.mkdir = async (...args) => { const res = await mkdir(...args); if (!fired && String(args[0]).endsWith("/plugins/orbit-personal")) { fired = true; const tmp = process.env.SYNC_TARGET + ".tmp"; writeFileSync(tmp, process.env.SYNC_BODY); renameSync(tmp, process.env.SYNC_TARGET); } return res; }',
      "syncBuiltinESMExports()",
    ].join(";");
    await assert.rejects(
      run("/bin/bash", [ROOT_WRAPPER, "--suite", "personal", freshVault, "--from", personalBuilds, "--enable"], {
        env: {
          ...process.env,
          SYNC_TARGET: freshEnabled,
          SYNC_BODY: syncedList,
          NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(mkdirHook)}`,
        },
      }),
      error => /Verification failed/.test(error.stderr) && /restored/.test(error.stderr),
    );
    assert.equal(readFileSync(freshEnabled, "utf8"), syncedList);
    assert.equal(existsSync(path.join(freshVault, ".obsidian", "plugins")), false);

    const upgradeVault = vault("Personal Sync Race Noop", {
      plugins: ["other", ...personalIds],
      files: Object.fromEntries(personalIds.flatMap(id => [
        [`plugins/${id}/main.js`, `// old ${id}\n`],
        [`plugins/${id}/manifest.json`, JSON.stringify({ id, version: "0.1.0" })],
        [`plugins/${id}/styles.css`, `/* old ${id} */\n`],
      ])),
    });
    const upgradeEnabled = path.join(upgradeVault, ".obsidian", "community-plugins.json");
    const renameHook = [
      'import { renameSync, writeFileSync } from "node:fs"',
      'import files from "node:fs/promises"',
      'import { syncBuiltinESMExports } from "node:module"',
      "const { rename } = files",
      "let fired = false",
      'files.rename = async (...args) => { const res = await rename(...args); if (!fired && String(args[1]).endsWith("/plugins/orbit-personal/main.js")) { fired = true; const tmp = process.env.SYNC_TARGET + ".tmp"; writeFileSync(tmp, process.env.SYNC_BODY); renameSync(tmp, process.env.SYNC_TARGET); } return res; }',
      "syncBuiltinESMExports()",
    ].join(";");
    await assert.rejects(
      run("/bin/bash", [ROOT_WRAPPER, "--suite", "personal", upgradeVault, "--from", personalBuilds, "--enable"], {
        env: {
          ...process.env,
          SYNC_TARGET: upgradeEnabled,
          SYNC_BODY: syncedList,
          NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(renameHook)}`,
        },
      }),
      error => /Verification failed/.test(error.stderr) && /restored/.test(error.stderr),
    );
    assert.equal(readFileSync(upgradeEnabled, "utf8"), syncedList);
    assert.equal(readFileSync(path.join(upgradeVault, ".obsidian", "plugins", "orbit-personal", "main.js"), "utf8"), "// old orbit-personal\n");

    for (const [label, plugins] of [["with-earlier-list", ["other"]], ["without-earlier-list", null]]) {
      const postVault = vault(`Personal Post Move ${label}`, { plugins });
      const postEnabled = path.join(postVault, ".obsidian", "community-plugins.json");
      const postSynced = '["other","enabled-by-sync"]\n';
      const postHook = [
        'import { renameSync, writeFileSync } from "node:fs"',
        'import files from "node:fs/promises"',
        'import { syncBuiltinESMExports } from "node:module"',
        "const { rename } = files",
        "let fired = false",
        'files.rename = async (...args) => { const res = await rename(...args); if (!fired && String(args[1]).endsWith("/community-plugins.json")) { fired = true; const tmp = process.env.SYNC_TARGET + ".tmp"; writeFileSync(tmp, process.env.SYNC_BODY); renameSync(tmp, process.env.SYNC_TARGET); } return res; }',
        "syncBuiltinESMExports()",
      ].join(";");
      await assert.rejects(
        run("/bin/bash", [ROOT_WRAPPER, "--suite", "personal", postVault, "--from", personalBuilds, "--enable"], {
          env: {
            ...process.env,
            SYNC_TARGET: postEnabled,
            SYNC_BODY: postSynced,
            NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(postHook)}`,
          },
        }),
        error => /Verification failed/.test(error.stderr) && /keeping the concurrent changes in community-plugins\.json/.test(error.stderr),
        label,
      );
      assert.equal(readFileSync(postEnabled, "utf8"), postSynced, label);
      assert.equal(existsSync(path.join(postVault, ".obsidian", "plugins")), false, label);
    }

    const isolatedDir = path.join(root, "isolated-personal");
    mkdirSync(isolatedDir);
    copyFileSync(path.resolve(installerDir, "../orbit-personal/install.mjs"), path.join(isolatedDir, "install.mjs"));
    const untouchedVault = vault("Personal Missing Lib", { plugins: ["other"] });
    const untouchedBefore = tree(untouchedVault);
    await assert.rejects(
      run(process.execPath, [path.join(isolatedDir, "install.mjs"), untouchedVault, "--from", personalBuilds, "--enable"]),
      error => /Missing shared installer library/.test(error.stderr) && /Nothing was installed/.test(error.stderr),
    );
    assert.deepEqual(tree(untouchedVault), untouchedBefore);
  });
});

describe("unified Orbit in Obsidian cross-platform shell installer", { skip: !supported && "bash installer" }, () => {
  it("installs offline from a packaged release and from an orbit.zip folder with zero network access, keeping data.json and never fabricating opt-in settings", { tags: ["system.install-offline", "system.install-network-opt-in"] }, async t => {
    const { install, root, vault } = createInstaller(t);
    const buildDir = writeOrbitBuild(path.join(root, "build"), LABEL);
    const release = packageRelease({ out: path.join(root, "release"), label: LABEL, from: buildDir, edition: "orbit" }).out;

    const freshVault = vault("Fresh Offline");
    const installed = await install(["--offline", release, "--vault", freshVault, "--yes"], { script: path.join(release, "install.sh"), env: NOWHERE });
    assert.equal(installed.code, 0, installed.out);
    assert.match(installed.out, /Orbit in Obsidian \(offline\) into/);
    assert.equal(readFileSync(path.join(freshVault, ".obsidian", "plugins", "orbit", "main.js"), "utf8"), `// orbit ${LABEL}\n`);
    assert.equal(existsSync(path.join(freshVault, ".obsidian", "plugins", "orbit", "data.json")), false);
    assert.deepEqual(JSON.parse(readFileSync(path.join(freshVault, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit"]);

    const plainOffline = path.join(root, "plain-offline");
    mkdirSync(plainOffline);
    const zipBytes = zipArchive([
      { name: "orbit/" },
      ...BUILD_FILES.map(n => ({ name: `orbit/${n}`, data: readFileSync(path.join(buildDir, n)) })),
    ]);
    writeFileSync(path.join(plainOffline, "orbit.zip"), zipBytes);
    writeFileSync(path.join(plainOffline, "SHA256SUMS"), `${sha256(zipBytes)}  orbit.zip\n`);

    const settings = '{"telemetry":false,"networkModules":["projects"],"projects":"Work","exclude":["Private"]}\n';
    const upgradeVault = vault("Upgrade OrbitZip", {
      plugins: ["other-plugin", "orbit"],
      files: {
        "plugins/orbit/main.js": "// old\n",
        "plugins/orbit/manifest.json": JSON.stringify({ id: "orbit", version: "0.1.0-dev.23" }),
        "plugins/orbit/styles.css": "/* old */\n",
        "plugins/orbit/data.json": settings,
      },
    });
    const up = await install(["--offline", plainOffline, "--vault", upgradeVault, "--yes"], { env: NOWHERE });
    assert.equal(up.code, 0, up.out);
    assert.match(up.out, /update {2}orbit 0.1.0-dev.23 -> 0.1.0-dev.24/);
    assert.equal(readFileSync(path.join(upgradeVault, ".obsidian", "plugins", "orbit", "main.js"), "utf8"), `// orbit ${LABEL}\n`);
    assert.equal(readFileSync(path.join(upgradeVault, ".obsidian", "plugins", "orbit", "data.json"), "utf8"), settings);
  });

  it("reinstalling the same offline archive over the same version keeps local settings, enabled state and unrelated plugins byte-for-byte", async t => {
    const { install, root, vault } = createInstaller(t);
    const buildDir = writeOrbitBuild(path.join(root, "build"), LABEL);
    const release = packageRelease({ out: path.join(root, "release"), label: LABEL, from: buildDir, edition: "orbit" }).out;
    const target = vault("Repeat Install", {
      plugins: ["other-plugin"],
      files: {
        "plugins/other-plugin/manifest.json": JSON.stringify({ id: "other-plugin", version: "1.2.3" }),
        "plugins/other-plugin/main.js": "// other-plugin\n",
        "plugins/other-plugin/data.json": '{"keep":"unrelated settings"}\n',
        "plugins/disabled-plugin/manifest.json": JSON.stringify({ id: "disabled-plugin", version: "1.0.0" }),
        "plugins/disabled-plugin/data.json": '{"disabled":true}\n',
      },
    });
    seedVaultData(target);
    writeFileSync(path.join(target, "Notes.md"), "My notes\n");
    const options = { script: path.join(release, "install.sh"), env: NOWHERE };
    const first = await install(["--offline", release, "--vault", target, "--yes"], options);
    assert.equal(first.code, 0, first.out);
    const settingsFile = path.join(target, ".obsidian", "plugins", "orbit", "data.json");
    writeFileSync(settingsFile, '{"networkOptIn":false,"theme":"quiet","nested":{"keep":[1,2,3]}}\n');

    const before = tree(target);
    const again = await install(["--offline", release, "--vault", target, "--yes"], options);
    assert.equal(again.code, 0, again.out);
    assert.match(again.out, /update {2}orbit 0\.1\.0-dev\.24 -> 0\.1\.0-dev\.24/);
    assert.match(again.out, /Installed Orbit in Obsidian\. Plugins: 1 total, 0 newly enabled\. Existing settings were kept\./);
    assert.equal(readFileSync(settingsFile, "utf8"), '{"networkOptIn":false,"theme":"quiet","nested":{"keep":[1,2,3]}}\n');
    assert.deepEqual(JSON.parse(readFileSync(path.join(target, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit"]);
    assert.deepEqual(tree(target), before, "reinstalling the same release leaves the whole vault byte-identical");
  });

  it("previews every planned install and uninstall file and community-plugins.json change in --dry-run without modifying the vault, and uninstalls retaining data.json and notes", { tags: ["system.install-dry-run", "system.uninstall-retain"] }, async t => {
    const { install, root, vault } = createInstaller(t);
    const buildDir = writeOrbitBuild(path.join(root, "build"), LABEL);
    const release = packageRelease({ out: path.join(root, "release"), label: LABEL, from: buildDir, edition: "orbit" }).out;

    const target = vault("Dry And Uninstall", {
      plugins: ["other-plugin"],
      files: { "plugins/orbit/data.json": '{"saved":42}\n' },
    });
    writeFileSync(path.join(target, "Notes.md"), "Keep my notes\n");
    const before = tree(target);

    const dryInstall = await install(["--edition", "orbit", "--offline", release, "--vault", target, "--dry-run", "--yes"]);
    assert.equal(dryInstall.code, 0, dryInstall.out);
    assert.match(dryInstall.out, /file {4}orbit\/main\.js/);
    assert.match(dryInstall.out, /file {4}orbit\/manifest\.json/);
    assert.match(dryInstall.out, /file {4}orbit\/styles\.css/);
    assert.match(dryInstall.out, /community-plugins.json: enable orbit/);
    assert.match(dryInstall.out, /Dry run: every archive was verified; nothing was changed./);
    assert.deepEqual(tree(target), before);

    assert.equal((await install(["--edition", "orbit", "--offline", release, "--vault", target, "--yes"])).code, 0);
    const afterInstall = tree(target);

    const dryUninstall = await install(["--edition", "orbit", "--uninstall", "--vault", target, "--dry-run", "--yes"]);
    assert.equal(dryUninstall.code, 0, dryUninstall.out);
    assert.match(dryUninstall.out, /remove orbit\/main\.js/);
    assert.match(dryUninstall.out, /remove orbit\/manifest\.json/);
    assert.match(dryUninstall.out, /remove orbit\/styles\.css/);
    assert.match(dryUninstall.out, /community-plugins.json: disable orbit/);
    assert.match(dryUninstall.out, /Dry run: nothing was changed./);
    assert.deepEqual(tree(target), afterInstall);

    const removed = await install(["--edition", "orbit", "--uninstall", "--vault", target, "--yes"]);
    assert.equal(removed.code, 0, removed.out);
    assert.deepEqual(JSON.parse(readFileSync(path.join(target, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin"]);
    assert.deepEqual(tree(path.join(target, ".obsidian", "plugins")), { orbit: { "data.json": '{"saved":42}\n' } });
    assert.equal(readFileSync(path.join(target, "Notes.md"), "utf8"), "Keep my notes\n");
  });

  it("refuses checksum tamper, path-traversal, symlink, manifest id mismatch, manifest version mismatch, and legacy single-archive releases without touching the vault", { tags: ["system.install-integrity", "system.install-legacy-single-archive"] }, async t => {
    const { install, root, vault } = createInstaller(t);
    const buildDir = writeOrbitBuild(path.join(root, "build"), LABEL);
    const release = packageRelease({ out: path.join(root, "release"), label: LABEL, from: buildDir, edition: "orbit" }).out;
    const arcName = `orbit-${LABEL}.zip`;

    const cases = {
      tamper: copyDir(release, path.join(root, "tamper")),
      traversal: copyDir(release, path.join(root, "traversal")),
      symlink: copyDir(release, path.join(root, "symlink")),
      badId: copyDir(release, path.join(root, "bad-id")),
      badVersion: copyDir(release, path.join(root, "bad-ver")),
      legacyNoSums: path.join(root, "legacy-no-sums"),
      legacySingleZip: path.join(root, "legacy-single-zip"),
    };

    writeFileSync(path.join(cases.tamper, arcName), "tampered bytes");

[Showing lines 1-836 of 1409 (50.0KB limit). Use offset=837 to continue.]