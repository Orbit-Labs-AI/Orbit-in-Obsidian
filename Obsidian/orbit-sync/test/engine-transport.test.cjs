"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { SyncEngine } = require("../src/engine");
const { execFile } = require("node:child_process");
const { GitError, createGit } = require("../src/git");
const { fakeClock, scratchRepos, engineFor, gitWith } = require("./engine-helpers.cjs");

test("a reftable clone syncs the actual checked-out branch and still refuses detached HEAD", async t => {
  const s = scratchRepos(), dir = path.join(s.root, "table");
  t.after(s.cleanup);
  try { s.git(s.root, "clone", "-q", "--ref-format=reftable", s.remote, dir); }
  catch (error) {
    if (/unknown option|unknown (?:ref|reference) (?:storage )?format/i.test(error.stderr)) return t.skip("Git does not support reftable clones");
    throw error;
  }
  s.git(dir, "config", "user.name", "bob");
  s.git(dir, "config", "user.email", "bob@users.noreply.github.com");
  s.git(dir, "tag", "collab");
  s.write(dir, "notes/a.md", "from a reftable clone\n");
  const engine = engineFor(s, dir, { settings: { branch: "collab", upstream: "origin/collab" } });
  t.after(() => engine.stop());
  await engine.cycle("startup");
  assert.equal(engine.status().state, "synced", engine.status().message);
  assert.equal(s.remoteText("notes/a.md"), "from a reftable clone\n");
  s.git(dir, "checkout", "--detach", "-q", "HEAD");
  await engine.cycle("manual");
  assert.equal(engine.status().message, "No branch is checked out");
});

function emptyClone(t) {
  const s = scratchRepos(), remote = path.join(s.root, "empty.git"), dir = path.join(s.root, "first");
  t.after(s.cleanup);
  s.git(s.root, "init", "-q", "--bare", "-b", "collab", remote);
  s.git(s.root, "clone", "-q", remote, dir);
  s.git(dir, "config", "user.name", "bob");
  s.git(dir, "config", "user.email", "bob@users.noreply.github.com");
  return { s, remote, dir };
}

test("the first commit reaches an empty remote even after a failed transfer and a restart", async t => {
  const { s, remote, dir } = emptyClone(t), note = "notes/first.md";
  s.write(dir, note, "first\n");
  const first = engineFor(s, dir);
  const run = first.git.run;
  first.git.run = (args, opts) => {
    if (args[0] !== "fetch") return run(args, opts);
    const stderr = "fatal: Could not read from remote repository.";
    throw new GitError(stderr, { stderr, code: 128, args });
  };
  await first.cycle("startup");
  first.stop();
  assert.equal(first.status().state, "offline");
  assert.equal(s.git(remote, "for-each-ref"), "");
  const calls = [], next = engineFor(s, dir, { calls });
  t.after(() => next.stop());
  await next.cycle("manual");
  assert.equal(next.status().state, "synced", next.status().detail);
  assert.equal(s.git(remote, "show", "collab:" + note), "first\n");
  assert.deepEqual(calls.filter(c => c[0] === "push").map(c => c.slice()), [["push", "--progress", "--porcelain", "--", "origin", s.head(dir) + "^{commit}:refs/heads/collab"]]);
});

test("a missing branch is not created on a populated remote or recreated after a prune", async t => {
  const s = scratchRepos();
  t.after(s.cleanup);
  const first = engineFor(s, s.bob);
  await first.cycle("manual");
  first.stop();
  s.git(s.remote, "update-ref", "-d", "refs/heads/collab");
  s.git(s.bob, "remote", "prune", "origin");
  for (const branch of ["collab", "elsewhere"]) {
    if (branch === "elsewhere") {
      s.git(s.remote, "update-ref", "refs/heads/main", s.head(s.maint));
      s.git(s.maint, "remote", "prune", "origin");
      s.git(s.maint, "config", "branch.collab.merge", "refs/heads/elsewhere");
    }
    const calls = [], engine = engineFor(s, branch === "collab" ? s.bob : s.maint, { calls });
    t.after(() => engine.stop());
    await engine.cycle("manual");
    assert.equal(engine.status().state, "blocked", branch);
    assert.equal(calls.some(c => c[0] === "push"), false);
    assert.equal(s.git(s.remote, "for-each-ref", "refs/heads/" + branch), "");
  }
});

