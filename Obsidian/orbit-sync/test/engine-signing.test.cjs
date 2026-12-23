"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const { scratchRepos, engineFor, fakeClock } = require("./engine-helpers.cjs");

test("one failed Git signing configuration read holds protected files but not ordinary notes", async t => {
  const s = scratchRepos(), settings = ".obsidian/core-plugins.json", note = "notes/a.md";
  t.after(s.cleanup);
  const engine = engineFor(s, s.maint, { hooks: { signingRequired: () => true, signedOnly: p => p === settings } });
  t.after(() => engine.stop());
  s.commitAs(s.maint, "team settings", { [settings]: '["daily-notes"]\n' });
  s.write(s.maint, settings, "[]\n");
  s.write(s.maint, note, "local note\n");
  const text = engine.git.text;
  let failed = false;
  engine.git.text = (args, opts) => {
    if (!failed && args[0] === "config" && args[2]?.includes("signingkey")) {
      failed = true;
      return Promise.reject(new Error("Git timed out: git config"));
    }
    return text(args, opts);
  };
  await engine.cycle("startup");
  assert.ok(failed);
  assert.equal(s.remoteText(settings), '["daily-notes"]\n');
  assert.equal(s.read(s.maint, settings), "[]\n");
  assert.ok(engine.status().skipped.some(i => i.path === settings && i.reason.includes("signing")));
  assert.equal(s.remoteText(note), "local note\n");
});

test("a protection check that throws keeps the edit here until the check can run again", async t => {
  const s = scratchRepos(), note = "notes/a.md", original = s.head(s.bob);
  t.after(s.cleanup);
  const engine = engineFor(s, s.bob, { hooks: { protection() { throw new Error("read failed"); } } });
  t.after(() => engine.stop());
  s.write(s.bob, note, "local edit\n");
  await engine.cycle("startup");
  assert.equal(s.head(s.bob), original);
  assert.equal(s.read(s.bob, note), "local edit\n");
  assert.match(engine.status().message, /protection rules/);
  engine.hooks.protection = () => null;
  await engine.cycle("timer");
  assert.equal(s.remoteText(note), "local edit\n");
});

function keyOf(s, name) {
  const key = path.join(s.root, `${name}_ed25519`);
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", name, "-f", key], { stdio: "pipe" });
  return key;
}
function allowedFor(s, entries) {
  const file = path.join(s.root, "allowed_signers");
  require("node:fs").writeFileSync(file, entries.map(([principal, key]) => `${principal} ${require("node:fs").readFileSync(`${key}.pub`, "utf8").trim()}\n`).join(""));
  return file;
}
const verdict = (s, rev, allowed) => s.git(s.remote, "-c", `gpg.ssh.allowedSignersFile=${allowed}`, "log", "-1", "--format=%G?", rev).trim();

test("on a maintainer device with an SSH signing key, Orbit Sync signs its own commit even without commit.gpgsign", async () => {
  const s = scratchRepos();
  try {
    const key = keyOf(s, "maint"), allowed = allowedFor(s, [["maint@users.noreply.github.com", key]]);
    s.git(s.maint, "config", "gpg.format", "ssh"); s.git(s.maint, "config", "user.signingkey", key);
    const maint = engineFor(s, s.maint, { hooks: { signingRequired: () => true } });
    await maint.cycle("manual");
    s.write(s.maint, "notes/signed.md", "signed\n");
    maint.touch("notes/signed.md");
    await maint.cycle("change");
    assert.equal(s.remoteText("notes/signed.md"), "signed\n");
    assert.equal(verdict(s, "collab", allowed), "G");
  } finally { s.cleanup(); }
});

