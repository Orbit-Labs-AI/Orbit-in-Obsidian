"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const { SyncEngine, AFTER_PULL_CHECK_MS } = require("../src/engine");
const { fakeClock, scratchRepos, engineFor, settle } = require("./engine-helpers.cjs");

const EVENT = "Collaboration/log/events/2026-11/7502138e-0000-4000-8000-000000000001.json";
const DIAGNOSTICS = "Collaboration/log/diagnostics/2026-11/bob--3f2b8c1e.jsonl";
const ACCOUNT = "Collaboration/state/accounts/bob/notify--3f2b8c1e.json";
const DEVICE = "Collaboration/state/devices/3f2b8c1e.json";
const NOTE = "notes/a.md";

function scheduled({ active = true, hooks = {} } = {}) {
  const clock = fakeClock(), started = clock.now(), cycles = [];
  const engine = new SyncEngine({ git: {}, fs: fs.promises, root: os.tmpdir(), clock, settings: { fetchMs: 10000 }, hooks: { active: () => active, ...hooks } });
  engine.cycle = async reason => { cycles.push([reason, clock.now() - started]); if (engine.state.state === "idle") engine.state.state = "synced"; return engine.settings.fetchMs; };
  engine.stopped = false;
  return { clock, engine, cycles, started };
}
const offlineError = () => Object.assign(new Error("fatal: unable to access 'https://example.invalid/r.git/': Could not resolve host: example.invalid"), { stderr: "fatal: unable to access 'https://example.invalid/r.git/': Could not resolve host: example.invalid", code: 128, args: ["fetch"] });

test("a record of the store commits after its 400 ms window, a note after the 3 s debounce", async () => {
  const { clock, engine, cycles } = scheduled();
  engine.touch(EVENT);
  await clock.advance(399);
  assert.deepEqual(cycles, []);
  await clock.advance(1);
  assert.deepEqual(cycles, [["change", 400]]);
  engine.touch(NOTE);
  await clock.advance(2999);
  assert.equal(cycles.length, 1);
  await clock.advance(1);
  assert.deepEqual(cycles.at(-1), ["change", 3400]);
});

test("staging a journal entry neither starts a commit nor slows down the published record", async () => {
  const { clock, engine, cycles } = scheduled();
  const staging = "Collaboration/log/staging/event-" + EVENT.split("/").at(-1) + ".tmp";
  engine.touch(staging);
  assert.deepEqual(clock.delays(), []);
  engine.touch(EVENT);
  await clock.advance(100);
  engine.touch(staging);
  await clock.advance(300);
  assert.deepEqual(cycles, [["change", 400]]);
});

test("more record writes inside the window join it, and a note written meanwhile turns the window into the normal debounce", async () => {
  const { clock, engine, cycles } = scheduled();
  engine.touch(EVENT);
  await clock.advance(200);
  engine.touch(EVENT.replace("0001", "0002"));
  await clock.advance(200);
  assert.deepEqual(cycles, [["change", 400]], "the window is not restarted by records");
  engine.touch(EVENT.replace("0001", "0003"));
  await clock.advance(100);
  engine.touch(NOTE);
  await clock.advance(2999);
  assert.equal(cycles.length, 1);
  await clock.advance(1);
  assert.deepEqual(cycles.at(-1), ["change", 3500]);
});

test("at most four fast record commits run per minute; the fifth waits the normal debounce", async () => {
  const { clock, engine, cycles } = scheduled();
  for (let index = 0; index < 4; index++) { engine.touch(EVENT); await clock.advance(1000); }
  assert.deepEqual(cycles.map(([, at]) => at), [400, 1400, 2400, 3400]);
  engine.touch(EVENT);
  await clock.advance(2999);
  assert.equal(cycles.length, 4);
  await clock.advance(1);
  assert.deepEqual(cycles.at(-1), ["change", 7000]);
  await clock.advance(60000);
  engine.touch(EVENT);
  await clock.advance(400);
  assert.deepEqual(cycles.at(-1), ["change", 67400], "the bucket refills after a minute");
});

test("device state written by a plugin starts no cycle of its own and does not count as the person's activity", async () => {
  const { clock, engine, cycles } = scheduled();
  await clock.advance(3 * 60000);
  const quietBefore = engine.idleDelay(true);
  engine.touch(ACCOUNT);
  engine.touch(DIAGNOSTICS);
  assert.equal(engine.idleDelay(true), quietBefore, "the poll keeps growing while only plugins write device state");
  assert.equal(quietBefore, 20000);
  assert.deepEqual(clock.delays(), [10 * 60000 + 50], "only the account state's maximum wait is armed");
  await clock.advance(10 * 60000 + 50);
  assert.deepEqual(cycles, [["store-state", 13 * 60000 + 50]]);
  engine.touch(NOTE);
  assert.equal(engine.idleDelay(true), 10000, "a note is the person's activity");
});