test("a missing upstream stays blocked after an edit and a restart until the branch is restored", async t => {
  const s = scratchRepos(), calls = [], note = "notes/a.md";
  t.after(s.cleanup);
  const bob = engineFor(s, s.bob, { calls });
  t.after(() => bob.stop());
  await bob.cycle("manual");
  const start = s.head(s.maint);
  s.git(s.remote, "update-ref", "refs/heads/main", start);
  s.git(s.remote, "update-ref", "-d", "refs/heads/collab");
  await bob.cycle("timer");
  assert.equal(bob.status().state, "blocked");
  s.write(s.bob, note, "edited after the stop\n");
  bob.touch(note);
  await bob.cycle("change");
  assert.equal(s.git(s.remote, "for-each-ref", "--format=%(refname)").trim(), "refs/heads/main");
  assert.equal(bob.status().state, "blocked");
  bob.stop();
  const again = engineFor(s, s.bob, { calls });
  t.after(() => again.stop());
  await again.cycle("startup");
  assert.equal(again.status().state, "blocked");
  assert.equal(again.status().ahead, 1);
  assert.equal(calls.some(c => c[0] === "push"), false);
  assert.equal(s.read(s.bob, note), "edited after the stop\n");
  s.git(s.remote, "update-ref", "refs/heads/collab", start);
  await again.cycle("manual");
  assert.equal(again.status().state, "synced", again.status().detail);
  assert.equal(s.remoteText(note), "edited after the stop\n");
});

for (const change of ["deleted", "rewound"]) {
  test(`a push cannot restore a branch ${change} since the last fetch`, async t => {
    const s = scratchRepos(), calls = [], ref = "refs/heads/collab", start = s.head(s.maint);
    t.after(s.cleanup);
    s.commitAs(s.maint, "team", { "notes/team.md": "team\n" });
    const bob = engineFor(s, s.bob, { calls });
    t.after(() => bob.stop());
    await bob.cycle("startup");
    assert.equal(s.head(s.bob), s.head(s.maint));
    if (change === "deleted") s.git(s.remote, "update-ref", "-d", ref);
    else s.git(s.remote, "update-ref", ref, start);
    s.write(s.bob, "notes/a.md", "after the last fetch\n");
    bob.touch("notes/a.md");
    await bob.cycle("change");
    assert.equal(s.git(s.remote, "for-each-ref", "--format=%(objectname)", ref).trim(), change === "deleted" ? "" : start);
    assert.equal(bob.status().state, "blocked", bob.status().detail);
    assert.equal(calls.filter(c => c[0] === "push").length, 1);
    assert.equal(s.read(s.bob, "notes/a.md"), "after the last fetch\n");
  });
}

test("a push sends the checked commit even if a local ref moves or uses that commit ID as its name", async t => {
  const s = scratchRepos(), ref = "refs/heads/collab", start = s.head(s.maint);
  t.after(s.cleanup);
  s.commitAs(s.maint, "team", { "notes/team.md": "team\n" });
  let checked;
  const git = gitWith(s.env, s.bob, args => {
    if (args[0] !== "push" || checked) return;
    checked = s.head(s.bob);
    s.git(s.bob, "update-ref", "refs/heads/" + checked, start);
    s.git(s.bob, "update-ref", ref, start, checked);
  });
  const bob = engineFor(s, s.bob, { git });
  t.after(() => bob.stop());
  await bob.cycle("startup");
  s.write(s.bob, "notes/a.md", "checked\n");
  await bob.cycle("manual");
  assert.ok(checked);
  assert.equal(s.git(s.remote, "rev-parse", ref).trim(), checked);
  assert.equal(s.remoteText("notes/team.md"), "team\n");
  assert.equal(s.remoteText("notes/a.md"), "checked\n");
});

test("a local replacement parent cannot turn a divergent push into a fast-forward", async t => {
  const s = scratchRepos(), calls = [];
  t.after(s.cleanup);
  s.commitAs(s.maint, "team", { "notes/team.md": "team\n" });
  s.write(s.bob, "notes/a.md", "local\n");
  s.git(s.bob, "commit", "-qam", "local");
  s.git(s.bob, "fetch", "-q", "origin");
  s.git(s.bob, "replace", "--graft", s.head(s.bob), s.head(s.maint));
  const bob = engineFor(s, s.bob, { calls });
  t.after(() => bob.stop());
  await bob.cycle("manual");
  assert.equal(calls.some(c => c[0] === "push"), false);
  assert.equal(bob.status().state, "blocked");
  assert.equal(s.git(s.remote, "rev-parse", "collab").trim(), s.head(s.maint));
  assert.equal(s.read(s.bob, "notes/a.md"), "local\n");
});

test("losing the tracking ref after a successful fetch is not proof of an empty repository", async t => {
  const s = scratchRepos(), calls = [];
  t.after(s.cleanup);
  const bob = engineFor(s, s.bob, { calls });
  t.after(() => bob.stop());
  const run = bob.git.run;
  bob.git.run = async (args, options) => {
    const result = await run(args, options);
    if (args[0] === "fetch") {
      s.git(s.remote, "update-ref", "-d", "refs/heads/collab");
      s.git(s.bob, "remote", "prune", "origin");
    }
    return result;
  };
  s.write(s.bob, "notes/a.md", "still here\n");
  await bob.cycle("startup");
  assert.equal(bob.status().state, "blocked");
  bob.stop();
  const again = engineFor(s, s.bob, { calls });
  t.after(() => again.stop());
  await again.cycle("manual");
  assert.equal(again.status().state, "blocked");
  assert.equal(s.git(s.remote, "for-each-ref"), "");
  assert.equal(calls.some(c => c[0] === "push"), false);
});

