import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:https";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { BUILD_FILES, EDITIONS, RELEASE_DESCRIPTOR_FILE } from "../../installer/editions.mjs";
import { installerText, packageRelease, zipArchive } from "../../installer/package-release.mjs";
import { verifyFiles } from "../../../scripts/release-draft.mjs";
import { INSTALL, PS1, createInstaller, installerDir, run, supported, tree } from "./helpers/one-step-installer.mjs";

const ORBIT = EDITIONS.orbit;
const LABEL = "0.1.0-dev.24";
const STABLE = "0.0.9";
const ROOT_WRAPPER = path.resolve(installerDir, "../install.sh");
const ORBIT_DEV_INSTALLER = path.resolve(installerDir, "../orbit/install.mjs");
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
  it("packages deterministic single-plugin outputs, launchers, release.json and SHA256SUMS verified by release-draft.mjs", t => {
    const { root } = createInstaller(t);
    const buildDir = writeOrbitBuild(path.join(root, "flat-build"), LABEL);
    const first = packageRelease({ out: path.join(root, "rel-1"), label: LABEL, from: buildDir, edition: "orbit" });
    const second = packageRelease({ out: path.join(root, "rel-2"), label: LABEL, from: buildDir, edition: "orbit" });

    assert.equal(first.tag, `orbit-v${LABEL}`);
    assert.deepEqual(first.files, second.files);
    for (const file of first.files) {
      assert.ok(readFileSync(path.join(first.out, file)).equals(readFileSync(path.join(second.out, file))), file);
    }

    verifyFiles(LABEL, first.out);

    const descriptor = JSON.parse(readFileSync(path.join(first.out, RELEASE_DESCRIPTOR_FILE), "utf8"));
    assert.equal(descriptor.schema, 1);
    assert.equal(descriptor.id, "orbit");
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
    assert.ok(descriptor.assets["orbit-installer-macos-linux.zip"]);
    assert.ok(descriptor.assets["orbit-installer-windows.zip"]);

    const sh = readFileSync(path.join(first.out, "install.sh"), "utf8");
    const ps1 = readFileSync(path.join(first.out, "install.ps1"), "utf8");
    assert.match(sh, /^EDITION_DEFAULT="orbit"$/m);
    assert.match(sh, new RegExp(`^PINNED_RELEASE="orbit-v${LABEL.replace(/\./g, "\\.")}"$`, "m"));
    assert.match(ps1, /^ {2}\[string\]\$Edition = 'orbit',\r?$/m);
    assert.ok(ps1.includes("$PinnedRelease = 'orbit-v" + LABEL + "'"));

    const stableBuild = writeOrbitBuild(path.join(root, "stable-build"), "0.1.0");
    const stableRel = packageRelease({ out: path.join(root, "rel-stable"), label: "0.1.0", from: stableBuild, edition: "orbit" });
    verifyFiles("0.1.0", stableRel.out);
    assert.match(readFileSync(path.join(stableRel.out, "install.sh"), "utf8"), /^PINNED_RELEASE=""$/m);
    assert.equal(JSON.parse(readFileSync(path.join(stableRel.out, RELEASE_DESCRIPTOR_FILE), "utf8")).prerelease, false);

    const mismatched = writeOrbitBuild(path.join(root, "mismatch-build"), "0.9.9");
    assert.throws(() => packageRelease({ out: path.join(root, "rel-bad"), label: LABEL, from: mismatched, edition: "orbit" }), /expected 0.1.0-dev.24/);
  });

  it("Windows install.ps1 mirrors unified orbit edition, takeover, orbit.zip, manifest version check, dry-run preview and legacy hint", () => {
    const ps1 = readFileSync(PS1, "utf8");
    assert.ok(ps1.includes("orbit = [ordered]@{"));
    assert.ok(ps1.includes("TagPrefix = 'orbit-v'"));
    assert.ok(ps1.includes("Plugins = @('orbit')"));
    assert.ok(ps1.includes("[switch]$Takeover"));
    assert.ok(ps1.includes('$_ -ceq "$id.zip"'));
    assert.ok(ps1.includes("carries manifest version"));
    assert.ok(ps1.includes("legacy single-archive release"));
    assert.ok(ps1.includes("community-plugins.json:"));
    assert.ok(installerText("install.ps1", "orbit", `orbit-v${LABEL}`).includes(`\n$PinnedRelease = 'orbit-v${LABEL}'\n`));
  });
});

