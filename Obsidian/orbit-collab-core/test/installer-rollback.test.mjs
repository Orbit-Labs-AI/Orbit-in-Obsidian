import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { EDITIONS } from "../../installer/editions.mjs";
import { packageRelease } from "../../installer/package-release.mjs";
import { createFolderDisk } from "../../orbit-testkit/disk.mjs";
import { run, supported, tree } from "./helpers/one-step-installer.mjs";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const NODE_INSTALLER = path.resolve(testDir, "../install.mjs");
const FEW = Object.freeze(["orbit-identity", "orbit-board", "orbit-decisions"]);
const LIST = "community-plugins.json";
const TIMEOUT_MS = 40_000;

function installation(t) {
  const { base: root, outside } = createFolderDisk(t, {}, { prefix: "orbit-installer-rollback-" });
  for (const id of EDITIONS.team.plugins) {
    outside.write(`builds/${id}/manifest.json`, JSON.stringify({ id, version: "0.2.0" }));
    outside.write(`builds/${id}/main.js`, "new " + id);
    outside.write(`builds/${id}/styles.css`, "new");
  }

  function vault(name, installed = []) {
    outside.write(`${name}/.obsidian/${LIST}`, '["other"]\n');
    for (const id of installed) {
      for (const file of ["main.js", "styles.css", "data.json"]) outside.write(`${name}/.obsidian/plugins/${id}/${file}`, file + " of " + id);
    }
    return path.join(root, name);
  }

  return { root, builds: path.join(root, "builds"), vault };
}

function shellInstallation(t) {
  const { root, builds, vault } = installation(t);
  const release = packageRelease({ out: path.join(root, "release"), label: "0.2.0", from: builds, edition: "team" }).out;
  const shortened = path.join(root, "install.sh");
  const plugins = /^edition_plugins_team=".*"$/m, script = readFileSync(path.join(release, "install.sh"), "utf8");
  assert.match(script, plugins);
  writeFileSync(shortened, script.replace(plugins, 'edition_plugins_team="' + FEW.join(" ") + '"'));

  async function shellInstaller(name, args, { commands = {}, vaults = null, env = {} } = {}) {
    const home = path.join(root, name + " home"), bin = path.join(home, "bin"), registry = path.join(home, "Library", "Application Support", "obsidian");
    mkdirSync(bin, { recursive: true });
    for (const [command, lines] of Object.entries(commands)) {
      writeFileSync(path.join(bin, command), ["#!/bin/sh", 'for last in "$@"; do :; done', ...lines, ""].join("\n"), { mode: 0o755 });
    }
    if (vaults) {
      mkdirSync(registry, { recursive: true });
      writeFileSync(path.join(registry, "obsidian.json"), JSON.stringify({ vaults }));
    }
    const options = { cwd: root, env: { PATH: bin + path.delimiter + process.env.PATH, HOME: home, TMPDIR: root, ...env }, encoding: "utf8", timeout: TIMEOUT_MS };
    const launch = ["-c", 'printf "%s" "$$" > "$HOME/main"; exec bash "$@"', "bash"];
    const result = await run("bash", [...launch, shortened, ...args, "--yes"], options).then(done => ({ code: 0, ...done }), error => error);
    return { code: result.code, out: result.stdout + result.stderr };
  }

  return { root, release, vault, shellInstaller };
}

