import { it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

import { packageRelease } from "../../installer/package-release.mjs";
import { BASH, TEAM, createInstaller, installerDir, run, shellInstaller, teamInstaller, tree } from "./helpers/one-step-installer.mjs";

const ODD_VAULT = "Vault 测试 $HOME $(touch pwned) 'q' \"d\" &; `tick` [b] *? %s \\ end";

function orbitRelease(root) {
  const build = path.join(root, "build");
  mkdirSync(build, { recursive: true });
  writeFileSync(path.join(build, "manifest.json"), JSON.stringify({ id: "orbit", name: "Orbit in Obsidian", version: "0.1.0-dev.24", minAppVersion: "1.15.0" }));
  writeFileSync(path.join(build, "main.js"), "// orbit 0.1.0-dev.24\n");
  writeFileSync(path.join(build, "styles.css"), "/* orbit */\n");
  return packageRelease({ out: path.join(root, "release"), from: build, edition: "orbit", label: "0.1.0-dev.24" }).out;
}

async function answerInTerminal(argv, answer, { cwd, env, trigger = "Install into this vault?" }) {
  const driver = [
    "import fcntl, os, pty, select, signal, subprocess, sys, termios, time",
    "master, slave = pty.openpty()",
    "def attach():",
    "    os.setsid()",
    "    fcntl.ioctl(slave, termios.TIOCSCTTY, 0)",
    "p = subprocess.Popen(sys.argv[1:], stdin=slave, stdout=slave, stderr=slave, preexec_fn=attach, close_fds=True)",
    "os.close(slave)",
    "trigger = os.environ['ORBIT_TTY_TRIGGER'].encode()",
    "out = bytearray(); sent = False; end = time.time() + 25",
    "while time.time() < end:",
    "    r, _, _ = select.select([master], [], [], 0.1)",
    "    if r:",
    "        try: chunk = os.read(master, 4096)",
    "        except OSError: break",
    "        if not chunk: break",
    "        out.extend(chunk)",
    "        if not sent and trigger in out:",
    "            time.sleep(0.05)",
    "            os.write(master, (os.environ['ORBIT_TTY_ANSWER'] + chr(10)).encode())",
    "            sent = True",
    "    if p.poll() is not None and not r: break",
    "if p.poll() is None:",
    "    try: os.killpg(p.pid, signal.SIGKILL)",
    "    except OSError: p.kill()",
    "rc = p.wait(); os.close(master); sys.stdout.buffer.write(out); sys.exit(rc)",
  ].join("\n");
  return run("python3", ["-c", driver, ...argv], { cwd, env: { ...env, ORBIT_TTY_ANSWER: answer, ORBIT_TTY_TRIGGER: trigger, PYTHONDONTWRITEBYTECODE: "1" }, encoding: "utf8", timeout: 30000 })
    .then(done => ({ code: 0, out: done.stdout + done.stderr }), error => ({ code: error.code, out: (error.stdout || "") + (error.stderr || "") }));
}

async function runDetached(argv, input, { cwd, env }) {
  const child = spawn(argv[0], argv.slice(1), { cwd, env, detached: true, stdio: ["pipe", "pipe", "pipe"], timeout: 30000 });
  let out = "";
  child.stdout.on("data", chunk => { out += chunk; });
  child.stderr.on("data", chunk => { out += chunk; });
  child.stdin.end(input);
  const [code] = await once(child, "close");
  return { code, out };
}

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

  it("an open vault whose path has spaces, non-ASCII text and shell metacharacters stays the exact target", async t => {
    const { home, install, root, vault } = createInstaller(t);
    const release = orbitRelease(root);
    const target = vault(ODD_VAULT, { plugins: ["other-plugin"], files: { "Notes/keep.md": "keep\n" } });
    const sibling = vault(ODD_VAULT + " 2", { plugins: ["other-plugin"] });
    const homeDir = home("home-weird", { weird: { path: target, open: true }, sibling: { path: sibling, open: false } });
    const quiet = path.join(root, "quiet-bin");
    const running = path.join(root, "running-bin");
    for (const [bin, status] of [[quiet, 1], [running, 0]]) {
      mkdirSync(bin);
      writeFileSync(path.join(bin, "pgrep"), "#!/bin/sh\nexit " + status + "\n", { mode: 0o755 });
    }
    const script = path.join(release, "install.sh");
    const beforeTarget = tree(target);
    const beforeSibling = tree(sibling);
    const blocked = await install(["--offline", release, "--vault", target, "--yes"], { script, homeDir, env: { PATH: running + path.delimiter + process.env.PATH } });
    assert.equal(blocked.code, 3, blocked.out);
    assert.match(blocked.out, /Obsidian is running with this vault open/);
    assert.deepEqual(tree(target), beforeTarget, blocked.out);
    assert.deepEqual(tree(sibling), beforeSibling, blocked.out);

    const installed = await install(["--offline", release, "--vault", target, "--yes"], { script, homeDir, env: { PATH: quiet + path.delimiter + process.env.PATH } });
    assert.equal(installed.code, 0, installed.out);
    assert.ok(installed.out.includes("into " + target + ":"), installed.out);
    assert.equal(readFileSync(path.join(target, ".obsidian", "plugins", "orbit", "main.js"), "utf8"), "// orbit 0.1.0-dev.24\n");
    assert.deepEqual(JSON.parse(readFileSync(path.join(target, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit"]);
    assert.deepEqual(tree(sibling), beforeSibling, installed.out);
    assert.equal(existsSync(path.join(root, "pwned")), false);
    assert.equal(JSON.parse(readFileSync(path.join(homeDir, "Library", "Application Support", "obsidian", "obsidian.json"), "utf8")).vaults.weird.path, target);

    const afterInstall = tree(target);
    const automaticHome = home("home-weird-auto", { weird: { path: target, open: true } });
    const automatic = await install(["--offline", release, "--yes"], { script, homeDir: automaticHome, env: { PATH: running + path.delimiter + process.env.PATH } });
    assert.equal(automatic.code, 3, automatic.out);
    assert.match(automatic.out, /Obsidian is running with this vault open/);
    assert.deepEqual(tree(target), afterInstall, automatic.out);
  });

  it("declining the vault question for a metacharacter path leaves nothing, and accepting installs there exactly", async t => {
    const pty = await run("python3", ["-c", "import fcntl, os, pty, select, subprocess, sys, termios"]).then(() => true, () => false);
    if (!pty) { t.skip("python3 with pty is unavailable"); return; }
    const { home, root, vault } = createInstaller(t);
    const release = orbitRelease(root);
    const target = vault(ODD_VAULT, { plugins: ["other-plugin"], files: { "Notes/keep.md": "keep\n" } });
    const homeDir = home("home-tty", { weird: { path: target, open: true } });
    const quiet = path.join(root, "tty-bin");
    mkdirSync(quiet);
    writeFileSync(path.join(quiet, "pgrep"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    const env = { PATH: quiet + path.delimiter + process.env.PATH, HOME: homeDir, TMPDIR: root };
    const script = path.join(release, "install.sh");
    const beforeVault = tree(target);
    const registries = () => [tree(path.join(homeDir, "Library", "Application Support", "obsidian")), tree(path.join(homeDir, ".config", "obsidian"))];
    const beforeRegistries = registries();
    const leftovers = () => readdirSync(root).filter(name => name.startsWith("orbit-install."));

    const declined = await answerInTerminal([BASH, script, "--offline", release], "n", { cwd: root, env });
    assert.notEqual(declined.code, 0, declined.out);
    assert.ok(declined.out.includes(target), declined.out);
    assert.match(declined.out, /Install into this vault\?/);
    assert.match(declined.out, /nothing was changed/);
    assert.deepEqual(tree(target), beforeVault, declined.out);
    assert.deepEqual(registries(), beforeRegistries, declined.out);
    assert.deepEqual(leftovers(), []);
    assert.equal(existsSync(path.join(root, "pwned")), false);

    const accepted = await answerInTerminal([BASH, script, "--offline", release], "y", { cwd: root, env });
    assert.equal(accepted.code, 0, accepted.out);
    assert.equal(readFileSync(path.join(target, ".obsidian", "plugins", "orbit", "main.js"), "utf8"), "// orbit 0.1.0-dev.24\n");
    assert.deepEqual(JSON.parse(readFileSync(path.join(target, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit"]);
    assert.deepEqual(registries(), beforeRegistries, accepted.out);
    assert.deepEqual(leftovers(), []);
    assert.equal(existsSync(path.join(root, "pwned")), false);
  });

  it("a team vault asks an interactive user before installing, defaults to No, and refuses non-interactively even with piped input", async t => {
    const pty = await run("python3", ["-c", "import fcntl, os, pty, select, subprocess, sys, termios"]).then(() => true, () => false);
    if (!pty) { t.skip("python3 with pty is unavailable"); return; }
    const { home, root, vault } = createInstaller(t);
    const release = orbitRelease(root);
    const target = vault("Team Prompt", { plugins: ["other-plugin"], files: { "Notes/keep.md": "keep\n" }, marker: "Tools/obsidian/sync.json" });
    const homeDir = home("home-team-prompt", {});
    const quiet = path.join(root, "team-prompt-bin");
    mkdirSync(quiet);
    writeFileSync(path.join(quiet, "pgrep"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    const env = { PATH: quiet + path.delimiter + process.env.PATH, HOME: homeDir, TMPDIR: root };
    const script = path.join(release, "install.sh");
    const argv = [BASH, script, "--offline", release, "--vault", target];
    const before = tree(target);
    const leftovers = () => readdirSync(root).filter(name => name.startsWith("orbit-install."));

    for (const answer of ["n", ""]) {
      const declined = await answerInTerminal(argv, answer, { cwd: root, env, trigger: "Install anyway? [y/N]" });
      assert.notEqual(declined.code, 0, declined.out);
      assert.match(declined.out, /This is a team vault \(Tools\/obsidian\/sync\.json\): changing plugins here may affect other members\./);
      assert.match(declined.out, /Install anyway\? \[y\/N\]/);
      assert.match(declined.out, /Nothing was changed/);
      assert.deepEqual(tree(target), before, `answer ${JSON.stringify(answer)}: the vault is unchanged`);
      assert.deepEqual(leftovers(), []);
    }

    const detached = await runDetached(argv, "y\n", { cwd: root, env });
    assert.notEqual(detached.code, 0, detached.out);
    assert.match(detached.out, /this is a team vault/);
    assert.match(detached.out, /--team-vault/);
    assert.match(detached.out, /Nothing was changed/);
    assert.deepEqual(tree(target), before, "piped input without a terminal does not confirm");
    assert.deepEqual(leftovers(), []);

    for (const answer of ["y", "  YES  "]) {
      const acceptedTarget = vault("Team Prompt Accepted " + answer.trim() + answer.length, { plugins: ["other-plugin"], files: { "Notes/keep.md": "keep\n" }, marker: "Tools/obsidian/sync.json" });
      const accepted = await answerInTerminal([BASH, script, "--offline", release, "--vault", acceptedTarget], answer, { cwd: root, env, trigger: "Install anyway? [y/N]" });
      assert.equal(accepted.code, 0, accepted.out);
      assert.match(accepted.out, /team vault \(Tools\/obsidian\/sync\.json\): installing after confirmation\. Check the plugin versions on every device\./);
      assert.equal(readFileSync(path.join(acceptedTarget, ".obsidian", "plugins", "orbit", "main.js"), "utf8"), "// orbit 0.1.0-dev.24\n");
      assert.deepEqual(JSON.parse(readFileSync(path.join(acceptedTarget, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin", "orbit"]);
      assert.deepEqual(leftovers(), []);
    }
  });
});