test("diagnostics never commit on their own before four hours, account state before ten minutes, other device state before a minute; they ride along with any other commit", async () => {
  const s = scratchRepos();
  try {
    const clock = fakeClock(Date.now());
    const bob = engineFor(s, s.bob, { clock });
    await bob.cycle("manual");
    s.write(s.bob, DIAGNOSTICS, "{\"v\":1}\n");
    bob.touch(DIAGNOSTICS);
    await bob.cycle("timer");
    await clock.advance(3 * 3600000);
    await bob.cycle("timer");
    assert.equal(s.remoteText(DIAGNOSTICS), null, "three hours later: still waiting");
    s.write(s.bob, NOTE, "a\nbob\n");
    bob.touch(NOTE);
    await bob.cycle("change");
    assert.equal(s.remoteText(DIAGNOSTICS), "{\"v\":1}\n", "rode along with the note");
    assert.equal(s.remoteText(NOTE), "a\nbob\n");
    s.write(s.bob, ACCOUNT, "{}\n");
    s.write(s.bob, DEVICE, "{}\n");
    s.write(s.bob, DIAGNOSTICS, "{\"v\":1}\n{\"v\":2}\n");
    bob.touch(ACCOUNT); bob.touch(DEVICE); bob.touch(DIAGNOSTICS);
    await bob.cycle("timer");
    assert.equal(s.remoteText(DEVICE), null);
    await clock.advance(60050);
    assert.equal(bob.dirty, true, "the due timer marks the next cycle");
    await bob.cycle("store-state");
    assert.equal(s.remoteText(DEVICE), "{}\n", "device state goes after a minute");
    assert.equal(s.remoteText(ACCOUNT), "{}\n", "and takes the rest along");
    assert.equal(s.remoteText(DIAGNOSTICS), "{\"v\":1}\n{\"v\":2}\n");
    s.write(s.bob, ACCOUNT, "{\"read\":1}\n");
    bob.touch(ACCOUNT);
    await bob.cycle("timer");
    await clock.advance(9 * 60000);
    await bob.cycle("timer");
    assert.equal(s.remoteText(ACCOUNT), "{}\n", "nine minutes: account state still waits");
    await clock.advance(60050);
    await bob.cycle("store-state");
    assert.equal(s.remoteText(ACCOUNT), "{\"read\":1}\n", "ten minutes: it goes on its own");
    s.write(s.bob, DIAGNOSTICS, "{\"v\":1}\n{\"v\":2}\n{\"v\":3}\n");
    bob.touch(DIAGNOSTICS);
    await bob.cycle("manual");
    assert.match(s.remoteText(DIAGNOSTICS), /"v":3/, "a manual sync flushes what waits");
  } finally { s.cleanup(); }
});

test("while the person is active, a pull or a collaborator who edits keeps the poll at five seconds for two minutes", async () => {
  let editing = false;
  const { clock, engine } = scheduled({ hooks: { teamActive: () => editing } });
  await engine.sync("timer");
  assert.deepEqual(clock.delays(), [10000]);
  engine.teamActiveUntil = clock.now() + 2 * 60000;
  await engine.sync("timer");
  assert.deepEqual(clock.delays(), [5000]);
  await clock.advance(2 * 60000);
  await engine.sync("timer");
  assert.equal(clock.delays()[0] >= 10000, true, "two minutes after the pull the normal interval is back");
  editing = true;
  await engine.sync("timer");
  assert.deepEqual(clock.delays(), [5000], "someone is editing somewhere");
});

test("a pull is followed by a check five seconds later also while the person is away, and the regular check after the pull keeps its time", async () => {
  const s = scratchRepos();
  const clock = fakeClock(Date.now());
  const bob = engineFor(s, s.bob, { clock, hooks: { active: () => false } });
  try {
    await bob.start();
    bob.maintainedAt = clock.now();
    assert.equal(bob.state.next - clock.now(), 60000, "nothing to pull: the idle interval");
    s.commitAs(s.maint, "maint's change", { "notes/b.md": "b\n" });
    await bob.sync("timer");
    assert.equal(s.read(s.bob, "notes/b.md"), "b\n");
    assert.equal(bob.state.next - clock.now(), 5000, "the team's next change is caught in the next five seconds");
    assert.equal(AFTER_PULL_CHECK_MS, 5000);
    await clock.advance(5000);
    await bob.running;
    assert.equal(bob.state.next - clock.now(), 55000, "the extra check pulled nothing: the regular check stays a minute after the pull");
    await clock.advance(55000);
    await bob.running;
    assert.equal(bob.state.next - clock.now(), 60000, "then the idle interval as before");
    s.commitAs(s.maint, "maint's second change", { "notes/c.md": "c\n" });
    await bob.sync("timer");
    assert.equal(bob.state.next - clock.now(), 5000, "every pull is followed by one quick check");
  } finally { bob.stop(); s.cleanup(); }
});

