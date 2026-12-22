import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createServer } from "node:https";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { EDITIONS } from "../../installer/editions.mjs";
import { packageRelease, zipArchive } from "../../installer/package-release.mjs";

const run = promisify(execFile);
const testDir = path.dirname(fileURLToPath(import.meta.url));
const installerDir = path.resolve(testDir, "../../installer");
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

function copyRelease(name, change = () => {}) {
  const folder = path.join(root, name);
  mkdirSync(folder, { recursive: true });
  for (const file of readdirSync(release)) copyFileSync(path.join(release, file), path.join(folder, file));
  change(folder);
  return folder;
}

function resum(folder, file) {
  const sums = readFileSync(path.join(folder, "SHA256SUMS"), "utf8").split("\n");
  return { sums, rewrite(hash) { writeFileSync(path.join(folder, "SHA256SUMS"), sums.map(line => (line.endsWith(`  ${file}`) ? `${hash}  ${file}` : line)).join("\n")); } };
}

async function sha(file) {
  const { createHash } = await import("node:crypto");
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

before(() => {
  if (!supported) return;
  release = packageRelease({ out: path.join(root, "release"), label: LABEL, from: builds(path.join(root, "builds"), "0.2.0") }).out;
});
after(() => rmSync(root, { recursive: true, force: true }));

describe("one-step installer for macOS and Linux", { skip: !supported && "bash installer" }, () => {
  it("installs every plugin of the edition from verified archives, keeps the plugins already enabled and the settings already there, and enables its own after them", async () => {
    const target = vault("Team Vault 团队", { plugins: ["other-plugin", "orbit-board"], files: { "plugins/orbit-board/main.js": "// old\n", "plugins/orbit-board/manifest.json": "{\"id\":\"orbit-board\",\"version\":\"0.0.1\"}", "plugins/orbit-board/data.json": "{\"keep\":true}\n" } });
    const result = await install(["--offline", release, "--vault", target, "--yes"]);
    assert.equal(result.code, 0, result.out);
    const enabled = JSON.parse(readFileSync(path.join(target, ".obsidian", "community-plugins.json"), "utf8"));
    assert.deepEqual(enabled, ["other-plugin", "orbit-board", ...TEAM.plugins.filter(id => id !== "orbit-board")]);
    for (const id of TEAM.plugins) assert.equal(readFileSync(path.join(target, ".obsidian", "plugins", id, "main.js"), "utf8"), `// ${id} 0.2.0\n`);
    assert.equal(readFileSync(path.join(target, ".obsidian", "plugins", "orbit-board", "data.json"), "utf8"), "{\"keep\":true}\n");
    assert.match(result.out, /update {2}orbit-board 0\.0\.1 -> 0\.2\.0/);
    assert.match(result.out, /The checksums come from the same release as the archives: they show that the downloads are complete and undamaged, not who published them\./);
    const again = await install(["--offline", release, "--vault", target, "--yes"]);
    assert.equal(again.code, 0, again.out);
    assert.match(again.out, /0 newly enabled/);
    assert.deepEqual(JSON.parse(readFileSync(path.join(target, ".obsidian", "community-plugins.json"), "utf8")), enabled, "running twice changes nothing more");
  });

  it("a matching open vault wins over closed aliases both for --vault and for the automatic choice", async () => {
    const target = vault("Open Alias", { plugins: ["orbit-sync"] });
    const alias = path.join(root, "Alias");
    symlinkSync(target, alias);
    const homeDir = home("home-alias", { open: { path: alias, open: true }, closed: { path: target, open: false } });
    const bin = path.join(root, "running-bin");
    mkdirSync(bin);
    writeFileSync(path.join(bin, "pgrep"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    const env = { PATH: bin + path.delimiter + process.env.PATH };
    for (const args of [["--vault", target], []]) {
      const result = await install(["--uninstall", "--yes", ...args], { homeDir, env });
      assert.equal(result.code, 3, result.out);
      assert.match(result.out, /Obsidian is running/);
      assert.deepEqual(JSON.parse(readFileSync(path.join(target, ".obsidian", "community-plugins.json"))), ["orbit-sync"]);
    }
  });

  it("an open vault in a second Linux registry blocks a change even when the first registry lists it as closed", async t => {
    const python = await run(BASH, ["-c", "command -v python3"]).then(r => r.stdout.trim(), () => "");
    if (!python || (process.platform === "darwin" && python === "/usr/bin/python3")) return t.skip("Linux simulation needs Python");
    const target = vault("Linux open");
    const homeDir = home("home-linux", { closed: { path: target, open: false } });
    const dir = path.join(homeDir, ".var/app/md.obsidian.Obsidian/config/obsidian");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "obsidian.json"), JSON.stringify({ vaults: { second: { path: target, open: true } } }));
    const bin = path.join(root, "linux-bin");
    mkdirSync(bin);
    writeFileSync(path.join(bin, "uname"), "#!/bin/sh\necho Linux\n", { mode: 0o755 });
    writeFileSync(path.join(bin, "pgrep"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    const env = { PATH: bin + path.delimiter + process.env.PATH };
    const result = await install(["--vault", target, "--uninstall", "--yes"], { homeDir, env });
    assert.equal(result.code, 3, result.out);
  });

  it("a broken macOS Python launcher falls back to osascript without importing local code", { skip: process.platform !== "darwin" }, async () => {
    const bin = path.join(root, "broken-python");
    mkdirSync(bin);
    writeFileSync(path.join(bin, "python3"), "#!/bin/sh\necho 'No developer tools were found' >&2\nexit 1\n", { mode: 0o755 });
    const target = vault("Clean Mac", { plugins: null });
    const result = await install(["--vault", target, "--offline", release, "--yes"], { env: { PATH: bin + path.delimiter + process.env.PATH } });
    assert.equal(result.code, 0, result.out);
    assert.deepEqual(JSON.parse(readFileSync(path.join(target, ".obsidian", "community-plugins.json"))), TEAM.plugins);
  });

  it("the system Bash wrapper gives usage rather than an unbound array when the suite is its only argument", async () => {
    const wrapper = path.resolve(installerDir, "../install.sh");
    for (const suite of ["collab", "personal"]) {
      await assert.rejects(run("/bin/bash", [wrapper, "--suite", suite]), error => /Usage: node install\.mjs/.test(error.stderr) && !error.stderr.includes("unbound"));
    }
  });

  it("finds the vaults that Obsidian knows, takes the only one with --yes, and refuses to guess among several", async () => {
    const one = vault("Only Vault");
    const single = await install(["--offline", release, "--yes"], { homeDir: home("home-one", { a: { path: one } }) });
    assert.equal(single.code, 0, single.out);
    assert.ok(existsSync(path.join(one, ".obsidian", "plugins", "orbit-identity", "main.js")));
    const two = vault("Second Vault");
    const several = await install(["--offline", release, "--yes"], { homeDir: home("home-two", { a: { path: one }, b: { path: two } }) });
    assert.notEqual(several.code, 0);
    assert.match(several.out, /several vaults found/);
    const none = await install(["--offline", release, "--yes"], { homeDir: home("home-none") });
    assert.notEqual(none.code, 0);
    assert.match(none.out, /no vault on this computer/);
  });

  it("changes nothing in the vault when an archive does not match its checksum, is not a zip, holds another entry or a link, or the release lacks a plugin", async () => {
    const cases = {
      checksum: copyRelease("bad-checksum", folder => writeFileSync(path.join(folder, `orbit-sync-${LABEL}.zip`), "tampered")),
      corrupt: copyRelease("corrupt", folder => writeFileSync(path.join(folder, `orbit-notify-${LABEL}.zip`), "PK not really a zip")),
      escape: copyRelease("escape", folder => {
        const file = `orbit-board-${LABEL}.zip`;
        writeFileSync(path.join(folder, file), zipArchive([{ name: "orbit-board/" }, { name: "orbit-board/main.js", data: "x" }, { name: "orbit-board/manifest.json", data: "{}" }, { name: "orbit-board/styles.css", data: "" }, { name: "orbit-board/../../evil.js", data: "evil" }]));
      }),
      link: copyRelease("link", folder => {
        const file = `orbit-board-${LABEL}.zip`;
        writeFileSync(path.join(folder, file), zipArchive([{ name: "orbit-board/" }, { name: "orbit-board/main.js", data: "/etc/passwd", mode: 0o120777 }, { name: "orbit-board/manifest.json", data: "{}" }, { name: "orbit-board/styles.css", data: "" }]));
      }),
      missing: copyRelease("missing", folder => {
        const lines = readFileSync(path.join(folder, "SHA256SUMS"), "utf8").split("\n").filter(line => !line.includes("orbit-diagrams-"));
        writeFileSync(path.join(folder, "SHA256SUMS"), lines.join("\n"));
      }),
    };
    for (const [name, id] of [["corrupt", "orbit-notify"], ["escape", "orbit-board"], ["link", "orbit-board"]]) {
      const file = `${id}-${LABEL}.zip`;
      resum(cases[name], file).rewrite(await sha(path.join(cases[name], file)));
    }
    for (const [name, folder] of Object.entries(cases)) {
      const target = vault(`Untouched ${name}`, { files: { "plugins/orbit-sync/main.js": "// mine\n" } });
      const before = tree(target);
      const result = await install(["--offline", folder, "--vault", target, "--yes"]);
      assert.notEqual(result.code, 0, `${name}: ${result.out}`);
      assert.match(result.out, /Nothing was changed/, name);
      assert.deepEqual(tree(target), before, `${name} left the vault as it was`);
      assert.equal(existsSync(path.join(root, "evil.js")), false);
    }
  });

  it("a dry run verifies everything and writes nothing; uninstall removes only the program files and keeps the settings", async () => {
    const target = vault("Dry And Back", { files: { "plugins/orbit-board/data.json": "{\"keep\":1}\n" } });
    const before = tree(target);
    const dry = await install(["--offline", release, "--vault", target, "--dry-run"]);
    assert.equal(dry.code, 0, dry.out);
    assert.match(dry.out, /Dry run: every archive was verified/);
    assert.deepEqual(tree(target), before);
    assert.equal((await install(["--offline", release, "--vault", target, "--yes"])).code, 0);
    const removed = await install(["--vault", target, "--uninstall", "--yes"]);
    assert.equal(removed.code, 0, removed.out);
    assert.deepEqual(JSON.parse(readFileSync(path.join(target, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin"]);
    assert.deepEqual(tree(path.join(target, ".obsidian", "plugins")), { "orbit-board": { "data.json": "{\"keep\":1}\n" } });
  });

  for (const [name, program, hook] of [
    ["partial enabled-list backup", "cp", '*/backup/community-plugins.json) printf "[" > "$last"; exit 1;;'],
    ["interrupted build backup", "cp", '*/backup/orbit-board/styles.css) exit 1;;'],
    ["short build backup", "cp", '*/backup/orbit-board/styles.css) printf "short" > "$last"; exit 0;;'],
    ["failed uninstall", "rm", '*/plugins/orbit-board/styles.css) exit 1;;'],
    ["corrupted replacement", "mv", '*/plugins/orbit-sync/main.js) /bin/mv "$@" && printf "short" > "$last"; exit 0;;'],
    ["failed enabled-list write", "mv", '*/.obsidian/community-plugins.json) exit 1;;'],
  ]) {
    it(name + " leaves the whole vault exactly as it was", async () => {
      const target = vault(name, { plugins: ["orbit-identity", "other-plugin"], files: {
        "plugins/orbit-identity/main.js": "old",
        "plugins/orbit-identity/data.json": "{\"keep\":true}",
        "plugins/orbit-board/main.js": "previous",
        "plugins/orbit-board/styles.css": "complete css",
      } });
      const before = tree(target);
      const bin = path.join(root, name + "-bin");
      mkdirSync(bin);
      writeFileSync(path.join(bin, program), [
        "#!/bin/sh", 'for last in "$@"; do :; done', 'case "$last" in', hook, 'esac', 'exec /bin/' + program + ' "$@"', "",
      ].join("\n"), { mode: 0o755 });
      const operation = program === "rm" ? ["--uninstall"] : ["--offline", release];
      const result = await install([...operation, "--vault", target, "--yes"], { env: { PATH: bin + path.delimiter + process.env.PATH } });
      assert.notEqual(result.code, 0, result.out);
      assert.deepEqual(tree(target), before, result.out);
      assert.match(result.out, /nothing was changed|restored/i);
    });
  }

  it("keeps a complete recovery copy and still restores the other files when one rollback move fails", async () => {
    const target = vault("locked rollback", { files: {
      "plugins/orbit-identity/main.js": "first",
      "plugins/orbit-identity/styles.css": "second",
      "plugins/orbit-board/main.js": "third",
    } });
    const bin = path.join(root, "locked-bin");
    mkdirSync(bin);
    writeFileSync(path.join(bin, "mv"), [
      "#!/bin/sh", 'for last in "$@"; do :; done', 'case "$last" in',
      '  */plugins/orbit-comments/main.js) : > "$HOME/locked"; exit 1;;',
      '  */plugins/orbit-identity/styles.css) if [ -e "$HOME/locked" ]; then exit 1; fi;;',
      'esac', 'exec /bin/mv "$@"', "",
    ].join("\n"), { mode: 0o755 });
    const result = await install(["--offline", release, "--vault", target, "--yes"], { env: { PATH: bin + path.delimiter + process.env.PATH } });
    assert.notEqual(result.code, 0, result.out);
    const backup = result.out.match(/(\/[^\n]+\/backup)$/m)?.[1];
    assert.ok(backup && existsSync(backup), result.out);
    assert.equal(readFileSync(path.join(backup, "orbit-identity", "styles.css"), "utf8"), "second");
    assert.equal(readFileSync(path.join(backup, "orbit-board", "main.js"), "utf8"), "third");
    assert.equal(readFileSync(path.join(target, ".obsidian", "plugins", "orbit-identity", "main.js"), "utf8"), "first");
    assert.equal(readFileSync(path.join(target, ".obsidian", "plugins", "orbit-board", "main.js"), "utf8"), "third");
    assert.equal(existsSync(path.join(target, ".obsidian", "plugins", "orbit-decisions")), false);
  });

  it("writes each build through a new temporary file, so a link planted at a staged name is never followed and every build ends as a regular file", async () => {
    const outside = path.join(root, "outside-target.js");
    writeFileSync(outside, "// outside the vault\n");
    const target = vault("Planted Link", { files: { "plugins/orbit-sync/main.js": "// mine\n" } });
    const folder = path.join(target, ".obsidian", "plugins", "orbit-sync");
    for (const name of ["main.js", "manifest.json", "styles.css"]) symlinkSync(outside, path.join(folder, `.${name}.orbit-new`));
    const result = await install(["--offline", release, "--vault", target, "--yes"]);
    assert.equal(result.code, 0, result.out);
    assert.equal(readFileSync(outside, "utf8"), "// outside the vault\n", "the file outside the vault is untouched");
    for (const name of ["main.js", "manifest.json", "styles.css"]) assert.ok(lstatSync(path.join(folder, name)).isFile(), `${name} is a regular file`);
    assert.equal(readFileSync(path.join(folder, "main.js"), "utf8"), "// orbit-sync 0.2.0\n");
    assert.deepEqual(readdirSync(folder).filter(name => name.startsWith(".orbit-new.")), [], "no temporary file is left");
  });

  it("leaves a team vault to Orbit Sync: it stops there, installs only with --team-vault, and never uninstalls there", async () => {
    for (const marker of ["Tools/obsidian/sync.json", "tools/obsidian/collaboration-plugins.json", ".git/orbit-sync/"]) {
      const target = vault(`Team ${marker.replace(/[^A-Za-z]/g, "-")}`);
      const file = path.join(target, marker);
      if (marker.endsWith("/")) mkdirSync(file, { recursive: true });
      else { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, "{}\n"); }
      const before = tree(path.join(target, ".obsidian"));
      const refused = await install(["--offline", release, "--vault", target, "--yes"]);
      assert.equal(refused.code, 1, refused.out);
      assert.match(refused.out, /this is a team vault/);
      assert.match(refused.out, /Nothing was changed/);
      assert.deepEqual(tree(path.join(target, ".obsidian")), before, `${marker}: the vault is unchanged`);
    }
    const team = vault("Team Maintainer");
    mkdirSync(path.join(team, "Tools", "obsidian"), { recursive: true });
    writeFileSync(path.join(team, "Tools", "obsidian", "sync.json"), "{}\n");
    const forced = await install(["--offline", release, "--vault", team, "--yes", "--team-vault"]);
    assert.equal(forced.code, 0, forced.out);
    const removing = await install(["--vault", team, "--uninstall", "--yes", "--team-vault"]);
    assert.equal(removing.code, 1, removing.out);
    assert.match(removing.out, /removes nothing here/);
    assert.ok(existsSync(path.join(team, ".obsidian", "plugins", "orbit-identity", "main.js")));
  });

  it("refuses a vault that runs Orbit in Obsidian Personal, for an install, an upgrade, a dry run and an uninstall alike, and says what to do", async () => {
    for (const id of TEAM.refuses) {
      for (const extra of [[], ["--dry-run"], ["--uninstall"]]) {
        const target = vault(`Personal ${id} ${extra.join("") || "install"}`, { plugins: ["other-plugin", id, "orbit-board"], files: { [`plugins/${id}/main.js`]: "// personal\n", "plugins/orbit-board/main.js": "// shared by both editions\n", "plugins/orbit-board/data.json": "{\"keep\":1}\n" } });
        const before = tree(target);
        const result = await install(["--offline", release, "--vault", target, "--yes", ...extra]);
        assert.equal(result.code, 1, `${id} ${extra}: ${result.out}`);
        assert.match(result.out, new RegExp(`this vault runs Orbit in Obsidian Personal: it has the plugin ${id}`));
        assert.match(result.out, /Nothing was changed/);
        assert.match(result.out, /--edition personal --uninstall/);
        assert.deepEqual(tree(target), before, `${id} ${extra.join(" ")} left the vault as it was`);
      }
    }
  });

  it("needs --downgrade to put an older build over a newer one, and names both versions", async () => {
    const target = vault("Newer Build", { files: { "plugins/orbit-board/manifest.json": "{\"id\":\"orbit-board\",\"version\":\"0.9.0\"}", "plugins/orbit-board/main.js": "// newer\n" } });
    const before = tree(target);
    const refused = await install(["--offline", release, "--vault", target, "--yes"]);
    assert.equal(refused.code, 1, refused.out);
    assert.match(refused.out, /orbit-board 0\.9\.0 -> 0\.2\.0/);
    assert.match(refused.out, /--downgrade/);
    assert.deepEqual(tree(target), before);
    const allowed = await install(["--offline", release, "--vault", target, "--yes", "--downgrade"]);
    assert.equal(allowed.code, 0, allowed.out);
    assert.match(allowed.out, /downgrade orbit-board 0\.9\.0 -> 0\.2\.0/);
    assert.equal(readFileSync(path.join(target, ".obsidian", "plugins", "orbit-board", "main.js"), "utf8"), "// orbit-board 0.2.0\n");
  });

  it("runs python3 isolated, so nothing in the folder the installer runs from is imported", async (t) => {
    const python = await run("bash", ["-c", "command -v python3"]).then(() => true, () => false);
    if (!python) { t.skip("python3 is not installed"); return; }
    const downloads = path.join(root, "Downloads");
    mkdirSync(downloads, { recursive: true });
    const marker = path.join(root, "hijacked");
    writeFileSync(path.join(downloads, "json.py"), `open(${JSON.stringify(marker)}, "w").write("x")\n`);
    const result = await install(["--offline", release, "--vault", vault("From Downloads"), "--yes"], { cwd: downloads, env: { PYTHONPATH: downloads } });
    assert.equal(existsSync(marker), false, "the json.py next to the installer was not imported");
    assert.equal(result.code, 0, result.out);
  });

  it("refuses a vault whose plugin folder or list is a link, and one that Obsidian has open while it runs", async () => {
    const outside = path.join(root, "outside");
    mkdirSync(outside, { recursive: true });
    const linked = vault("Linked Plugin");
    mkdirSync(path.join(linked, ".obsidian", "plugins"), { recursive: true });
    symlinkSync(outside, path.join(linked, ".obsidian", "plugins", "orbit-sync"));
    const refused = await install(["--offline", release, "--vault", linked, "--yes"]);
    assert.notEqual(refused.code, 0);
    assert.match(refused.out, /symbolic link/);
    assert.deepEqual(readdirSync(outside), []);
    const open = vault("Open In Obsidian");
    const fake = path.join(root, "bin", process.platform === "darwin" ? "Obsidian" : "obsidian");
    mkdirSync(path.dirname(fake), { recursive: true });
    symlinkSync("/bin/sleep", fake);
    const process_ = spawn(fake, ["30"], { stdio: "ignore" });
    try {
      await new Promise(resolve => setTimeout(resolve, 300));
      const running = await install(["--offline", release, "--vault", open, "--yes"], { homeDir: home("home-open", { a: { path: open, open: true } }) });
      assert.equal(running.code, 3, running.out);
      assert.match(running.out, /Obsidian is running with this vault open/);
      assert.equal(existsSync(path.join(open, ".obsidian", "plugins")), false);
    } finally {
      process_.kill();
    }
  });
  it("downloads over HTTPS from the release that --version or latest names, verifies it, and sends a token only to the API", async (t) => {
    const openssl = await run("openssl", ["version"]).then(() => true, () => false);
    if (!openssl) { t.skip("openssl is not available to make a test certificate"); return; }
    const certs = path.join(root, "certs");
    mkdirSync(certs, { recursive: true });
    await run("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1",
      "-keyout", path.join(certs, "key.pem"), "-out", path.join(certs, "cert.pem")]);
    const repo = TEAM.repository, requests = [];
    const releases = [
      { tag_name: "orbit-collab-v0.0.9", prerelease: false, draft: false },
      { tag_name: `orbit-collab-v${LABEL}`, prerelease: true, draft: false },
      { tag_name: "translator-v9.9.9", prerelease: false, draft: false },
      { tag_name: "orbit-collab-v0.1.0-dev.19", prerelease: true, draft: true },
    ];
    const files = readdirSync(release);
    const assets = files.map((name, index) => ({ id: 100 + index, name }));
    const forged = [{ id: "1/../../../escape", name: "SHA256SUMS" }, { id: 7, name: "SHA256SUMS\tescape" }, { id: true, name: "SHA256SUMS" }];
    const server = createServer({ key: readFileSync(path.join(certs, "key.pem")), cert: readFileSync(path.join(certs, "cert.pem")) }, (request, response) => {
      const url = new URL(request.url, "https://127.0.0.1");
      requests.push({ host: request.headers.host, path: url.pathname, auth: request.headers.authorization ?? null });
      const send = (status, body, type = "application/json") => { response.writeHead(status, { "content-type": type }); response.end(body); };
      if (url.pathname === `/repos/${repo}/releases`) return send(200, JSON.stringify(releases));
      const tagged = url.pathname.match(new RegExp(`^/repos/${repo}/releases/tags/(.+)$`));
      if (tagged) return send(200, JSON.stringify({ tag_name: decodeURIComponent(tagged[1]), assets: decodeURIComponent(tagged[1]) === `orbit-collab-v${LABEL}` ? [...forged, ...assets] : [] }));
      const asset = url.pathname.match(new RegExp(`^/repos/${repo}/releases/assets/(\\d+)$`));
      if (asset) {
        if (request.headers.authorization !== "Bearer test-token") return send(404, "{}");
        const item = assets.find(entry => String(entry.id) === asset[1]);
        response.writeHead(302, { location: `https://localhost:${server.address().port}/storage/${encodeURIComponent(item.name)}` });
        return response.end();
      }
      const download = url.pathname.match(new RegExp(`^/(?:${repo}/releases/download/[^/]+|storage)/(.+)$`));
      if (download && files.includes(decodeURIComponent(download[1]))) return send(200, readFileSync(path.join(release, decodeURIComponent(download[1]))), "application/octet-stream");
      return send(404, "{}");
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = `https://127.0.0.1:${server.address().port}`;
    const env = { ORBIT_INSTALL_API: base, ORBIT_INSTALL_WEB: base, CURL_CA_BUNDLE: path.join(certs, "cert.pem"), SSL_CERT_FILE: path.join(certs, "cert.pem") };
    try {
      const stable = await install(["--vault", vault("Download Stable"), "--yes"], { env });
      assert.equal(stable.code, 4, stable.out);
      assert.match(stable.out, /release orbit-collab-v0\.0\.9 has no SHA256SUMS file, so it cannot be verified/, "latest without --pre takes the newest release, 0.0.9, not a development build, a draft or another tool");
      const target = vault("Download Pre");
      const pre = await install(["--vault", target, "--yes", "--pre"], { env });
      assert.equal(pre.code, 0, pre.out);
      assert.match(pre.out, new RegExp(`orbit-collab-v${LABEL.replace(/\./g, "\\.")}`));
      assert.ok(existsSync(path.join(target, ".obsidian", "plugins", "orbit-diagrams", "main.js")));
      requests.length = 0;
      const withheld = await install(["--vault", vault("Download Withheld"), "--yes", "--version", LABEL], { env: { ...env, FAKE_GH_TOKEN: "test-token", GITHUB_TOKEN: "test-token" } });
      assert.equal(withheld.code, 0, withheld.out);
      assert.ok(requests.length > 0 && requests.every(item => item.auth === null), "an overridden API address gets no token without the test switch");
      assert.match(withheld.out, /no token is sent to https:\/\/127\.0\.0\.1/);
      requests.length = 0;
      const tokened = await install(["--vault", vault("Download Token"), "--yes", "--version", LABEL], { env: { ...env, FAKE_GH_TOKEN: "test-token", ORBIT_INSTALL_SEND_TOKEN: "1" } });
      assert.equal(tokened.code, 0, tokened.out);
      const api = requests.filter(item => item.path.startsWith("/repos/")), storage = requests.filter(item => item.path.startsWith("/storage/"));
      assert.ok(api.length > 0 && api.every(item => item.auth === "Bearer test-token"), "every API request carries the token that the GitHub CLI gives");
      assert.ok(storage.length === TEAM.plugins.length + 1 && storage.every(item => item.auth === null), "no download from the storage host carries it");
      assert.ok(requests.every(item => !item.path.includes("escape")), "asset entries with a forged ID or name are ignored");
      const offline = await install(["--vault", vault("No Network"), "--yes"], { env: { ...env, ORBIT_INSTALL_API: "https://127.0.0.1:9", ORBIT_INSTALL_WEB: "https://127.0.0.1:9" } });
      assert.equal(offline.code, 4, offline.out);
      assert.match(offline.out, /cannot reach .* Nothing was changed/);
      const plain = await install(["--vault", vault("Plain HTTP"), "--yes"], { env: { ...env, ORBIT_INSTALL_API: "http://127.0.0.1:9" } });
      assert.notEqual(plain.code, 0);
      assert.match(plain.out, /only HTTPS addresses/);
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  });

  it("works on macOS without Python, through osascript", { skip: process.platform !== "darwin" && "macOS only" }, async () => {
    const bin = path.join(root, "bin-without-python");
    mkdirSync(bin, { recursive: true });
    for (const tool of ["curl", "unzip", "awk", "mktemp", "rm", "mkdir", "cp", "mv", "chmod", "cat", "wc", "tr", "uname", "pgrep", "osascript", "shasum", "rmdir", "perl"]) {
      const found = await run("bash", ["-c", `command -v ${tool}`]).then(result => result.stdout.trim(), () => "");
      if (found && !existsSync(path.join(bin, tool))) symlinkSync(found, path.join(bin, tool));
    }
    const target = vault("Without Python", { plugins: null });
    const result = await install(["--offline", release, "--vault", target, "--yes"], { env: { PATH: bin } });
    assert.equal(result.code, 0, result.out);
    assert.deepEqual(JSON.parse(readFileSync(path.join(target, ".obsidian", "community-plugins.json"), "utf8")), TEAM.plugins);
  });
});

describe("one-step installer for Windows", () => {
  const text = readFileSync(PS1, "utf8");
  it("the double-click wrapper starts Windows PowerShell by its full path, never a powershell.exe from the current folder", () => {
    const cmd = readFileSync(path.join(installerDir, "Install-Orbit.cmd"), "utf8");
    assert.match(cmd, /"%SystemRoot%\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0install\.ps1" %\*/);
    assert.doesNotMatch(cmd.replace(/"%SystemRoot%[^"]*powershell\.exe"/i, ""), /powershell/i);
  });
  it("mirrors the shell installer's guards: new temporary files only, team vaults, downgrades, the token's host, checked asset fields, the checksum's limit", () => {
    assert.doesNotMatch(text, /\.orbit-new"/, "no fixed staged name");
    assert.match(text, /\[System\.IO\.FileMode\]::CreateNew/);
    assert.match(text, /\[System\.IO\.File\]::Copy\(\$Source, \$staged, \$false\)/);
    assert.match(text, /\[switch\]\$TeamVault/);
    assert.match(text, /\[switch\]\$Downgrade/);
    assert.match(text, /this is a team vault/i);
    assert.match(text, /removes nothing here/);
    assert.match(text, /ORBIT_INSTALL_SEND_TOKEN/);
    assert.match(text, /'\^\\d\+\$'/);
    assert.match(text, /not who published them/);
    assert.doesNotMatch(text, /New-Item -ItemType Directory/, "folders are created with .NET, without wildcard paths");
  });
  it("backups precede changes, failed removals abort, and recovery is verified before cleanup", () => {
    assert.ok(text.includes("function Restore-Changes"), "an explicit rollback covers removals too");
    const save = text.indexOf("Save-Original $enabledFile");
    assert.ok(save >= 0 && save < text.indexOf("$script:Installing = $true"));
    assert.ok(text.includes("if (-not $restored)"), "failure retains the backup");
    assert.ok(text.includes("Assert-SameFile"));
    assert.ok(!text.includes("Rm-Quiet (P $pluginsDir"));
    assert.ok(!text.includes("Rm-Quiet $enabledFile"));
  });

  it("keeps Windows roots absolute, resolves junctions and cleans up staged files even on failed replacement", () => {
    assert.ok(text.includes("GetFinalPathNameByHandle"));
    assert.ok(text.includes("Path.GetPathRoot("));
    assert.ok(!text.includes("$m[0].Open"));
    assert.ok(text.includes(".Open = $true"));
    assert.ok(text.includes("MoveFileEx"));
    assert.ok(!text.includes("[System.IO.File]::Replace("));
    assert.match(text, /finally \{\s*if \(Has \$staged\) \{ Remove-Item -LiteralPath \$staged/);
  });

  it("an open Windows junction cannot be hidden by an earlier closed entry", { skip: supported && "Windows only" }, async () => {
    const target = vault("Open on Windows", { plugins: ["orbit-identity"] });
    const alias = path.join(root, "Windows junction");
    symlinkSync(target, alias, "junction");
    const registry = path.join(root, "win-home", "obsidian");
    mkdirSync(registry, { recursive: true });
    writeFileSync(path.join(registry, "obsidian.json"), JSON.stringify({ vaults: { first: { path: target }, second: { path: alias, open: true } } }));
    const before = tree(target);
    const shell = path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const command = 'function Get-Process { return $true }; & $env:INSTALLER -Vault $env:TARGET -Uninstall -Yes; exit $LASTEXITCODE';
    const env = { ...process.env, APPDATA: path.dirname(registry), TEMP: root, TMP: root, INSTALLER: PS1, TARGET: target };
    await assert.rejects(run(shell, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command], { env }), e => e.code === 3 && /Obsidian is running/.test(e.stdout));
    assert.deepEqual(tree(target), before);
  });

  it("a Windows file error identifies the blocked file and tells the member how to retry", () => {
    assert.ok(text.includes("Close Obsidian and run the installer again."));
    assert.ok(text.includes("GetBaseException().Message"));
  });

  it("a locked build or enabled list rolls back a Windows uninstall, including read-only files, and says how to retry", { skip: supported && "Windows only" }, async () => {
    const { chmodSync, statSync } = await import("node:fs");
    const target = vault("Locked on Windows", { plugins: ["orbit-identity", "orbit-board", "other"], files: {
      "plugins/orbit-identity/main.js": "old",
      "plugins/orbit-identity/data.json": "{}",
      "plugins/orbit-board/styles.css": "locked",
    } });
    const before = tree(target);
    const shell = path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const command = [
      '$lock = [IO.File]::Open($env:LOCKED, "Open", "Read", "Read")',
      'try { & $env:SHELL_EXE -NoProfile -ExecutionPolicy Bypass -File $env:INSTALLER -Vault $env:TARGET -Uninstall -Yes; exit $LASTEXITCODE } finally { $lock.Dispose() }',
    ].join("\n");
    const program = path.join(target, ".obsidian", "plugins", "orbit-identity", "main.js");
    chmodSync(program, 0o444);
    for (const name of ["plugins/orbit-identity/main.js", "plugins/orbit-board/styles.css", "community-plugins.json"]) {
      const locked = path.join(target, ".obsidian", name);
      const env = { ...process.env, APPDATA: root, TEMP: root, TMP: root, LOCKED: locked, SHELL_EXE: shell, INSTALLER: PS1, TARGET: target };
      await assert.rejects(run(shell, ["-NoProfile", "-Command", command], { env }), e => {
        const out = e.stdout + e.stderr;
        assert.ok(out.includes(locked), out);
        assert.match(out, /Close Obsidian and run the installer again\./);
        return /restored/i.test(out);
      });
      assert.deepEqual(tree(target), before);
      assert.equal(statSync(program).mode & 0o200, 0, "the original is still read-only");
    }
  });

  it("lists the same edition as the shared table", () => {
    assert.match(text, new RegExp(`Repo = '${TEAM.repository}'`));
    assert.match(text, new RegExp(`Product = '${TEAM.product}'`));
    assert.match(text, new RegExp(`TagPrefix = '${TEAM.tagPrefix}'`));
    assert.match(text, new RegExp(`Plugins = @\\(${TEAM.plugins.map(id => `'${id}'`).join(", ")}\\)`));
    assert.match(text, new RegExp(`Refuses = @\\(${TEAM.refuses.map(id => `'${id}'`).join(", ")}\\)\\s+Other = '${TEAM.other}'`));
    assert.match(text, /Stop-Install "This vault runs \$\{OtherProduct\}: it has the plugin \$id\$hint\./);
    assert.match(text, /\(-Edition \$OtherEdition -Uninstall\)/);
  });
  it("runs strict, never elevates, never evaluates downloaded text and talks only HTTPS", () => {
    assert.match(text, /Set-StrictMode -Version Latest/);
    assert.match(text, /\$ErrorActionPreference = 'Stop'/);
    assert.doesNotMatch(text, /Invoke-Expression|\biex\b|RunAs|Start-Process|-Verb/i);
    assert.deepEqual([...text.matchAll(/'(https?:[^']*)'/g)].map(match => match[1]).filter(url => !url.startsWith("https://")), []);
    assert.match(text, /--proto', '=https', '--proto-redir', '=https'/);
  });
});

describe("one-step installer table", () => {
  it("the shell installer lists the same edition as the shared table", () => {
    const text = readFileSync(INSTALL, "utf8");
    assert.match(text, new RegExp(`edition_repo_team="${TEAM.repository}"`));
    assert.match(text, new RegExp(`edition_name_team="${TEAM.product}"`));
    assert.match(text, new RegExp(`edition_tag_team="${TEAM.tagPrefix}"`));
    assert.match(text, new RegExp(`edition_plugins_team="${TEAM.plugins.join(" ")}"`));
    assert.match(text, new RegExp(`edition_refuses_team="${TEAM.refuses.join(" ")}"`));
    assert.match(text, new RegExp(`edition_other_team="${TEAM.other}"`));
  });
});