describe("unified Orbit in Obsidian dev source installer", () => {
  it("installs from a local build checkout via Obsidian/install.sh --suite orbit, preserves data.json, previews dry-run, guards mixed legacy plugins and supports clean takeover with rollback", async t => {
    const { root, vault } = createInstaller(t);
    const buildV1 = writeOrbitBuild(path.join(root, "dev-v1"), LABEL);
    const buildV2 = writeOrbitBuild(path.join(root, "dev-v2"), "0.1.0-dev.25");

    await assert.rejects(run("/bin/bash", [ROOT_WRAPPER, "--suite", "orbit"]), error => /Usage: node install\.mjs/.test(error.stderr) && !error.stderr.includes("unbound"));

    const target = vault("Dev Vault", { plugins: ["other-plugin"] });
    const dryBefore = tree(target);
    const dry = await run("/bin/bash", [ROOT_WRAPPER, "--suite", "orbit", target, "--from", buildV1, "--enable", "--dry-run"]);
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

    writeFileSync(path.join(target, ".obsidian", "plugins", "orbit", "data.json"), '{"networkOptIn":false,"keep":"yes"}\n');
    const upgrade = await run("/bin/bash", [ROOT_WRAPPER, "--suite", "orbit", target, "--from", buildV2, "--replace", "--enable"]);
    assert.match(upgrade.stdout, /Installed orbit \(0\.1\.0-dev\.25\)/);
    assert.equal(readFileSync(path.join(target, ".obsidian", "plugins", "orbit", "main.js"), "utf8"), "// orbit 0.1.0-dev.25\n");
    assert.equal(readFileSync(path.join(target, ".obsidian", "plugins", "orbit", "data.json"), "utf8"), '{"networkOptIn":false,"keep":"yes"}\n');
    assert.deepEqual(JSON.parse(readFileSync(path.join(target, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit"]);

    const legacyVault = vault("Dev Legacy", {
      plugins: ["other-plugin", "orbit-identity", "orbit-personal", "orbit-collab-extra"],
      files: {
        "plugins/orbit-identity/main.js": "// team old\n",
        "plugins/orbit-identity/data.json": '{"identity":"kept"}\n',
        "plugins/orbit-personal/main.js": "// personal old\n",
        "plugins/orbit-personal/data.json": '{"personal":"kept"}\n',
        "plugins/orbit-collab-extra/main.js": "// collab extra\n",
      },
    });
    writeFileSync(path.join(legacyVault, "Note.md"), "# User note\n");
    const legacyBefore = tree(legacyVault);

    await assert.rejects(
      run("/bin/bash", [ROOT_WRAPPER, "--suite", "orbit", legacyVault, "--from", buildV1, "--enable"]),
      error => /legacy Orbit plugin/.test(error.stderr) && /--takeover/.test(error.stderr),
    );
    assert.deepEqual(tree(legacyVault), legacyBefore);

    const hook = [
      'import files from "node:fs/promises"',
      'import { syncBuiltinESMExports } from "node:module"',
      "const { rename } = files",
      "let moves = 0",
      "files.rename = async (...args) => { await rename(...args); if (++moves === 2) process.kill(process.pid, 'SIGINT'); }",
      "syncBuiltinESMExports()",
    ].join(";");
    const interrupted = await run(
      process.execPath,
      ["--import", "data:text/javascript," + encodeURIComponent(hook), ORBIT_DEV_INSTALLER, legacyVault, "--from", buildV1, "--enable", "--takeover"],
      { encoding: "utf8" },
    ).then(done => ({ code: 0, ...done }), error => error);
    assert.equal(interrupted.code, 1, interrupted.stderr);
    assert.match(interrupted.stderr, /The previous installation was restored./);
    assert.deepEqual(tree(legacyVault), legacyBefore);

    const took = await run("/bin/bash", [ROOT_WRAPPER, "--suite", "orbit", legacyVault, "--from", buildV1, "--enable", "--takeover"]);
    assert.match(took.stdout, /Took over from 3 legacy plugins/);
    assert.deepEqual(JSON.parse(readFileSync(path.join(legacyVault, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit"]);
    assert.deepEqual(tree(path.join(legacyVault, ".obsidian", "plugins", "orbit-identity")), { "data.json": '{"identity":"kept"}\n' });
    assert.deepEqual(tree(path.join(legacyVault, ".obsidian", "plugins", "orbit-personal")), { "data.json": '{"personal":"kept"}\n' });
    assert.equal(existsSync(path.join(legacyVault, ".obsidian", "plugins", "orbit-collab-extra")), false);
    assert.equal(readFileSync(path.join(legacyVault, "Note.md"), "utf8"), "# User note\n");
  });
});

describe("unified Orbit in Obsidian cross-platform shell installer", { skip: !supported && "bash installer" }, () => {
  it("installs offline from a packaged release and from an orbit.zip folder with zero network access, keeping data.json and never fabricating opt-in settings", async t => {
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

    const upgradeVault = vault("Upgrade OrbitZip", {
      plugins: ["other-plugin", "orbit"],
      files: {
        "plugins/orbit/main.js": "// old\n",
        "plugins/orbit/manifest.json": JSON.stringify({ id: "orbit", version: "0.1.0-dev.23" }),
        "plugins/orbit/styles.css": "/* old */\n",
        "plugins/orbit/data.json": '{"telemetry":false,"networkModules":[]}\n',
      },
    });
    const up = await install(["--edition", "orbit", "--offline", plainOffline, "--vault", upgradeVault, "--yes"], { env: NOWHERE });
    assert.equal(up.code, 0, up.out);
    assert.match(up.out, /update {2}orbit 0.1.0-dev.23 -> 0.1.0-dev.24/);
    assert.equal(readFileSync(path.join(upgradeVault, ".obsidian", "plugins", "orbit", "main.js"), "utf8"), `// orbit ${LABEL}\n`);
    assert.equal(readFileSync(path.join(upgradeVault, ".obsidian", "plugins", "orbit", "data.json"), "utf8"), '{"telemetry":false,"networkModules":[]}\n');
  });

  it("previews every planned install and uninstall file and community-plugins.json change in --dry-run without modifying the vault, and uninstalls retaining data.json and notes", async t => {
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

  it("refuses checksum tamper, path-traversal, symlink, manifest id mismatch, manifest version mismatch, and legacy single-archive releases without touching the vault", async t => {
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
      { name: "orbit-0.0.12/install.mjs", data: "// legacy" },
      { name: "orbit-0.0.12/dist/main.js", data: "// legacy" },
    ]);
    writeFileSync(path.join(cases.legacyNoSums, "orbit-0.0.12.zip"), legacyZip);

    mkdirSync(cases.legacySingleZip);
    writeFileSync(path.join(cases.legacySingleZip, "orbit-0.0.12.zip"), legacyZip);
    writeFileSync(path.join(cases.legacySingleZip, "SHA256SUMS"), `${sha256(legacyZip)}  orbit-0.0.12.zip\n`);

    const expectations = {
      tamper: /does not match its SHA-256/,
      traversal: /unexpected entry/,
      symlink: /symbolic link/,
      badId: /carries the manifest of orbit-board, not orbit/,
      badVersion: /carries manifest version 0.9.9, expected 0.1.0-dev.24/,
      legacyNoSums: /no SHA256SUMS.*legacy single-archive/i,
      legacySingleZip: /unexpected entry.*legacy single-archive/i,
    };

    for (const [name, folder] of Object.entries(cases)) {
      const target = vault(`Integrity ${name}`);
      const before = tree(target);
      const res = await install(["--edition", "orbit", "--offline", folder, "--vault", target, "--yes"]);
      assert.notEqual(res.code, 0, `${name}: ${res.out}`);
      assert.match(res.out, expectations[name], `${name}: ${res.out}`);
      assert.match(res.out, /Nothing was changed/, name);
      assert.deepEqual(tree(target), before, name);
      assert.equal(existsSync(path.join(root, "escape.js")), false);
    }

    const plain = await install(["--edition", "orbit", "--vault", vault("Plain HTTP"), "--yes"], { env: { ORBIT_INSTALL_API: "http://127.0.0.1:9" } });
    assert.notEqual(plain.code, 0);
    assert.match(plain.out, /only HTTPS addresses/);
  });

  it("refuses downgrade unless --downgrade is passed, naming both versions", async t => {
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
    assert.deepEqual(tree(target), before);

    const allowed = await install(["--edition", "orbit", "--offline", release, "--vault", target, "--yes", "--downgrade"]);
    assert.equal(allowed.code, 0, allowed.out);
    assert.match(allowed.out, /downgrade orbit 0.2.0 -> 0.1.0-dev.24/);
    assert.equal(readFileSync(path.join(target, ".obsidian", "plugins", "orbit", "main.js"), "utf8"), `// orbit ${LABEL}\n`);
  });

  it("detects legacy Team and Personal plugins, refuses mixed install, performs atomic reversible --takeover preserving data.json, and rolls back on failure", async t => {
    const { install, root, vault } = createInstaller(t);
    const buildDir = writeOrbitBuild(path.join(root, "build"), LABEL);
    const release = packageRelease({ out: path.join(root, "release"), label: LABEL, from: buildDir, edition: "orbit" }).out;

    for (const [label, legacyId] of [["team", "orbit-identity"], ["team-sync", "orbit-sync"], ["team-collab", "orbit-collab-extra"], ["personal", "orbit-personal"], ["personal-pdf", "orbit-pdf"]]) {
      const target = vault(`Mixed ${label}`, {
        plugins: ["other-plugin", legacyId],
        files: {
          [`plugins/${legacyId}/main.js`]: "// legacy\n",
          [`plugins/${legacyId}/data.json`]: `{"from":"${label}"}\n`,
        },
      });
      const before = tree(target);
      const refused = await install(["--edition", "orbit", "--offline", release, "--vault", target, "--yes"]);
      assert.equal(refused.code, 1, refused.out);
      assert.match(refused.out, new RegExp(`legacy Orbit plugin ${legacyId}`));
      assert.match(refused.out, /--takeover/);
      assert.match(refused.out, /Nothing was changed/);
      assert.deepEqual(tree(target), before);
    }

    const takeoverVault = vault("Takeover Vault", {
      plugins: ["other-plugin", "orbit-identity", "orbit-personal", "orbit-collab-sync"],
      files: {
        "plugins/orbit-identity/main.js": "// team\n",
        "plugins/orbit-identity/manifest.json": '{"id":"orbit-identity","version":"0.0.1"}',
        "plugins/orbit-identity/data.json": '{"team":1}\n',
        "plugins/orbit-personal/main.js": "// personal\n",
        "plugins/orbit-personal/data.json": '{"personal":2}\n',
        "plugins/orbit-collab-sync/main.js": "// extra\n",
      },
    });
    writeFileSync(path.join(takeoverVault, "Project.md"), "Sacred user note\n");
    const before = tree(takeoverVault);

    const dryTakeover = await install(["--edition", "orbit", "--takeover", "--offline", release, "--vault", takeoverVault, "--dry-run", "--yes"]);
    assert.equal(dryTakeover.code, 0, dryTakeover.out);
    assert.match(dryTakeover.out, /remove {2}orbit-identity\/main\.js \(takeover; data\.json kept\)/);
    assert.match(dryTakeover.out, /community-plugins.json: disable .*enable orbit/);
    assert.deepEqual(tree(takeoverVault), before);

    const failBin = path.join(root, "fail-mv-bin");
    mkdirSync(failBin);
    writeFileSync(path.join(failBin, "mv"), [
      "#!/bin/sh",
      'for last in "$@"; do :; done',
      'case "$last" in */plugins/orbit/styles.css) exit 1;; esac',
      'exec /bin/mv "$@"',
      "",
    ].join("\n"), { mode: 0o755 });
    const failed = await install(["--edition", "orbit", "--takeover", "--offline", release, "--vault", takeoverVault, "--yes"], {
      env: { PATH: failBin + path.delimiter + process.env.PATH },
    });
    assert.notEqual(failed.code, 0, failed.out);
    assert.match(failed.out, /the previous installation was restored/);
    assert.deepEqual(tree(takeoverVault), before);

    const ok = await install(["--edition", "orbit", "--takeover", "--offline", release, "--vault", takeoverVault, "--yes"]);
    assert.equal(ok.code, 0, ok.out);
    assert.match(ok.out, /Took over from 3 legacy plugins/);
    assert.deepEqual(JSON.parse(readFileSync(path.join(takeoverVault, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit"]);
    assert.deepEqual(tree(path.join(takeoverVault, ".obsidian", "plugins", "orbit-identity")), { "data.json": '{"team":1}\n' });
    assert.deepEqual(tree(path.join(takeoverVault, ".obsidian", "plugins", "orbit-personal")), { "data.json": '{"personal":2}\n' });
    assert.equal(existsSync(path.join(takeoverVault, ".obsidian", "plugins", "orbit-collab-sync")), false);
    assert.equal(readFileSync(path.join(takeoverVault, "Project.md"), "utf8"), "Sacred user note\n");

    const secondUpgrade = await install(["--edition", "orbit", "--offline", release, "--vault", takeoverVault, "--yes"]);
    assert.equal(secondUpgrade.code, 0, secondUpgrade.out);

    const teamVault = vault("Team Takeover", {
      plugins: ["other-plugin", "orbit-sync"],
      files: { "plugins/orbit-sync/main.js": "// sync\n", "plugins/orbit-sync/data.json": '{"sync":1}\n' },
      marker: "Tools/obsidian/sync.json",
    });
    const teamRefused = await install(["--edition", "orbit", "--takeover", "--offline", release, "--vault", teamVault, "--yes"]);
    assert.equal(teamRefused.code, 1, teamRefused.out);
    assert.match(teamRefused.out, /--team-vault/);
    const teamAllowed = await install(["--edition", "orbit", "--takeover", "--team-vault", "--offline", release, "--vault", teamVault, "--yes"]);
    assert.equal(teamAllowed.code, 0, teamAllowed.out);
    assert.equal(readFileSync(path.join(teamVault, ".obsidian", "plugins", "orbit-sync", "data.json"), "utf8"), '{"sync":1}\n');
  });

  it("selects latest stable orbit-v*, named version, --pre, and prerelease PINNED_RELEASE over HTTPS", async t => {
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
    const rStable = await install(["--edition", "orbit", "--vault", vStable, "--yes"], { env });
    assert.equal(rStable.code, 0, rStable.out);
    assert.match(rStable.out, /Orbit in Obsidian \(orbit-v0\.0\.9\)/);
    assert.equal(JSON.parse(readFileSync(path.join(vStable, ".obsidian", "plugins", "orbit", "manifest.json"), "utf8")).version, STABLE);

    const vPre = vault("Net Pre");
    const rPre = await install(["--edition", "orbit", "--pre", "--vault", vPre, "--yes"], { env });
    assert.equal(rPre.code, 0, rPre.out);
    assert.match(rPre.out, /Orbit in Obsidian \(orbit-v0\.1\.0-dev\.24\)/);

    const vPinned = vault("Net Pinned");
    const unpacked = path.join(root, "unpacked-launcher");
    await run("unzip", ["-q", path.join(preRel, "orbit-installer-macos-linux.zip"), "-d", unpacked]);
    const rPinned = await install(["--vault", vPinned, "--yes"], { env, script: path.join(unpacked, "install.sh") });
    assert.equal(rPinned.code, 0, rPinned.out);
    assert.match(rPinned.out, /Orbit in Obsidian \(orbit-v0\.1\.0-dev\.24\)/);

    const vOverride = vault("Net Override");
    const rOverride = await install(["--version", STABLE, "--vault", vOverride, "--yes"], { env, script: path.join(unpacked, "install.sh") });
    assert.equal(rOverride.code, 0, rOverride.out);
    assert.match(rOverride.out, /Orbit in Obsidian \(orbit-v0\.0\.9\)/);
  });

  it("discovers vault via obsidian.json and refuses to modify a vault while Obsidian has it open", async t => {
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
  });

  it("handles unified orbit dry-run and --takeover cleanly under macOS osascript fallback when python3 is unavailable", { skip: process.platform !== "darwin" }, async t => {
    const { install, root, vault } = createInstaller(t);
    const buildDir = writeOrbitBuild(path.join(root, "build"), LABEL);
    const release = packageRelease({ out: path.join(root, "release"), label: LABEL, from: buildDir, edition: "orbit" }).out;
    const noPy = path.join(root, "no-python");
    mkdirSync(noPy);
    writeFileSync(path.join(noPy, "python3"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    const env = { PATH: noPy + path.delimiter + process.env.PATH };
    const target = vault("Osascript Takeover", {
      plugins: ["other-plugin", "orbit-identity"],
      files: { "plugins/orbit-identity/main.js": "// old\n", "plugins/orbit-identity/data.json": '{"keep":true}\n' },
    });
    const before = tree(target);
    const dry = await install(["--edition", "orbit", "--takeover", "--offline", release, "--vault", target, "--dry-run", "--yes"], { env });
    assert.equal(dry.code, 0, dry.out);
    assert.match(dry.out, /community-plugins.json: disable orbit-identity; enable orbit/);
    assert.deepEqual(tree(target), before);
    const ok = await install(["--edition", "orbit", "--takeover", "--offline", release, "--vault", target, "--yes"], { env });
    assert.equal(ok.code, 0, ok.out);
    assert.deepEqual(JSON.parse(readFileSync(path.join(target, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit"]);
    assert.deepEqual(tree(path.join(target, ".obsidian", "plugins", "orbit-identity")), { "data.json": '{"keep":true}\n' });
  });
});
