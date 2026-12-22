import { test } from "node:test";
import assert from "node:assert/strict";

import { createClock } from "../../orbit-testkit/clock.mjs";
import { everyCrash } from "../../orbit-testkit/crash.mjs";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";
import { createProgram } from "../../orbit-testkit/program.mjs";
import { explore } from "../../orbit-testkit/schedule.mjs";

const FILE = "orbit-sync.pause", MINUTE = 60_000;
const asked = async file => (await file.look())?.holds.map(({ reason, dead }) => `${reason}${dead ? " (left)" : ""}`) ?? [];

function computer(files = {}) {
  const clock = createClock(), disk = createMemoryDisk(files, { clock }), running = new Set(), log = [];
  let count = 100;
  return {
    clock,
    disk,
    log,
    text: () => disk.text(FILE),
    start({ pid = (count += 1) } = {}) {
      running.add(pid);
      const kill = id => {
        if (!running.has(id)) throw Object.assign(new Error("kill ESRCH"), { code: "ESRCH" });
        return true;
      };
      const program = createProgram({ clock, disk, globals: { process: Object.create(process, { pid: { value: pid }, kill: { value: kill } }) } });
      const { PauseFile, FileLock } = program.source("orbit-sync/src/holds.js");
      const open = Kind => new Kind({ fs: program.fs.promises, clock: program.time, file: disk.at(Kind === FileLock ? "orbit-sync.lock" : FILE), silentMs: MINUTE, log: (...record) => log.push(record) });
      return { pid, pause: open(PauseFile), again: () => open(PauseFile), lock: open(FileLock), quit() { running.delete(pid); program.time.stop(); } };
    },
    reuse: pid => running.add(pid),
    async watch(file, ms, stepMs = 2000) {
      for (let passed = 0; passed < ms; passed += stepMs) {
        await clock.advance(stepMs);
        await clock.until(file.look());
      }
    },
  };
}

test("each owner releases only its own hold, and the member's pause outlasts them all", async () => {
  const { clock, start, text } = computer(), { pause } = start();
  await pause.pause({ until: 0, by: "bob", at: clock.now() });
  const [first, second] = [await pause.hold({ reason: "archiving" }), await pause.hold({ reason: "moving tasks" })];
  assert.deepEqual(await asked(pause), ["archiving", "moving tasks"]);
  await pause.release(first);
  await pause.release(first);
  assert.deepEqual(await asked(pause), ["moving tasks"]);
  await pause.release(second);
  assert.deepEqual(await pause.look(), { paused: { until: 0, by: "bob", at: clock.now() }, holds: [] });
  await pause.resume();
  assert.equal(await pause.look(), null);
  assert.equal(text(), null);
});

test("resuming by hand never ends the hold of work that is still running", async () => {
  const { clock, start } = computer(), { pause } = start();
  await pause.pause({ until: 0, by: "bob", at: clock.now() });
  const token = await pause.hold({ reason: "moving the store", keep: true });
  await pause.resume();
  assert.deepEqual(await asked(pause), ["moving the store"]);
  pause.leave(token);
  assert.deepEqual(await asked(pause), ["moving the store (left)"]);
  await pause.resume();
  assert.equal(await pause.look(), null);
});

test("a timed pause ends on time and takes nothing with it that was written meanwhile", async () => {
  await explore(async ({ program, run }) => {
    const app = program({ files: { [FILE]: JSON.stringify({ until: 1, by: "bob", at: 0 }) } });
    const { PauseFile } = app.source("orbit-sync/src/holds.js");
    const open = () => new PauseFile({ fs: app.fs.promises, clock: app.time, file: app.disk.at(FILE) });
    const engine = open(), caller = open();
    let token = "";
    await Promise.all([
      run("engine", () => engine.look()),
      run("caller", async () => { token = await caller.hold({ reason: "archiving" }); }),
    ]);
    assert.deepEqual(await asked(engine), ["archiving"]);
    await caller.release(token);
    assert.equal(await engine.look(), null);
  }, { runs: 100 });
});

test("holds and pauses that are written at the same moment are all kept", async () => {
  await explore(async ({ program, run }) => {
    const app = program({ files: {} });
    const { PauseFile } = app.source("orbit-sync/src/holds.js");
    const open = () => new PauseFile({ fs: app.fs.promises, clock: app.time, file: app.disk.at(FILE) });
    const files = [open(), open(), open()], tokens = [];
    await Promise.all([
      run("first", async () => tokens.push([files[0], await files[0].hold({ reason: "first" })])),
      run("second", async () => tokens.push([files[1], await files[1].hold({ reason: "second" })])),
      run("member", () => files[2].pause({ until: 0, by: "bob", at: 5 })),
    ]);
    const seen = await files[2].look();
    assert.deepEqual(seen.holds.map(hold => hold.reason).sort(), ["first", "second"]);
    assert.equal(seen.paused.by, "bob");
    for (const [file, token] of tokens) await file.release(token);
  }, { runs: 120 });
});