test("both commits of a page that was renamed and changed are signed, and neither when the key cannot be used", async t => {
  const s = scratchRepos(), key = keyOf(s, "maint"), allowed = allowedFor(s, [["maint@users.noreply.github.com", key]]);
  t.after(s.cleanup);
  s.git(s.maint, "config", "gpg.format", "ssh"); s.git(s.maint, "config", "user.signingkey", key);
  const maint = engineFor(s, s.maint, { hooks: { signingRequired: () => true } });
  await maint.cycle("manual");
  const renames = async (from, to) => {
    require("node:fs").renameSync(path.join(s.maint, from), path.join(s.maint, to));
    maint.noteRenames([[from, to]]);
    s.write(s.maint, to, `${s.read(s.maint, to)}${to}\n`);
    maint.touch(to);
    await maint.cycle("change");
    assert.deepEqual([s.remoteText(from), s.remoteText(to)], [null, s.read(s.maint, to)]);
    return [s.git(s.remote, "show", `collab~1:${to}`) === s.git(s.remote, "show", `collab~2:${from}`), verdict(s, "collab~1", allowed), verdict(s, "collab", allowed)];
  };
  assert.deepEqual(await renames("notes/a.md", "notes/b.md"), [true, "G", "G"]);
  s.git(s.maint, "config", "user.signingkey", path.join(s.root, "missing_key"));
  assert.deepEqual(await renames("notes/b.md", "notes/c.md"), [true, "N", "N"]);
});

test("the merge commit that Orbit Sync writes in memory is signed too", async () => {
  const s = scratchRepos();
  try {
    const key = keyOf(s, "maint"), allowed = allowedFor(s, [["maint@users.noreply.github.com", key]]);
    s.git(s.maint, "config", "gpg.format", "ssh"); s.git(s.maint, "config", "user.signingkey", key);
    const maint = engineFor(s, s.maint, { hooks: { signingRequired: () => true } });
    await maint.cycle("manual");
    s.commitAs(s.bob, "bob writes", { "notes/bob.md": "bob\n" });
    s.write(s.maint, "notes/maint.md", "maint\n");
    maint.touch("notes/maint.md");
    await maint.cycle("change");
    assert.equal(s.git(s.remote, "log", "-1", "--format=%P", "collab").trim().split(" ").length, 2, "the tip is the merge");
    assert.equal(verdict(s, "collab", allowed), "G");
    assert.equal(verdict(s, "collab^1", allowed), "G", "and the maintainer's own commit");
  } finally { s.cleanup(); }
});

test("when the signing key cannot be used, a team change stays on the device with the reason, notes still go out, and it goes out signed once the key works", async () => {
  const s = scratchRepos();
  try {
    const key = keyOf(s, "maint"), allowed = allowedFor(s, [["maint@users.noreply.github.com", key]]);
    const events = [], clock = fakeClock(Date.now());
    s.commitAs(s.maint, "team settings", { ".obsidian/app.json": "{}\n" });
    s.git(s.maint, "config", "gpg.format", "ssh"); s.git(s.maint, "config", "user.signingkey", path.join(s.root, "missing_key"));
    const maint = engineFor(s, s.maint, { clock, settings: { log: { error: (event, error) => events.push([event, error]) } },
      hooks: { signingRequired: () => true, signedOnly: file => file.startsWith(".obsidian/") } });
    await maint.cycle("manual");
    s.write(s.maint, "notes/plan.md", "plan\n");
    s.write(s.maint, ".obsidian/app.json", "{\"a\":1}\n");
    maint.touch("notes/plan.md"); maint.touch(".obsidian/app.json");
    await maint.cycle("change");
    assert.equal(s.remoteText("notes/plan.md"), "plan\n", "notes are not judged by signature and keep syncing");
    assert.equal(s.remoteText(".obsidian/app.json"), "{}\n", "the unsigned team change is not pushed");
    assert.match(JSON.stringify(maint.status().skipped), /\.obsidian\/app\.json.*signing is unavailable/);
    assert.ok(events.some(([event]) => event === "sync.signing-unavailable"));
    s.write(s.maint, "notes/more.md", "more\n");
    maint.touch("notes/more.md"); maint.touch(".obsidian/app.json");
    await maint.cycle("change");
    assert.equal(s.remoteText(".obsidian/app.json"), "{}\n", "held again while the failure is recent");
    assert.equal(s.remoteText("notes/more.md"), "more\n");
    s.git(s.maint, "config", "user.signingkey", key);
    clock.sleep(61000);
    maint.touch(".obsidian/app.json");
    await maint.cycle("change");
    assert.equal(s.remoteText(".obsidian/app.json"), "{\"a\":1}\n");
    assert.equal(verdict(s, "collab", allowed), "G");
  } finally { s.cleanup(); }
});

