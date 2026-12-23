"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { SyncEngine } = require("../src/engine");
const { createGit, GitError } = require("../src/git");
const { scratchRepos, engineFor } = require("./engine-helpers.cjs");

const sorted = list => [...list].sort();
const failing = (real, when, stderr) => ({ ...real, run: (args, options) => (when(args) ? Promise.reject(new GitError(stderr, { code: 128, stderr, args })) : real.run(args, options)) });

test("a poll that fetches nothing keeps the visible state, fires no pull event and tells the status listener only its time", async () => {
  const s = scratchRepos();
  try {
    const states = [], events = [];
    const bob = engineFor(s, s.bob, { hooks: { onStatus: status => states.push(status.state), pulling: detail => events.push(["pulling", detail]), pulled: detail => events.push(["pulled", detail]) } });
    await bob.cycle("manual");
    assert.equal(bob.status().state, "synced");
    assert.equal(states.includes("syncing"), false, "a first cycle with nothing to commit or pull shows no work either");
    states.length = 0;
    await bob.cycle("timer");
    await bob.cycle("timer");
    assert.deepEqual(states, ["synced", "synced"], "one notice per poll, for its time");
    assert.deepEqual(events, []);
  } finally { s.cleanup(); }
});

test("a note that is only half on the disk is not committed, and goes out as soon as it is whole", async () => {
  const s = scratchRepos();
  try {
    let half = true;
    const bob = engineFor(s, s.bob, { hooks: { notes: { composing: () => [], paths: () => [], expect() {}, settle: async () => [], isHalfWritten: p => half && p === "notes/half.md" } } });
    s.write(s.bob, "notes/half.md", "first li");
    s.write(s.bob, "notes/whole.md", "whole\n");
    await bob.cycle("manual");
    assert.deepEqual([s.remoteText("notes/half.md"), s.remoteText("notes/whole.md")], [null, "whole\n"]);
    half = false;
    s.write(s.bob, "notes/half.md", "first line\n");
    await bob.cycle("manual");
    assert.equal(s.remoteText("notes/half.md"), "first line\n");
  } finally { s.cleanup(); }
});

test("the status shows syncing only while a cycle commits, pulls or pushes", async () => {
  const s = scratchRepos();
  try {
    const states = [];
    const bob = engineFor(s, s.bob, { hooks: { onStatus: status => { if (states.at(-1) !== status.state) states.push(status.state); } } });
    await bob.cycle("manual");
    states.splice(0, states.length, bob.status().state);
    s.write(s.bob, "notes/bob.md", "bob\n");
    bob.touch("notes/bob.md");
    await bob.cycle("change");
    assert.deepEqual(states, ["synced", "syncing", "synced"], "commit and push");
    states.splice(0, states.length, bob.status().state);
    s.commitAs(s.maint, "maint", { "notes/maint.md": "maint\n" });
    await bob.cycle("timer");
    assert.deepEqual(states, ["synced", "syncing", "synced"], "pull");
  } finally { s.cleanup(); }
});

test("a pull announces its paths without rename detection before the fast-forward, and again with the new head after it", async () => {
  const s = scratchRepos();
  try {
    const events = [], integrated = [];
    const bob = engineFor(s, s.bob, { hooks: {
      pulling: detail => events.push(["pulling", detail, s.head(s.bob)]),
      pulled: detail => events.push(["pulled", detail, s.head(s.bob)]),
      afterIntegrate: input => integrated.push(input),
    } });
    await bob.cycle("manual");
    const before = s.head(s.bob);
    s.git(s.maint, "mv", "notes/a.md", "notes/renamed.md");
    s.commitAs(s.maint, "rename, edit, add", { "README.md": "changed\n", "notes/new.md": "new\n" });
    const after = s.git(s.remote, "rev-parse", "collab").trim();
    await bob.cycle("timer");
    assert.deepEqual(events.map(event => event[0]), ["pulling", "pulled"]);
    const [, pulling, headAtPulling] = events[0], [, pulled, headAtPulled] = events[1];
    assert.equal(headAtPulling, before, "announced before Git moves anything");
    assert.equal(pulling.before, before);
    assert.equal(pulling.target, after);
    assert.deepEqual(sorted(pulling.added), ["notes/new.md", "notes/renamed.md"]);
    assert.deepEqual(pulling.deleted, ["notes/a.md"], "the old name of a renamed file is named as deleted");
    assert.deepEqual(pulling.modified, ["README.md"]);
    assert.equal(headAtPulled, after);
    assert.equal(pulled.after, after);
    assert.equal(pulled.failed, false);
    assert.deepEqual(sorted(pulled.changed), ["README.md", "notes/a.md", "notes/new.md", "notes/renamed.md"]);
    assert.deepEqual(sorted(integrated[0].changed), sorted(pulled.changed));
    assert.equal(integrated[0].after, after);
    assert.deepEqual(integrated[0].deleted, ["notes/a.md"]);
    assert.equal(bob.trackingTip(), after, "the remote-head probe compares against the tip the engine last read");
    assert.equal(bob.teamActive(), true, "a pull makes the team active for two minutes");
    assert.deepEqual(Object.keys(bob.status().lastCycle.phases).sort(), ["fetch", "integrate"]);
    assert.equal(bob.status().lastCycle.reason, "timer");
  } finally { s.cleanup(); }
});

