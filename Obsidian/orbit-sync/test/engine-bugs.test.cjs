"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { SyncEngine } = require("../src/engine");
const { createGit, GitError } = require("../src/git");
const { fakeClock, scratchRepos, engineFor } = require("./engine-helpers.cjs");

const B = text => Buffer.from(text, "utf8");

test("a stopped engine runs no cycle for a panel or agent action, and neither does one that was never started", async () => {
  const s = scratchRepos();
  try {
    const calls = [];
    const never = engineFor(s, s.bob, { calls });
    s.write(s.bob, "notes/b.md", "bob\n");
    await never.confirmDeletions();
    await never.removeStaleLock().catch(() => {});
    const stopped = engineFor(s, s.bob, { calls });
    stopped.stopped = false;
    stopped.stop();
    await stopped.confirmDeletions();
    await stopped.restoreDeletions();
    const work = calls.filter(args => ["status", "commit", "push", "fetch"].includes(args[0]));
    assert.deepEqual(work, []);
    assert.equal(s.remoteText("notes/b.md"), null);
  } finally { s.cleanup(); }
});

test("a failed cycle's slow-cycle record names the state the cycle ended in", async () => {
  const s = scratchRepos();
  try {
    let now = 1_700_000_000_000;
    const clock = { now: () => now, monotonic: () => now, setTimeout: () => 0, clearTimeout() {}, random: () => 0.5 };
    const real = createGit({ execFile, cwd: s.bob, binary: "git", env: s.env });
    const git = { ...real, run: (args, options) => {
      if (args[0] !== "fetch") return real.run(args, options);
      now += 20000;
      return Promise.reject(new GitError("fatal: unable to access 'https://example.invalid/r.git/': Could not resolve host: example.invalid", { code: 128, stderr: "fatal: unable to access 'https://example.invalid/r.git/': Could not resolve host: example.invalid", args }));
    } };
    const perf = [];
    const log = { perf: (event, ms, data) => perf.push({ event, ms, data }), info() {}, warn() {}, error() {} };
    const engine = new SyncEngine({ git, fs: fs.promises, root: s.bob, clock, settings: { fetchMs: 10000, log } });
    await engine.cycle("timer");
    const cycle = perf.find(item => item.event === "sync.cycle");
    assert.ok(cycle, "the cycle was slow");
    assert.equal(cycle.data.state, "offline");
    assert.equal(engine.status().state, "offline");
  } finally { s.cleanup(); }
});

test("typing that an editor merge wrote into an open note during a pull is committed by the next cycle", async () => {
  const s = scratchRepos();
  try {
    const NOTE = "notes/a.md";
    let engine = null;
    const session = {
      paths: [NOTE],
      composing: () => [],
      read: async () => ({ text: "a\nbob types here\n", seen: [], base: "a\n" }),
      write: async (rel, text) => { fs.writeFileSync(path.join(s.bob, rel), text); engine.touch(rel); return true; },
      close() {},
    };
    engine = engineFor(s, s.bob, { hooks: { editors: async list => ((await list()).includes(NOTE) ? session : null) } });
    s.commitAs(s.maint, "maint edits", { [NOTE]: "maint first\na\n" });
    await engine.cycle("timer");
    assert.equal(s.read(s.bob, NOTE), "maint first\na\nbob types here\n", "the pull and the typing are merged in the note");
    assert.equal(engine.dirty, true, "the merged typing is a local change");
    await engine.cycle("timer");
    assert.equal(s.remoteText(NOTE), "maint first\na\nbob types here\n", "the typing reached the team");
  } finally { s.cleanup(); }
});

test("an editor merge that could not be written through the editor writes the file itself, and records conflicts only for text it wrote", async () => {
  const SAID = "## 一\n\n第一段。\n\n## 二\n\n第二段。\n";
  const SAVED = SAID.replace("第一段。", "第一段。bob 保存的输入。");
  const THEIRS = SAID.replace("第二段。", "第二段。maint 的补充。");
  const fake = Object.create(SyncEngine.prototype), files = new Map([["n.md", THEIRS]]), records = [];
  Object.assign(fake, { clock: { now: () => Date.now() }, stats: { editorMerges: 0 }, log: null, selfWritten: new Map(), workFile: rel => rel,
    blobAt: async spec => B(spec.startsWith("HEAD:") ? THEIRS : SAID),
    fs: { readFile: async rel => files.get(rel), writeFile: async (rel, text) => { files.set(rel, String(text)); } },
    recordEditorConflicts: async list => { records.push(...list); }, deferEditorMerge: async () => { records.push("deferred"); } });
  const session = { paths: ["n.md"], read: async () => ({ text: null, seen: [SAVED] }), write: async () => false, close() {} };
  await SyncEngine.prototype.settleEditors.call(fake, session, "BEFORE", null);
  assert.equal(files.get("n.md"), SAVED.replace("第二段。", "第二段。maint 的补充。"), "the saved typing that the pull replaced is back, with the pulled change");
  assert.deepEqual(records, [], "no overlap, so no record; nothing deferred");
  assert.equal(fake.dirty, true);
});