test("last words whose commit meets the quick check of a note two people work in leave with the next check, and no check is added", async () => {
  const { clock, engine, started } = scheduled({ hooks: { hot: () => true } }), cycles = [];
  engine.cycle = async reason => {
    cycles.push([reason, clock.now() - started]);
    if (reason !== "hot") engine.dirty = false;
    await new Promise(done => clock.setTimeout(done, 500));
    engine.state.state = "synced";
    return engine.settings.fetchMs;
  };
  void engine.sync("timer");
  await settle();
  await clock.advance(700);
  engine.touch(NOTE);
  await clock.advance(6300);
  assert.deepEqual(cycles, [["timer", 0], ["hot", 3500], ["change", 7000]]);
  await clock.advance(10500);
  assert.deepEqual(cycles.slice(3), [["hot", 10500], ["hot", 14000], ["hot", 17500]], "nothing waits any more: the quick checks go on at their pace");
});

test("a record of the store written during a quick check leaves 0.4 s after it, not with the next check", async () => {
  const { clock, engine, started } = scheduled({ hooks: { hot: () => true } }), cycles = [];
  engine.cycle = async reason => {
    cycles.push([reason, clock.now() - started]);
    if (reason !== "hot") { engine.dirty = false; engine.windowOpen = engine.windowRecordsOnly = false; }
    await new Promise(done => clock.setTimeout(done, 1000));
    engine.state.state = "synced";
    return engine.settings.fetchMs;
  };
  engine.dirty = false;
  void engine.sync("hot");
  await settle();
  await clock.advance(200);
  engine.touch(EVENT);
  await clock.advance(6200);
  assert.deepEqual(cycles, [["hot", 0], ["change", 1400], ["hot", 5400]]);
});

test("a file that cannot go out yet is tried once with the next check; then the quick checks stay quick", async () => {
  for (const probe of [false, true]) {
    const { clock, engine } = scheduled({ hooks: { hot: () => true } }), cycles = [];
    engine.cycle = async reason => {
      cycles.push(reason);
      engine.probeLive = probe;
      await new Promise(done => clock.setTimeout(done, 1500));
      engine.state.state = "synced";
      return engine.settings.fetchMs;
    };
    void engine.sync("hot");
    await settle();
    engine.sync("change");
    await clock.advance(30000);
    assert.deepEqual([cycles.slice(0, 2), new Set(cycles.slice(2))], [["hot", "change"], new Set(["hot"])], `the probe answers: ${probe}`);
  }
});

test("last words reach the team also when every quick check starts at the moment their commit is due", async () => {
  const s = scratchRepos(), clock = fakeClock(Date.now()), bob = engineFor(s, s.bob, { clock, hooks: { active: () => true, hot: () => true } });
  try {
    await bob.start();
    s.write(s.bob, NOTE, "a\nbob's last words\n");
    bob.touch(NOTE);
    const before = bob.stats.cycles;
    for (let check = 0; check < 2; check++) { await clock.advance(3000); await bob.running; }
    assert.equal(s.remoteText(NOTE), "a\nbob's last words\n");
    assert.equal(bob.stats.cycles - before, 2);
  } finally { bob.stop(); s.cleanup(); }
});

test("while a colleague works in the same note, a file that a commit had to leave out is tried again after two minutes, and that costs one look for changed files every two minutes", async () => {
  const s = scratchRepos(), clock = fakeClock(Date.now()), calls = [];
  let writing = false;
  const bob = engineFor(s, s.bob, { clock, calls, hooks: { active: () => true, hot: () => true, notes: { composing: () => [], isHalfWritten: path => writing && path === NOTE } } });
  const looks = () => calls.filter(([command]) => command === "status").length;
  const pass = async seconds => { for (let second = 0; second < seconds; second++) { await clock.advance(1000); await bob.running; } };
  try {
    await bob.start(); await bob.running;
    writing = true;
    s.write(s.bob, NOTE, "a\nbob's last words\n");
    bob.touch(NOTE);
    await pass(10);
    assert.equal(s.remoteText(NOTE), "a\n", "the commit left the note out");
    writing = false;
    await pass(125);
    assert.equal(s.remoteText(NOTE), "a\nbob's last words\n");
    const before = looks(), { commits, cycles } = bob.stats;
    await pass(240);
    assert.deepEqual([looks() - before, bob.stats.commits - commits], [2, 0], "four quiet minutes: two looks, no commit");
    assert.ok(bob.stats.cycles - cycles > 70, "the quick checks keep their pace");
  } finally { bob.stop(); s.cleanup(); }
});

