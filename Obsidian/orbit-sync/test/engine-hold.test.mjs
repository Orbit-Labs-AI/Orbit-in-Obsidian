import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { createTeam, ENGINE_SETTINGS } from "../../orbit-testkit/devices.mjs";
import { createGitRunner } from "../../orbit-testkit/git.mjs";
import loader from "../../orbit-testkit/loader.cjs";

const require = createRequire(import.meta.url);
const { execFile } = require("node:child_process");
const { createGit } = require("../src/git");

const NOTE = "notes/a.md", MINUTE = 60_000, PAUSE = ".git/orbit-sync.pause";
const files = { "README.md": "init\n", [NOTE]: "one\ntwo\n" };

async function device(t, options = {}) {
  const team = await createTeam(t, { devices: ["bob"], files, ...options }), [bob] = team.devices;
  await bob.sync();
  return { team, bob, clock: team.clock, engine: bob.engine, remote: path => team.lab.remoteText(path) };
}
const pending = (clock, promise) => Promise.race([promise.then(() => false, () => false), clock.settle().then(() => true)]);

test("what is changed during a hold reaches the team in one commit, also when another hold ends earlier and the computer sleeps", async t => {
  const { team, bob, clock, engine, remote } = await device(t);
  const archive = await clock.until(engine.hold("archiving")), tasks = await clock.until(engine.hold("moving finished tasks"));
  bob.write("record.json", "planned\n");
  await clock.until(tasks.release());
  assert.equal((await bob.sync()).state, "paused");
  clock.sleepComputer(8 * 60 * MINUTE);
  assert.equal((await bob.sync()).state, "paused");
  assert.equal(remote("record.json"), null);
  bob.write("record.json", "applied\n");
  bob.remove(NOTE);
  await clock.until(archive.release());
  assert.equal((await bob.sync()).state, "synced");
  assert.equal(remote("record.json"), "applied\n");
  assert.equal(remote(NOTE), null);
  assert.equal(team.lab.git(team.lab.remote, "log", "--format=%h", "collab", "--", "record.json", NOTE).trim().split("\n").length, 2);
  team.noLocks();
});

test("a hold begins only when the step that is running has ended", async t => {
  const { team, bob, clock, engine } = await device(t);
  team.lab.push("carol", { [NOTE]: "one\ntwo\nthree\n" });
  const merge = bob.faults.hold("git merge"), cycle = bob.sync();
  await clock.until(merge.reached);
  const held = engine.hold("archiving");
  await clock.advance(20_000);
  assert.equal(await pending(clock, held), true);
  assert.equal(bob.text(NOTE), "one\ntwo\n");
  merge.release();
  const hold = await clock.until(held);
  assert.equal(bob.text(NOTE), "one\ntwo\nthree\n");
  await cycle;
  await clock.until(hold.release());
});

test("a hold that cannot begin within half a minute is refused, and sync goes on as if nobody had asked", async t => {
  const { team, bob, clock, engine, remote } = await device(t);
  team.lab.push("carol", { [NOTE]: "one\ntwo\nthree\n" });
  const merge = bob.faults.hold("git merge"), cycle = bob.sync();
  await clock.until(merge.reached);
  await clock.until(assert.rejects(engine.hold("archiving", { operationId: "op", keep: true }), /has not finished its current step/));
  assert.equal(bob.disk.exists(PAUSE), false);
  merge.release();
  assert.equal((await cycle).state, "synced");
  bob.write("notes/b.md", "later\n");
  await bob.sync();
  assert.equal(remote("notes/b.md"), "later\n");
});

test("after a hold was refused the engine still knows its own running step: the next refusal names it, and other actions wait for it", async t => {
  const { team, bob, clock, engine } = await device(t);
  team.lab.push("carol", { [NOTE]: "one\ntwo\nthree\n" });
  const merge = bob.faults.hold("git merge"), cycle = bob.sync(), refused = () => clock.until(assert.rejects(engine.hold("archiving"), /has not finished its current step/));
  await clock.until(merge.reached);
  await refused();
  assert.equal(engine.busy(), true);
  await refused();
  const next = engine.exclusive(() => bob.text(NOTE));
  await clock.advance(31_000);
  merge.release();
  assert.equal((await cycle).state, "synced");
  assert.equal(await clock.until(next), "one\ntwo\nthree\n");
  assert.equal(engine.busy(), false);
});

