#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { resolve7z } from "./windows-app.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const windows = process.platform === "win32";
const systemRoot = process.env.SystemRoot || "C:\\Windows";
const powershell = path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const comspec = process.env.ComSpec || path.join(systemRoot, "System32", "cmd.exe");
const buildFiles = ["main.js", "manifest.json", "styles.css"];
const work = mkdtempSync(path.join(tmpdir(), "orbit-installer-app-"));
const tmp = path.join(work, "tmp");
const fakeBin = path.join(work, "fake-bin");
const curlMarker = path.join(work, "curl-was-called");
const mvLog = path.join(work, "mv-targets.log");
const mvFlag = path.join(work, "mv-failed");
const deadAddress = "https://127.0.0.1:9";

const sha256 = data => createHash("sha256").update(data).digest("hex");
const shellQuote = value => "'" + value.replaceAll("'", "'\\''") + "'";
const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", timeout: 120_000, ...options });
  if (result.error) throw result.error;
  return { code: result.status ?? -1, out: (result.stdout || "") + (result.stderr || "") };
}

function tree(folder) {
  if (!existsSync(folder)) return null;
  const entries = {};
  for (const name of readdirSync(folder).sort()) {
    const full = path.join(folder, name);
    const stat = lstatSync(full);
    entries[name] = stat.isSymbolicLink() ? { link: readlinkSync(full) } : stat.isDirectory() ? tree(full) : sha256(readFileSync(full));
  }
  return entries;
}

function writeFiles(folder, files) {
  for (const [relative, content] of Object.entries(files)) {
    const target = path.join(folder, relative);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
}

function makeVault(name, plugins = null) {
  const vault = path.join(work, name);
  mkdirSync(vault, { recursive: true });
  if (plugins) writeFiles(vault, { ".obsidian/community-plugins.json": JSON.stringify(plugins) + "\n" });
  return vault;
}

function seedPlugin(vault, id, version = "1.0.0") {
  const folder = path.join(".obsidian", "plugins", id);
  writeFiles(vault, {
    [path.join(folder, "manifest.json")]: JSON.stringify({ id, version }) + "\n",
    [path.join(folder, "main.js")]: "// " + id + " " + version + "\n",
    [path.join(folder, "styles.css")]: "/* " + id + " " + version + " */\n",
    [path.join(folder, "data.json")]: JSON.stringify({ custom: 42 }) + "\n",
  });
}

function makeHome(name, vaults) {
  const home = path.join(work, name);
  const registry = { vaults: Object.fromEntries(vaults.map((vault, index) => ["v" + (index + 1), { path: vault, ts: 1, open: false }])) };
  const folders = windows
    ? [path.join(home, "AppData", "Roaming", "obsidian")]
    : [path.join(home, "Library", "Application Support", "obsidian"), path.join(home, ".config", "obsidian")];
  for (const folder of folders) writeFiles(folder, { "obsidian.json": JSON.stringify(registry) });
  return home;
}

function environment(home, prefixDirs = []) {
  const env = { ...process.env, ORBIT_INSTALL_API: deadAddress, ORBIT_INSTALL_WEB: deadAddress };
  if (windows) {
    env.APPDATA = path.join(home, "AppData", "Roaming");
    env.TEMP = tmp;
    env.TMP = tmp;
  } else {
    env.HOME = home;
    env.XDG_CONFIG_HOME = path.join(home, ".config");
    env.TMPDIR = tmp;
  }
  env.PATH = [...prefixDirs, fakeBin, env.PATH].join(path.delimiter);
  return env;
}

const quoteForCmd = value => (/^[\w./\\:-]+$/.test(value) ? value : '"' + value + '"');

function installer({ home, vault = "", yes = false, folder = extracted, launcher = false, offline = false, detached = false, prefixDirs = [], answer, input }) {
  const env = environment(home, prefixDirs);
  function launch(command, args) {
    if (answer === undefined) return run(command, args, { env, detached, input, windowsHide: true });
    const driver = fileURLToPath(new URL("./installer-terminal.py", import.meta.url));
    return run(windows ? "python" : "python3", [driver, answer, command, ...args], { env, windowsHide: true, timeout: 20_000 });
  }
  if (windows) {
    const flags = [...(vault ? ["-Vault", vault] : []), ...(yes ? ["-Yes"] : []), ...(offline ? ["-Offline", folder] : [])];
    if (launcher) {
      const line = '""' + path.join(folder, "Install-Orbit.cmd") + '" ' + flags.map(quoteForCmd).join(" ");
      return run(comspec, ["/d", "/s", "/c", line + '"'], { env, windowsVerbatimArguments: true, windowsHide: true });
    }
    return launch(powershell, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(folder, "install.ps1"), ...flags]);
  }
  const flags = [...(vault ? ["--vault", vault] : []), ...(yes ? ["--yes"] : []), ...(offline ? ["--offline", folder] : [])];
  return launch(path.join(folder, "install.sh"), flags);
}

