import { it } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { packageRelease } from "../../installer/package-release.mjs";
import { PS1, createInstaller, installerDir, run, supported, tree } from "./helpers/one-step-installer.mjs";

function fixture(t, registry) {
  const { root, vault, install } = createInstaller(t);
  const target = vault("Vault with spaces", { files: { "plugins/orbit/data.json": '{"kept":true}\n' } });
  const homeDir = path.join(root, "User home");
  const dir = path.join(homeDir, registry, "obsidian");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "obsidian.json"), JSON.stringify({ vaults: { target: { path: target, open: true } } }));
  const from = path.join(root, "build");
  mkdirSync(from);
  const manifest = readFileSync(path.join(installerDir, "../orbit/manifest.json"), "utf8");
  writeFileSync(path.join(from, "manifest.json"), manifest);
  writeFileSync(path.join(from, "main.js"), "module.exports = {};\n");
  writeFileSync(path.join(from, "styles.css"), ".orbit {}\n");
  const release = packageRelease({ from, out: path.join(root, "release"), edition: "orbit", label: JSON.parse(manifest).version }).out;
  const before = tree(target);
  function refused(code, out) {
    assert.equal(code, 3, out);
    assert.match(out, /Obsidian is running.*Quit Obsidian.*nothing was changed/i);
    assert.deepEqual(tree(target), before);
  }
  function installed() {
    const config = tree(target)[".obsidian"];
    assert.deepEqual(JSON.parse(config["community-plugins.json"]), ["other-plugin", "orbit"]);
    assert.deepEqual(config.plugins.orbit, { ...tree(from), "data.json": '{"kept":true}\n' });
  }
  return { root, homeDir, target, release, install, refused, installed };
}

for (const [name, registry, processes] of [
  ["Snap", "snap/obsidian/current/.config", ["/snap/obsidian/42/obsidian --type=renderer", "snap.obsidian", "/usr/lib/snapd/snap-confine snap.obsidian.obsidian"]],
  ["Flatpak", ".var/app/md.obsidian.Obsidian/config", ["md.obsidian.Obsidian", "/usr/bin/flatpak run --branch=stable md.obsidian.Obsidian"]],
]) {
  it(name + " discovery refuses a running app without writes and installs after it exits", { skip: !supported && "bash installer" }, async t => {
    const { root, homeDir, target, release, install, refused, installed } = fixture(t, registry);
    const bin = path.join(root, "fake-bin");
    for (const [tool, body] of Object.entries({
      uname: "echo Linux",
      pgrep: "exit 1",
      ps: 'printf "%s\\n" "$COMMANDS"',
      flatpak: '[ "$*" = "ps --columns=application" ] || exit 1\nprintf "%s\\n" "$APPS"',
    })) writeFileSync(path.join(bin, tool), "#!/bin/sh\n" + body + "\n", { mode: 0o755 });
    const attempt = (COMMANDS, APPS = "") => install(["--edition", "orbit", "--offline", release, "--yes"], { homeDir, env: { COMMANDS, APPS } });
    for (const command of processes) {
      const result = await attempt(command);
      refused(result.code, result.out);
    }
    if (name === "Flatpak") {
      const result = await attempt("bwrap", "org.example.Editor\nmd.obsidian.Obsidian");
      refused(result.code, result.out);
    }
    const explicit = await install(["--edition", "orbit", "--vault", target, "--uninstall", "--yes"], { env: { COMMANDS: processes[0] } });
    refused(explicit.code, explicit.out);
    const closed = await attempt("/snap/obsidian-tools/42/app\nsnap.obsidian-tools\neditor md.obsidian.Obsidian\nflatpak info md.obsidian.Obsidian", "md.obsidian.ObsidianTools");
    assert.equal(closed.code, 0, closed.out);
    installed();
  });
}

const windowsProcesses = [
  "Obsidian",
  "C:\\Users\\Me\\AppData\\Local\\Obsidian\\Obsidian.exe",
  "C:\\Program Files\\WindowsApps\\Obsidian_1.0_x64\\Obsidian.exe",
  '"C:\\Program Files\\Obsidian\\OBSIDIAN.EXE" --type=renderer',
];
const unrelated = "ObsidianHelper.exe\r\nC:\\Obsidian\\Update.exe\r\nNotObsidian.exe\r\nObsidian.exe.bak";

it("the Windows probe matches executable names and paths, not neighboring binaries", () => {
  const source = readFileSync(PS1, "utf8");
  const pattern = source.match(/\$env:ORBIT_INSTALL_PROCESS_LIST -match '\(\?im\)([^']+)'/);
  assert.ok(pattern, "a multiline Windows process-list probe");
  const probe = new RegExp(pattern[1], "im");
  assert.doesNotMatch(unrelated, probe);
  for (const process of windowsProcesses) assert.match(unrelated + "\r\n" + process + "\r\nExplorer.exe", probe);
  assert.match(source, /function Invoke-Changes \{\s+Wait-Obsidian \$target/);
  assert.match(source, /Get-Process -Name 'Obsidian'/);
});

it("PowerShell refuses open NSIS, Store and renderer processes before installing into a closed vault", async t => {
  let shell = "pwsh";
  try {
    await run(shell, ["-NoProfile", "-NonInteractive", "-Command", "exit 0"], { timeout: 10000 });
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    if (supported) return t.skip("pwsh not installed");
    shell = path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  }
  const { root, homeDir, target, release, refused, installed } = fixture(t, "");
  const command = [
    supported ? "Add-Type 'public static class OrbitInstallFiles { public static string DirectoryPath(string p) { return p; } public static void Replace(string src, string dst) { System.IO.File.Move(src, dst, true); } }'" : "",
    "function Get-Process { if ($env:RUNNING) { return $true } }",
    "& $env:INSTALLER -Edition orbit -Offline $env:RELEASE -Vault $env:TARGET -Yes; exit $LASTEXITCODE",
  ].join("\n");
  const attempt = (ORBIT_INSTALL_PROCESS_LIST, RUNNING = "", APPDATA = homeDir) => run(shell, ["-NoProfile", "-NonInteractive", "-Command", command], {
    cwd: root, timeout: 40000,
    env: { ...process.env, HOME: homeDir, APPDATA, TEMP: root, TMP: root, TMPDIR: root, INSTALLER: PS1, RELEASE: release, TARGET: target, ORBIT_INSTALL_PROCESS_LIST, RUNNING },
  });
  function open(error) {
    refused(error.code, error.stdout + error.stderr);
    return true;
  }
  for (const name of windowsProcesses) await assert.rejects(attempt(unrelated + "\r\n" + name), open);
  await assert.rejects(attempt(unrelated, "1", path.join(root, "no registry")), open);
  await attempt(unrelated);
  installed();
});