test("the pause of a member outlasts every hold, and a hold outlasts the member's resume", async t => {
  const { bob, clock, engine, remote } = await device(t);
  await clock.until(engine.pause(0, "bob"));
  bob.write("notes/draft.md", "not yet\n");
  const hold = await clock.until(engine.hold("moving the store", { keep: true }));
  await clock.until(hold.release());
  assert.equal((await bob.sync()).state, "paused");
  assert.equal(bob.status().paused.by, "bob");
  assert.equal(remote("notes/draft.md"), null);
  const next = await clock.until(engine.hold("moving the store", { keep: true }));
  await clock.until(engine.resume());
  assert.deepEqual([bob.status().state, bob.status().paused, bob.status().holds.length], ["paused", null, 1]);
  assert.equal(remote("notes/draft.md"), null);
  await clock.until(next.release());
  await bob.sync();
  assert.equal(remote("notes/draft.md"), "not yet\n");
});

test("what was fetched while a hold began is written into the vault only after it", async t => {
  const { team, bob, clock, engine } = await device(t);
  team.lab.push("carol", { [NOTE]: "one\ntwo\nthree\n" });
  let held = null;
  bob.faults.after("git fetch", {}, async () => { held = engine.hold("archiving"); while (!bob.disk.exists(PAUSE)) await new Promise(resolve => setImmediate(resolve)); });
  assert.equal((await bob.sync()).state, "paused");
  const hold = await clock.until(held);
  assert.equal(bob.text(NOTE), "one\ntwo\n");
  await clock.until(hold.release());
  await bob.sync();
  assert.equal(bob.text(NOTE), "one\ntwo\nthree\n");
});

test("a fetch or a push that hangs ends when something asks sync to stand still, and is made up for afterwards", async t => {
  for (const command of ["fetch", "push"]) {
    const { team, bob, clock, engine, remote } = await device(t), { run } = engine.git;
    if (command === "push") bob.write("notes/b.md", "mine\n"); else team.lab.push("carol", { "notes/b.md": "mine\n" });
    let stopped = 0;
    engine.git.run = (args, options = {}) => (args[0] !== command || stopped ? run(args, options) : new Promise((resolve, reject) => {
      options.signal.addEventListener("abort", () => { stopped += 1; reject(new Error("killed")); });
    }));
    const cycle = bob.sync();
    await clock.advance(15_000);
    const hold = await clock.until(engine.hold("archiving"), { maxMs: 5000 });
    assert.equal((await cycle).state, "paused");
    assert.equal(stopped, 1);
    await clock.until(hold.release());
    assert.equal((await bob.sync()).state, "synced");
    assert.equal(bob.text("notes/b.md"), "mine\n");
    assert.equal(remote("notes/b.md"), "mine\n");
  }
});

test("a Git command that is stopped has ended before its answer comes", async () => {
  const stop = new AbortController();
  let child = null;
  const slow = (file, args, options, done) => (child = execFile(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], options, done));
  const git = createGit({ execFile: slow, cwd: process.cwd(), env: process.env });
  setTimeout(() => stop.abort(), 100);
  await assert.rejects(git.run(["fetch"], { signal: stop.signal }));
  assert.equal(child.signalCode, "SIGTERM");
});

test("after a crash sync waits for the recovery of an interrupted operation, and at most two minutes", async t => {
  for (const recovers of [true, false]) {
    const { bob, clock, remote } = await device(t);
    await clock.until(bob.engine.hold("archiving", { operationId: "op-1" }));
    bob.write("record.json", "planned\n");
    bob.restart();
    bob.start();
    await clock.advance(MINUTE);
    assert.equal(bob.status().state, "paused");
    assert.deepEqual(bob.status().holds.map(({ operationId, dead }) => [operationId, dead]), [["op-1", true]]);
    assert.equal(remote("record.json"), null);
    if (recovers) {
      const hold = await clock.until(bob.engine.hold("archiving", { operationId: "op-1" }));
      await clock.advance(5 * MINUTE);
      assert.equal(remote("record.json"), null);
      bob.write("record.json", "applied\n");
      await clock.until(hold.release());
    }
    await clock.advance(1.5 * MINUTE);
    assert.equal(bob.status().state, "synced");
    assert.equal(remote("record.json"), recovers ? "applied\n" : "planned\n");
    bob.stop();
  }
});

test("work that stopped half way keeps sync waiting until it is done again or the member resumes", async t => {
  const { bob, clock, engine, remote } = await device(t);
  const hold = await clock.until(engine.hold("moving the store", { operationId: "store", keep: true }));
  bob.write("half.md", "half\n");
  hold.leave();
  bob.restart();
  bob.start();
  await clock.advance(30 * MINUTE);
  assert.equal(bob.status().state, "paused");
  assert.equal(remote("half.md"), null);
  await clock.until(bob.engine.resume());
  assert.equal(remote("half.md"), "half\n");
  bob.stop();
});