test("the team-active poll is for an active person only", async () => {
  const { clock, engine } = scheduled({ active: false });
  engine.teamActiveUntil = clock.now() + 2 * 60000;
  await engine.sync("timer");
  assert.equal(engine.state.next - clock.now(), 60000);
});

test("offline, the retry waits at most a minute while the person is active and up to five minutes otherwise", async () => {
  for (const [active, expected] of [[true, [10000, 30000, 60000, 60000, 60000]], [false, [10000, 30000, 60000, 300000, 300000]]]) {
    const engine = new SyncEngine({ git: {}, fs: fs.promises, root: os.tmpdir(), clock: fakeClock(), hooks: { active: () => active } });
    const delays = [];
    for (let index = 0; index < expected.length; index++) delays.push(await engine.fail(offlineError()));
    assert.deepEqual(delays, expected, `active ${active}`);
    assert.equal(engine.status().state, "offline");
  }
});

test("offline or signed out, an edit waits for the retry timer, except that an edit at least 15 s after the last offline failure tries again", async () => {
  const { clock, engine } = scheduled();
  await engine.fail(offlineError());
  engine.touch(NOTE);
  assert.equal(engine.touchTimer, null, "right after the failure the edit waits");
  await clock.advance(14999);
  engine.touch(NOTE);
  assert.equal(engine.touchTimer, null);
  await clock.advance(1);
  engine.touch(NOTE);
  assert.notEqual(engine.touchTimer, null, "15 s after the failure the edit starts a cycle after the debounce");
  engine.state.state = "auth";
  engine.clock.clearTimeout(engine.touchTimer); engine.touchTimer = null;
  await clock.advance(60000);
  engine.touch(NOTE);
  assert.equal(engine.touchTimer, null, "signed out: edits wait");
});

test("the network coming back or the computer waking syncs at once, also while the offline retry waits", async () => {
  const { clock, engine, cycles } = scheduled();
  await engine.fail(offlineError());
  engine.schedule(300000);
  engine.reconnect("online");
  await clock.advance(0);
  assert.deepEqual(cycles.map(([reason]) => reason), ["online"]);
  engine.stop();
  engine.reconnect("awake");
  await clock.advance(300000);
  assert.equal(cycles.length, 1, "a stopped engine stays stopped");
});

test("a phase that spans a sleep of the computer leaves the statistics alone", async () => {
  const clock = fakeClock();
  const perf = [];
  const engine = new SyncEngine({ git: {}, fs: fs.promises, root: os.tmpdir(), clock, settings: { log: { perf: (event, ms) => perf.push([event, ms]), info() {}, warn() {}, error() {} } } });
  await engine.step("fetch", async () => { clock.sleep(3600000); });
  assert.equal(engine.stats.phases.fetch, undefined);
  assert.deepEqual(perf, []);
  await engine.step("fetch", async () => { await clock.advance(6000); });
  assert.deepEqual(engine.stats.phases.fetch, { n: 1, total: 6000, max: 6000 });
  assert.deepEqual(perf, [["sync.fetch", 6000]]);
});

test("the periodic summary and offline failures stay on the device, never in the shared store", async () => {
  const { sinkOf, createLogger } = require("../../orbit-core/runtime/diagnostics");
  const app = {}, shared = [], local = [];
  const sink = sinkOf(app);
  sink.configure({ login: "bob", device: "dev12345", shared: true, write: async (month, text) => { shared.push(text); }, writePerf: async (month, text) => { local.push(text); } });
  const log = createLogger(app, { plugin: "orbit-sync" });
  try {
    const engine = new SyncEngine({ git: {}, fs: fs.promises, root: os.tmpdir(), clock: fakeClock(), settings: { log } });
    engine.stats.cycles = 3;
    engine.summary(true);
    engine.record("sync.error", { kind: "offline", phase: "fetch", args: "fetch" }, offlineError());
    engine.record("sync.error", { kind: "error", phase: "push", args: "push" }, new Error("remote: internal failure"));
    await sink.flush();
    const lines = list => list.join("").trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
    const kept = lines(local), team = lines(shared);
    assert.deepEqual(kept.filter(record => record.event.startsWith("sync.")).map(record => [record.event, record.data?.kind ?? record.data?.cycles]), [["sync.summary", 3], ["sync.error", "offline"]]);
    assert.deepEqual(team.filter(record => record.event.startsWith("sync.")).map(record => [record.event, record.level]), [["sync.error", "error"]], "a failure that needs a person still reaches the team's diagnostics");
  } finally { await log.dispose(); }
});
