import { describe } from "node:test";
import { execFile } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { EDITIONS } from "../../../installer/editions.mjs";
import { packageRelease } from "../../../installer/package-release.mjs";
import { createFolderDisk } from "../../../orbit-testkit/disk.mjs";

export const run = promisify(execFile);
export const installerDir = fileURLToPath(new URL("../../../installer/", import.meta.url));
export const INSTALL = path.join(installerDir, "install.sh");
export const PS1 = path.join(installerDir, "install.ps1");
export const TEAM = EDITIONS.team;
export const LABEL = "0.1.0-dev.18";
export const supported = process.platform !== "win32";
export const BASH = supported ? (await run("bash", ["-c", "command -v bash"])).stdout.trim() : "";
export const powerShellInstallerFiles = supported ? `Add-Type -ErrorAction Stop -TypeDefinition @'
using System.IO;
public static class OrbitInstallFiles {
  public static string DirectoryPath(string path) { return Path.GetFullPath(path); }
  public static bool IsCloudPlaceholder(string path) { return false; }
  public static void Replace(string source, string target) { File.Move(source, target, true); }
}
'@` : "";

export function tree(folder) {
  if (!existsSync(folder)) return null;
  const out = {};
  for (const name of readdirSync(folder).sort()) {
    const full = path.join(folder, name), stat = lstatSync(full);
    out[name] = stat.isSymbolicLink() ? { link: readlinkSync(full) } : stat.isDirectory() ? tree(full) : readFileSync(full, "utf8");
  }
  return out;
}

export function createInstaller(t) {
  const { base: root, outside } = createFolderDisk(t, {}, { prefix: "orbit-installer-" });
  const fakeBin = path.join(root, "fake-bin");
  mkdirSync(fakeBin);
  writeFileSync(path.join(fakeBin, "gh"), "#!/bin/sh\nif [ \"$1 $2\" = \"auth token\" ] && [ -n \"$FAKE_GH_TOKEN\" ]; then printf '%s\\n' \"$FAKE_GH_TOKEN\"; exit 0; fi\nexit 1\n", { mode: 0o755 });

  function stage(edition, label, version = label) {
    for (const id of EDITIONS[edition].plugins) {
      outside.write(`builds/${id}/manifest.json`, JSON.stringify({ id, version }));
      outside.write(`builds/${id}/main.js`, `// ${id} ${version}\n`);
      outside.write(`builds/${id}/styles.css`, `/* ${id} ${version} */\n`);
    }
    return packageRelease({ out: path.join(root, "release"), from: path.join(root, "builds"), edition, label }).out;
  }

  function home(name, vaults = {}) {
    const folder = path.join(root, name);
    const config = path.join(folder, "Library", "Application Support", "obsidian");
    const linux = path.join(folder, ".config", "obsidian");
    const registry = { vaults: Object.fromEntries(Object.entries(vaults).map(([id, entry]) => [id, { ts: 1, ...entry }])) };
    for (const dir of [config, linux]) {
      mkdirSync(dir, { recursive: true });
      if (Object.keys(vaults).length) writeFileSync(path.join(dir, "obsidian.json"), JSON.stringify(registry));
    }
    return folder;
  }

  function vault(name, { plugins = ["other-plugin"], files = {}, marker } = {}) {
    const config = `${name}/.obsidian`;
    outside.mkdir(config);
    if (plugins) outside.write(`${config}/community-plugins.json`, JSON.stringify(plugins) + "\n");
    for (const [file, text] of Object.entries(files)) outside.write(`${config}/${file}`, text);
    if (marker) outside.write(`${name}/${marker}`, "{}\n");
    return path.join(root, name);
  }

  async function install(args, { script = supported ? INSTALL : PS1, env = {}, homeDir = mkdtempSync(path.join(root, "home-")), cwd = root } = {}) {
    const shell = supported ? BASH : path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const command = supported ? [script, ...args] : ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, ...args.map(arg => arg.replace(/^--/, "-"))];
    const environment = supported
      ? { PATH: fakeBin + path.delimiter + process.env.PATH, HOME: homeDir, TMPDIR: root, ...env }
      : { ...process.env, APPDATA: homeDir, TEMP: root, TMP: root, ...env };
    try {
      const result = await run(shell, command, { cwd, env: environment, encoding: "utf8", timeout: 40000 });
      return { code: 0, out: result.stdout + result.stderr };
    } catch (error) {
      if (typeof error.code !== "number") throw error;
      return { code: error.code, out: error.stdout + error.stderr };
    }
  }

  return { root, stage, home, vault, install };
}

export function teamInstaller(t) {
  const fixture = createInstaller(t);
  const install = (args, options) => fixture.install(options?.script ? args : ["--edition", "team", ...args], options);
  return { ...fixture, install, release: fixture.stage("team", LABEL, "0.2.0") };
}

export function shellInstaller(scenarios) {
  describe("one-step installer for macOS and Linux", { skip: !supported && "bash installer" }, scenarios);
}