test("REV-1: when Orbit Sync cannot tell whether the team requires signatures and cannot sign, team changes stay on the device and notes go out", async () => {
  const s = scratchRepos();
  try {
    s.commitAs(s.maint, "team settings", { ".obsidian/app.json": "{}\n" });
    s.git(s.maint, "config", "gpg.format", "ssh"); s.git(s.maint, "config", "user.signingkey", path.join(s.root, "missing_key"));
    const maint = engineFor(s, s.maint, { hooks: { signingRequired: () => null, signedOnly: file => file.startsWith(".obsidian/") } });
    await maint.cycle("manual");
    s.write(s.maint, "notes/plan.md", "plan\n");
    s.write(s.maint, ".obsidian/app.json", "{\"a\":1}\n");
    maint.touch("notes/plan.md"); maint.touch(".obsidian/app.json");
    await maint.cycle("change");
    assert.equal(s.remoteText("notes/plan.md"), "plan\n");
    assert.equal(s.remoteText(".obsidian/app.json"), "{}\n", "an unknown requirement holds like a known one");
    assert.match(JSON.stringify(maint.status().skipped), /\.obsidian\/app\.json.*signing is unavailable/);
  } finally { s.cleanup(); }
});

test("REV-1: when the team requires no signature, a failed signature holds only the signers file and the rest goes out unsigned", async () => {
  const s = scratchRepos();
  try {
    s.commitAs(s.maint, "team settings", { ".obsidian/app.json": "{}\n" });
    s.git(s.maint, "config", "gpg.format", "ssh"); s.git(s.maint, "config", "user.signingkey", path.join(s.root, "missing_key")); s.git(s.maint, "config", "commit.gpgsign", "true");
    const signers = "Tools/obsidian/allowed_signers";
    const maint = engineFor(s, s.maint, { hooks: { signingRequired: () => false, signedOnly: file => file.startsWith(".obsidian/") || file === signers, signersFile: file => file === signers } });
    await maint.cycle("manual");
    s.write(s.maint, ".obsidian/app.json", "{\"a\":1}\n");
    s.write(s.maint, signers, "maint@users.noreply.github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOrbitOrbitOrbitOrbitOrbitOrbitOrbitOrbitOrbit\n");
    maint.touch(".obsidian/app.json"); maint.touch(signers);
    await maint.cycle("change");
    assert.equal(s.remoteText(".obsidian/app.json"), "{\"a\":1}\n", "commit.gpgsign alone does not hold a team change");
    assert.equal(s.remoteText(signers), null, "the signers file goes out only signed");
    assert.match(JSON.stringify(maint.status().skipped), /allowed_signers.*signing is unavailable/);
  } finally { s.cleanup(); }
});

test("REV-1: a commit of the signers file is signed whenever the device can sign, and the commit hook learns that it was", async () => {
  const s = scratchRepos();
  try {
    const key = keyOf(s, "maint"), allowed = allowedFor(s, [["maint@users.noreply.github.com", key]]);
    s.git(s.maint, "config", "gpg.format", "ssh"); s.git(s.maint, "config", "user.signingkey", key);
    const signers = "Tools/obsidian/allowed_signers", details = [];
    const maint = engineFor(s, s.maint, { hooks: { signingRequired: () => false, signersFile: file => file === signers, afterCommit: (staged, detail) => details.push([staged, detail]) } });
    await maint.cycle("manual");
    s.write(s.maint, signers, require("node:fs").readFileSync(allowed, "utf8"));
    maint.touch(signers);
    await maint.cycle("change");
    assert.equal(verdict(s, "collab", allowed), "G", "the activation is signed though neither the team nor commit.gpgsign asks for it");
    const [staged, detail] = details.at(-1);
    assert.deepEqual(staged, [signers]);
    assert.equal(detail.signed, true);
    s.write(s.maint, "notes/plain.md", "plain\n");
    maint.touch("notes/plain.md");
    await maint.cycle("change");
    assert.equal(details.at(-1)[1].signed, false, "an ordinary commit without a requirement stays unsigned");
  } finally { s.cleanup(); }
});

