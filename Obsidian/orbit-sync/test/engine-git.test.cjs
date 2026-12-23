"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { EventEmitter } = require("node:events");
const { execFile } = require("node:child_process");
const { createGit, classify, GitError, MUTATING_TIMEOUT_MS } = require("../src/git");
const { environmentWithoutGit } = require("../../orbit-testkit/quiet-git.cjs");
const { fakeClock, settle, scratchRepos, engineFor } = require("./engine-helpers.cjs");

test("a shell's Git repository never receives vault edits even when its branch and upstream names match", async t => {
  const vault = scratchRepos(), other = scratchRepos(), note = "notes/a.md";
  t.after(vault.cleanup);
  t.after(other.cleanup);
  const original = other.head(other.remote);
  vault.write(vault.bob, note, "only for vault members\n");
  const env = { ...vault.env, GIT_DIR: other.bob + "/.git" };
  const engine = engineFor({ ...vault, env }, vault.bob, { settings: { branch: "collab", upstream: "origin/collab" } });
  t.after(() => engine.stop());
  await engine.cycle("startup");
  assert.equal(engine.status().state, "synced", engine.status().detail);
  assert.equal(other.head(other.remote), original);
  assert.equal(vault.remoteText(note), "only for vault members\n");
});

test("the commit that brought a record is the oldest one that added it, on either side of a merge, with the parents that tell a merge from a change", async t => {
  const s = scratchRepos(), folder = "Collaboration/state/conflicts", [merged, plain] = ["in a merge", "in a change"].map(name => `${folder}/${name}.json`);
  t.after(s.cleanup);
  s.git(s.bob, "checkout", "-q", "-b", "aside");
  s.write(s.bob, "notes/b.md", "b\n");
  s.git(s.bob, "add", "-A"); s.git(s.bob, "commit", "-q", "-m", "aside");
  s.commitAs(s.maint, "a change", { [plain]: "{}\n" });
  s.git(s.bob, "fetch", "-q");
  const change = s.git(s.bob, "rev-parse", "origin/collab").trim(), aside = s.head(s.bob);
  s.git(s.bob, "merge", "-q", "--no-commit", "origin/collab");
  s.write(s.bob, merged, "{}\n");
  s.git(s.bob, "add", "-A"); s.git(s.bob, "commit", "-q", "-m", "the merge");
  const added = await engineFor(s, s.bob).addedIn([merged, plain, `${folder}/none.json`]), base = s.git(s.bob, "rev-parse", `${change}^`).trim();
  assert.deepEqual([...added].sort(), [["in a change.json", { sha: change, parents: [base] }], ["in a merge.json", { sha: s.head(s.bob), parents: [aside, change] }]]);
});

test("a shallow clone cannot treat the start of its history as the commit that recorded a conflict", async t => {
  const s = scratchRepos(), record = "Collaboration/state/conflicts/one.json", note = "notes/a.md";
  t.after(s.cleanup);
  s.commitAs(s.maint, "conflict", { [record]: "{}\n" });
  s.commitAs(s.maint, "a colleague edits the note", { [note]: "more text\n" });
  const dir = path.join(s.root, "shallow");
  s.git(s.root, "clone", "-q", "--depth=1", pathToFileURL(s.remote).href, dir);
  const engine = engineFor(s, dir);
  assert.equal(await engine.changedSince([record], note), null);
  s.git(dir, "fetch", "-q", "--deepen=1");
  assert.equal(await engine.changedSince([record], note), null, "the record is still at the boundary");
  s.git(dir, "fetch", "-q", "--deepen=1");
  assert.equal(await engine.changedSince([record], note), true);
  assert.equal(await engine.changedSince([record], "README.md"), false);
  assert.equal(await engine.changedSince(["README.md"], note), true, "a real root commit has no hidden parent");
});

test("Sync follows a nested Git login file when it appears or changes, without rereading unchanged settings", async t => {
  const s = scratchRepos(), calls = [];
  t.after(s.cleanup);
  s.env.GIT_CONFIG_NOSYSTEM = "0";
  s.env.GIT_CONFIG_SYSTEM = path.join(s.root, "system");
  const user = login => `[user]\n email = ${login}@users.noreply.github.com\n`;
  s.write(s.root, "system", user("bob"));
  s.git(s.bob, "config", "--unset", "user.email");
  s.git(s.bob, "config", "includeIf.gitdir:**/bob/.git.path", "profile");
  s.write(s.bob, ".git/profile", "[include]\n path = login\n");
  const engine = engineFor(s, s.bob, { calls });
  const verify = async login => {
    assert.equal(s.git(s.bob, "config", "user.email").trim(), login + "@users.noreply.github.com");
    calls.length = 0;
    assert.equal(await engine.localLogin(), login);
    assert.equal(await engine.localLogin(), login);
    assert.equal(calls.filter(args => args[0] === "config").length, 1);
  };
  await verify("bob");
  s.write(s.bob, ".git/login", user("alice"));
  await verify("alice");
  s.write(s.bob, ".git/login", user("alice-work"));
  await verify("alice-work");
  s.write(s.bob, ".git/login", "");
  await verify("bob");
  s.write(s.root, "system", user("carol"));
  await verify("carol");
});

