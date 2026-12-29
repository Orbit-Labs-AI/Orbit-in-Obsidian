import { it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

import { BASH, TEAM, createInstaller, installerDir, run, shellInstaller, teamInstaller } from "./helpers/one-step-installer.mjs";

shellInstaller(() => {
  it("a matching open vault wins over closed aliases both for --vault and for the automatic choice", async t => {
    const { home, install, root, vault } = createInstaller(t);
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
    const { home, install, root, vault } = createInstaller(t);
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

  it("a broken macOS Python launcher falls back to osascript without importing local code", { skip: process.platform !== "darwin" }, async t => {
    const { install, release, root, vault } = teamInstaller(t);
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

  it("finds the vaults that Obsidian knows, takes the only one with --yes, and refuses to guess among several", async t => {
    const { home, install, release, vault } = teamInstaller(t);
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

  it("runs python3 isolated, so nothing in the folder the installer runs from is imported", async t => {
    const { install, release, root, vault } = teamInstaller(t);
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

  it("refuses a vault whose plugin folder or list is a link, and one that Obsidian has open while it runs", async t => {
    const { home, install, release, root, vault } = teamInstaller(t);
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
    symlinkSync(BASH, fake);
    const child = spawn(fake, ["-c", "echo ready; read -r _"], { stdio: ["pipe", "pipe", "ignore"] });
    await once(child, "spawn");
    const closed = once(child, "close");
    try {
      let timer;
      try {
        await Promise.race([
          once(child.stdout, "data"),
          closed.then(([code, signal]) => { throw new Error(`stand-in exited early (${code ?? signal})`); }),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("stand-in did not become ready in time")), 5000); }),
        ]);
      } finally {
        clearTimeout(timer);
      }
      const found = await run("pgrep", ["-P", String(process.pid), "-x", path.basename(fake)]);
      assert.ok(found.stdout.trim().split(/\s+/).includes(String(child.pid)), "the installer can find the running stand-in");
      const running = await install(["--offline", release, "--vault", open, "--yes"], { homeDir: home("home-open", { a: { path: open, open: true } }) });
      assert.equal(running.code, 3, running.out);
      assert.match(running.out, /Obsidian is running with this vault open/);
      assert.equal(existsSync(path.join(open, ".obsidian", "plugins")), false);
    } finally {
      child.stdin.end();
      const killTimer = setTimeout(() => child.kill("SIGKILL"), 5000);
      try { await closed; } finally { clearTimeout(killTimer); }
    }
  });

  it("works offline on macOS without Python or curl, through osascript", { skip: process.platform !== "darwin" && "macOS only" }, async t => {
    const { install, release, root, vault } = teamInstaller(t);
    const bin = path.join(root, "bin-without-python");
    mkdirSync(bin, { recursive: true });
    for (const tool of ["unzip", "awk", "mktemp", "rm", "mkdir", "cp", "mv", "chmod", "cat", "wc", "tr", "uname", "pgrep", "osascript", "shasum", "rmdir", "perl"]) {
      const found = await run("bash", ["-c", `command -v ${tool}`]).then(result => result.stdout.trim(), () => "");
      if (found && !existsSync(path.join(bin, tool))) symlinkSync(found, path.join(bin, tool));
    }
    const target = vault("Without Python", { plugins: null });
    const result = await install(["--offline", release, "--vault", target, "--yes"], { env: { PATH: bin } });
    assert.equal(result.code, 0, result.out);
    assert.deepEqual(JSON.parse(readFileSync(path.join(target, ".obsidian", "community-plugins.json"), "utf8")), TEAM.plugins);
  });
});