const TEAM_FILE = ".obsidian/app.json";
const away = (...files) => { for (const file of files) fs.renameSync(file, `${file}.away`); };
const back = (...files) => { for (const file of files) fs.renameSync(`${file}.away`, file); };
const passphrase = (key, from, to) => execFileSync("ssh-keygen", ["-q", "-p", "-P", from, "-N", to, "-f", key], { stdio: "pipe" });
function agentWith(t, s, ...keys) {
  const pid = Number(/SSH_AGENT_PID=(\d+)/.exec(execFileSync("ssh-agent", ["-s", "-a", s.env.SSH_AUTH_SOCK], { env: s.env, encoding: "utf8" }))[1]);
  t.after(() => process.kill(pid));
  for (const key of keys) execFileSync("ssh-add", ["-q", key], { env: s.env, stdio: "pipe" });
}
const WAYS = {
  "its key file is gone": (t, s, key) => { away(key, `${key}.pub`); return { mend: () => back(key, `${key}.pub`) }; },
  "only the public half of its key is left": (t, s, key) => { away(key); return { use: `${key}.pub`, mend: () => back(key) }; },
  "its key has a passphrase and no agent holds it": (t, s, key) => { passphrase(key, "", "secret"); return { mend: () => passphrase(key, "secret", "") }; },
  "the agent does not hold its key": (t, s, key) => {
    agentWith(t, s);
    away(key);
    return { use: `key::${fs.readFileSync(`${key}.pub`, "utf8").trim()}`, named: "maint", mend: () => { back(key); execFileSync("ssh-add", ["-q", key], { env: s.env, stdio: "pipe" }); } };
  },
  "the agent does not answer": async (t, s, key) => {
    const callers = new Set(), agent = net.createServer(socket => { callers.add(socket); socket.on("error", () => {}); });
    const end = () => new Promise(resolve => { for (const socket of callers) socket.destroy(); agent.close(resolve); });
    t.after(end);
    await new Promise(resolve => agent.listen(s.env.SSH_AUTH_SOCK, resolve));
    away(key);
    return { use: `${key}.pub`, asked: () => callers.size, mend: async () => { await end(); back(key); agentWith(t, s, key); away(key); } };
  },
  "gpg.ssh.program does not start": (t, s, key) => {
    s.git(s.maint, "config", "gpg.ssh.program", path.join(s.root, "no-such-program"));
    return { use: key, mend: () => s.git(s.maint, "config", "--unset", "gpg.ssh.program") };
  },
  "gpg.format names no format": (t, s) => {
    s.git(s.maint, "config", "commit.gpgsign", "true"); s.git(s.maint, "config", "gpg.format", "sssh");
    return { mend: () => s.git(s.maint, "config", "gpg.format", "ssh") };
  },
};
for (const [way, breakIt] of Object.entries(WAYS)) {
  test(`while ${way}, notes go out, a team change waits, the member is told once, and the change goes out signed by itself afterwards`, async t => {
    const s = scratchRepos(), key = keyOf(s, "maint"), allowed = allowedFor(s, [["maint@users.noreply.github.com", key]]), told = [], clock = fakeClock(Date.now());
    t.after(s.cleanup);
    s.env.SSH_AUTH_SOCK = path.join(s.root, "agent");
    s.commitAs(s.maint, "team settings", { [TEAM_FILE]: "{}\n" });
    s.git(s.maint, "config", "gpg.format", "ssh");
    const { use = key, named = use, asked = () => 1, mend } = await breakIt(t, s, key);
    s.git(s.maint, "config", "user.signingkey", use);
    const maint = engineFor(s, s.maint, { clock, settings: { signLimitMs: 2000 }, hooks: { signingRequired: () => true, signedOnly: file => file === TEAM_FILE, onSigning: failure => told.push(failure?.key ?? null) } });
    t.after(() => maint.stop());
    s.write(s.maint, TEAM_FILE, "{\"a\":1}\n");
    for (const note of ["one", "two", "three"]) {
      s.write(s.maint, `notes/${note}.md`, `${note}\n`);
      maint.touch(`notes/${note}.md`);
      await maint.cycle("change");
      assert.deepEqual([maint.status().state, s.remoteText(`notes/${note}.md`), s.remoteText(TEAM_FILE), told], ["synced", `${note}\n`, "{}\n", [named]]);
      clock.sleep(61000);
    }
    assert.ok(asked() > 0);
    assert.match(maint.status().skipped.find(item => item.path === TEAM_FILE).reason, /signing is unavailable/);
    await mend();
    clock.sleep(120000);
    await maint.cycle("timer");
    assert.deepEqual([s.remoteText(TEAM_FILE), verdict(s, "collab", allowed), told], ["{\"a\":1}\n", "G", [named, null]]);
  });
}