test("pruning a stale tracking branch after the first blocked fetch does not turn it into a new branch", async t => {
  const s = scratchRepos(), calls = [];
  t.after(s.cleanup);
  s.git(s.remote, "update-ref", "-d", "refs/heads/collab");
  const bob = engineFor(s, s.bob, { calls });
  await bob.cycle("startup");
  bob.stop();
  assert.equal(bob.status().state, "blocked");
  s.git(s.bob, "remote", "prune", "origin");
  s.write(s.bob, "notes/a.md", "still local\n");
  const again = engineFor(s, s.bob, { calls });
  t.after(() => again.stop());
  await again.cycle("startup");
  assert.equal(again.status().state, "blocked");
  assert.equal(s.git(s.remote, "for-each-ref"), "");
  assert.equal(calls.some(c => c[0] === "push"), false);
});

test("two clones that started separately keep both first notes and explain how to join the team", async t => {
  const { s, remote, dir } = emptyClone(t), other = path.join(s.root, "second");
  s.git(s.root, "clone", "-q", remote, other);
  s.git(other, "config", "user.name", "ben");
  s.git(other, "config", "user.email", "ben@users.noreply.github.com");
  s.write(dir, "notes/bob.md", "first note of bob\n");
  s.write(other, "notes/ben.md", "first note of ben\n");
  const bob = engineFor(s, dir), calls = [], ben = engineFor(s, other, { calls });
  t.after(() => bob.stop());
  t.after(() => ben.stop());
  await bob.cycle("startup");
  assert.equal(bob.status().state, "synced", bob.status().detail);
  await ben.cycle("startup");
  await ben.cycle("manual");
  assert.equal(ben.status().state, "blocked", ben.status().detail);
  assert.equal(ben.status().ahead, 1);
  assert.match(ben.status().message, /no shared history.*notes.*clone.*copy/i);
  assert.equal(calls.some(c => c[0] === "merge-tree"), false);
  assert.equal(s.read(other, "notes/ben.md"), "first note of ben\n");
  assert.equal(s.git(remote, "rev-parse", "collab").trim(), s.head(dir));
  assert.equal(s.git(remote, "show", "collab:notes/bob.md"), "first note of bob\n");
});

test("a first push checks all outgoing names even without a tracking branch", async t => {
  const { s, remote, dir } = emptyClone(t);
  const oid = s.git(dir, "hash-object", "-w", "--stdin").trim();
  s.git(dir, "update-index", "--add", "--cacheinfo", "100644," + oid + ",AUX.md");
  s.git(dir, "commit", "-qm", "add a reserved name");
  s.write(dir, "AUX.md", "");
  const engine = engineFor(s, dir);
  t.after(() => engine.stop());
  await engine.cycle("hot");
  assert.equal(engine.status().state, "blocked");
  assert.match(engine.status().detail, /AUX\.md/);
  assert.equal(s.git(remote, "for-each-ref"), "");
});

const AUTH = "remote: Invalid username or token.\nfatal: Authentication failed for 'https://github.com/o/r.git/'";
const ok = () => ({ code: 0, stdout: Buffer.alloc(0), stderr: "" });
const authError = args => new GitError(AUTH, { code: 128, stderr: AUTH, args });

function engineWith(run, gitDir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-sync-transport-"))) {
  const seen = [];
  const engine = new SyncEngine({ git: { run: async (args, options = {}) => { seen.push({ command: args[0], config: options.config || [], timeout: options.timeout }); return run(args, options, seen.length); } }, fs: fs.promises, root: os.tmpdir(), clock: fakeClock() });
  engine.gitDir = gitDir;
  return { engine, seen, gitDir };
}
const REPO = { branch: "collab", remote: "origin", remoteBranch: "collab", tracking: "refs/remotes/origin/collab", https: true };

test("a fetch and a push end a stalled transfer by Git's low-speed limit and authenticate in their first request on an https remote", async () => {
  const { engine, seen } = engineWith(() => ok());
  await engine.fetch(REPO);
  await engine.transfer(REPO, ["push", "--porcelain", "origin", "refs/heads/collab:refs/heads/collab"]);
  await engine.fetch({ ...REPO, https: false });
  assert.deepEqual(seen.map(item => item.command), ["fetch", "push", "fetch"]);
  for (const item of seen.slice(0, 2)) assert.deepEqual(item.config, ["http.lowSpeedLimit=1000", "http.lowSpeedTime=20", "http.proactiveAuth=basic"]);
  assert.deepEqual(seen[2].config, ["http.lowSpeedLimit=1000", "http.lowSpeedTime=20"], "no credentials go out first over another transport");
  assert.ok(seen.every(item => item.timeout === 120000));
});