function extract(archive, folder) {
  mkdirSync(folder, { recursive: true });
  const result = windows ? run(resolve7z(), ["x", "-y", "-o" + folder, archive], { windowsHide: true }) : run("unzip", ["-q", archive, "-d", folder]);
  assert.equal(result.code, 0, result.out);
}

function holdFile(file) {
  const script = "$h = [System.IO.File]::Open($env:ORBIT_LOCK_FILE, 'Open', 'Read', 'Read'); [Console]::Out.WriteLine('locked'); Start-Sleep -Seconds 120";
  const child = spawn(powershell, ["-NoProfile", "-Command", script], { env: { ...process.env, ORBIT_LOCK_FILE: file }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  return new Promise((resolve, reject) => {
    let out = "";
    child.stdout.on("data", chunk => {
      out += chunk;
      if (out.includes("locked")) resolve(child);
    });
    child.on("error", reject);
    child.on("exit", () => reject(new Error("the lock helper stopped before it locked " + file + ": " + out)));
  });
}

function failingMvDir() {
  const dir = path.join(work, "failing-mv");
  mkdirSync(dir, { recursive: true });
  const real = ["/bin/mv", "/usr/bin/mv"].find(existsSync);
  assert.ok(real, "no mv to delegate to");
  const lines = [
    "#!/bin/sh",
    'for arg in "$@"; do last="$arg"; done',
    "printf '%s\\n' \"$last\" >> " + shellQuote(mvLog),
    'case "$last" in */styles.css) if [ ! -f ' + shellQuote(mvFlag) + " ]; then : > " + shellQuote(mvFlag) + '; echo "injected failure" >&2; exit 1; fi ;; esac',
    "exec " + shellQuote(real) + ' "$@"',
  ];
  writeFileSync(path.join(dir, "mv"), lines.join("\n") + "\n", { mode: 0o755 });
  return dir;
}

function packageRelease(out, label, from) {
  const result = run(process.execPath, [path.join(repoRoot, "Obsidian", "installer", "package-release.mjs"), "--edition", "orbit", "--label", label, "--from", from, "--out", out], { cwd: repoRoot });
  assert.equal(result.code, 0, result.out);
}

function buildPlugin() {
  const out = path.join(work, "build");
  const result = run(process.execPath, [path.join(repoRoot, "Obsidian", "orbit", "scripts", "build.ts"), "--out", out], { cwd: repoRoot });
  assert.equal(result.code, 0, result.out);
  return out;
}

function olderVersion(current) {
  const development = /^(\d+\.\d+\.\d+)-dev\.(\d+)$/.exec(current);
  if (development && Number(development[2]) > 1) return development[1] + "-dev." + (Number(development[2]) - 1);
  const release = /^(\d+)\.(\d+)\.(\d+)$/.exec(current);
  if (release && Number(release[3]) > 0) return release[1] + "." + release[2] + "." + (Number(release[3]) - 1);
  throw new Error("no older version below " + current);
}

const results = [];
async function step(name, check) {
  try {
    const detail = (await check()) || "";
    results.push({ name, ok: true });
    console.log("PASS " + name + (detail ? " — " + detail : ""));
  } catch (error) {
    results.push({ name, ok: false });
    console.error("FAIL " + name + " — " + (error?.message || error));
  }
}

let version = "";
let oldVersion = "";
const hashes = {};
let releaseDir = "";
let oldRelease = "";
let extracted = "";
const installed = () => Object.fromEntries(buildFiles.map(name => [name, hashes[name]]));

function prepare() {
  mkdirSync(tmp, { recursive: true });
  mkdirSync(fakeBin, { recursive: true });
  if (windows) {
    const where = path.join(systemRoot, "System32", "where.exe");
    assert.ok(existsSync(where), "no " + where + " to stand in for curl.exe");
    copyFileSync(where, path.join(fakeBin, "curl.exe"));
  } else {
    writeFileSync(path.join(fakeBin, "curl"), "#!/bin/sh\n: > " + shellQuote(curlMarker) + "\nexit 1\n", { mode: 0o755 });
    writeFileSync(path.join(fakeBin, "gh"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  }
  const packageDir = process.argv[2] ? path.resolve(process.argv[2]) : buildPlugin();
  const manifest = JSON.parse(readFileSync(path.join(packageDir, "manifest.json"), "utf8"));
  version = manifest.version;
  for (const name of buildFiles) hashes[name] = sha256(readFileSync(path.join(packageDir, name)));
  releaseDir = path.join(work, "release");
  packageRelease(releaseDir, version, packageDir);
  oldVersion = olderVersion(version);
  const oldBuild = path.join(work, "build-old");
  writeFiles(oldBuild, {
    "manifest.json": JSON.stringify({ id: "orbit", name: manifest.name, version: oldVersion, minAppVersion: manifest.minAppVersion }, null, 2) + "\n",
    "main.js": "// orbit " + oldVersion + "\n",
    "styles.css": "/* orbit " + oldVersion + " */\n",
  });
  oldRelease = path.join(work, "release-old");
  packageRelease(oldRelease, oldVersion, oldBuild);
  extracted = path.join(work, "Downloads", "Orbit Installer (1)");
  extract(path.join(releaseDir, "orbit-installer.zip"), extracted);
}

try {
  prepare();
  console.log("Installer check on " + process.platform + " " + process.arch + " for orbit " + version + ", older " + oldVersion);

  const fresh = makeVault("我的 笔记 (1)");
  const freshHome = makeHome("home-fresh", [fresh]);
  await step("a first installation into an empty vault whose path has blanks and Chinese characters", () => {
    assert.deepEqual(tree(fresh), {});
    const result = installer({ home: freshHome, vault: fresh });
    assert.equal(result.code, 0, result.out);
    assert.deepEqual(readdirSync(fresh), [".obsidian"]);
    assert.deepEqual(tree(path.join(fresh, ".obsidian", "plugins")), { orbit: installed() });
    assert.deepEqual(JSON.parse(readFileSync(path.join(fresh, ".obsidian", "community-plugins.json"), "utf8")), ["orbit"]);
    return "orbit " + version + " in " + path.basename(fresh);
  });

  await step("the same archive again leaves the vault as it is", () => {
    const before = tree(fresh);
    const result = installer({ home: freshHome, vault: windows ? "" : fresh, yes: true, launcher: true });
    assert.equal(result.code, 0, result.out);
    assert.deepEqual(tree(fresh), before);
  });

  await step("an update over an older version keeps the settings and the other plugins", () => {
    const vault = makeVault("update vault", ["other-plugin"]);
    seedPlugin(vault, "other-plugin");
    writeFiles(vault, { "Notes/Welcome.md": "# Welcome\n" });
    const home = makeHome("home-update", [vault]);
    const older = installer({ home, vault, folder: oldRelease, offline: true });
    assert.equal(older.code, 0, older.out);
    writeFileSync(path.join(vault, ".obsidian", "plugins", "orbit", "data.json"), '{"theme":"orbit","userSetting":99}\n');
    const before = tree(vault);
    const result = installer({ home, vault });
    assert.equal(result.code, 0, result.out);
    assert.match(result.out, new RegExp("update\\s+orbit " + escapeRegExp(oldVersion) + " -> " + escapeRegExp(version)));
    before[".obsidian"].plugins.orbit = { ...before[".obsidian"].plugins.orbit, ...installed() };
    assert.deepEqual(tree(vault), before);
    return oldVersion + " -> " + version;
  });

  await step("a vault with an old plugin enabled installs Orbit beside it and leaves the old plugin byte for byte", () => {
    const vault = makeVault("legacy vault", ["other-plugin", "orbit-identity"]);
    seedPlugin(vault, "other-plugin");
    seedPlugin(vault, "orbit-identity", "0.1.0-dev.23");
    const home = makeHome("home-legacy", [vault]);
    const before = tree(vault);
    const result = installer({ home, yes: true, launcher: true });
    assert.equal(result.code, 0, result.out);
    assert.match(result.out, /choose Switch in the status bar/);
    const after = tree(vault);
    assert.deepEqual(after[".obsidian"].plugins["orbit-identity"], before[".obsidian"].plugins["orbit-identity"]);
    assert.deepEqual(after[".obsidian"].plugins.orbit, installed());
    assert.deepEqual(JSON.parse(readFileSync(path.join(vault, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit-identity", "orbit"]);
    return "orbit " + version + " beside orbit-identity";
  });

  const teamStarted = performance.now();
  for (const [answer, outcome] of [
    ["n", "no leaves every file unchanged"],
    ["", "an empty answer defaults to no"],
    ["eof", "end of input defaults to no"],
    [null, "a piped yes without a terminal is not consent"],
    ["y", "yes installs Orbit without editing the shared files"],
  ]) {
    await step("team vault: " + outcome, () => {
      const vault = makeVault("Team " + (answer === null ? "pipe" : answer || "empty"), ["other-plugin"]);
      seedPlugin(vault, "other-plugin");
      writeFiles(vault, { "Tools/obsidian/sync.json": "{}\n", "Notes/Welcome.md": "# Welcome\n" });
      const home = makeHome("home-" + path.basename(vault), [vault]);
      for (const args of [["init", "--quiet", "--template="], ["add", "--force", ".obsidian/community-plugins.json"]]) {
        const git = run("git", args, { cwd: vault, env: environment(home) });
        assert.equal(git.code, 0, git.out);
      }
      const before = tree(vault);
      const interaction = answer === null ? { input: "y\n", detached: !windows } : { answer };
      const result = installer({ home, vault, ...interaction });
      const out = result.out.replace(/\s+/g, " ");
      const question = out.indexOf("Install anyway? [y/N]");
      const explanation = question === -1 ? out : out.slice(0, question);
      assert.match(explanation, /team vault \(Tools\/obsidian\/sync\.json\): changing plugins here may affect other members\./i);
      if (answer === null) {
        assert.equal(question, -1, out);
        assert.ok(out.includes(windows ? "-TeamVault" : "--team-vault"), out);
      } else {
        assert.notEqual(question, -1, out);
        assert.ok(explanation.includes(path.basename(vault)), "question omitted the vault: " + out);
      }
      if (answer === "y") {
        assert.equal(result.code, 0, out);
        assert.match(out.slice(question), /installing after confirmation/);
        before[".obsidian"].plugins.orbit = installed();
      } else {
        assert.equal(result.code, 1, out);
        assert.match(out, /Nothing was changed\./);
        assert.doesNotMatch(out, /installing after confirmation/);
      }
      assert.deepEqual(tree(vault), before);
    });
  }
  console.log("Team vault checks: " + Math.round(performance.now() - teamStarted) + " ms");

  await step("a damaged archive is refused", () => {
    const damaged = path.join(work, "Downloads", "Orbit Installer (damaged)");
    extract(path.join(releaseDir, "orbit-installer.zip"), damaged);
    const archive = path.join(damaged, "orbit-" + version + ".zip");
    const bytes = readFileSync(archive);
    writeFileSync(archive, bytes.subarray(0, Math.floor(bytes.length / 2)));
    const vault = makeVault("damaged vault", ["other-plugin"]);
    seedPlugin(vault, "other-plugin");
    const home = makeHome("home-damaged", [vault]);
    const before = tree(vault);
    const result = installer({ home, vault, folder: damaged });
    assert.equal(result.code, 5, result.out);
    assert.match(result.out, /does not match its SHA-256/);
    assert.deepEqual(tree(vault), before);
  });

  await step("a failure in the middle rolls the vault back", async () => {
    const vault = makeVault("rollback vault", ["other-plugin"]);
    seedPlugin(vault, "other-plugin");
    const home = makeHome("home-rollback", [vault]);
    const older = installer({ home, vault, folder: oldRelease, offline: true });
    assert.equal(older.code, 0, older.out);
    writeFileSync(path.join(vault, ".obsidian", "plugins", "orbit", "data.json"), '{"keep":"mid"}\n');
    const before = tree(vault);
    const holder = windows ? await holdFile(path.join(vault, ".obsidian", "plugins", "orbit", "styles.css")) : null;
    let result;
    try {
      result = installer({ home, vault, prefixDirs: windows ? [] : [failingMvDir()] });
    } finally {
      if (holder) {
        holder.kill();
        if (holder.exitCode === null && holder.signalCode === null) await once(holder, "exit");
      }
    }
    assert.notEqual(result.code, 0, result.out);
    assert.match(result.out, /styles\.css/);
    assert.match(result.out, /previous installation was restored/i);
    assert.deepEqual(tree(vault), before);
    if (!windows) {
      const moves = readFileSync(mvLog, "utf8").split("\n").filter(Boolean).map(name => path.basename(name));
      assert.equal(moves[0], "styles.css");
      assert.ok(!moves.includes("main.js"), "main.js must move last: " + moves.join(","));
    }
  });

  await step("without curl and without a terminal it installs into the vault that Obsidian knows", () => {
    const vault = makeVault("下载 笔记 (2)");
    writeFiles(vault, { ".obsidian/app.json": '{"alwaysUpdate":true}\n' });
    const home = makeHome("home-without-curl", [vault]);
    const result = installer({ home, yes: true, launcher: true, detached: !windows });
    assert.equal(result.code, 0, result.out);
    assert.doesNotMatch(result.out, /\/dev\/tty/);
    assert.deepEqual(tree(path.join(vault, ".obsidian", "plugins")), { orbit: installed() });
    assert.deepEqual(JSON.parse(readFileSync(path.join(vault, ".obsidian", "community-plugins.json"), "utf8")), ["orbit"]);
    assert.equal(sha256(readFileSync(path.join(vault, ".obsidian", "app.json"))), sha256('{"alwaysUpdate":true}\n'));
    assert.equal(existsSync(curlMarker), false, "curl was called");
  });
} catch (error) {
  console.error("Installer check could not start: " + (error?.message || error));
  process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

const failed = results.filter(result => !result.ok);
console.log("\nSUMMARY: " + (results.length - failed.length) + "/" + results.length + " passed");
if (failed.length) process.exitCode = 1;