test("a lock that a crash left on the pause file is taken over by one writer at a time, so no hold is lost", async () => {
  await explore(async ({ program, run }) => {
    const app = program({ files: { [`${FILE}.lock`]: JSON.stringify({ pid: 9_999_991, token: "left behind" }) } });
    const { PauseFile } = app.source("orbit-sync/src/holds.js");
    const open = () => new PauseFile({ fs: app.fs.promises, clock: app.time, file: app.disk.at(FILE) });
    const files = [open(), open()], tokens = await Promise.all(files.map((file, n) => run(`writer ${n}`, () => file.hold({ reason: `hold ${n}` }))));
    assert.deepEqual((await asked(files[0])).sort(), ["hold 0", "hold 1"]);
    for (const [n, file] of files.entries()) await file.release(tokens[n]);
    assert.equal(app.disk.text(`${FILE}.lock`), null);
  }, { runs: 200 });
});

test("a pause that is cut off while it is written is the old one or the new one, never an endless one", async () => {
  const old = JSON.stringify({ until: 5000, by: "bob", at: 1 });
  const open = ({ source, fs, time, disk }) => new (source("orbit-sync/src/holds.js").PauseFile)({ fs: fs.promises, clock: time, file: disk.at(FILE) });
  await everyCrash({
    files: { [FILE]: old },
    run: program => open(program).pause({ until: 9000, by: "bob", at: 2 }),
    check: async program => {
      assert.ok([5000, 9000].includes(JSON.parse(program.disk.text(FILE)).until), program.disk.text(FILE));
      await open(program).pause({ until: 7000, by: "bob", at: 3 });
      assert.equal(JSON.parse(program.disk.text(FILE)).until, 7000);
    },
  });
});

test("a hold of a program that has ended is over at the next start; with an operation it waits up to two minutes for its recovery", async () => {
  const { clock, start, watch, log } = computer(), before = start();
  await before.pause.hold({ reason: "cleaning up" });
  await before.pause.hold({ reason: "archiving", operationId: "op-1" });
  before.quit();
  const { pause } = start();
  assert.deepEqual(await clock.until(asked(pause)), ["archiving (left)"]);
  await watch(pause, 1.8 * MINUTE);
  assert.deepEqual(await asked(pause), ["archiving (left)"]);
  await watch(pause, 0.4 * MINUTE);
  assert.equal(await pause.look(), null);
  assert.deepEqual(log.map(([, event, data]) => [event, data.reason]), [["sync.hold-ended", "cleaning up"], ["sync.hold-ended", "archiving"]]);
});

test("the two minutes for a recovery do not pass while the computer sleeps", async () => {
  const { clock, start, watch } = computer(), before = start();
  await before.pause.hold({ reason: "archiving", operationId: "op-1" });
  before.quit();
  const { pause } = start();
  await watch(pause, MINUTE);
  clock.sleepComputer(8 * 60 * MINUTE);
  await watch(pause, 0.5 * MINUTE);
  assert.deepEqual(await asked(pause), ["archiving (left)"]);
});

test("a recovery takes the hold of its operation over and ends it", async () => {
  const { start, text } = computer(), before = start();
  await before.pause.hold({ reason: "archiving", operationId: "op-1" });
  before.quit();
  const { pause } = start(), token = await pause.hold({ reason: "archiving", operationId: "op-1" });
  assert.deepEqual(await asked(pause), ["archiving"]);
  await pause.release(token);
  assert.equal(text(), null);
});

test("releasing by operation ends what was left behind and never what still runs", async () => {
  const { start } = computer(), before = start();
  await before.pause.hold({ reason: "archiving", operationId: "op-1" });
  before.quit();
  const { pause } = start(), token = await pause.hold({ reason: "restoring", operationId: "op-2" });
  await pause.releaseOperation("op-1");
  await pause.releaseOperation("op-2");
  assert.deepEqual(await asked(pause), ["restoring"]);
  await pause.release(token);
});

test("a hold that must be kept waits for days, until the work is done again or the member resumes", async () => {
  const { start, watch, clock } = computer(), before = start();
  await before.pause.hold({ reason: "moving the store", operationId: "store", keep: true });
  before.quit();
  const { pause } = start();
  await watch(pause, 5 * MINUTE);
  clock.sleepComputer(3 * 24 * 60 * MINUTE);
  await watch(pause, 5 * MINUTE);
  assert.deepEqual(await asked(pause), ["moving the store (left)"]);
  await pause.resume();
  assert.equal(await pause.look(), null);
});