test("at the first authentication failure with proactive authentication the device tries the old way, and keeps to it once that works", async () => {
  const { engine, seen, gitDir } = engineWith((args, options) => (options.config.includes("http.proactiveAuth=basic") ? Promise.reject(authError(args)) : ok()));
  await engine.fetch(REPO);
  assert.deepEqual(seen.map(item => item.config.includes("http.proactiveAuth=basic")), [true, false]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(gitDir, "orbit-sync", "transport.json"), "utf8")).proactiveAuth, false);
  await engine.fetch(REPO);
  assert.equal(seen.at(-1).config.includes("http.proactiveAuth=basic"), false);
  const again = engineWith(() => ok(), gitDir);
  await again.engine.fetch(REPO);
  assert.equal(again.seen[0].config.includes("http.proactiveAuth=basic"), false, "a restart keeps the device's choice");
});

test("an authentication failure that the old way meets too is a real one: it is reported and the device keeps proactive authentication", async () => {
  const { engine, seen, gitDir } = engineWith(args => Promise.reject(authError(args)));
  const failure = await engine.fetch(REPO).catch(error => error);
  assert.match(failure.message, /Authentication failed/);
  assert.equal(seen.length, 2);
  assert.equal(fs.existsSync(path.join(gitDir, "orbit-sync", "transport.json")), false);
  assert.equal(await engine.proactiveAuthAllowed(), true);
});

test("a push that the old way gets rejected as behind proves the credentials, so the device keeps to the old way", async () => {
  const REJECTED = " ! [rejected]        collab -> collab (fetch first)\nerror: failed to push some refs";
  const { engine, gitDir } = engineWith((args, options) => Promise.reject(options.config.includes("http.proactiveAuth=basic") ? authError(args) : new GitError(REJECTED, { code: 1, stderr: REJECTED, args })));
  const failure = await engine.transfer(REPO, ["push", "--porcelain", "origin", "refs/heads/collab:refs/heads/collab"]).catch(error => error);
  assert.match(failure.stderr, /rejected/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(gitDir, "orbit-sync", "transport.json"), "utf8")).proactiveAuth, false);
});

test("the remote's address decides proactive authentication: https only, for every address the remote has", async () => {
  const s = scratchRepos();
  try {
    const bob = engineFor(s, s.bob);
    await bob.locate();
    assert.equal((await bob.upstreamOf("collab")).https, false, "a path remote");
    s.git(s.bob, "config", "remote.origin.url", "https://github.com/o/r.git");
    assert.equal((await bob.upstreamOf("collab")).https, true);
    s.git(s.bob, "config", "remote.origin.pushurl", "git@github.com:o/r.git");
    assert.equal((await bob.upstreamOf("collab")).https, false);
    s.git(s.bob, "config", "--unset", "remote.origin.pushurl");
    s.git(s.bob, "remote", "add", "other", "http://example.invalid/r.git");
    assert.equal((await bob.upstreamOf("collab")).https, true, "another remote does not matter");
  } finally { s.cleanup(); }
});

test("a fetch that fails with Git's HTTP/2 framing error leaves the device offline, retries after the offline delay and records nothing that asks for a person", async () => {
  const s = scratchRepos();
  try {
    const HTTP2 = "error: RPC failed; curl 16 Error in the HTTP2 framing layer\nfatal: expected flush after ref listing";
    const records = [];
    const log = { error: event => records.push(["error", event]), warn: event => records.push(["warn", event]), info: (event, data, options) => records.push([options?.keep === "local" ? "local" : options?.keep ? "shared" : "info", event]), perf() {} };
    const real = createGit({ execFile, cwd: s.bob, binary: "git", env: s.env });
    const git = { ...real, run: (args, options) => (args[0] === "fetch" ? Promise.reject(new GitError(HTTP2, { code: 128, stderr: HTTP2, args })) : real.run(args, options)) };
    const bob = new SyncEngine({ git, fs: fs.promises, root: s.bob, clock: fakeClock(Date.now()), settings: { fetchMs: 10000, log } });
    const delay = await bob.cycle("timer");
    assert.equal(bob.status().state, "offline");
    assert.equal(delay, 10000);
    assert.deepEqual(records.filter(([level]) => level === "error" || level === "shared"), []);
    assert.deepEqual(records.filter(([, event]) => event === "sync.error"), [["local", "sync.error"]]);
  } finally { s.cleanup(); }
});