test("an editor merge written to the file itself keeps the note's byte order mark and line endings", async () => {
  const SAID = "## 一\n\n第一段。\n\n## 二\n\n第二段。\n";
  const SAVED = SAID.replace("第一段。", "第一段。bob 保存的输入。");
  const THEIRS = SAID.replace("第二段。", "第二段。maint 的补充。");
  const onDisk = text => `\uFEFF${text.replace(/\n/g, "\r\n")}`;
  const fake = Object.create(SyncEngine.prototype), files = new Map([["n.md", onDisk(THEIRS)]]);
  Object.assign(fake, { clock: { now: () => Date.now() }, stats: { editorMerges: 0 }, log: null, selfWritten: new Map(), workFile: rel => rel,
    blobAt: async spec => B(spec.startsWith("HEAD:") ? onDisk(THEIRS) : onDisk(SAID)),
    fs: { readFile: async rel => files.get(rel), writeFile: async (rel, text) => { files.set(rel, String(text)); } },
    recordEditorConflicts: async () => {}, deferEditorMerge: async () => {} });
  const session = { paths: ["n.md"], read: async () => ({ text: null, seen: [SAVED] }), write: async () => false, close() {} };
  await SyncEngine.prototype.settleEditors.call(fake, session, "BEFORE", null);
  assert.equal(files.get("n.md"), onDisk(SAVED.replace("第二段。", "第二段。maint 的补充。")));
});

test("a self-write check costs no walk over the marks while none has expired", () => {
  const engine = new SyncEngine({ git: {}, fs: fs.promises, root: os.tmpdir(), clock: fakeClock() });
  let visited = 0;
  class CountingMap extends Map { *[Symbol.iterator]() { for (const entry of super[Symbol.iterator]()) { visited += 1; yield entry; } } }
  engine.selfWritten = new CountingMap();
  const paths = Array.from({ length: 5000 }, (_, index) => `store/${index}.json`);
  engine.markSelfWrite(paths, 3000);
  for (const item of paths) assert.equal(engine.isSelfWrite(item), true);
  assert.equal(visited, 0);
});

test("the first rejected push fetches again at once; only later retries wait a random moment", async () => {
  const s = scratchRepos();
  try {
    const delays = [];
    const clock = { now: () => Date.now(), monotonic: () => Date.now(), random: () => 0.5, setTimeout: (fn, ms) => { delays.push(ms); return setTimeout(fn, ms); }, clearTimeout: id => clearTimeout(id) };
    const calls = [], bob = engineFor(s, s.bob, { clock, calls });
    await bob.cycle("startup");
    s.write(s.bob, "notes/bob.md", "bob\n");
    s.commitAs(s.maint, "maint", { "notes/maint.md": "maint\n" });
    await bob.cycle("manual");
    assert.equal(calls.filter(c => c[0] === "push").length, 2, "one rejection, then a retry");
    assert.equal(s.remoteText("notes/bob.md"), "bob\n", "merged and pushed");
    assert.equal(s.head(s.bob), s.git(s.remote, "rev-parse", "collab").trim());
    assert.deepEqual(delays.filter(ms => ms >= 300 && ms <= 1500), []);
  } finally { s.cleanup(); }
});

test("a fetch timer that comes due while a cycle runs starts no second cycle", async () => {
  const clock = fakeClock();
  const engine = new SyncEngine({ git: {}, fs: fs.promises, root: os.tmpdir(), clock, settings: { fetchMs: 10000 } });
  const cycles = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  engine.cycle = async reason => { cycles.push(reason); if (cycles.length === 1) await gate; return 10000; };
  engine.stopped = false;
  engine.schedule(1000);
  const running = engine.sync("change");
  await clock.advance(2000);
  release();
  await running;
  assert.deepEqual(cycles, ["change"]);
  assert.deepEqual(clock.delays(), [10000]);
});