test("repository variables are stripped case-insensitively before setting a private index", async () => {
  const calls = [];
  const git = createGit({
    cwd: os.tmpdir(), env: { Git_Dir: "outside", git_index_file: "outside", GIT_WORK_TREE: "outside", HOME: "here" },
    execFile(binary, args, opts, callback) { calls.push(opts.env); callback(null); },
  });
  await git.run(["status"]);
  await git.run(["write-tree"], { env: { GIT_INDEX_FILE: "private" } });
  for (const env of calls) {
    assert.equal(env.HOME, "here");
    assert.equal(Object.values(env).includes("outside"), false);
  }
  assert.equal(calls[1].GIT_INDEX_FILE, "private");
});

test("a local file error cannot impersonate a lock, an overwrite or a transport error through its path", () => {
  for (const message of [
    "error: unable to unlink old 'notes/TLS guide.md': Permission denied",
    "error: unable to create file notes/SSL_certificates.md: Permission denied",
    "error: unable to create file notes/why it timed out.md: No space left on device",
    "error: unable to unlink old 'notes/index.lock explained.md': Permission denied",
    "error: unable to create file index.lock: No space left on device",
    "error: unable to write file notes/would be overwritten by merge.md",
    "error: unable to unlink old 'notes/Bob's index.lock': Permission denied",
    "fatal: cannot open 'notes/TLS guide.md': No such file or directory",
    "fatal: Unable to create '/v/.git/index.lock': Permission denied",
  ]) assert.equal(classify(message), "", message);
  assert.equal(classify("fatal: Unable to create 'C:\\Bob's TLS notes\\.git\\index.lock': File exists."), "locked");
  assert.equal(classify("fatal: Unable to create '/v/.git/refs/heads/main.lock': File exists."), "reflock");
  assert.equal(classify("error: The following untracked working tree files would be overwritten by merge:\n\tTLS guide.md"), "dirty");
});

test("only a Git launch failure reports Git unavailable, not a missing local file", async t => {
  const s = scratchRepos();
  t.after(s.cleanup);
  const engine = engineFor(s, s.bob);
  t.after(() => engine.stop());
  const delay = await engine.fail(Object.assign(new Error("unlink notes/index.lock explained.md"), { code: "ENOENT" }));
  assert.equal(engine.status().state, "error");
  assert.match(engine.status().detail, /notes\/index.lock/);
  const unavailable = await engine.fail(new GitError("Git is not installed or not found", { code: "ENOENT" }));
  assert.equal(engine.status().state, "unavailable");
  assert.ok(delay < unavailable);
});

const PRODUCTION_OFFLINE = [
  "error: RPC failed; curl 16 Error in the HTTP2 framing layer\nfatal: expected flush after ref listing",
  "error: RPC failed; curl 16 Error in the HTTP2 framing layer\nfatal: expected 'acknowledgments'",
  "error: RPC failed; HTTP 502 curl 22 The requested URL returned error: 502",
  "error: RPC failed; curl 28 Operation too slow. Less than 1000 bytes/sec transferred the last 20 seconds\nfatal: expected flush after ref listing",
  "fatal: unable to access 'https://github.com/o/r.git/': Operation too slow. Less than 1000 bytes/sec transferred the last 20 seconds",
  "error: RPC failed; curl 56 Recv failure: Connection reset by peer",
  "error: RPC failed; HTTP 429 curl 22 The requested URL returned error: 429",
];

test("a transient HTTP/2, curl, low-speed or server failure of a transfer is offline, not an error that needs a person", () => {
  for (const text of PRODUCTION_OFFLINE) assert.equal(classify(text), "offline", text);
});

test("authentication, a rejected push, a hook refusal, a local lock and a too-large push keep their own classes", () => {
  assert.equal(classify("error: RPC failed; HTTP 401 curl 22 The requested URL returned error: 401\nfatal: Authentication failed"), "auth");
  assert.equal(classify(" ! [rejected]        collab -> collab (fetch first)\nerror: failed to push some refs"), "rejected");
  assert.equal(classify("remote: error: GH006: Protected branch update failed\nerror: RPC failed; curl 92 HTTP/2 stream 0 was not closed cleanly"), "");
  assert.equal(classify("fatal: Unable to create '/v/.git/index.lock': File exists."), "locked");
  assert.equal(classify("error: RPC failed; HTTP 413 curl 22 The requested URL returned error: 413"), "");
});

function hangingExecFile(record) {
  return (binary, args, options, callback) => {
    const child = new EventEmitter();
    child.stdin = { on() {}, end() {} };
    child.killed = false;
    child.kill = () => { child.killed = true; record.kills += 1; setImmediate(() => callback(Object.assign(new Error("killed"), { killed: true, code: null, signal: "SIGTERM" }), Buffer.alloc(0), Buffer.alloc(0))); return true; };
    record.options.push(options);
    return child;
  };
}

