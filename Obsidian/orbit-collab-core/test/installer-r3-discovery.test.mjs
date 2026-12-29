import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { it } from "node:test";
import { packageRelease } from "../../installer/package-release.mjs";
import { createInstaller, powerShellInstallerFiles, run, supported, tree } from "./helpers/one-step-installer.mjs";

const snap = "snap/obsidian/current/.config/obsidian";
const flatpak = ".var/app/md.obsidian.Obsidian/config/obsidian";
const pwsh = supported
  ? process.env.PATH.split(path.delimiter).map(dir => path.join(dir, "pwsh")).find(existsSync)
  : path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const label = "0.1.0-dev.24";

function fixture(t, registry) {
  const { root, vault, install } = createInstaller(t);
  const homeDir = path.join(root, "home");
  const bin = path.join(root, "fake-bin");
  const build = path.join(root, "build");
  mkdirSync(build);
  writeFileSync(path.join(build, "manifest.json"), JSON.stringify({ id: "orbit", name: "Orbit", version: label, minAppVersion: "1.15.0" }));
  writeFileSync(path.join(build, "main.js"), "new build\n");
  writeFileSync(path.join(build, "styles.css"), ".orbit {}\n");
  const release = packageRelease({ out: path.join(root, "release"), from: build, edition: "orbit", label }).out;
  const target = vault("Notes with spaces", { files: {
    "plugins/orbit/main.js": "old build\n",
    "plugins/orbit/data.json": "{\"local\":true}\n",
    "plugins/other-plugin/main.js": "untouched\n",
  } });
  function register(folder, location, open) {
    const dir = path.join(homeDir, folder);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "obsidian.json"), JSON.stringify({ vaults: { a: { path: location, ts: 1, open } } }));
  }
  register(registry, target, true);
  const windows = registry === "obsidian";
  function command(name, body) {
    writeFileSync(path.join(bin, name), "#!/bin/sh\n" + body + "\n", { mode: 0o755 });
  }
  if (!windows) {
    command("uname", "echo Linux");
    command("pgrep", "exit 1");
    command("ps", 'printf "%s\\n" "$TEST_PROCESSES"');
    command("flatpak", '[ "$1" = ps ] || exit 1; printf "%s\\n" "$TEST_APPS"');
  }
  async function apply(probes = {}, explicit = false) {
    const script = path.join(release, windows ? "install.ps1" : "install.sh");
    const args = ["--offline", release, "--yes", ...(explicit ? ["--vault", target] : [])];
    const env = { ...probes, PATH: bin + path.delimiter + process.env.PATH, ORBIT_INSTALL_API: "https://127.0.0.1:9", ORBIT_INSTALL_WEB: "https://127.0.0.1:9" };
    if (windows) {
      const probe = [
        powerShellInstallerFiles,
        "function Get-Process {}",
        "& $env:INSTALLER -Offline $env:RELEASE -Yes" + (explicit ? " -Vault $env:TARGET" : "") + "; exit $LASTEXITCODE",
      ].join("\n");
      try {
        const result = await run(pwsh, ["-NoProfile", "-NonInteractive", "-Command", probe], {
          cwd: root, timeout: 40000,
          env: { ...process.env, ...env, HOME: homeDir, APPDATA: homeDir, TEMP: root, TMP: root, TMPDIR: root,
            INSTALLER: script, RELEASE: release, TARGET: target },
        });
        return { code: 0, out: result.stdout + result.stderr };
      } catch (error) {
        if (typeof error.code !== "number") throw error;
        return { code: error.code, out: error.stdout + error.stderr };
      }
    }
    return install(args, { homeDir, script, env });
  }
  return { root, register, target, vault, command, apply };
}

function snapshot(target) {
  const files = ["", "community-plugins.json", "plugins", "plugins/orbit", "plugins/orbit/main.js", "plugins/orbit/data.json"];
  const changes = files.map(file => lstatSync(path.join(target, ".obsidian", file), { bigint: true }).ctimeNs);
  return { changes, bytes: tree(target) };
}