test("a hold of another running Obsidian lasts as long as that one shows signs of life", async () => {
  const { start, watch, clock } = computer(), other = start(), here = start();
  const token = await other.pause.hold({ reason: "archiving" });
  await watch(here.pause, 10 * MINUTE);
  clock.sleepComputer(60 * MINUTE);
  await watch(here.pause, 5 * MINUTE);
  assert.deepEqual(await asked(here.pause), ["archiving"]);
  await other.pause.release(token);
  assert.equal(await here.pause.look(), null);
});

test("a hold whose process number now belongs to another program ends after two minutes", async () => {
  const { start, watch, reuse } = computer(), before = start();
  await before.pause.hold({ reason: "archiving" });
  before.quit();
  reuse(before.pid);
  const { pause } = start();
  await watch(pause, 1.5 * MINUTE);
  assert.deepEqual(await asked(pause), ["archiving"]);
  await watch(pause, MINUTE);
  assert.equal(await pause.look(), null);
});

test("a hold that could not be taken out of the file ends as soon as the file can be written again", async () => {
  const { clock, disk, start, text } = computer(), { pause } = start();
  const token = await pause.hold({ reason: "moving the store", operationId: "store", keep: true });
  disk.faults.fail("writes", { path: /orbit-sync\.pause/, times: 4, code: "ENOSPC" });
  await clock.until(pause.release(token));
  assert.notEqual(text(), null);
  assert.equal(await clock.until(pause.look()), null);
  assert.notEqual(text(), null);
  assert.equal(await clock.until(pause.look()), null);
  assert.equal(text(), null);
  disk.faults.assertUsed();
});

test("a pause file that cannot be read is no missing pause file", async () => {
  const { clock, disk, start } = computer(), { pause } = start();
  await pause.pause({ until: 0, by: "bob", at: 1 });
  disk.faults.fail("readFile", { path: FILE, code: "EBUSY" });
  await assert.rejects(pause.look(), { code: "EBUSY" });
  assert.equal((await pause.look()).paused.by, "bob");
  disk.faults.fail("readFile", { path: FILE, code: "EBUSY", times: 3 });
  const token = await clock.until(pause.hold({ reason: "archiving" }));
  assert.equal((await pause.look()).paused.by, "bob");
  await pause.release(token);
});

test("the pause file of an earlier build, an empty one and a damaged one pause until somebody resumes", async () => {
  for (const [text, until] of [[JSON.stringify({ until: 0, by: "bob", at: 7 }), 0], ["", 0], ["{\"until\": 12", 0]]) {
    const { start } = computer({ [FILE]: text }), { pause } = start();
    const seen = await pause.look();
    assert.equal(seen.paused.until, until);
    assert.ok(seen.paused.at > 0);
    await pause.resume();
    assert.equal(await pause.look(), null);
  }
});

test("an earlier build reads the file of this one as a pause", async () => {
  const { clock, start, text } = computer(), { pause } = start();
  const token = await pause.hold({ reason: "archiving" });
  assert.equal(Number(JSON.parse(text()).until) || 0, 0);
  await pause.pause({ until: clock.now() + MINUTE, by: "bob", at: clock.now() });
  assert.equal(JSON.parse(text()).until, clock.now() + MINUTE);
  await pause.release(token);
  assert.deepEqual(JSON.parse(text()), { until: clock.now() + MINUTE, by: "bob", at: clock.now() });
});

test("only one program at a time has the vault, and the next one gets it when the first is done", async () => {
  const { clock, start, disk } = computer(), [first, second] = [start(), start()];
  const free = await first.lock.take();
  assert.equal(await second.lock.take(0), null);
  const next = second.lock.take();
  await clock.advance(5 * MINUTE);
  assert.equal(await Promise.race([next.then(() => "taken"), clock.settle().then(() => "waiting")]), "waiting");
  await free();
  const done = await clock.until(next, { maxMs: 500 });
  assert.equal(await first.lock.take(0), null);
  await done();
  assert.equal(disk.text("orbit-sync.lock"), null);
});

test("a vault lock that a program left behind is taken over: at once when it has ended, after a minute when its number is in use", async () => {
  const { clock, start, reuse } = computer(), first = start();
  await first.lock.take();
  first.quit();
  const second = start();
  assert.equal(typeof await second.lock.take(0), "function");
  second.quit();
  reuse(second.pid);
  const third = start();
  assert.equal(await clock.until(third.lock.take(30_000)), null);
  assert.equal(typeof await clock.until(third.lock.take(60_000)), "function");
});

test("after the window was reloaded, its earlier lock and holds count as left behind although the process number is the same", async () => {
  const { start } = computer(), before = start();
  await before.lock.take();
  await before.pause.hold({ reason: "archiving", operationId: "op-1" });
  const after = start({ pid: before.pid });
  assert.equal(typeof await after.lock.take(0), "function");
  assert.deepEqual(await asked(after.pause), ["archiving (left)"]);
});
