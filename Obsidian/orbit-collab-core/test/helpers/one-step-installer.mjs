import { after, before, describe } from "node:test";
import { execFile } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { EDITIONS } from "../../../installer/editions.mjs";
import { packageRelease } from "../../../installer/package-release.mjs";

const run = promisify(execFile);
const testDir = path.dirname(fileURLToPath(import.meta.url));
const installerDir = path.resolve(testDir, "../../../installer");
const INSTALL = path.join(installerDir, "install.sh");
const PS1 = path.join(installerDir, "install.ps1");
const TEAM = EDITIONS.team;
const LABEL = "0.1.0-dev.18";
const supported = process.platform !== "win32";
const BASH = supported ? (await run("bash", ["-c", "command -v bash"])).stdout.trim() : "";
const root = mkdtempSync(path.join(os.tmpdir(), "orbit-one-step-"));
const fakeBin = path.join(root, "fake-bin");
mkdirSync(fakeBin, { recursive: true });
writeFileSync(path.join(fakeBin, "gh"), "#!/bin/sh\nif [ \"$1 $2\" = \"auth token\" ] && [ -n \"$FAKE_GH_TOKEN\" ]; then printf '%s\\n' \"$FAKE_GH_TOKEN\"; exit 0; fi\nexit 1\n", { mode: 0o755 });
let release = "";

function tree(folder) {
  if (!existsSync(folder)) return null;
  const out = {};
  for (const name of readdirSync(folder).sort()) {
    const full = path.join(folder, name), stat = lstatSync(full);
    out[name] = stat.isSymbolicLink() ? "link" : stat.isDirectory() ? tree(full) : readFileSync(full, "utf8");
  }
  return out;
}

function builds(folder, version) {
  for (const id of TEAM.plugins) {
    mkdirSync(path.join(folder, id), { recursive: true });
    writeFileSync(path.join(folder, id, "manifest.json"), JSON.stringify({ id, version }));
    writeFileSync(path.join(folder, id, "main.js"), `// ${id} ${version}\n`);
    writeFileSync(path.join(folder, id, "styles.css"), `/* ${id} ${version} */\n`);
  }
  return folder;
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

function vault(name, { plugins = ["other-plugin"], files = {} } = {}) {
  const folder = path.join(root, name);
  mkdirSync(path.join(folder, ".obsidian"), { recursive: true });
  if (plugins) writeFileSync(path.join(folder, ".obsidian", "community-plugins.json"), JSON.stringify(plugins) + "\n");
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(folder, ".obsidian", file)), { recursive: true });
    writeFileSync(path.join(folder, ".obsidian", file), text);
  }
  return folder;
}

async function install(args, { env = {}, homeDir = home(`home-${Math.random().toString(36).slice(2)}`), cwd = root } = {}) {
  try {
    const result = await run(BASH, [INSTALL, ...args], { cwd, env: { PATH: `${fakeBin}${path.delimiter}${process.env.PATH}`, HOME: homeDir, TMPDIR: root, ...env }, encoding: "utf8", timeout: 40000 });
    return { code: 0, out: result.stdout + result.stderr };
  } catch (error) {
    return { code: error.code ?? 1, out: `${error.stdout ?? ""}${error.stderr ?? ""}` };
  }
}

before(() => {
  if (!supported) return;
  release = packageRelease({ out: path.join(root, "release"), label: LABEL, from: builds(path.join(root, "builds"), "0.2.0") }).out;
});
after(() => rmSync(root, { recursive: true, force: true }));

function shellInstaller(scenarios) {
  describe("one-step installer for macOS and Linux", { skip: !supported && "bash installer" }, scenarios);
}

export { BASH, INSTALL, LABEL, PS1, TEAM, home, install, installerDir, release, root, run, shellInstaller, supported, tree, vault };