test("every announced pull is closed by a pulled event, also when the fast-forward fails", async () => {
  const s = scratchRepos();
  try {
    let refuse = false;
    const events = [];
    const real = createGit({ execFile, cwd: s.bob, binary: "git", env: s.env });
    const git = failing(real, args => refuse && args[0] === "update-ref", "error: the pull failed for a test");
    const bob = new SyncEngine({ git, fs: fs.promises, root: s.bob, settings: { fetchMs: 10000 }, hooks: { pulling: detail => events.push(["pulling", detail]), pulled: detail => events.push(["pulled", detail]) } });
    await bob.cycle("manual");
    const before = s.head(s.bob);
    s.commitAs(s.maint, "maint", { "notes/maint.md": "maint\n" });
    refuse = true;
    await bob.cycle("timer");
    refuse = false;
    assert.equal(bob.status().state, "error");
    assert.deepEqual(events.map(event => event[0]), ["pulling", "pulled"]);
    assert.deepEqual(events[1][1], { ...events[1][1], before, after: before, added: [], modified: [], deleted: [], changed: [], failed: true });
    await bob.cycle("timer");
    assert.equal(bob.status().state, "synced");
    assert.deepEqual(events.map(event => event[0]), ["pulling", "pulled", "pulling", "pulled"]);
    assert.equal(events[3][1].failed, false);
  } finally { s.cleanup(); }
});

test("a fast-forward pull asks Git for its paths once and reads both tips from the ref files", async () => {
  const s = scratchRepos();
  try {
    const calls = [];
    const bob = engineFor(s, s.bob, { calls, hooks: { notes: { composing: () => ["notes/other.md"], paths: () => ["notes/maint.md"], expect() {}, settle: async () => [] } } });
    await bob.cycle("manual");
    s.commitAs(s.maint, "maint", { "notes/maint.md": "maint\n", "notes/a.md": null });
    calls.length = 0;
    await bob.cycle("timer");
    assert.equal(s.read(s.bob, "notes/maint.md"), "maint\n");
    assert.deepEqual(calls.filter(args => args[0] === "diff").map(args => args.slice(0, 4)), [["diff", "--raw", "--no-abbrev", "--no-renames"]]);
    assert.deepEqual(calls.filter(args => args[0] === "rev-parse"), []);
  } finally { s.cleanup(); }
});

test("a push asks Git once for what goes out, without a separate check that the tracking branch exists", async () => {
  const s = scratchRepos();
  try {
    const calls = [];
    const bob = engineFor(s, s.bob, { calls });
    await bob.cycle("manual");
    s.write(s.bob, "notes/bob.md", "bob\n");
    bob.touch("notes/bob.md");
    calls.length = 0;
    await bob.cycle("change");
    assert.equal(s.remoteText("notes/bob.md"), "bob\n");
    assert.deepEqual(calls.filter(args => args[0] === "rev-parse"), []);
    assert.deepEqual(calls.filter(args => args[0] === "diff").map(args => args.slice(0, 3)), [["diff", "--name-status", "--no-renames"]]);
  } finally { s.cleanup(); }
});

