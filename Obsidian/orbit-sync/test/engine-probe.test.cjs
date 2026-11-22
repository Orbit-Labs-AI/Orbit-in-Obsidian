"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const { SyncEngine } = require("../src/engine");
const { fakeClock, scratchRepos, engineFor } = require("./engine-helpers.cjs");

const SHA = "a".repeat(40);
const REPO = { branch: "collab", remote: "origin", remoteBranch: "collab", tracking: "refs/remotes/origin/collab", https: true, url: "https://github.com/example-org/team-vault.git" };

function scheduled({ active = true, remoteHead } = {}) {
  const clock = fakeClock(), cycles = [], asked = [];
  const engine = new SyncEngine({ git: {}, fs: fs.promises, root: os.tmpdir(), clock, settings: { fetchMs: 10000 },
    hooks: { active: () => active, remoteHead: request => { asked.push(request); return remoteHead(request); } } });
  engine.cycle = async reason => { cycles.push(reason); engine.state.state = "synced"; return engine.settings.fetchMs; };
  engine.stopped = false;
  engine.repo = REPO;
  return { clock, engine, cycles, asked };
}

test("while the team's remote-head probe answers, a background poll runs every 2 s while active and every 15 s otherwise; a probe that cannot answer keeps the normal pace", async () => {
  for (const [active, answer, expected] of [[true, { sha: SHA, changed: false }, 2000], [false, { sha: SHA, changed: false }, 15000], [true, null, 10000]]) {
    const { clock, engine, asked } = scheduled({ active, remoteHead: async () => answer });
    await engine.sync("timer");
    assert.equal(engine.state.next - clock.now(), expected, `active ${active}, answer ${JSON.stringify(answer)}`);
    assert.deepEqual(asked, [{ url: REPO.url, branch: "collab" }]);
  }
});

test("only background polls ask the probe; a sync the member asked for, a change and a reconnect fetch as always", async () => {
  const { engine, asked } = scheduled({ remoteHead: async () => ({ sha: SHA }) });
  for (const reason of ["manual", "change", "online", "startup"]) await engine.sync(reason);
  assert.deepEqual(asked, []);
  await engine.sync("hot");
  assert.equal(asked.length, 1);
});

test("a probe that does not answer within its wait leaves the poll to fetch as usual", async () => {
  const { clock, engine, cycles } = scheduled({ remoteHead: () => new Promise(() => {}) });
  const pending = engine.sync("timer");
  await clock.advance(3000);
  await pending;
  assert.deepEqual(cycles, ["timer"]);
  assert.equal(engine.remoteProbe, null);
  assert.deepEqual(clock.delays(), [10000]);
});

test("an engine stopped while the probe waits runs no cycle", async () => {
  let answer;
  const { engine, cycles } = scheduled({ remoteHead: () => new Promise(resolve => { answer = resolve; }) });
  const pending = engine.sync("timer");
  await new Promise(resolve => setImmediate(resolve));
  engine.stop();
  answer({ sha: SHA });
  await pending;
  assert.deepEqual(cycles, []);
});

test("a background poll fetches only when the probe names another commit than the tracking branch, and still fetches once the normal interval has passed", async () => {
  const s = scratchRepos();
  try {
    const clock = fakeClock(), calls = [];
    let head = null;
    const bob = engineFor(s, s.bob, { clock, calls, hooks: { active: () => true, remoteHead: async () => (head ? { sha: head(), changed: false } : null) } });
    bob.stopped = false;
    await bob.sync("manual");
    const fetches = () => calls.filter(args => args[0] === "fetch").length;
    head = () => bob.trackingTip();
    let before = fetches();
    await bob.sync("timer");
    assert.equal(fetches(), before, "the probe says nothing moved: no fetch");
    assert.deepEqual(clock.delays(), [2000]);
    s.commitAs(s.maint, "maint", { "notes/maint.md": "maint\n" });
    head = () => s.head(s.maint);
    before = fetches();
    await bob.sync("timer");
    assert.equal(fetches(), before + 1, "the probe names a new commit: one fetch");
    assert.equal(s.read(s.bob, "notes/maint.md"), "maint\n");
    s.commitAs(s.maint, "maint", { "notes/later.md": "later\n" });
    head = () => bob.trackingTip();
    await bob.sync("timer");
    assert.equal(s.read(s.bob, "notes/later.md"), null, "a stale answer skips this poll's fetch");
    clock.sleep(11000);
    await bob.sync("timer");
    assert.equal(s.read(s.bob, "notes/later.md"), "later\n", "the normal interval still fetches whatever the probe says");
  } finally { s.cleanup(); }
});
