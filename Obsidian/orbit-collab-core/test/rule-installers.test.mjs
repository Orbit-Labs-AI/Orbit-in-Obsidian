import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { access, constants, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import copyInstaller from "./helpers/installer-fixture.cjs";
import { COLLAB_PLUGINS, absolutePath, checkSites } from "./helpers/source-walk.mjs";

const run = promisify(execFile);
const INSTALLER_RULE = "Every plugin installer copies the three built files only: it installs and upgrades in place, keeps the plugin's local files, enables no plugin, checks everything before it creates a folder, and refuses a symlinked vault, configuration folder, plugin folder or plugin file and a configuration name that leaves the vault.";
const INSTALL_TIMEOUT_MS = 20_000;
const LOCAL_FILES = Object.freeze(["data.json", "cache.json"]);
const STEPS = Object.freeze({
  executable: "can run directly (executable)",
  fresh: "installs into a fresh vault",
  enablesNothing: "enables no plugin and leaves nothing else behind",
  upgrade: "upgrades in place without replacing the plugin's local files",
  relative: "accepts a relative vault path and an existing custom configuration folder",
  linkedVault: "refuses a symlinked vault",
  escapingConfig: "refuses a configuration folder name that leaves the vault",
  linkedConfig: "refuses a symlinked configuration folder",
  linkedFile: "refuses to write through a symlinked plugin file",
  linkedFolder: "refuses a symlinked plugin folder",
  checksFirst: "checks everything before it creates a folder",
});

const exists = async target => {
  try {
    await lstat(target);
    return true;
  } catch {
    return false;
  }
};

async function installs(script, args, cwd) {
  try {
    await run("bash", [script, ...args], { cwd, encoding: "utf8", timeout: INSTALL_TIMEOUT_MS });
    return true;
  } catch {
    return false;
  }
}

async function sourceFolder(root, name, installer, id, version) {
  const folder = path.join(root, name);
  await mkdir(folder, { recursive: true });
  await copyFile(installer, path.join(folder, "install.sh"));
  await writeFile(path.join(folder, "manifest.json"), JSON.stringify({ id, version }));
  await writeFile(path.join(folder, "main.js"), `// ${version}\n`);
  await writeFile(path.join(folder, "styles.css"), `/* ${version} */\n`);
  return path.join(folder, "install.sh");
}

async function vaultFolder(root, name) {
  const vault = path.join(root, name);
  await mkdir(path.join(vault, ".obsidian"), { recursive: true });
  await writeFile(path.join(vault, ".obsidian", "community-plugins.json"), "[\"other-plugin\"]\n");
  return vault;
}

async function installerFailures({ installer, id }) {
  const failed = new Set();
  const expect = (step, ok) => {
    if (!ok) failed.add(step);
  };
  const tmp = await mkdtemp(path.join(os.tmpdir(), `orbit-installer-${id}-`));
  try {
    expect(STEPS.executable, await access(installer, constants.X_OK).then(() => true, () => false));
    copyInstaller(tmp);
    const folder = path.basename(path.dirname(installer));
    const script = await sourceFolder(tmp, folder, installer, id, "0.0.1");
    const vault = await vaultFolder(tmp, "vault");
    const target = path.join(vault, ".obsidian", "plugins", id);

    const freshOk = await installs(script, [vault]);
    expect(STEPS.fresh, freshOk && await readFile(path.join(target, "main.js"), "utf8").catch(() => "") === "// 0.0.1\n");
    const configEntries = (await readdir(path.join(vault, ".obsidian"))).sort();
    const pluginEntries = await readdir(path.join(vault, ".obsidian", "plugins")).catch(() => []);
    expect(STEPS.enablesNothing, freshOk
      && await readFile(path.join(vault, ".obsidian", "community-plugins.json"), "utf8") === "[\"other-plugin\"]\n"
      && JSON.stringify(configEntries) === JSON.stringify(["community-plugins.json", "plugins"])
      && JSON.stringify(pluginEntries) === JSON.stringify([id]));

    for (const file of LOCAL_FILES) await writeFile(path.join(target, file), `{"keep":"${file}"}\n`).catch(() => {});
    await writeFile(path.join(tmp, folder, "main.js"), "// 0.0.2\n");
    const local = await Promise.all(LOCAL_FILES.map(file => lstat(path.join(target, file)).catch(() => null)));
    const upgradeOk = await installs(script, [vault]);
    const kept = await Promise.all(LOCAL_FILES.map(async (file, i) => {
      const name = path.join(target, file);
      return await readFile(name, "utf8").catch(() => "") === `{"keep":"${file}"}\n` && (await lstat(name)).ino === local[i]?.ino;
    }));
    expect(STEPS.upgrade, upgradeOk && await readFile(path.join(target, "main.js"), "utf8").catch(() => "") === "// 0.0.2\n" && kept.every(Boolean));

    const custom = path.join(vault, ".custom");
    await mkdir(custom);
    expect(STEPS.relative, await installs(script, ["./vault", ".custom"], tmp) && await exists(path.join(custom, "plugins", id, "main.js")));

    const linkedVault = path.join(tmp, "linked-vault");
    await symlink(vault, linkedVault);
    expect(STEPS.linkedVault, !(await installs(script, [linkedVault])));

    expect(STEPS.escapingConfig, !(await installs(script, [vault, "../escape"])) && !(await exists(path.join(tmp, "escape"))));

    const outsideConfig = path.join(tmp, "outside-config");
    await mkdir(outsideConfig);
    const linkedConfigVault = path.join(tmp, "linked-config-vault");
    await mkdir(linkedConfigVault);
    await symlink(outsideConfig, path.join(linkedConfigVault, ".obsidian"));
    expect(STEPS.linkedConfig, !(await installs(script, [linkedConfigVault])) && !(await exists(path.join(outsideConfig, "plugins"))));

    const outsideFile = path.join(tmp, "outside.js");
    await writeFile(outsideFile, "// untouched\n");
    await rm(path.join(target, "main.js"), { force: true });
    await symlink(outsideFile, path.join(target, "main.js"));
    expect(STEPS.linkedFile, !(await installs(script, [vault]))
      && await readFile(outsideFile, "utf8") === "// untouched\n"
      && (await lstat(path.join(target, "main.js"))).isSymbolicLink());

    const linkedPluginFolder = path.join(tmp, "linked-plugin-folder");
    await mkdir(linkedPluginFolder);
    await rm(target, { recursive: true, force: true });
    await symlink(linkedPluginFolder, target);
    expect(STEPS.linkedFolder, !(await installs(script, [vault]))
      && (await lstat(target)).isSymbolicLink()
      && !(await exists(path.join(linkedPluginFolder, "main.js"))));

    await rm(path.join(tmp, folder, "styles.css"));
    const untouchedVault = await vaultFolder(tmp, "untouched-vault");
    expect(STEPS.checksFirst, !(await installs(script, [untouchedVault])) && !(await exists(path.join(untouchedVault, ".obsidian", "plugins"))));
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
  return [...failed];
}

const NAIVE_INSTALLER = [
  "#!/usr/bin/env bash",
  "set -euo pipefail",
  "source_dir=\"$(cd \"$(dirname \"$0\")\" && pwd)\"",
  "target=\"$1/${2:-.obsidian}/plugins/orbit-planted\"",
  "mkdir -p \"$target\"",
  "cp \"$source_dir/main.js\" \"$source_dir/manifest.json\" \"$source_dir/styles.css\" \"$target/\"",
  "",
].join("\n");

async function pluginInstaller(plugin) {
  const { id } = JSON.parse(await readFile(absolutePath(`${plugin}/manifest.json`), "utf8"));
  return { installer: absolutePath(`${plugin}/install.sh`), id };
}

describe("plugin installers", () => {
  it("the scenario catches a naive installer that copies without checks", async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), "orbit-installer-planted-"));
    try {
      const installer = path.join(folder, "install.sh");
      await writeFile(installer, NAIVE_INSTALLER, { mode: 0o755 });
      const failed = await installerFailures({ installer, id: "orbit-planted" });
      assert.deepEqual(failed.sort(), [STEPS.checksFirst, STEPS.escapingConfig, STEPS.linkedConfig, STEPS.linkedFile, STEPS.linkedFolder, STEPS.linkedVault].sort());
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it(INSTALLER_RULE, async t => {
    const results = await Promise.all(COLLAB_PLUGINS.map(async plugin => ({ plugin, failed: await installerFailures(await pluginInstaller(plugin)) })));
    const sites = results.flatMap(({ plugin, failed }) => failed.map(key => ({ file: `${plugin}/install.sh`, line: 1, key })));
    const result = checkSites(t, { check: "installer-safety", rule: INSTALLER_RULE, sites });
    assert.ok(result.ok, result.message);
  });
});