test("a path this device wrote is local until committed, committed until pushed, pushed after the push, and local again after the next write", async () => {
  const s = scratchRepos();
  try {
    let offline = true;
    const pushed = [], commits = [];
    const real = createGit({ execFile, cwd: s.bob, binary: "git", env: s.env });
    const git = failing(real, args => offline && args[0] === "push", "fatal: unable to access 'https://example.invalid/r.git/': Could not resolve host: example.invalid");
    const bob = new SyncEngine({ git, fs: fs.promises, root: s.bob, settings: { fetchMs: 10000 }, hooks: { pushed: detail => pushed.push(detail), afterCommit: (staged, info) => commits.push({ staged, info }) } });
    await bob.cycle("manual");
    s.write(s.bob, "notes/x.md", "x\n");
    bob.touch("notes/x.md");
    assert.equal(bob.delivery("notes/x.md"), "local");
    await bob.cycle("change");
    assert.equal(bob.status().state, "offline");
    assert.equal(bob.delivery("notes/x.md"), "committed");
    assert.deepEqual(commits.map(item => item.staged), [["notes/x.md"]]);
    assert.deepEqual(commits[0].info.added, ["notes/x.md"]);
    assert.notEqual(commits[0].info.before, commits[0].info.after);
    assert.equal(commits[0].info.after, s.head(s.bob));
    assert.deepEqual(pushed, []);
    offline = false;
    await bob.cycle("manual");
    assert.equal(s.remoteText("notes/x.md"), "x\n");
    assert.equal(bob.delivery("notes/x.md"), "pushed");
    assert.deepEqual(pushed.map(item => item.paths), [["notes/x.md"]]);
    assert.equal(pushed[0].after, s.head(s.bob));
    bob.touch("notes/x.md");
    assert.equal(bob.delivery("notes/x.md"), "local");
    assert.equal(bob.delivery("notes/never.md"), "local", "a path this device knows nothing about is not claimed as delivered");
  } finally { s.cleanup(); }
});

test("a committed rename keeps the commit's file list as before and names both ends to the commit listener", async () => {
  const s = scratchRepos();
  try {
    const commits = [];
    const bob = engineFor(s, s.bob, { hooks: { afterCommit: (staged, info) => commits.push({ staged, info }) } });
    await bob.cycle("manual");
    fs.renameSync(path.join(s.bob, "notes/a.md"), path.join(s.bob, "notes/b.md"));
    bob.touch("notes/a.md"); bob.touch("notes/b.md");
    await bob.cycle("change");
    assert.deepEqual(commits[0].staged, ["notes/b.md"]);
    assert.deepEqual(commits[0].info.deleted, ["notes/a.md"]);
    assert.deepEqual(commits[0].info.added, ["notes/b.md"]);
    assert.match(s.git(s.remote, "log", "-1", "--format=%s", "collab").trim(), / · 1 files$/);
  } finally { s.cleanup(); }
});

test("a pull listener that throws never stops the cycle, and its first failure alone goes to the diagnostics", async () => {
  const s = scratchRepos();
  try {
    const warnings = [];
    const log = { warn: (event, data) => warnings.push([event, data.hook]), info() {}, error() {}, perf() {} };
    const bob = engineFor(s, s.bob, { settings: { log }, hooks: { pulling: () => { throw new Error("listener"); }, pulled: () => { throw new Error("listener"); } } });
    await bob.cycle("manual");
    s.commitAs(s.maint, "one", { "notes/one.md": "1\n" });
    await bob.cycle("timer");
    s.commitAs(s.maint, "two", { "notes/two.md": "2\n" });
    await bob.cycle("timer");
    assert.equal(bob.status().state, "synced");
    assert.equal(s.read(s.bob, "notes/two.md"), "2\n");
    assert.deepEqual(warnings, [["sync.hook-failed", "pulling"], ["sync.hook-failed", "pulled"]]);
  } finally { s.cleanup(); }
});