for (const command of ["fetch", "push"]) {
  test(`${command} may take more than two minutes, but two awake minutes without progress still stop it`, async () => {
    const clock = fakeClock(), record = { kills: 0, options: [] }, stderr = new EventEmitter();
    let argv;
    const git = createGit({ cwd: os.tmpdir(), binary: "git", clock, execFile(...args) {
      argv = args[1];
      return Object.assign(hangingExecFile(record)(...args), { stderr });
    } });
    const running = git.run([command, "origin"], { timeout: 120000 }).catch(error => error);
    for (const n of [25, 50, 75]) {
      await clock.advance(75000);
      stderr.emit("data", Buffer.from(`Writing objects: ${n}%\r`));
      assert.equal(record.kills, 0);
    }
    assert.ok(argv.includes("--progress"));
    await clock.advance(119999);
    assert.equal(record.kills, 0);
    await clock.advance(1);
    assert.equal((await running).code, "TIMEOUT");
    stderr.emit("data", Buffer.from("late output"));
    assert.equal(record.kills, 1);
    assert.equal(clock.pending(), 0);
    assert.equal(stderr.listenerCount("data"), 0);
  });
}

for (const timersPause of [false, true]) {
  test(`a local writing Git command is ended by its timeout only after that much time awake, never right after the computer slept (timers ${timersPause ? "pause" : "run"} during sleep)`, async () => {
    const clock = fakeClock(), record = { kills: 0, options: [] };
    const git = createGit({ execFile: hangingExecFile(record), cwd: os.tmpdir(), binary: "git", clock });
    const running = git.run(["merge", "--ff-only", "--no-autostash", "--quiet", "abc"]);
    let failure = null;
    running.catch(error => { failure = error; });
    assert.equal(record.options[0].timeout, undefined, "the wall-clock kill of execFile is not used");
    await clock.advance(30000);
    clock.sleep(3600000, { timersPause });
    await clock.advance(60000);
    assert.equal(record.kills, 0, "an hour asleep and 90 s awake: still running");
    await clock.advance(20000);
    assert.equal(record.kills, 0, "110 s awake: still running");
    await clock.advance(MUTATING_TIMEOUT_MS - 110000);
    assert.equal(record.kills, 1, "killed once 120 s of awake time have passed");
    await settle();
    assert.equal(failure?.code, "TIMEOUT");
    assert.match(failure?.message, /Git timed out: git merge/);
    assert.equal(failure?.args?.[0], "merge");
    assert.equal(clock.pending(), 0, "no timer is left behind");
  });
}

test("a command that ends on its own leaves no timeout timer behind", async () => {
  const clock = fakeClock();
  const git = createGit({ execFile: (binary, args, options, callback) => { const child = new EventEmitter(); child.stdin = { on() {}, end() {} }; setImmediate(() => callback(null, Buffer.from("ok\n"), Buffer.alloc(0))); return child; }, cwd: os.tmpdir(), binary: "git", clock });
  assert.equal(await git.trimmed(["status"]), "ok");
  assert.equal(clock.pending(), 0);
});

test("transfer settings go before the command as -c options, and the error still names the command", async () => {
  const seen = [];
  const git = createGit({ execFile: (binary, args, options, callback) => { seen.push(args); const child = new EventEmitter(); child.stdin = { on() {}, end() {} }; setImmediate(() => callback(Object.assign(new Error("x"), { code: 128 }), Buffer.alloc(0), Buffer.from("fatal: unable to access 'x': Could not resolve host: github.com"))); return child; }, cwd: os.tmpdir(), binary: "git" });
  const failure = await git.run(["fetch", "origin"], { config: ["http.lowSpeedLimit=1000", "http.lowSpeedTime=20"] }).catch(error => error);
  const args = seen[0], fetchAt = args.indexOf("fetch");
  assert.deepEqual(args.slice(fetchAt - 5, fetchAt), ["-c", "http.lowSpeedLimit=1000", "-c", "http.lowSpeedTime=20", "--literal-pathspecs"]);
  assert.equal(failure.args[0], "fetch");
  assert.equal(classify(failure.stderr), "offline");
});

test("Git that exits before reading its input rejects the call without an uncaught EPIPE", async () => {
  const uncaught = [];
  const listener = error => uncaught.push(error);
  process.on("uncaughtException", listener);
  try {
    const git = createGit({ execFile, cwd: os.tmpdir(), binary: "git", env: { ...environmentWithoutGit(), GIT_DIR: "/nonexistent-orbit-sync-repo" } });
    const input = Buffer.alloc(8 * 1048576, 0x61);
    const failure = await git.run(["update-index", "--add", "-z", "--stdin"], { input }).catch(error => error);
    assert.equal(failure?.name, "GitError");
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.deepEqual(uncaught.map(error => error.code), []);
  } finally { process.off("uncaughtException", listener); }
});
