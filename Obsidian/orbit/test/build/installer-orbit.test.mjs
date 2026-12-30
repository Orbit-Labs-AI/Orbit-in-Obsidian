import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:https";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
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

const retiredServices = ["orbit-service", "orbit-core-service"].map(id => [
  id, id === "orbit-core-service" ? { ".orbit-personal-v1": "old" } : {}, { ["plugins/" + id + "/main.js"]: "// old service\n" }, id,
]);

function checkUpgrade(message, service) {
  if (service) {
    assert.ok(message.includes("plugins/" + service), message);
    assert.match(message, /cannot migrate this Team 0\.0\.1 vault directly/);
    assert.match(message, /full backup/);
    assert.doesNotMatch(message, /Personal|0\.0\.9/);
  } else {
    assert.match(message, /Personal 0\.0\.1 with its old store/);
    assert.match(message, /Upgrade to Orbit Personal 0\.0\.9/);
  }
}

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

  it("defaults to one plugin, installs beside enabled dev.23 without touching it, and leaves both data roots intact through install and removal", async t => {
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
    const before = tree(target);
    const added = await install(args);
    assert.equal(added.code, 0, added.out);
    assert.match(added.out, /one plugin with PDF export/i);
    assert.match(added.out, /Team spaces require Git/);
    assert.match(added.out, /Orbit\/ and Orbit-Ob\//);
    assert.match(added.out, /open the vault in Obsidian/);
    assert.match(added.out, /choose Switch in the status bar/);
    const installed = tree(target);
    assert.deepEqual(installed.Orbit, before.Orbit);
    assert.deepEqual(installed["Orbit-Ob"], before["Orbit-Ob"]);
    assert.deepEqual(installed[".obsidian"].plugins["orbit-identity"], before[".obsidian"].plugins["orbit-identity"]);
    assert.deepEqual(JSON.parse(installed[".obsidian"]["community-plugins.json"]), ["other-plugin", "orbit-identity", "orbit"]);
    assert.equal(installed[".obsidian"].plugins["orbit"]["main.js"], `// orbit ${LABEL}\n`);
    assert.equal(installed[".obsidian"].plugins["orbit"]["data.json"], '{"keep":2}\n');
    const removed = await install(["--vault", target, "--yes", "--uninstall"]);
    assert.equal(removed.code, 0, removed.out);
    const after = tree(target);
    assert.deepEqual(JSON.parse(after[".obsidian"]["community-plugins.json"]), ["other-plugin", "orbit-identity"]);
    assert.deepEqual(after[".obsidian"].plugins["orbit-identity"], before[".obsidian"].plugins["orbit-identity"]);
    before[".obsidian"]["community-plugins.json"] = after[".obsidian"]["community-plugins.json"];
    assert.deepEqual(after, before);
  });

  it("Windows install.ps1 mirrors unified orbit edition, installs beside legacy plugins, leaves a shared list alone, and keeps symmetric enabled-orbit guards, orbit.zip, manifest version check, dry-run preview and legacy hint", () => {
    const ps1 = readFileSync(PS1, "utf8");
    assert.ok(ps1.includes("[string]$Edition = 'orbit',"));
    assert.match(ps1, /one plugin with PDF export\. Team spaces require Git/);
    assert.ok(ps1.includes("orbit = [ordered]@{"));
    assert.ok(ps1.includes("TagPrefix = 'orbit-v'"));
    assert.ok(ps1.includes("Plugins = @('orbit')"));
    assert.ok(ps1.includes("RefusesEnabled = @('orbit')"));
    assert.ok(ps1.includes("function Assert-OrbitSupportedVault"));
    assert.ok(ps1.includes("function Test-OldSharedList"));
    assert.ok(ps1.includes("$BuildFiles = @('manifest.json', 'styles.css', 'main.js')"));
    assert.ok(ps1.includes("Personal 0.0.1 with its old store"));
    assert.ok(ps1.includes("cannot migrate this Team 0.0.1 vault directly"));
    assert.ok(ps1.includes("Orbit Personal"));
    assert.ok(ps1.includes("Orbit in Obsidian Personal"));
    assert.ok(ps1.includes("'collaboration'"));
    assert.ok(ps1.includes("ls-files"));
    assert.ok(ps1.includes("check-ignore"));
    assert.ok(ps1.includes("'styles.css', 'manifest.json', 'main.js'"));
    assert.ok(ps1.includes("Assert-SameFile (P $pluginsDir $id 'main.js')"));
    assert.ok(ps1.includes("this team shares its plugin list through Orbit Sync"));
    assert.ok(ps1.includes("choose Switch in the status bar"));
    assert.equal(ps1.includes("Assert-OrbitNoEnabledLegacy"), false);
    assert.equal(ps1.includes("legacy Orbit plugin $id enabled"), false);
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
  it("tells the user to enable Orbit before promising Switch unless --enable or Orbit is already enabled", { tags: ["system.install-dev"] }, async t => {
    const { root, vault } = createInstaller(t);
    const build = writeOrbitBuild(path.join(root, "next-step-build"), LABEL);
    const script = fileURLToPath(new URL("../../install.mjs", import.meta.url));

    const fresh = vault("Next Step Disabled", { plugins: ["other-plugin"] });
    const disabled = await run(process.execPath, [script, fresh, "--from", build]);
    assert.match(disabled.stdout, /Installed orbit/);
    assert.match(disabled.stdout, /enable Orbit in Settings > Community plugins \(or re-run this installer with --enable\)/);
    assert.ok(disabled.stdout.includes("enable Orbit") && disabled.stdout.indexOf("enable Orbit") < disabled.stdout.indexOf("choose Switch in the status bar"));
    assert.doesNotMatch(disabled.stdout, /^Next: open the vault in Obsidian; if old Orbit plugins are enabled, choose Switch in the status bar\.$/m);
    assert.deepEqual(JSON.parse(readFileSync(path.join(fresh, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin"]);

    const enabled = vault("Next Step Enabled", { plugins: ["other-plugin"] });
    const withEnable = await run(process.execPath, [script, enabled, "--from", build, "--enable"]);
    assert.match(withEnable.stdout, /Next: open the vault in Obsidian; if old Orbit plugins are enabled, choose Switch in the status bar\./);
    assert.deepEqual(JSON.parse(readFileSync(path.join(enabled, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit"]);

    const already = vault("Next Step Already On", { plugins: ["other-plugin", "orbit"] });
    const alreadyOn = await run(process.execPath, [script, already, "--from", build]);
    assert.match(alreadyOn.stdout, /Next: open the vault in Obsidian; if old Orbit plugins are enabled, choose Switch in the status bar\./);
    assert.deepEqual(JSON.parse(readFileSync(path.join(already, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit"]);
  });

  it("keeps the successful install and the enable-first next step when community-plugins.json is malformed or a symlink without --enable", { tags: ["system.install-dev"] }, async t => {
    const { root, vault } = createInstaller(t);
    const build = writeOrbitBuild(path.join(root, "next-step-race-build"), LABEL);
    const script = fileURLToPath(new URL("../../install.mjs", import.meta.url));
    const outside = path.join(root, "outside-plugins.json");
    writeFileSync(outside, '["other-plugin","orbit"]\n');
    const hook = [
      'import { rmSync, symlinkSync, writeFileSync } from "node:fs"',
      "const log = console.log",
      "let fired = false",
      "console.log = (...args) => {",
      '  if (!fired && String(args[0]).startsWith("Installed orbit")) {',
      "    fired = true",
      '    if (process.env.LIST_MODE === "symlink") { rmSync(process.env.LIST_TARGET); symlinkSync(process.env.LIST_OUTSIDE, process.env.LIST_TARGET) } else { writeFileSync(process.env.LIST_TARGET, process.env.LIST_BODY) }',
      "  }",
      "  return log.apply(console, args)",
      "}",
    ].join(";");
    for (const mode of ["malformed", "symlink"]) {
      const target = vault("Next Step " + mode, { plugins: ["other-plugin"] });
      const list = path.join(target, ".obsidian", "community-plugins.json");
      const result = await run(process.execPath, [script, target, "--from", build], {
        env: { ...process.env, NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(hook)}`, LIST_MODE: mode, LIST_TARGET: list, LIST_OUTSIDE: outside, LIST_BODY: "{not a list\n" },
      });
      assert.match(result.stdout, /Installed orbit/, mode);
      assert.match(result.stdout, /enable Orbit in Settings > Community plugins \(or re-run this installer with --enable\)/, mode);
      assert.doesNotMatch(result.stdout, /^Next: open the vault in Obsidian; if old Orbit plugins are enabled, choose Switch in the status bar\.$/m, mode);
      assert.equal(readFileSync(path.join(target, ".obsidian", "plugins", "orbit", "main.js"), "utf8"), `// orbit ${LABEL}\n`, mode);
      if (mode === "symlink") assert.equal(lstatSync(list).isSymbolicLink(), true, "the test symlinked the list after apply");
    }
  });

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

  it("uses one read-only plan for dry-run and apply, preserves compact enabled lists, installs beside enabled legacy plugins, leaves disabled legacy folders untouched, and enforces symmetric checkout guards", { tags: ["system.install-dev"] }, async t => {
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
      files: {
        "plugins/orbit-identity/manifest.json": '{"id":"orbit-identity","version":"0.1.0-dev.23"}',
        "plugins/orbit-identity/main.js": "// team old\n",
        "plugins/orbit-identity/data.json": '{"identity":"kept"}\n',
      },
    });
    const enabledLegacyBefore = tree(enabledLegacyVault);
    const legacyDry = await run("/bin/bash", [ROOT_WRAPPER, "--suite", "orbit", enabledLegacyVault, "--from", buildV1, "--enable", "--dry-run"]);
    assert.match(legacyDry.stdout, /community-plugins\.json: enable orbit/);
    assert.deepEqual(tree(enabledLegacyVault), enabledLegacyBefore);
    const enabledLegacyInstall = await run("/bin/bash", [ROOT_WRAPPER, "--suite", "orbit", enabledLegacyVault, "--from", buildV1, "--enable"]);
    assert.match(enabledLegacyInstall.stdout, /Installed orbit/);
    assert.match(enabledLegacyInstall.stdout, /choose Switch in the status bar/);
    assert.deepEqual(tree(path.join(enabledLegacyVault, ".obsidian", "plugins", "orbit-identity")), {
      "data.json": '{"identity":"kept"}\n',
      "main.js": "// team old\n",
      "manifest.json": '{"id":"orbit-identity","version":"0.1.0-dev.23"}',
    });
    assert.deepEqual(JSON.parse(readFileSync(path.join(enabledLegacyVault, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit-identity", "orbit"]);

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

  it("refuses unsupported Team and Personal 0.0.1 old stores, unreadable plugin lists and linked folders through install.mjs without touching the vault", async t => {
    const { root, vault } = createInstaller(t);
    const build = writeOrbitBuild(path.join(root, "build"), "0.1.0-dev.25");
    const installer = path.resolve(installerDir, "../orbit/install.mjs");
    const bytes = folder => {
      const out = {};
      for (const name of readdirSync(folder).sort()) {
        const full = path.join(folder, name);
        const st = lstatSync(full);
        out[name] = st.isSymbolicLink() ? { link: readlinkSync(full) } : st.isDirectory() ? bytes(full) : readFileSync(full).toString("base64");
      }
      return out;
    };

    for (const [name, rootFiles, files, service] of [
      ...retiredServices,
      ["Store V1", { "Orbit/store-v1.json": "{}\n" }, { "plugins/orbit-identity/main.js": "// old\n" }],
      ["Personal V1", { ".orbit-personal-v1": "old\n" }, { "plugins/orbit-personal/manifest.json": '{"id":"orbit-personal","version":"0.0.1"}' }],
      ["Real Personal Identity", {}, { "plugins/orbit-identity/manifest.json": JSON.stringify({ id: "orbit-identity", name: "Orbit Personal", version: "0.0.9" }), "plugins/orbit-identity/main.js": "// old\n" }],
      ["Real Personal Identity Alt", {}, { "plugins/orbit-identity/manifest.json": JSON.stringify({ id: "orbit-identity", name: "Orbit in Obsidian Personal", version: "0.0.5" }) }],
      ["Collaboration Store", { "Collaboration/store.json": JSON.stringify({ schema: 1, layout: 2, movedBy: "me" }) }, { "plugins/orbit-identity/main.js": "// old\n" }],
      ["Collaboration Store Case", { "collaboration/store.json": JSON.stringify({ schema: 1, layout: 2, movedBy: "me" }) }, {}],
    ]) {
      const target = vault(name, {
        plugins: ["other-plugin", "orbit-identity"],
        files: { ...files, "plugins/orbit-identity/data.json": '{"kept":true}\n' },
      });
      for (const [file, text] of Object.entries(rootFiles)) {
        mkdirSync(path.dirname(path.join(target, file)), { recursive: true });
        writeFileSync(path.join(target, file), text);
      }
      const before = bytes(target);
      for (const extra of [[], ["--dry-run"]]) {
        await assert.rejects(
          run(process.execPath, [installer, target, "--from", build, "--replace", "--enable", ...extra]),
          error => {
            checkUpgrade(error.stderr, service);
            return /Nothing was installed/.test(error.stderr);
          },
          name,
        );
        assert.deepEqual(bytes(target), before, name);
      }
    }

    for (const [name, configFile] of [
      ["Corrupt Identity Manifest", "plugins/orbit-identity/manifest.json"],
      ["Corrupt Personal Manifest", "plugins/orbit-personal/manifest.json"],
    ]) {
      const target = vault(name, { plugins: ["other-plugin"], files: { [configFile]: "{bad\n" } });
      const before = bytes(target);
      for (const extra of [[], ["--dry-run"]]) {
        await assert.rejects(
          run(process.execPath, [installer, target, "--from", build, "--replace", "--enable", ...extra]),
          error => /cannot be read as JSON/.test(error.stderr) && /Personal 0\.0\.1/.test(error.stderr) && /Nothing was installed/.test(error.stderr),
          name,
        );
        assert.deepEqual(bytes(target), before, name);
      }
    }

    const badList = vault("Unreadable List", {
      plugins: null,
      files: { "community-plugins.json": "{not a list\n", "plugins/orbit-identity/main.js": "// old\n" },
    });
    const badListBefore = bytes(badList);
    for (const extra of [["--enable"], []]) {
      const badListResult = await run(process.execPath, [installer, badList, "--from", build, "--replace", ...extra]).then(() => null, error => error);
      assert.ok(badListResult, "unreadable list must be refused: " + extra.join(" "));
      assert.match(badListResult.stderr, /must be a JSON array of plugin IDs/);
      assert.match(badListResult.stderr, /Nothing was installed/);
      assert.deepEqual(bytes(badList), badListBefore);
    }

    const outside = path.join(root, "linked-plugin-outside");
    mkdirSync(outside);
    const linked = vault("Linked Plugins", { plugins: ["other-plugin"] });
    mkdirSync(path.join(linked, ".obsidian", "plugins"));
    symlinkSync(outside, path.join(linked, ".obsidian", "plugins", "orbit"), "junction");
    const linkedBefore = bytes(linked);
    const linkedResult = await run(process.execPath, [installer, linked, "--from", build, "--replace", "--enable"]).then(() => null, error => error);
    assert.ok(linkedResult, "linked plugin folder must be refused");
    assert.match(linkedResult.stderr, /symlink|non-directory/);
    assert.deepEqual(bytes(linked), linkedBefore);
  });

  it("writes main.js last among program files and community-plugins.json last through install.mjs, refuses corrupt lists without --enable, and guards only team shared lists", { tags: ["system.install-dev"] }, async t => {
    const { root, vault } = createInstaller(t);
    const build = writeOrbitBuild(path.join(root, "dev-order"), LABEL);
    const script = fileURLToPath(new URL("../../install.mjs", import.meta.url));
    const target = vault("Dev Order Vault", {
      plugins: ["other-plugin", "orbit-identity"],
      files: { "plugins/orbit-identity/main.js": "// old\n", "plugins/orbit-identity/data.json": '{"old":1}\n' },
    });
    const log = path.join(root, "install-mjs-order.log");
    const hook = 'import { appendFileSync } from "node:fs"; import files from "node:fs/promises"; import { syncBuiltinESMExports } from "node:module"; const { rename } = files; files.rename = async (...args) => { appendFileSync(process.env.RENAME_LOG, String(args[1]) + "\\n"); return rename(...args); }; syncBuiltinESMExports();';
    const moved = await run(process.execPath, [script, target, "--from", build, "--enable"], {
      env: { ...process.env, RENAME_LOG: log, NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(hook)}` },
    });
    assert.match(moved.stdout, /Installed orbit/);
    assert.match(moved.stdout, /choose Switch in the status bar/);
    const moves = readFileSync(log, "utf8").split("\n").filter(Boolean).map(file => path.basename(file));
    assert.deepEqual(moves, ["styles.css", "manifest.json", "main.js", "community-plugins.json"]);
    assert.deepEqual(tree(path.join(target, ".obsidian", "plugins", "orbit-identity")), {
      "data.json": '{"old":1}\n',
      "main.js": "// old\n",
    });
    assert.deepEqual(JSON.parse(readFileSync(path.join(target, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit-identity", "orbit"]);

    const shared = vault("Dev Shared List", {
      plugins: ["other-plugin", "orbit-identity"],
      files: { "plugins/orbit-identity/main.js": "// old\n", "plugins/orbit-identity/data.json": '{"old":1}\n' },
    });
    mkdirSync(path.join(shared, ".git"));
    mkdirSync(path.join(shared, "Tools", "obsidian"), { recursive: true });
    writeFileSync(path.join(shared, "Tools", "obsidian", "sync.json"), "{}\n");
    writeFileSync(path.join(shared, ".gitignore"), "# BEGIN Orbit Sync: shared Obsidian files\n.obsidian/*\n!.obsidian/community-plugins.json\n# END Orbit Sync\n");
    const listBefore = readFileSync(path.join(shared, ".obsidian", "community-plugins.json"));
    const sharedBefore = tree(shared);
    const sharedDry = await run(process.execPath, [script, shared, "--from", build, "--enable", "--dry-run"]);
    assert.match(sharedDry.stdout, /community-plugins\.json: no change \(this team shares its plugin list through Orbit Sync\)/);
    assert.deepEqual(tree(shared), sharedBefore);
    const sharedMoved = await run(process.execPath, [script, shared, "--from", build, "--enable"]);
    assert.match(sharedMoved.stdout, /left unchanged because this team shares its plugin list through Orbit Sync/);
    assert.match(sharedMoved.stdout, /stop sharing the active plugin list/);
    assert.ok(readFileSync(path.join(shared, ".obsidian", "community-plugins.json")).equals(listBefore));
    assert.deepEqual(tree(path.join(shared, ".obsidian", "plugins", "orbit-identity")), sharedBefore[".obsidian"].plugins["orbit-identity"]);
    assert.equal(readFileSync(path.join(shared, ".obsidian", "plugins", "orbit", "main.js"), "utf8"), `// orbit ${LABEL}\n`);

    const slash = vault("Dev Slash Shared List", {
      plugins: ["other-plugin"],
      files: { "plugins/orbit-identity/main.js": "// old\n" },
    });
    mkdirSync(path.join(slash, ".git"));
    mkdirSync(path.join(slash, "Tools", "obsidian"), { recursive: true });
    writeFileSync(path.join(slash, "Tools", "obsidian", "sync.json"), "{}\n");
    writeFileSync(path.join(slash, ".gitignore"), ".obsidian/*\n!/.obsidian/community-plugins.json\n");
    const slashList = readFileSync(path.join(slash, ".obsidian", "community-plugins.json"));
    const slashRes = await run(process.execPath, [script, slash, "--from", build, "--enable"]);
    assert.match(slashRes.stdout, /left unchanged because this team shares its plugin list through Orbit Sync/);
    assert.ok(readFileSync(path.join(slash, ".obsidian", "community-plugins.json")).equals(slashList));

    const gitAvailable = await run("git", ["--version"]).then(() => true, () => false);
    if (gitAvailable) {
      const tracked = vault("Dev Tracked Team List", {
        plugins: ["other-plugin"],
        files: { "plugins/orbit-identity/main.js": "// old\n" },
      });
      mkdirSync(path.join(tracked, "Tools", "obsidian"), { recursive: true });
      writeFileSync(path.join(tracked, "Tools", "obsidian", "sync.json"), "{}\n");
      writeFileSync(path.join(tracked, ".gitignore"), ".obsidian\n");
      await run("git", ["init", "-q"], { cwd: tracked });
      await run("git", ["add", "-f", ".obsidian/community-plugins.json"], { cwd: tracked });
      const trackedList = readFileSync(path.join(tracked, ".obsidian", "community-plugins.json"));
      const trackedRes = await run(process.execPath, [script, tracked, "--from", build, "--enable"]);
      assert.match(trackedRes.stdout, /left unchanged because this team shares its plugin list through Orbit Sync/);
      assert.ok(readFileSync(path.join(tracked, ".obsidian", "community-plugins.json")).equals(trackedList));
    }

    const solo = vault("Dev Solo Git", {
      plugins: ["other-plugin"],
      files: { "plugins/orbit-identity/main.js": "// old\n" },
    });
    mkdirSync(path.join(solo, ".git"));
    writeFileSync(path.join(solo, ".gitignore"), ".obsidian\n");
    const soloRes = await run(process.execPath, [script, solo, "--from", build, "--enable"]);
    assert.match(soloRes.stdout, /choose Switch in the status bar/);
    assert.doesNotMatch(soloRes.stdout, /shares its plugin list/);
    assert.deepEqual(JSON.parse(readFileSync(path.join(solo, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit"]);

    const question = vault("Dev Question Pattern", {
      plugins: ["other-plugin"],
      files: { "plugins/orbit-identity/main.js": "// old\n" },
    });
    mkdirSync(path.join(question, ".git"));
    mkdirSync(path.join(question, "Tools", "obsidian"), { recursive: true });
    writeFileSync(path.join(question, "Tools", "obsidian", "sync.json"), "{}\n");
    writeFileSync(path.join(question, ".gitignore"), "?obsidian/community-plugins.json\n");
    const questionRes = await run(process.execPath, [script, question, "--from", build, "--enable"]);
    assert.match(questionRes.stdout, /choose Switch in the status bar/);
    assert.doesNotMatch(questionRes.stdout, /shares its plugin list/);
    assert.deepEqual(JSON.parse(readFileSync(path.join(question, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit"]);

    const collabFile = vault("Dev Collaboration File", {
      plugins: ["other-plugin"],
      files: { "plugins/orbit-identity/main.js": "// old\n" },
    });
    writeFileSync(path.join(collabFile, "Collaboration"), "not a folder\n");
    const collabFileRes = await run(process.execPath, [script, collabFile, "--from", build, "--enable"]);
    assert.match(collabFileRes.stdout, /choose Switch in the status bar/);
    assert.deepEqual(JSON.parse(readFileSync(path.join(collabFile, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit"]);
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

    const travZip = zipArchive([
      { name: "orbit/" },
      { name: "orbit/main.js", data: "x" },
      { name: "orbit/manifest.json", data: JSON.stringify({ id: "orbit", version: LABEL }) },
      { name: "orbit/styles.css", data: "" },
      { name: "orbit/../../escape.js", data: "evil" },
    ]);
    writeFileSync(path.join(cases.traversal, arcName), travZip);
    resum(cases.traversal, arcName, travZip);

    const symZip = zipArchive([
      { name: "orbit/" },
      { name: "orbit/main.js", data: "/etc/passwd", mode: 0o120777 },
      { name: "orbit/manifest.json", data: JSON.stringify({ id: "orbit", version: LABEL }) },
      { name: "orbit/styles.css", data: "" },
    ]);
    writeFileSync(path.join(cases.symlink, arcName), symZip);
    resum(cases.symlink, arcName, symZip);

    const idZip = zipArchive([
      { name: "orbit/" },
      { name: "orbit/main.js", data: "x" },
      { name: "orbit/manifest.json", data: JSON.stringify({ id: "orbit-board", version: LABEL }) },
      { name: "orbit/styles.css", data: "x" },
    ]);
    writeFileSync(path.join(cases.badId, arcName), idZip);
    resum(cases.badId, arcName, idZip);

    const verZip = zipArchive([
      { name: "orbit/" },
      { name: "orbit/main.js", data: "x" },
      { name: "orbit/manifest.json", data: JSON.stringify({ id: "orbit", version: "0.9.9" }) },
      { name: "orbit/styles.css", data: "x" },
    ]);
    writeFileSync(path.join(cases.badVersion, arcName), verZip);
    resum(cases.badVersion, arcName, verZip);

    mkdirSync(cases.legacyNoSums);
    const legacyZip = zipArchive([
      { name: "orbit-0.0.12/" },
      { name: "orbit-0.0.12/install.mjs", data: "console.log('legacy');" },
    ]);
    writeFileSync(path.join(cases.legacyNoSums, "orbit-personal-0.0.12.zip"), legacyZip);

    mkdirSync(cases.legacySingleZip);
    writeFileSync(path.join(cases.legacySingleZip, "orbit-0.0.12.zip"), legacyZip);
    writeFileSync(path.join(cases.legacySingleZip, "SHA256SUMS"), `${sha256(legacyZip)}  orbit-0.0.12.zip\n`);

    for (const [name, folder] of Object.entries(cases)) {
      const target = vault(`Safe ${name}`, { files: { "plugins/orbit/data.json": '{"untouched":true}\n' } });
      const before = tree(target);
      const res = await install(["--edition", "orbit", "--offline", folder, "--vault", target, "--yes"]);
      assert.notEqual(res.code, 0, `${name}: ${res.out}`);
      assert.match(res.out, /Nothing was changed/, name);
      assert.deepEqual(tree(target), before, name);
      assert.equal(existsSync(path.join(root, "escape.js")), false);
    }
    assert.match(
      (await install(["--edition", "orbit", "--offline", cases.legacyNoSums, "--vault", vault("Legacy Hint"), "--yes"])).out,
      /legacy single-archive release/,
    );
  });

  it("refuses downgrade unless --downgrade is passed, naming both versions", { tags: ["system.install-downgrade"] }, async t => {
    const { install, root, vault } = createInstaller(t);
    const buildDir = writeOrbitBuild(path.join(root, "build"), LABEL);
    const release = packageRelease({ out: path.join(root, "release"), label: LABEL, from: buildDir, edition: "orbit" }).out;

    const target = vault("Downgrade Guard", {
      plugins: ["other-plugin", "orbit"],
      files: {
        "plugins/orbit/manifest.json": JSON.stringify({ id: "orbit", version: "0.2.0" }),
        "plugins/orbit/main.js": "// newer\n",
        "plugins/orbit/styles.css": "/* newer */\n",
      },
    });
    const before = tree(target);

    const refused = await install(["--edition", "orbit", "--offline", release, "--vault", target, "--yes"]);
    assert.equal(refused.code, 1, refused.out);
    assert.match(refused.out, /orbit 0.2.0 -> 0.1.0-dev.24/);
    assert.match(refused.out, /--downgrade/);
    assert.match(refused.out, /Nothing was changed/);
    assert.deepEqual(tree(target), before);

    const allowed = await install(["--edition", "orbit", "--offline", release, "--vault", target, "--yes", "--downgrade"]);
    assert.equal(allowed.code, 0, allowed.out);
    assert.match(allowed.out, /downgrade orbit 0.2.0 -> 0.1.0-dev.24/);
    assert.equal(readFileSync(path.join(target, ".obsidian", "plugins", "orbit", "main.js"), "utf8"), `// orbit ${LABEL}\n`);
  });

  it("validates one snapshot of community-plugins.json and rolls back only installer-owned files on concurrent sync replacement", { tags: ["system.install-recovery"] }, async t => {
    const { install, root, vault } = createInstaller(t);
    const buildDir = writeOrbitBuild(path.join(root, "build"), LABEL);
    const orbitRelease = packageRelease({ out: path.join(root, "release-orbit"), label: LABEL, from: buildDir, edition: "orbit" }).out;
    const teamRelease = packageRelease({ out: path.join(root, "release-team"), label: "0.2.0", from: writeSuiteBuilds(root, EDITIONS.team.plugins, "0.2.0"), edition: "team" }).out;
    const personalRelease = packageRelease({ out: path.join(root, "release-personal"), label: "0.2.0", from: writeSuiteBuilds(root, EDITIONS.personal.plugins, "0.2.0"), edition: "personal" }).out;

    const cpBin = path.join(root, "sync-cp-bin");
    mkdirSync(cpBin);
    writeFileSync(path.join(cpBin, "cp"), [
      "#!/bin/sh",
      'for last in "$@"; do :; done',
      'case "$last" in',
      "  */backup/community-plugins.json)",
      '    if [ ! -e "$SYNC_DONE" ]; then',
      '      : > "$SYNC_DONE"',
      '      printf "%s\n" "$SYNC_JSON" > "$ENABLED_LIST.sync-tmp"',
      '      /bin/mv -f "$ENABLED_LIST.sync-tmp" "$ENABLED_LIST"',
      "    fi",
      "    ;;",
      "esac",
      'exec /bin/cp "$@"',
      "",
    ].join("\n"), { mode: 0o755 });

    const orbitTarget = vault("Sync Race Orbit With Legacy", {
      plugins: ["other-plugin"],
      files: { "plugins/orbit-sync/main.js": "// disabled sync\n" },
    });
    const orbitRace = await install(["--edition", "orbit", "--offline", orbitRelease, "--vault", orbitTarget, "--yes"], {
      env: {
        PATH: cpBin + path.delimiter + process.env.PATH,
        ENABLED_LIST: path.join(orbitTarget, ".obsidian", "community-plugins.json"),
        SYNC_JSON: '["other-plugin","orbit-sync"]',
        SYNC_DONE: path.join(root, "done-orbit"),
      },
    });
    assert.equal(orbitRace.code, 0, orbitRace.out);
    assert.match(orbitRace.out, /choose Switch in the status bar/);
    assert.equal(readFileSync(path.join(orbitTarget, ".obsidian", "plugins", "orbit-sync", "main.js"), "utf8"), "// disabled sync\n");
    assert.deepEqual(JSON.parse(readFileSync(path.join(orbitTarget, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit-sync", "orbit"]);

    for (const [edition, release] of [["team", teamRelease], ["personal", personalRelease]]) {
      const legacyTarget = vault(`Sync Race ${edition} With Orbit`, { plugins: ["other-plugin"] });
      const legacyRace = await install(["--edition", edition, "--offline", release, "--vault", legacyTarget, "--yes"], {
        env: {
          PATH: cpBin + path.delimiter + process.env.PATH,
          ENABLED_LIST: path.join(legacyTarget, ".obsidian", "community-plugins.json"),
          SYNC_JSON: '["other-plugin","orbit"]',
          SYNC_DONE: path.join(root, `done-${edition}`),
        },
      });
      assert.equal(legacyRace.code, 1, `${edition}: ${legacyRace.out}`);
      assert.match(legacyRace.out, /Orbit in Obsidian \(orbit\) enabled/, edition);
      assert.match(legacyRace.out, /Nothing was changed/, edition);
      assert.equal(existsSync(path.join(legacyTarget, ".obsidian", "plugins")), false, edition);
      assert.deepEqual(JSON.parse(readFileSync(path.join(legacyTarget, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit"]);
    }

    const mvBin = path.join(root, "sync-mv-bin");
    mkdirSync(mvBin);
    writeFileSync(path.join(mvBin, "mv"), [
      "#!/bin/sh",
      'for last in "$@"; do :; done',
      '/bin/mv "$@" || exit 1',
      'case "$last" in',
      "  */plugins/orbit/main.js)",
      '    if [ ! -e "$SYNC_DONE" ]; then',
      '      : > "$SYNC_DONE"',
      '      printf "%s\n" "$SYNC_JSON" > "$ENABLED_LIST.sync-tmp"',
      '      /bin/mv -f "$ENABLED_LIST.sync-tmp" "$ENABLED_LIST"',
      "    fi",
      "    ;;",
      "esac",
      "",
    ].join("\n"), { mode: 0o755 });

    const noopTarget = vault("Sync Race Noop Upgrade", {
      plugins: ["other-plugin", "orbit"],
      files: {
        "plugins/orbit/main.js": "// old orbit\n",
        "plugins/orbit/manifest.json": JSON.stringify({ id: "orbit", version: "0.1.0-dev.23" }),
        "plugins/orbit/styles.css": "/* old orbit */\n",
      },
    });
    seedVaultData(noopTarget);
    const restored = tree(noopTarget);
    const noopRace = await install(["--offline", orbitRelease, "--vault", noopTarget, "--yes"], {
      env: {
        PATH: mvBin + path.delimiter + process.env.PATH,
        ENABLED_LIST: path.join(noopTarget, ".obsidian", "community-plugins.json"),
        SYNC_JSON: '["other-plugin","orbit","orbit-sync"]',
        SYNC_DONE: path.join(root, "done-noop"),
      },
    });
    assert.equal(noopRace.code, 1, noopRace.out);
    assert.match(noopRace.out, /changed during installation/);
    assert.match(noopRace.out, /previous installation was restored/);
    restored[".obsidian"]["community-plugins.json"] = '["other-plugin","orbit","orbit-sync"]\n';
    assert.deepEqual(tree(noopTarget), restored);

    const stageBin = path.join(root, "sync-stage-bin");
    mkdirSync(stageBin);
    writeFileSync(path.join(stageBin, "cp"), [
      "#!/bin/sh",
      'prev=""; last=""; for arg in "$@"; do prev="$last"; last="$arg"; done',
      '/bin/cp "$@" || exit 1',
      'case "$prev:$last" in',
      "  */next-list:*/.obsidian/.orbit-new.*)",
      '    if [ ! -e "$SYNC_DONE" ]; then',
      '      : > "$SYNC_DONE"',
      '      printf "%s\n" "$SYNC_JSON" > "$ENABLED_LIST.sync-tmp"',
      '      /bin/mv -f "$ENABLED_LIST.sync-tmp" "$ENABLED_LIST"',
      "    fi",
      "    ;;",
      "esac",
      "",
    ].join("\n"), { mode: 0o755 });

    const stageTarget = vault("Sync Race Staged List", {
      plugins: ["other-plugin"],
      files: {
        "plugins/orbit/main.js": "// old orbit\n",
        "plugins/orbit/manifest.json": JSON.stringify({ id: "orbit", version: "0.1.0-dev.23" }),
        "plugins/orbit/styles.css": "/* old orbit */\n",
      },
    });
    const stageRace = await install(["--edition", "orbit", "--offline", orbitRelease, "--vault", stageTarget, "--yes"], {
      env: {
        PATH: stageBin + path.delimiter + process.env.PATH,
        ENABLED_LIST: path.join(stageTarget, ".obsidian", "community-plugins.json"),
        SYNC_JSON: '["other-plugin","enabled-by-sync"]',
        SYNC_DONE: path.join(root, "done-stage"),
      },
    });
    assert.equal(existsSync(path.join(root, "done-stage")), true, stageRace.out);
    assert.equal(stageRace.code, 1, stageRace.out);
    assert.match(stageRace.out, /changed during installation/);
    assert.equal(readFileSync(path.join(stageTarget, ".obsidian", "plugins", "orbit", "main.js"), "utf8"), "// old orbit\n");
    assert.deepEqual(JSON.parse(readFileSync(path.join(stageTarget, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "enabled-by-sync"]);

    const postMvBin = path.join(root, "sync-post-mv-bin");
    mkdirSync(postMvBin);
    writeFileSync(path.join(postMvBin, "mv"), [
      "#!/bin/sh",
      'for last in "$@"; do :; done',
      '/bin/mv "$@" || exit 1',
      'case "$last" in',
      "  */.obsidian/community-plugins.json)",
      '    if [ ! -e "$SYNC_DONE" ]; then',
      '      : > "$SYNC_DONE"',
      '      printf "%s\n" "$SYNC_JSON" > "$ENABLED_LIST.sync-tmp"',
      '      /bin/mv -f "$ENABLED_LIST.sync-tmp" "$ENABLED_LIST"',
      "    fi",
      "    ;;",
      "esac",
      "",
    ].join("\n"), { mode: 0o755 });

    const postWithList = vault("Sync Race Post List Move With Earlier", {
      plugins: ["other-plugin"],
      files: {
        "plugins/orbit/main.js": "// old orbit\n",
        "plugins/orbit/manifest.json": JSON.stringify({ id: "orbit", version: "0.1.0-dev.23" }),
        "plugins/orbit/styles.css": "/* old orbit */\n",
      },
    });
    const postWithRes = await install(["--edition", "orbit", "--offline", orbitRelease, "--vault", postWithList, "--yes"], {
      env: {
        PATH: postMvBin + path.delimiter + process.env.PATH,
        ENABLED_LIST: path.join(postWithList, ".obsidian", "community-plugins.json"),
        SYNC_JSON: '["other-plugin","enabled-by-sync"]',
        SYNC_DONE: path.join(root, "done-post-with"),
      },
    });
    assert.equal(existsSync(path.join(root, "done-post-with")), true, postWithRes.out);
    assert.equal(postWithRes.code, 1, postWithRes.out);
    assert.match(postWithRes.out, /keeping .*community-plugins\.json/);
    assert.equal(readFileSync(path.join(postWithList, ".obsidian", "plugins", "orbit", "main.js"), "utf8"), "// old orbit\n");
    assert.deepEqual(JSON.parse(readFileSync(path.join(postWithList, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "enabled-by-sync"]);

    const postWithoutList = vault("Sync Race Post List Move Without Earlier", { plugins: null });
    const postWithoutRes = await install(["--edition", "orbit", "--offline", orbitRelease, "--vault", postWithoutList, "--yes"], {
      env: {
        PATH: postMvBin + path.delimiter + process.env.PATH,
        ENABLED_LIST: path.join(postWithoutList, ".obsidian", "community-plugins.json"),
        SYNC_JSON: '["enabled-by-sync"]',
        SYNC_DONE: path.join(root, "done-post-without"),
      },
    });
    assert.equal(existsSync(path.join(root, "done-post-without")), true, postWithoutRes.out);
    assert.equal(postWithoutRes.code, 1, postWithoutRes.out);
    assert.match(postWithoutRes.out, /keeping .*community-plugins\.json/);
    assert.equal(existsSync(path.join(postWithoutList, ".obsidian", "plugins", "orbit")), false);
    assert.deepEqual(JSON.parse(readFileSync(path.join(postWithoutList, ".obsidian", "community-plugins.json"), "utf8")), ["enabled-by-sync"]);
  });

  it("installs beside enabled legacy plugins without touching them, allows disabled legacy folders untouched, enforces symmetric Team/Personal refusal when orbit is enabled, and allows clean Orbit-only uninstall from a mixed vault", { tags: ["system.install-mixed-guard"] }, async t => {
    const { install, root, vault } = createInstaller(t);
    const buildDir = writeOrbitBuild(path.join(root, "build"), LABEL);
    const orbitRelease = packageRelease({ out: path.join(root, "release-orbit"), label: LABEL, from: buildDir, edition: "orbit" }).out;
    const teamRelease = packageRelease({ out: path.join(root, "release-team"), label: "0.2.0", from: writeSuiteBuilds(root, EDITIONS.team.plugins, "0.2.0"), edition: "team" }).out;
    const personalRelease = packageRelease({ out: path.join(root, "release-personal"), label: "0.2.0", from: writeSuiteBuilds(root, EDITIONS.personal.plugins, "0.2.0"), edition: "personal" }).out;

    const unknownTakeover = await install(["--edition", "orbit", "--takeover", "--offline", orbitRelease, "--vault", vault("No Takeover"), "--yes"]);
    assert.notEqual(unknownTakeover.code, 0, unknownTakeover.out);
    assert.match(unknownTakeover.out, /unknown option --takeover/);

    for (const [label, legacyId] of [["team", "orbit-identity"], ["personal", "orbit-personal"], ["collab", "orbit-collab"], ["collab-prefix", "orbit-collab-extra"]]) {
      const target = vault(`Enabled ${label}`, {
        plugins: ["other-plugin", legacyId],
        files: {
          [`plugins/${legacyId}/main.js`]: "// legacy\n",
          [`plugins/${legacyId}/manifest.json`]: JSON.stringify({ id: legacyId, version: "0.1.0-dev.23" }),
          [`plugins/${legacyId}/styles.css`]: "/* legacy */\n",
          [`plugins/${legacyId}/data.json`]: `{"from":"${label}"}\n`,
        },
      });
      writeFileSync(path.join(target, "Kept.md"), "Kept note\n");
      const before = tree(target);
      const installed = await install(["--edition", "orbit", "--offline", orbitRelease, "--vault", target, "--yes"]);
      assert.equal(installed.code, 0, `${label}: ${installed.out}`);
      assert.match(installed.out, /open the vault in Obsidian/, label);
      assert.match(installed.out, /choose Switch in the status bar/, label);
      const after = tree(target);
      assert.deepEqual(after[".obsidian"].plugins[legacyId], before[".obsidian"].plugins[legacyId], label);
      assert.equal(after["Kept.md"], "Kept note\n", label);
      assert.deepEqual(JSON.parse(after[".obsidian"]["community-plugins.json"]), ["other-plugin", legacyId, "orbit"], label);
      assert.equal(after[".obsidian"].plugins.orbit["main.js"], `// orbit ${LABEL}\n`, label);
      assert.equal(after[".obsidian"].plugins.orbit["data.json"] ?? null, null, label);
    }

    const disabledLegacyVault = vault("Disabled Legacy Folders", {
      plugins: ["other-plugin"],
      files: {
        "plugins/orbit-identity/main.js": "// disabled team\n",
        "plugins/orbit-identity/manifest.json": '{"id":"orbit-identity","version":"0.0.1"}',
        "plugins/orbit-identity/data.json": '{"team":1}\n',
        "plugins/orbit-personal/main.js": "// disabled personal\n",
        "plugins/orbit-personal/data.json": '{"personal":2}\n',
        "plugins/orbit-collab-sync/main.js": "// disabled extra\n",
      },
    });
    writeFileSync(path.join(disabledLegacyVault, "Project.md"), "Sacred user note\n");
    const installedOverDisabled = await install(["--edition", "orbit", "--offline", orbitRelease, "--vault", disabledLegacyVault, "--yes"]);
    assert.equal(installedOverDisabled.code, 0, installedOverDisabled.out);
    assert.deepEqual(JSON.parse(readFileSync(path.join(disabledLegacyVault, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit"]);
    assert.deepEqual(tree(path.join(disabledLegacyVault, ".obsidian", "plugins", "orbit-identity")), {
      "data.json": '{"team":1}\n',
      "main.js": "// disabled team\n",
      "manifest.json": '{"id":"orbit-identity","version":"0.0.1"}',
    });
    assert.deepEqual(tree(path.join(disabledLegacyVault, ".obsidian", "plugins", "orbit-personal")), {
      "data.json": '{"personal":2}\n',
      "main.js": "// disabled personal\n",
    });
    assert.deepEqual(tree(path.join(disabledLegacyVault, ".obsidian", "plugins", "orbit-collab-sync")), {
      "main.js": "// disabled extra\n",
    });
    assert.equal(readFileSync(path.join(disabledLegacyVault, "Project.md"), "utf8"), "Sacred user note\n");

    const orbitFirstVault = vault("Orbit First");
    assert.equal((await install(["--edition", "orbit", "--offline", orbitRelease, "--vault", orbitFirstVault, "--yes"])).code, 0);
    const orbitFirstBefore = tree(orbitFirstVault);
    for (const [name, args, options] of [
      ["packaged-team", ["--offline", teamRelease, "--vault", orbitFirstVault, "--yes"], { script: path.join(teamRelease, "install.sh") }],
      ["explicit-team", ["--edition", "team", "--offline", teamRelease, "--vault", orbitFirstVault, "--yes"]],
      ["team-dry-run", ["--edition", "team", "--offline", teamRelease, "--vault", orbitFirstVault, "--dry-run", "--yes"]],
      ["personal", ["--edition", "personal", "--offline", personalRelease, "--vault", orbitFirstVault, "--yes"]],
      ["personal-dry-run", ["--edition", "personal", "--offline", personalRelease, "--vault", orbitFirstVault, "--dry-run", "--yes"]],
    ]) {
      const blocked = await install(args, options);
      assert.equal(blocked.code, 1, `${name}: ${blocked.out}`);
      assert.match(blocked.out, /Orbit in Obsidian \(orbit\) enabled/, name);
      assert.match(blocked.out, /--edition orbit --uninstall/, name);
      assert.match(blocked.out, /Nothing was changed/, name);
      assert.deepEqual(tree(orbitFirstVault), orbitFirstBefore, name);
    }

    const mixedVault = vault("Mixed Vault Recovery", {
      plugins: ["other-plugin", "orbit", "orbit-sync", "orbit-personal"],
      files: {
        "plugins/orbit/main.js": "// orbit\n",
        "plugins/orbit/manifest.json": JSON.stringify({ id: "orbit", version: LABEL }),
        "plugins/orbit/styles.css": "/* orbit */\n",
        "plugins/orbit/data.json": '{"orbitSaved":true}\n',
        "plugins/orbit-sync/main.js": "// sync\n",
        "plugins/orbit-sync/manifest.json": '{"id":"orbit-sync","version":"0.0.1"}',
        "plugins/orbit-sync/data.json": '{"syncSaved":1}\n',
        "plugins/orbit-personal/main.js": "// personal\n",
        "plugins/orbit-personal/data.json": '{"personalSaved":2}\n',
      },
    });
    writeFileSync(path.join(mixedVault, "MixedNote.md"), "Keep mixed note\n");
    const mixedBefore = tree(mixedVault);

    const mixedDry = await install(["--edition", "orbit", "--uninstall", "--dry-run", "--vault", mixedVault, "--yes"]);
    assert.equal(mixedDry.code, 0, mixedDry.out);
    assert.match(mixedDry.out, /remove orbit\/main\.js/);
    assert.match(mixedDry.out, /community-plugins.json: disable orbit/);
    assert.deepEqual(tree(mixedVault), mixedBefore);

    const mixedRemoved = await install(["--edition", "orbit", "--uninstall", "--vault", mixedVault, "--yes"]);
    assert.equal(mixedRemoved.code, 0, mixedRemoved.out);
    assert.deepEqual(JSON.parse(readFileSync(path.join(mixedVault, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit-sync", "orbit-personal"]);
    assert.deepEqual(tree(path.join(mixedVault, ".obsidian", "plugins", "orbit")), { "data.json": '{"orbitSaved":true}\n' });
    assert.deepEqual(tree(path.join(mixedVault, ".obsidian", "plugins", "orbit-sync")), {
      "data.json": '{"syncSaved":1}\n',
      "main.js": "// sync\n",
      "manifest.json": '{"id":"orbit-sync","version":"0.0.1"}',
    });
    assert.deepEqual(tree(path.join(mixedVault, ".obsidian", "plugins", "orbit-personal")), {
      "data.json": '{"personalSaved":2}\n',
      "main.js": "// personal\n",
    });
    assert.equal(readFileSync(path.join(mixedVault, "MixedNote.md"), "utf8"), "Keep mixed note\n");

    const switchVault = vault("Switch Orbit To Team", {
      plugins: ["other-plugin", "orbit"],
      files: {
        "plugins/orbit/main.js": "// orbit\n",
        "plugins/orbit/manifest.json": JSON.stringify({ id: "orbit", version: LABEL }),
        "plugins/orbit/styles.css": "/* orbit */\n",
        "plugins/orbit/data.json": '{"keepOrbitData":1}\n',
      },
    });
    assert.equal((await install(["--edition", "orbit", "--uninstall", "--vault", switchVault, "--yes"])).code, 0);
    const teamAfterUninstall = await install(["--edition", "team", "--offline", teamRelease, "--vault", switchVault, "--yes"]);
    assert.equal(teamAfterUninstall.code, 0, teamAfterUninstall.out);
    assert.deepEqual(tree(path.join(switchVault, ".obsidian", "plugins", "orbit")), { "data.json": '{"keepOrbitData":1}\n' });

    const teamVault = vault("Team Managed Vault", {
      plugins: ["other-plugin"],
      files: { "plugins/orbit/main.js": "// orbit\n", "plugins/orbit/manifest.json": JSON.stringify({ id: "orbit", version: LABEL }), "plugins/orbit/styles.css": "/* css */\n" },
      marker: "Tools/obsidian/sync.json",
    });
    const teamInstallRefused = await install(["--edition", "orbit", "--offline", orbitRelease, "--vault", teamVault, "--yes"]);
    assert.equal(teamInstallRefused.code, 1, teamInstallRefused.out);
    assert.match(teamInstallRefused.out, /Team spaces require Git/);
    assert.match(teamInstallRefused.out, /--team-vault/);
    const teamUninstallRefused = await install(["--edition", "orbit", "--uninstall", "--vault", teamVault, "--yes"]);
    assert.equal(teamUninstallRefused.code, 1, teamUninstallRefused.out);
    assert.match(teamUninstallRefused.out, /removes nothing here/);
  });

  it("selects latest stable orbit-v*, named version, --pre, and prerelease PINNED_RELEASE over HTTPS", { tags: ["system.install-version"] }, async t => {
    const openssl = await run("openssl", ["version"]).then(() => true, () => false);
    if (!openssl) return t.skip("openssl is not available to make a test certificate");
    const { install, root, vault } = createInstaller(t);
    const stableRel = packageRelease({ out: path.join(root, "rel-stable"), label: STABLE, from: writeOrbitBuild(path.join(root, "b-stable"), STABLE), edition: "orbit" }).out;
    const preRel = packageRelease({ out: path.join(root, "rel-pre"), label: LABEL, from: writeOrbitBuild(path.join(root, "b-pre"), LABEL), edition: "orbit" }).out;

    const certs = mkdtempSync(path.join(root, "certs-"));
    await run("openssl", [
      "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
      "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1",
      "-keyout", path.join(certs, "key.pem"), "-out", path.join(certs, "cert.pem"),
    ]);

    const releaseDirs = { [`orbit-v${STABLE}`]: stableRel, [`orbit-v${LABEL}`]: preRel };
    const releases = [
      { tag_name: "orbit-collab-v9.9.9", prerelease: false, draft: false },
      { tag_name: "orbit-personal-v9.9.9", prerelease: false, draft: false },
      { tag_name: `orbit-v${STABLE}`, prerelease: false, draft: false },
      { tag_name: `orbit-v${LABEL}`, prerelease: true, draft: false },
      { tag_name: "orbit-v0.1.0-dev.99", prerelease: true, draft: true },
    ];
    const server = createServer(
      { key: readFileSync(path.join(certs, "key.pem")), cert: readFileSync(path.join(certs, "cert.pem")) },
      (req, res) => {
        const url = new URL(req.url, "https://127.0.0.1");
        const send = (status, body, type = "application/json") => { res.writeHead(status, { "content-type": type }); res.end(body); };
        if (url.pathname === `/repos/${ORBIT.repository}/releases`) return send(200, JSON.stringify(releases));
        const tagged = url.pathname.match(new RegExp(`^/repos/${ORBIT.repository}/releases/tags/(.+)$`));
        if (tagged) {
          const tag = decodeURIComponent(tagged[1]);
          const dir = releaseDirs[tag];
          if (!dir) return send(404, "{}");
          return send(200, JSON.stringify({ tag_name: tag, assets: readdirSync(dir).map((name, i) => ({ id: i + 1, name })) }));
        }
        const dl = url.pathname.match(new RegExp(`^/${ORBIT.repository}/releases/download/([^/]+)/(.+)$`));
        if (dl) {
          const dir = releaseDirs[decodeURIComponent(dl[1])];
          const file = decodeURIComponent(dl[2]);
          if (dir && existsSync(path.join(dir, file))) return send(200, readFileSync(path.join(dir, file)), "application/octet-stream");
        }
        return send(404, "{}");
      },
    );
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));

    const base = `https://127.0.0.1:${server.address().port}`;
    const env = { ORBIT_INSTALL_API: base, ORBIT_INSTALL_WEB: base, CURL_CA_BUNDLE: path.join(certs, "cert.pem"), SSL_CERT_FILE: path.join(certs, "cert.pem") };

    const vStable = vault("Net Stable");
    const rStable = await install(["--vault", vStable, "--yes"], { env });
    assert.equal(rStable.code, 0, rStable.out);
    assert.match(rStable.out, /Orbit in Obsidian \(orbit-v0\.0\.9\)/);
    assert.equal(JSON.parse(readFileSync(path.join(vStable, ".obsidian", "plugins", "orbit", "manifest.json"), "utf8")).version, STABLE);

    const vPre = vault("Net Pre");
    const rPre = await install(["--edition", "orbit", "--pre", "--vault", vPre, "--yes"], { env });
    assert.equal(rPre.code, 0, rPre.out);
    assert.match(rPre.out, /Orbit in Obsidian \(orbit-v0\.1\.0-dev\.24\)/);

    const vPinned = vault("Net Pinned");
    const unpacked = preRel;
    const rPinned = await install(["--vault", vPinned, "--yes"], { env, script: path.join(unpacked, "install.sh") });
    assert.equal(rPinned.code, 0, rPinned.out);
    assert.match(rPinned.out, /Orbit in Obsidian \(orbit-v0\.1\.0-dev\.24\)/);

    const vOverride = vault("Net Override");
    const rOverride = await install(["--version", STABLE, "--vault", vOverride, "--yes"], { env, script: path.join(unpacked, "install.sh") });
    assert.equal(rOverride.code, 0, rOverride.out);
    assert.match(rOverride.out, /Orbit in Obsidian \(orbit-v0\.0\.9\)/);
  });

  it("discovers vault via obsidian.json and refuses to modify a vault while Obsidian has it open", { tags: ["system.install-launcher"] }, async t => {
    const { home, install, root, vault } = createInstaller(t);
    const buildDir = writeOrbitBuild(path.join(root, "build"), LABEL);
    const release = packageRelease({ out: path.join(root, "release"), label: LABEL, from: buildDir, edition: "orbit" }).out;

    const one = vault("Auto Vault");
    const auto = await install(["--offline", release, "--yes"], { script: path.join(release, "install.sh"), homeDir: home("h-one", { a: { path: one } }) });
    assert.equal(auto.code, 0, auto.out);
    assert.ok(existsSync(path.join(one, ".obsidian", "plugins", "orbit", "main.js")));

    const open = vault("Open Vault");
    const before = tree(open);
    const bin = path.join(root, "pgrep-bin");
    mkdirSync(bin);
    writeFileSync(path.join(bin, "pgrep"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    const blocked = await install(["--offline", release, "--vault", open, "--yes"], {
      script: path.join(release, "install.sh"),
      homeDir: home("h-open", { a: { path: open, open: true } }),
      env: { PATH: bin + path.delimiter + process.env.PATH },
    });
    assert.equal(blocked.code, 3, blocked.out);
    assert.match(blocked.out, /Obsidian is running with this vault open/);
    assert.deepEqual(tree(open), before);
    const closed = await install(["--offline", release, "--yes"], {
      script: path.join(release, "install.sh"),
      homeDir: home("h-closed", { a: { path: open, open: false } }),
    });
    assert.equal(closed.code, 0, closed.out);
    assert.deepEqual(tree(path.join(open, ".obsidian", "plugins", "orbit")), tree(buildDir));
  });

  it("handles unified orbit guards, disabled-legacy install and mixed-vault uninstall cleanly under macOS osascript fallback when python3 is unavailable", { skip: process.platform !== "darwin" }, async t => {
    const { install, root, vault } = createInstaller(t);
    const buildDir = writeOrbitBuild(path.join(root, "build"), LABEL);
    const release = packageRelease({ out: path.join(root, "release"), label: LABEL, from: buildDir, edition: "orbit" }).out;
    const noPy = path.join(root, "no-python");
    mkdirSync(noPy);
    writeFileSync(path.join(noPy, "python3"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    const env = { PATH: noPy + path.delimiter + process.env.PATH };

    const enabledLegacy = vault("Osascript Enabled Legacy", {
      plugins: ["other-plugin", "orbit-identity"],
      files: { "plugins/orbit-identity/main.js": "// old\n", "plugins/orbit-identity/data.json": '{"old":1}\n' },
    });
    const enabledLegacyBefore = tree(enabledLegacy);
    const beside = await install(["--edition", "orbit", "--offline", release, "--vault", enabledLegacy, "--yes"], { env });
    assert.equal(beside.code, 0, beside.out);
    assert.match(beside.out, /choose Switch in the status bar/);
    assert.deepEqual(tree(path.join(enabledLegacy, ".obsidian", "plugins", "orbit-identity")), enabledLegacyBefore[".obsidian"].plugins["orbit-identity"]);
    assert.deepEqual(JSON.parse(readFileSync(path.join(enabledLegacy, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit-identity", "orbit"]);

    const target = vault("Osascript Disabled Legacy", {
      plugins: ["other-plugin"],
      files: { "plugins/orbit-identity/main.js": "// disabled\n", "plugins/orbit-identity/data.json": '{"keep":true}\n' },
    });
    const before = tree(target);
    const dry = await install(["--edition", "orbit", "--offline", release, "--vault", target, "--dry-run", "--yes"], { env });
    assert.equal(dry.code, 0, dry.out);
    assert.match(dry.out, /community-plugins.json: enable orbit/);
    assert.deepEqual(tree(target), before);
    const ok = await install(["--edition", "orbit", "--offline", release, "--vault", target, "--yes"], { env });
    assert.equal(ok.code, 0, ok.out);
    assert.deepEqual(JSON.parse(readFileSync(path.join(target, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit"]);
    assert.deepEqual(tree(path.join(target, ".obsidian", "plugins", "orbit-identity")), { "data.json": '{"keep":true}\n', "main.js": "// disabled\n" });

    writeFileSync(path.join(target, ".obsidian", "community-plugins.json"), '["other-plugin","orbit","orbit-identity"]\n');
    const un = await install(["--edition", "orbit", "--uninstall", "--vault", target, "--yes"], { env });
    assert.equal(un.code, 0, un.out);
    assert.deepEqual(JSON.parse(readFileSync(path.join(target, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit-identity"]);
  });

  it("installs beside enabled Team and Personal plugins without changing them and leaves a shared team list untouched", { tags: ["system.install-mixed-guard"] }, async t => {
    const { install, root, vault } = createInstaller(t);
    const release = packageRelease({ out: path.join(root, "release"), label: LABEL, from: writeOrbitBuild(path.join(root, "build")), edition: "orbit" }).out;
    for (const [label, ids] of [["team", ["orbit-identity", "orbit-sync", "orbit-board"]], ["personal", ["orbit-personal", "orbit-board", "orbit-pdf"]]]) {
      const target = vault(`Beside ${label}`, {
        plugins: ["other-plugin", ...ids],
        files: Object.fromEntries(ids.flatMap(id => [
          [`plugins/${id}/main.js`, `// ${id}\n`],
          [`plugins/${id}/manifest.json`, JSON.stringify({ id, version: "0.1.0-dev.23" })],
          [`plugins/${id}/styles.css`, `/* ${id} */\n`],
          [`plugins/${id}/data.json`, `{"id":"${id}"}\n`],
        ])),
      });
      writeFileSync(path.join(target, "Kept.md"), "Kept note\n");
      const before = tree(target);
      const res = await install(["--edition", "orbit", "--offline", release, "--vault", target, "--yes"]);
      assert.equal(res.code, 0, `${label}: ${res.out}`);
      assert.match(res.out, /open the vault in Obsidian/, label);
      assert.match(res.out, /choose Switch in the status bar/, label);
      const after = tree(target);
      for (const id of ids) assert.deepEqual(after[".obsidian"].plugins[id], before[".obsidian"].plugins[id], `${label} ${id}`);
      assert.equal(after["Kept.md"], "Kept note\n");
      assert.deepEqual(JSON.parse(after[".obsidian"]["community-plugins.json"]), ["other-plugin", ...ids, "orbit"], label);
      assert.equal(after[".obsidian"].plugins.orbit["main.js"], `// orbit ${LABEL}\n`, label);
    }

    const shared = vault("Shared Team List", {
      plugins: ["other-plugin", "orbit-identity"],
      files: { "plugins/orbit-identity/main.js": "// old\n", "plugins/orbit-identity/data.json": '{"team":1}\n' },
      marker: "Tools/obsidian/sync.json",
    });
    mkdirSync(path.join(shared, ".git"));
    writeFileSync(path.join(shared, ".gitignore"), "# BEGIN Orbit Sync: shared Obsidian files\n.obsidian/*\n!.obsidian/community-plugins.json\n# END Orbit Sync\n");
    const listBefore = readFileSync(path.join(shared, ".obsidian", "community-plugins.json"));
    const sharedBefore = tree(shared);
    const dry = await install(["--edition", "orbit", "--offline", release, "--vault", shared, "--team-vault", "--dry-run", "--yes"]);
    assert.equal(dry.code, 0, dry.out);
    assert.match(dry.out, /community-plugins\.json: no change \(this team shares its plugin list through Orbit Sync\)/);
    assert.deepEqual(tree(shared), sharedBefore);
    const sharedRes = await install(["--edition", "orbit", "--offline", release, "--vault", shared, "--team-vault", "--yes"]);
    assert.equal(sharedRes.code, 0, sharedRes.out);
    assert.match(sharedRes.out, /left unchanged because this team shares its plugin list through Orbit Sync/);
    assert.match(sharedRes.out, /stop sharing the active plugin list/);
    assert.ok(readFileSync(path.join(shared, ".obsidian", "community-plugins.json")).equals(listBefore));
    assert.deepEqual(tree(path.join(shared, ".obsidian", "plugins", "orbit-identity")), sharedBefore[".obsidian"].plugins["orbit-identity"]);
    assert.equal(readFileSync(path.join(shared, ".obsidian", "plugins", "orbit", "main.js"), "utf8"), `// orbit ${LABEL}\n`);

    const local = vault("Local Team List", {
      plugins: ["other-plugin", "orbit-identity"],
      files: { "plugins/orbit-identity/main.js": "// old\n", "plugins/orbit-identity/data.json": '{"team":1}\n' },
      marker: "Tools/obsidian/sync.json",
    });
    mkdirSync(path.join(local, ".git"));
    writeFileSync(path.join(local, ".gitignore"), ".obsidian/\n");
    const localRes = await install(["--edition", "orbit", "--offline", release, "--vault", local, "--team-vault", "--yes"]);
    assert.equal(localRes.code, 0, localRes.out);
    assert.match(localRes.out, /choose Switch in the status bar/);
    assert.deepEqual(JSON.parse(readFileSync(path.join(local, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit-identity", "orbit"]);

    const collabFile = vault("Team Collaboration File", {
      plugins: ["other-plugin"],
      files: { "plugins/orbit-identity/main.js": "// old\n" },
      marker: "Tools/obsidian/sync.json",
    });
    writeFileSync(path.join(collabFile, "Collaboration"), "not a folder\n");
    const collabFileRes = await install(["--edition", "orbit", "--offline", release, "--vault", collabFile, "--team-vault", "--yes"]);
    assert.equal(collabFileRes.code, 0, collabFileRes.out);
    assert.match(collabFileRes.out, /choose Switch in the status bar/);
    assert.deepEqual(JSON.parse(readFileSync(path.join(collabFile, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit"]);

    const slash = vault("Shared Slash Team List", {
      plugins: ["other-plugin", "orbit-identity"],
      files: { "plugins/orbit-identity/main.js": "// old\n" },
      marker: "Tools/obsidian/sync.json",
    });
    mkdirSync(path.join(slash, ".git"));
    writeFileSync(path.join(slash, ".gitignore"), ".obsidian/*\n!/.obsidian/community-plugins.json\n");
    const slashList = readFileSync(path.join(slash, ".obsidian", "community-plugins.json"));
    const slashRes = await install(["--edition", "orbit", "--offline", release, "--vault", slash, "--team-vault", "--yes"]);
    assert.equal(slashRes.code, 0, slashRes.out);
    assert.match(slashRes.out, /left unchanged because this team shares its plugin list through Orbit Sync/);
    assert.ok(readFileSync(path.join(slash, ".obsidian", "community-plugins.json")).equals(slashList));

    const override = vault("Team Override Local List", {
      plugins: ["other-plugin"],
      files: { "plugins/orbit-identity/main.js": "// old\n" },
      marker: "Tools/obsidian/sync.json",
    });
    mkdirSync(path.join(override, ".git"));
    writeFileSync(path.join(override, ".gitignore"), "!.obsidian/community-plugins.json\n.obsidian/community-plugins.json\n");
    const overrideRes = await install(["--edition", "orbit", "--offline", release, "--vault", override, "--team-vault", "--yes"]);
    assert.equal(overrideRes.code, 0, overrideRes.out);
    assert.match(overrideRes.out, /choose Switch in the status bar/);
    assert.deepEqual(JSON.parse(readFileSync(path.join(override, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit"]);

    const gitAvailable = await run("git", ["--version"]).then(() => true, () => false);
    if (gitAvailable) {
      const tracked = vault("Tracked Team List", {
        plugins: ["other-plugin", "orbit-identity"],
        files: { "plugins/orbit-identity/main.js": "// old\n" },
        marker: "Tools/obsidian/sync.json",
      });
      writeFileSync(path.join(tracked, ".gitignore"), ".obsidian\n");
      await run("git", ["init", "-q"], { cwd: tracked });
      await run("git", ["add", "-f", ".obsidian/community-plugins.json"], { cwd: tracked });
      const trackedList = readFileSync(path.join(tracked, ".obsidian", "community-plugins.json"));
      const trackedRes = await install(["--edition", "orbit", "--offline", release, "--vault", tracked, "--team-vault", "--yes"]);
      assert.equal(trackedRes.code, 0, trackedRes.out);
      assert.match(trackedRes.out, /left unchanged because this team shares its plugin list through Orbit Sync/);
      assert.ok(readFileSync(path.join(tracked, ".obsidian", "community-plugins.json")).equals(trackedList));
    }
  });

  it("still refuses unsupported Team and Personal 0.0.1 stores, unreadable plugin lists and linked folders with an actionable sentence", { tags: ["system.install-mixed-guard"] }, async t => {
    const { install, root, vault } = createInstaller(t);
    const release = packageRelease({ out: path.join(root, "release"), label: LABEL, from: writeOrbitBuild(path.join(root, "build")), edition: "orbit" }).out;
    for (const [name, marker] of [["V1 Store", "Orbit/store-v1.json"], ["Personal V1", ".orbit-personal-v1"]]) {
      const target = vault(name, { plugins: ["other-plugin"] });
      mkdirSync(path.dirname(path.join(target, marker)), { recursive: true });
      writeFileSync(path.join(target, marker), "{}\n");
      const before = tree(target);
      const res = await install(["--edition", "orbit", "--offline", release, "--vault", target, "--yes"]);
      assert.notEqual(res.code, 0, res.out);
      assert.match(res.out, /Personal 0\.0\.1 with its old store/);
      assert.match(res.out, /Upgrade to Orbit Personal 0\.0\.9/);
      assert.match(res.out, /Nothing was changed/);
      assert.deepEqual(tree(target), before);
    }
    for (const [name, rootFiles, files, service] of [
      ...retiredServices,
      ["Real Personal Identity", {}, { "plugins/orbit-identity/manifest.json": JSON.stringify({ id: "orbit-identity", name: "Orbit Personal", version: "0.0.9" }) }],
      ["Real Personal Identity Alt", {}, { "plugins/orbit-identity/manifest.json": JSON.stringify({ id: "orbit-identity", name: "Orbit in Obsidian Personal", version: "0.0.5" }) }],
      ["Real Personal Store", { "Collaboration/store.json": JSON.stringify({ schema: 1, layout: 2, movedBy: "me" }) }, {}],
      ["Real Personal Store Case", { "collaboration/store.json": JSON.stringify({ schema: 1, layout: 2, movedBy: "me" }) }, {}],
    ]) {
      const target = vault(name, { plugins: ["other-plugin"], files });
      for (const [file, text] of Object.entries(rootFiles)) {
        mkdirSync(path.dirname(path.join(target, file)), { recursive: true });
        writeFileSync(path.join(target, file), text);
      }
      const before = tree(target);
      const res = await install(["--edition", "orbit", "--offline", release, "--vault", target, "--yes"]);
      assert.notEqual(res.code, 0, `${name}: ${res.out}`);
      checkUpgrade(res.out, service);
      assert.match(res.out, /Nothing was changed/, name);
      assert.deepEqual(tree(target), before, name);
    }
    for (const [name, manifest] of [
      ["Corrupt Personal Manifest", "plugins/orbit-personal/manifest.json"],
      ["Corrupt Identity Manifest", "plugins/orbit-identity/manifest.json"],
    ]) {
      const target = vault(name, { plugins: ["other-plugin"], files: { [manifest]: "{bad\n" } });
      const before = tree(target);
      const res = await install(["--edition", "orbit", "--offline", release, "--vault", target, "--yes"]);
      assert.notEqual(res.code, 0, `${name}: ${res.out}`);
      assert.match(res.out, /cannot be read as JSON/, name);
      assert.match(res.out, /Personal 0\.0\.1/, name);
      assert.match(res.out, /Nothing was changed/, name);
      assert.deepEqual(tree(target), before, name);
    }
    const bad = vault("Bad List", { plugins: null, files: { "community-plugins.json": "{bad\n" } });
    const badBefore = tree(bad);
    const badRes = await install(["--edition", "orbit", "--offline", release, "--vault", bad, "--yes"]);
    assert.notEqual(badRes.code, 0, badRes.out);
    assert.match(badRes.out, /not a list of plugin IDs/);
    assert.deepEqual(tree(bad), badBefore);
    const outside = path.join(root, "outside-folder");
    mkdirSync(outside);
    const linked = vault("Linked Plugins Folder", { plugins: ["other-plugin"] });
    symlinkSync(outside, path.join(linked, ".obsidian", "plugins"), "junction");
    const linkedBefore = tree(linked);
    const linkedRes = await install(["--edition", "orbit", "--offline", release, "--vault", linked, "--yes"]);
    assert.notEqual(linkedRes.code, 0, linkedRes.out);
    assert.match(linkedRes.out, /symbolic link|is a link/);
    assert.deepEqual(tree(linked), linkedBefore);
  });

  it("moves main.js into place last in install.sh so an interrupted install leaves a whole old or new program", { tags: ["system.install-recovery"] }, async t => {
    const { install, root, vault } = createInstaller(t);
    const release = packageRelease({ out: path.join(root, "release"), label: LABEL, from: writeOrbitBuild(path.join(root, "build")), edition: "orbit" }).out;
    const bin = path.join(root, "order-bin");
    mkdirSync(bin);
    const log = path.join(root, "mv-order.log");
    writeFileSync(path.join(bin, "mv"), `#!/bin/sh\nfor last in "$@"; do :; done\nprintf '%s\\n' "$last" >> '${log}'\nexec /bin/mv "$@"\n`, { mode: 0o755 });
    const target = vault("Order Vault", { plugins: ["other-plugin"] });
    const res = await install(["--edition", "orbit", "--offline", release, "--vault", target, "--yes"], {
      env: { PATH: bin + path.delimiter + process.env.PATH },
    });
    assert.equal(res.code, 0, res.out);
    const moves = readFileSync(log, "utf8").split("\n").filter(Boolean).map(file => path.basename(file));
    assert.deepEqual(moves, ["styles.css", "manifest.json", "main.js", "community-plugins.json"]);
  });
});