test("a pull moves the branch only to the remote commit it checked, even when another tool fetches before Git moves it", async () => {
  const s = scratchRepos();
  try {
    const { execFileSync } = require("node:child_process");
    let raced = false;
    const racing = (binary, args, ...rest) => {
      if (!raced && args.includes("update-ref")) {
        raced = true;
        s.commitAs(s.bob, "lands during the pull", { "notes/late.md": "late\n" });
        execFileSync("git", ["fetch", "-q", "origin"], { cwd: s.maint, env: s.env, stdio: "pipe" });
      }
      return execFile(binary, args, ...rest);
    };
    const pulled = [];
    const maint = engineFor(s, s.maint, { git: createGit({ execFile: racing, cwd: s.maint, binary: "git", env: s.env }), hooks: { pulled: detail => pulled.push(detail) } });
    await maint.cycle("manual");
    s.commitAs(s.bob, "first", { "notes/first.md": "first\n" });
    await maint.cycle("timer");
    await maint.cycle("manual");
    assert.equal(raced, true);
    assert.ok(pulled.length >= 2, "the late commit arrives in a pull of its own");
    for (const detail of pulled) {
      const moved = s.git(s.maint, "diff", "--name-only", "--no-renames", detail.before, detail.after).split("\n").filter(Boolean).sort();
      assert.deepEqual([...detail.changed].sort(), moved, "every path the pull moved was announced and verified");
    }
    assert.equal(s.head(s.maint), s.git(s.remote, "rev-parse", "collab").trim());
  } finally { s.cleanup(); }
});

test("a box ticked in the second in which Sync looked at the note is shared, also when a pull lands right after it", async t => {
  const s = scratchRepos(), PAGE = "notes/plan.md", [OPEN, DONE] = ["- [ ] Send the list\n", "- [x] Send the list\n"], [file, index] = [PAGE, ".git/index"].map(name => path.join(s.bob, name)), SECOND = 1_700_000_000;
  t.after(s.cleanup);
  s.git(s.bob, "config", "core.trustctime", "false");
  const save = text => { s.write(s.bob, PAGE, text); fs.utimesSync(file, SECOND, SECOND); };
  let looked = false;
  const git = createGit({ cwd: s.bob, binary: "git", env: s.env, execFile: (binary, args, options, done) => {
    if (looked && args.includes("fetch")) { looked = false; fs.utimesSync(index, SECOND, SECOND); save(DONE); }
    return execFile(binary, args, options, done);
  } });
  const bob = engineFor(s, s.bob, { git });
  save(OPEN);
  bob.touch(PAGE);
  await bob.cycle("manual");
  s.commitAs(s.maint, "the team goes on", { "notes/maint.md": "maint\n" });
  looked = true;
  bob.touch(PAGE);
  await bob.cycle("change");
  assert.deepEqual([s.read(s.bob, "notes/maint.md"), s.read(s.bob, PAGE), looked], ["maint\n", DONE, false]);
  bob.touch(PAGE);
  await bob.cycle("change");
  assert.deepEqual([s.remoteText(PAGE), bob.status().state], [DONE, "synced"]);
});

test("REV-1: a second forged change of a file that this maintainer device rolled back is pulled without a copy, and the device keeps the trusted version", async () => {
  const s = scratchRepos();
  try {
    const BUILD = ".obsidian/plugins/demo/main.js", TRUSTED = "trusted\n";
    s.commitAs(s.maint, "trusted build", { [BUILD]: TRUSTED });
    const restore = () => fs.writeFileSync(path.join(s.maint, ...BUILD.split("/")), TRUSTED);
    let held = false;
    const maint = engineFor(s, s.maint, { hooks: {
      verifyObsidian: ({ changed }) => { if (!changed.includes(BUILD)) return { rolledBack: [] }; restore(); held = true; return { rolledBack: [BUILD] }; },
      keepsLocal: path => held && path === BUILD,
      settleConfig: ({ lent }) => (held && !lent.has(BUILD) ? [{ path: BUILD, reason: "untrusted configuration rolled back locally" }] : []),
      afterRevert: paths => { if (paths.includes(BUILD)) restore(); },
    } });
    await maint.cycle("manual");
    s.commitAs(s.bob, "forged build", { [BUILD]: "forged one\n" });
    await maint.cycle("timer");
    assert.equal(s.read(s.maint, BUILD), TRUSTED, "the first forged build is rolled back");
    s.commitAs(s.bob, "forged build again", { [BUILD]: "forged two\n" });
    await maint.cycle("timer");
    assert.notEqual(maint.status().state, "error", maint.status().detail);
    assert.equal(s.head(s.maint), s.git(s.remote, "rev-parse", "collab").trim(), "the device pulled past the second forged change");
    assert.equal(s.read(s.maint, BUILD), TRUSTED, "and still runs the trusted version");
    assert.deepEqual(fs.readdirSync(path.join(s.maint, ".obsidian/plugins/demo")).sort(), ["main.js"], "no conflict copy of a build it can restore from Git");
  } finally { s.cleanup(); }
});