describe("the one-step installer for macOS and Linux, disturbed halfway", { skip: !supported && "bash installer" }, () => {
  it("puts every plugin back when the disk is full, because the half-written copy goes first", async t => {
    const { release, shellInstaller, vault } = shellInstallation(t);
    const target = vault("full", FEW);
    const before = tree(target);
    const full = 'echo "cp: No space left on device" >&2; exit 1';
    const { code, out } = await shellInstaller("full", ["--offline", release, "--vault", target], { commands: { cp: [
      'case "$last" in',
      '  */plugins/orbit-decisions/.orbit-new.*) if [ ! -e "$HOME/full" ]; then printf half > "$last"; printf "%s" "$last" > "$HOME/full"; ' + full + "; fi;;",
      "esac",
      'case "$last" in */.orbit-new.*) if [ -e "$HOME/full" ] && [ -e "$(cat "$HOME/full")" ]; then ' + full + "; fi;; esac",
      'exec /bin/cp "$@"',
    ] } });
    assert.notEqual(code, 0, out);
    assert.match(out, /No space left on device/);
    assert.match(out, /the previous installation was restored/);
    assert.deepEqual(tree(target), before, out);
  });

  for (const command of ["mkdir", "mktemp"]) {
    it("leaves nothing behind and raises no false alarm when Ctrl+C comes right after " + command + " has created something in the vault", async t => {
      const { release, shellInstaller, vault } = shellInstallation(t);
      const target = vault("ctrl-c-" + command);
      const before = tree(target);
      const { code, out } = await shellInstaller("ctrl-c-" + command, ["--offline", release, "--vault", target], { commands: { [command]: [
        '"$(PATH=/usr/bin:/bin command -v ' + command + ')" "$@" || exit 1',
        'case "$last" in */plugins/orbit-identity*) kill -INT "$(cat "$HOME/main")";; esac',
      ] } });
      assert.equal(code, 130, out);
      assert.deepEqual(tree(target), before, out);
      assert.doesNotMatch(out, /could not restore/);
    });
  }

  it("raises no false alarm when the folder of a new plugin cannot be created", async t => {
    const { release, shellInstaller, vault } = shellInstallation(t);
    const target = vault("no folder", ["orbit-identity"]), before = tree(target);
    const { code, out } = await shellInstaller("no folder", ["--offline", release, "--vault", target], { commands: { mkdir: [
      'case "$last" in */plugins/orbit-decisions) exit 1;; esac', 'exec /bin/mkdir "$@"',
    ] } });
    assert.notEqual(code, 0, out);
    assert.match(out, /the previous installation was restored/);
    assert.deepEqual(tree(target), before, out);
  });

  it("leaves no unfinished copy beside a file that cannot be put back", async t => {
    const { release, shellInstaller, vault } = shellInstallation(t);
    const target = vault("not put back", ["orbit-identity"]);
    const { code, out } = await shellInstaller("not put back", ["--offline", release, "--vault", target], { commands: { mv: [
      'case "$last" in',
      '  */plugins/orbit-board/main.js) : > "$HOME/failed"; exit 1;;',
      '  */plugins/orbit-identity/main.js) if [ -e "$HOME/failed" ]; then exit 1; fi;;',
      "esac", 'exec /bin/mv "$@"',
    ] } });
    assert.notEqual(code, 0, out);
    assert.match(out, /recover the originals from/);
    const plugins = tree(target)[".obsidian"].plugins;
    assert.deepEqual(Object.keys(plugins), ["orbit-identity"], out);
    assert.deepEqual(Object.keys(plugins["orbit-identity"]), ["data.json", "main.js", "styles.css"], out);
    assert.equal(plugins["orbit-identity"]["styles.css"], "styles.css of orbit-identity");
  });

  it("never overwrites an enabled list that someone else changes meanwhile, and puts the plugins back", async t => {
    const { release, shellInstaller, vault } = shellInstallation(t);
    const target = vault("changed meanwhile", ["orbit-identity"]), before = tree(target);
    const { code, out } = await shellInstaller("changed meanwhile", ["--offline", release, "--vault", target], {
      commands: { mv: ['/bin/mv "$@" || exit 1', 'case "$last" in */plugins/orbit-identity/styles.css) printf "someone else" > "$ENABLED_LIST";; esac'] },
      env: { ENABLED_LIST: path.join(target, ".obsidian", LIST) },
    });
    assert.notEqual(code, 0, out);
    assert.match(out, /changed during installation/);
    assert.deepEqual(tree(target), { ".obsidian": { ...before[".obsidian"], [LIST]: "someone else" } }, out);
  });

  for (const [cause, interrupt] of [["a hang-up", 'kill -HUP "$(cat "$HOME/main")"'], ["a failed move", "exit 1"]]) {
    it("restores every file when the terminal hangs up just as rollback starts after " + cause, async t => {
      const { root, release, shellInstaller, vault } = shellInstallation(t);
      const target = vault("closed window", FEW), before = tree(target);
      const setup = path.join(root, "hang-up.sh");
      writeFileSync(setup, [
        "trap() {",
        '  if [[ -z "$1" && -f "$HOME/failed" && ! -f "$HOME/second" ]]; then',
        '    : > "$HOME/second"; echo "hang-up at rollback" >&2; kill -HUP "$$"',
        "  fi",
        '  builtin trap "$@"',
        "}", "",
      ].join("\n"));
      const { code, out } = await shellInstaller("closed", ["--offline", release, "--vault", target], {
        env: { BASH_ENV: setup },
        commands: { mv: [
          '/bin/mv "$@" || exit 1',
          'case "$last" in */plugins/orbit-board/main.js) if [ ! -e "$HOME/failed" ]; then : > "$HOME/failed"; ' + interrupt + "; fi;; esac",
        ] },
      });
      assert.notEqual(code, 0, out);
      assert.match(out, /hang-up at rollback/);
      assert.deepEqual(tree(target), before, out);
      assert.match(out, /the previous installation was restored/);
    });
  }

  it("goes on putting the vault back when Ctrl+C is pressed again meanwhile", async t => {
    const { release, shellInstaller, vault } = shellInstallation(t);
    const target = vault("impatient", ["orbit-identity", "orbit-board"]), before = tree(target);
    const { code, out } = await shellInstaller("impatient", ["--offline", release, "--vault", target], { commands: { mv: [
      'case "$last" in */plugins/orbit-decisions/main.js) : > "$HOME/failed"; exit 1;; esac',
      'if [ -e "$HOME/failed" ]; then kill -INT "$PPID"; fi', 'exec /bin/mv "$@"',
    ] } });
    assert.notEqual(code, 0, out);
    assert.match(out, /the previous installation was restored/);
    assert.deepEqual(tree(target), before, out);
  });

  it("recognises an open vault without Python as well, through any of the paths Obsidian lists", { skip: process.platform !== "darwin" && "osascript" }, async t => {
    const { root, shellInstaller, vault } = shellInstallation(t);
    const target = vault("打开的库", ["orbit-board"]), alias = path.join(root, "打开的库 alias"), before = tree(target);
    symlinkSync(target, alias);
    const { code, out } = await shellInstaller("no python", ["--uninstall", "--vault", target], {
      commands: { python3: ["exit 1"], pgrep: ["exit 0"] },
      vaults: { closed: { path: target, open: false }, open: { path: alias, open: true } },
    });
    assert.equal(code, 3, out);
    assert.match(out, /Obsidian is running with this vault open/);
    assert.deepEqual(tree(target), before);
  });
});

describe("install.mjs, interrupted halfway", { skip: !supported && "POSIX signals" }, () => {
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    it("puts back every plugin and the enabled list after " + signal, async t => {
      const { builds, root, vault } = installation(t);
      const target = vault(signal, ["orbit-identity", "orbit-board"]), before = tree(target);
      const hook = [
        'import files from "node:fs/promises"', 'import { syncBuiltinESMExports } from "node:module"', "const { rename } = files", "let moves = 0",
        "files.rename = async (...args) => { await rename(...args); if (++moves === 3) process.kill(process.pid, '" + signal + "'); }", "syncBuiltinESMExports()",
      ].join(";");
      const args = ["--import", "data:text/javascript," + encodeURIComponent(hook), NODE_INSTALLER, target, "--from", builds, "--replace", "--enable"];
      const result = await run(process.execPath, args, { cwd: root, env: { ...process.env, HOME: root, TMPDIR: root }, encoding: "utf8", timeout: TIMEOUT_MS }).then(done => ({ code: 0, ...done }), error => error);
      assert.equal(result.code, 1, result.stderr);
      assert.match(result.stderr, /interrupted\. The previous installation was restored\./);
      assert.deepEqual(tree(target), before);
    });
  }
});