test("while something holds sync, restoring, discarding and merging files is refused and Git maintenance is put off", async t => {
  const { bob, clock, engine } = await device(t), hold = await clock.until(engine.hold("archiving"));
  bob.remove(NOTE);
  Object.assign(engine, { heldDeletions: new Set([NOTE]), stopped: false });
  for (const act of [() => engine.restoreDeletions(), () => engine.discardHeld(NOTE), () => engine.mergeDeferred(NOTE)]) await clock.until(assert.rejects(act(), /Orbit is changing files right now/));
  assert.equal(await clock.until(engine.maintain({ force: true })), false);
  assert.equal(bob.text(NOTE), null);
  engine.stop();
  await clock.until(hold.release());
  await clock.until(engine.restoreDeletions());
  assert.equal(bob.text(NOTE), "one\ntwo\n");
});

test("an Orbit Sync that was reloaded during a hold waits for its end and then goes on by itself within seconds", async t => {
  const { bob, clock, engine, remote } = await device(t), hold = await clock.until(engine.hold("archiving"));
  bob.write("notes/b.md", "mine\n");
  engine.stop();
  const reloaded = new engine.constructor({ git: engine.git, fs: engine.fs, root: engine.root, clock: engine.clock, settings: ENGINE_SETTINGS });
  t.after(() => reloaded.stop());
  void reloaded.start();
  await clock.advance(5 * MINUTE);
  assert.deepEqual([reloaded.status().state, remote("notes/b.md")], ["paused", null]);
  await clock.until(hold.release());
  await clock.advance(3000);
  assert.deepEqual([reloaded.status().state, remote("notes/b.md")], ["synced", "mine\n"]);
});

test("while the pause file cannot be read, sync waits instead of taking it for missing", async t => {
  const { bob, clock, engine, remote } = await device(t);
  await clock.until(engine.pause(0, "bob"));
  bob.write("notes/draft.md", "not yet\n");
  bob.faults.fail("readFile", { path: PAUSE, code: "EBUSY" });
  assert.equal((await bob.sync()).state, "waiting");
  assert.equal(remote("notes/draft.md"), null);
  assert.equal((await bob.sync()).state, "paused");
  bob.faults.assertUsed();
});

function otherObsidian(t, team, bob) {
  const time = team.clock.device(), runner = createGitRunner(bob.gate, { cwd: bob.folder, env: team.lab.env, now: time.now });
  const sandbox = loader.createSandbox({}, { builtins: { fs: bob.disk.fs }, globals: { ...time.globals(), process: Object.create(process, { pid: { value: process.ppid } }) } });
  const { SyncEngine } = sandbox.source("orbit-sync/src/engine.js"), { createGit: gitOf } = sandbox.source("orbit-sync/src/git.js");
  t.after(() => time.stop());
  const git = gitOf({ execFile: runner.execFile, cwd: bob.folder, binary: "git", env: team.lab.env, clock: time });
  return new SyncEngine({ git, fs: bob.disk.fs.promises, root: bob.folder, clock: time, settings: ENGINE_SETTINGS });
}

test("a pause in one Obsidian is answered only when another Obsidian on the same vault has stopped writing", async t => {
  const { team, bob, clock } = await device(t), other = otherObsidian(t, team, bob);
  team.lab.push("carol", { [NOTE]: "one\ntwo\nthree\n" });
  const merge = bob.faults.hold("git merge"), cycle = bob.sync();
  await clock.until(merge.reached);
  const paused = other.pause(0, "bob");
  await clock.advance(20_000);
  assert.equal(await pending(clock, paused), true);
  merge.release();
  await clock.until(paused);
  assert.equal(bob.text(NOTE), "one\ntwo\nthree\n");
  await cycle;
  assert.equal(other.status().state, "paused");
  assert.equal((await bob.sync()).state, "paused");
  await clock.until(other.resume({ sync: false }));
  assert.equal((await bob.sync()).state, "synced");
});

test("two Obsidians on one vault take turns, and the one that waits says so", async t => {
  const { team, bob, clock } = await device(t), other = otherObsidian(t, team, bob);
  team.lab.push("carol", { [NOTE]: "one\ntwo\nthree\n" });
  const merge = bob.faults.hold("git merge"), cycle = bob.sync();
  await clock.until(merge.reached);
  await clock.until(other.cycle("manual"));
  assert.deepEqual([other.status().state, other.status().message], ["waiting", "Another Obsidian is syncing this vault; this one waits for it."]);
  merge.release();
  assert.equal((await cycle).state, "synced");
  await clock.until(other.cycle("manual"));
  assert.equal(other.status().state, "synced");
  team.noLocks();
});