test("a member who signs his own commits in a team that asks for no signature sends everything while his key cannot be used, and other settings for signing count at once", async t => {
  const s = scratchRepos(), key = keyOf(s, "bob"), allowed = allowedFor(s, [["bob@users.noreply.github.com", key]]), told = [];
  t.after(s.cleanup);
  s.env.SSH_AUTH_SOCK = "";
  s.commitAs(s.bob, "team settings", { [TEAM_FILE]: "[]\n" });
  for (const [option, value] of [["gpg.format", "ssh"], ["user.signingkey", `${key}.other`], ["commit.gpgsign", "true"]]) s.git(s.bob, "config", option, value);
  const bob = engineFor(s, s.bob, { clock: fakeClock(Date.now()), hooks: { signingRequired: () => false, signedOnly: file => file === TEAM_FILE, onSigning: failure => told.push(failure?.key ?? null) } });
  t.after(() => bob.stop());
  s.write(s.bob, "notes/plan.md", "plan\n");
  s.write(s.bob, TEAM_FILE, "{}\n");
  await bob.cycle("manual");
  assert.deepEqual([s.remoteText("notes/plan.md"), s.remoteText(TEAM_FILE), verdict(s, "collab", allowed)], ["plan\n", "{}\n", "N"]);
  s.git(s.bob, "config", "user.signingkey", key);
  s.write(s.bob, "notes/plan.md", "a better plan\n");
  await bob.cycle("manual");
  assert.deepEqual([s.remoteText("notes/plan.md"), verdict(s, "collab", allowed), told], ["a better plan\n", "G", [`${key}.other`, null]]);
});

test("a key that fails between the two commits of a page that was renamed and rewritten lets both out, and the team change beside them waits", async t => {
  const s = scratchRepos(), key = keyOf(s, "maint"), signer = path.join(s.root, "signer.sh"), once = path.join(s.root, "signed-once"), clock = fakeClock(Date.now());
  t.after(s.cleanup);
  s.commitAs(s.maint, "team settings", { [TEAM_FILE]: "{}\n" });
  fs.writeFileSync(signer, `#!/bin/sh\nif [ -e '${once}' ]; then exit 1; fi\ntouch '${once}'\nexec ssh-keygen "$@"\n`, { mode: 0o755 });
  for (const [option, value] of [["gpg.format", "ssh"], ["user.signingkey", key], ["gpg.ssh.program", signer]]) s.git(s.maint, "config", option, value);
  const maint = engineFor(s, s.maint, { clock, hooks: { signingRequired: () => true, signedOnly: file => file === TEAM_FILE } });
  t.after(() => maint.stop());
  fs.renameSync(path.join(s.maint, "notes/a.md"), path.join(s.maint, "notes/b.md"));
  maint.renames.note([["notes/a.md", "notes/b.md"]], clock.now());
  s.write(s.maint, "notes/b.md", "other words\n");
  s.write(s.maint, TEAM_FILE, "{\"a\":1}\n");
  await maint.cycle("change");
  assert.ok(fs.existsSync(once) && maint.signing.failure, "the first signature succeeded and the second did not");
  assert.deepEqual([maint.status().state, s.remoteText("notes/a.md"), s.remoteText("notes/b.md"), s.remoteText(TEAM_FILE)], ["synced", null, "other words\n", "{}\n"]);
  assert.match(s.git(s.remote, "log", "--format=", "--name-status", "-2", "collab"), /M\tnotes\/b\.md\s+R100\tnotes\/a\.md\tnotes\/b\.md/);
});