async function refused({ target, apply }, env, explicit = false) {
  const before = snapshot(target);
  const result = await apply(env, explicit);
  assert.deepEqual(snapshot(target), before, result.out);
  assert.equal(result.code, 3, result.out);
  assert.match(result.out, /Obsidian/i);
  assert.match(result.out, /close|quit|exit/i);
}

async function installed({ target, apply }, env) {
  const result = await apply(env);
  assert.equal(result.code, 0, result.out);
  const read = file => readFileSync(path.join(target, ".obsidian", file), "utf8");
  assert.equal(read("plugins/orbit/main.js"), "new build\n");
  assert.equal(read("plugins/orbit/data.json"), "{\"local\":true}\n");
  assert.equal(read("plugins/other-plugin/main.js"), "untouched\n");
  assert.deepEqual(JSON.parse(read("community-plugins.json")), ["other-plugin", "orbit"]);
}

const needsPowerShell = { skip: !pwsh && "PowerShell unavailable" };
it("Windows refuses a classic, Store or renderer process before changing an open vault", needsPowerShell, async t => {
  const f = fixture(t, "obsidian");
  for (const processEntry of [
    "Obsidian.exe",
    "C:\\Program Files\\WindowsApps\\Obsidian_1.8.0_x64__test\\Obsidian.exe",
    '"C:\\Users\\Example\\AppData\\Local\\Programs\\Obsidian\\Obsidian.exe" --type=renderer',
  ]) await refused(f, { ORBIT_INSTALL_PROCESS_LIST: processEntry }, true);
});

it("Windows installs into the last open vault after the app quits", needsPowerShell, async t => {
  await installed(fixture(t, "obsidian"), { ORBIT_INSTALL_PROCESS_LIST: "explorer.exe" });
});

const shell = { skip: !supported && "requires Bash" };
it("a running Snap blocks an explicit update even if the classic registry calls the vault closed", shell, async t => {
  const f = fixture(t, snap);
  f.register(".config/obsidian", f.target, false);
  await refused(f, { TEST_PROCESSES: "/snap/obsidian/212/obsidian --no-sandbox" }, true);
});

it("a closed Snap supplies the only vault without an explicit path", shell, async t => {
  await installed(fixture(t, snap), { TEST_PROCESSES: "/usr/bin/gnome-shell" });
});

it("flatpak ps alone identifies a running Obsidian and blocks the discovered vault", shell, async t => {
  await refused(fixture(t, flatpak), { TEST_APPS: "org.gnome.Calculator\nmd.obsidian.Obsidian" });
});

it("a closed Flatpak is discoverable while another Flatpak app runs", shell, async t => {
  await installed(fixture(t, flatpak), { TEST_APPS: "org.gnome.Calculator" });
});

it("automatic selection never guesses between distinct Snap and Flatpak vaults", shell, async t => {
  const f = fixture(t, snap);
  const other = f.vault("Second Vault");
  f.register(flatpak, other, false);
  const before = [snapshot(f.target), tree(other)];
  const result = await f.apply();
  assert.deepEqual([snapshot(f.target), tree(other)], before, result.out);
  assert.notEqual(result.code, 0, result.out);
  assert.match(result.out, /--vault/i);
});

it("a failed enabled-list replacement restores every file after automatic Snap discovery", shell, async t => {
  const f = fixture(t, snap);
  const marker = path.join(f.root, "failed-once");
  f.command("mv", [
    'for last in "$@"; do :; done',
    'case "$last" in */.obsidian/community-plugins.json) if [ ! -f "$FAIL_ONCE" ]; then touch "$FAIL_ONCE"; exit 1; fi;; esac',
    'exec /bin/mv "$@"',
  ].join("\n"));
  const before = tree(f.target);
  const result = await f.apply({ FAIL_ONCE: marker });
  assert.ok(existsSync(marker), result.out);
  assert.notEqual(result.code, 0, result.out);
  assert.deepEqual(tree(f.target), before, result.out);
  assert.match(result.out, /restored/i);
});