test("qa-27: a device that holds local commits fetches again after a pull refused for a second spelling, so it syncs once the remote has dropped it", async () => {
  const s = scratchRepos();
  try {
    const maint = engineFor(s, s.maint);
    await maint.cycle("manual");
    s.git(s.bob, "pull", "-q", "--ff-only", "origin", "collab");
    fs.writeFileSync(path.join(s.root, "twin.txt"), "twin\n");
    const blob = s.git(s.bob, "hash-object", "-w", path.join(s.root, "twin.txt")).trim();
    s.git(s.bob, "update-index", "--add", "--cacheinfo", `100644,${blob},ReadMe.md`);
    s.git(s.bob, "commit", "-q", "-m", "second spelling");
    s.git(s.bob, "push", "-q", "origin", "collab");
    s.write(s.maint, "notes/mine.md", "mine\n");
    maint.touch("notes/mine.md");
    await maint.cycle("change");
    assert.equal(maint.status().state, "blocked", "the pull with the second spelling is refused");
    assert.equal(s.read(s.maint, "README.md"), "init\n");
    s.git(s.bob, "rm", "-q", "--cached", "ReadMe.md");
    s.git(s.bob, "commit", "-q", "-m", "drop the second spelling");
    s.git(s.bob, "push", "-q", "origin", "collab");
    await maint.cycle("timer");
    assert.equal(maint.status().state, "synced", JSON.stringify({ state: maint.status().state, detail: maint.status().detail }));
    assert.equal(s.remoteText("notes/mine.md"), "mine\n", "the held local commit goes out");
    assert.equal(s.read(s.maint, "README.md"), "init\n");
    assert.equal(s.git(s.maint, "ls-tree", "--name-only", "HEAD", "ReadMe.md").trim(), "", "the second spelling never reached the device's tree");
  } finally { s.cleanup(); }
});

test("qa-33: a pull refused for two spellings keeps both names in the status and the diagnostics, says what to do, and drops them once it syncs again", async () => {
  const s = scratchRepos();
  try {
    const events = [];
    const maint = engineFor(s, s.maint, { settings: { log: { warn: (event, data) => events.push([event, data]), info() {}, error() {}, perf() {} } } });
    await maint.cycle("manual");
    s.git(s.bob, "pull", "-q", "--ff-only", "origin", "collab");
    fs.writeFileSync(path.join(s.root, "twin.txt"), "twin\n");
    const blob = s.git(s.bob, "hash-object", "-w", path.join(s.root, "twin.txt")).trim();
    s.git(s.bob, "update-index", "--add", "--cacheinfo", `100644,${blob},ReadMe.md`);
    s.git(s.bob, "commit", "-q", "-m", "second spelling");
    s.git(s.bob, "push", "-q", "origin", "collab");
    await maint.cycle("timer");
    const stopped = maint.status();
    assert.equal(stopped.state, "blocked");
    assert.deepEqual(stopped.nameClashes, [{ path: "ReadMe.md", with: "README.md" }], "both names, for the status bar, the status view and sync.status");
    assert.match(stopped.message, /A maintainer removes one of the two names with Git; this device then syncs again by itself/);
    const logged = events.find(([event]) => event === "sync.pull-name-clash");
    assert.deepEqual([...(logged?.[1].paths || [])].sort(), ["README.md", "ReadMe.md"], "the diagnostics carry both names and nothing but paths");
    s.git(s.bob, "rm", "-q", "--cached", "ReadMe.md");
    s.git(s.bob, "commit", "-q", "-m", "drop the second spelling");
    s.git(s.bob, "push", "-q", "origin", "collab");
    await maint.cycle("timer");
    assert.equal(maint.status().state, "synced");
    assert.deepEqual(maint.status().nameClashes, [], "the names leave the status with the stop");
  } finally { s.cleanup(); }
});
