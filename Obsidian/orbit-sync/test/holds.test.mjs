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
  const token = await pause.hold({ reason: "moving the store", operationId: "store" });
  await pause.resume();
  assert.deepEqual(await asked(pause), ["moving the store"]);
  pause.leave(token);
  assert.deepEqual(await asked(pause), ["moving the store (left)"]);
  await pause.resume();
  assert.equal(await pause.look(), null);
});

test("whoever ends their own pause does not share an interrupted operation with it: that takes a second resume, when only the operation holds sync", async () => {
  for (const until of [0, 60 * MINUTE]) {
    const { clock, start } = computer(), before = start();
    await before.pause.hold({ reason: "archiving", operationId: "op-1" });
    before.quit();
    const { pause } = start();
    await pause.pause({ until: until && clock.now() + until, by: "bob", at: clock.now() });
    await pause.resume();
    assert.deepEqual([(await pause.look()).paused, await asked(pause)], [null, ["archiving (left)"]]);
    await pause.resume();
    assert.equal(await pause.look(), null);
  }
  const { clock, start } = computer(), before = start();
  await before.pause.hold({ reason: "archiving", operationId: "op-1" });
  before.quit();
  const { pause } = start();
  await pause.pause({ until: clock.now() + MINUTE, by: "bob", at: clock.now() });
  await clock.advance(2 * MINUTE);
  await pause.resume();
  assert.equal(await pause.look(), null, "a pause that is over does not count");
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

test("a hold of a program that has ended is over at the next start; the hold of an operation waits for days, until the operation is over or the member resumes", async () => {
  const { clock, start, watch, log } = computer(), before = start();
  await before.pause.hold({ reason: "cleaning up" });
  await before.pause.hold({ reason: "archiving", operationId: "op-1" });
  await before.pause.hold({ reason: "moving the store", operationId: "store" });
  before.quit();
  const { pause } = start();
  assert.deepEqual(await clock.until(asked(pause)), ["archiving (left)", "moving the store (left)"]);
  await watch(pause, 5 * MINUTE);
  clock.sleepComputer(3 * 24 * 60 * MINUTE);
  await watch(pause, 5 * MINUTE);
  assert.deepEqual(await asked(pause), ["archiving (left)", "moving the store (left)"]);
  await pause.releaseOperation("op-1");
  assert.deepEqual(await asked(pause), ["moving the store (left)"]);
  await pause.resume();
  assert.equal(await pause.look(), null);
  assert.deepEqual(log.map(([, event, data]) => [event, data.reason]), [["sync.hold-ended", "cleaning up"]]);
});

test("a refused retry takes back only its own hold: what an interrupted operation left behind still stops sync", async () => {
  for (const full of [false, true]) {
    const { clock, disk, start, text } = computer(), before = start();
    await before.pause.hold({ reason: "archiving", operationId: "op-1" });
    before.quit();
    const { pause } = start(), token = await pause.hold({ reason: "archiving", operationId: "op-1" });
    assert.deepEqual(await asked(pause), ["archiving"]);
    if (full) disk.faults.fail("writes", { path: /orbit-sync\.pause/, times: 4, code: "ENOSPC" });
    await clock.until(pause.withdraw(token));
    for (let looks = 0; looks < 3; looks += 1) assert.deepEqual(await clock.until(asked(pause)), ["archiving (left)"]);
    assert.equal(JSON.parse(text()).holds.length, 1);
    disk.faults.assertUsed();
  }
});

test("retries that stop half way again and again leave one hold behind and not one each, and the end of the operation ends them all", async () => {
  const { start, text } = computer(), { pause } = start();
  for (let tries = 0; tries < 5; tries += 1) pause.leave(await pause.hold({ reason: "archiving", operationId: "op-1" }));
  assert.deepEqual(await asked(pause), ["archiving (left)"]);
  assert.ok(JSON.parse(text()).holds.length <= 2, text());
  const [slow, last] = [await pause.hold({ reason: "archiving", operationId: "op-1" }), await pause.hold({ reason: "archiving", operationId: "op-1" })];
  assert.deepEqual(await asked(pause), ["archiving"]);
  pause.leave(slow);
  await pause.release(last);
  assert.equal(text(), null);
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

test("a hold whose process number now belongs to another program counts as left behind after two minutes in which the computer is awake", async () => {
  for (const [operationId, after] of [["", []], ["op-1", ["archiving (left)"]]]) {
    const { clock, start, watch, reuse } = computer(), before = start();
    await before.pause.hold({ reason: "archiving", operationId });
    before.quit();
    reuse(before.pid);
    const { pause } = start();
    await watch(pause, MINUTE);
    clock.sleepComputer(8 * 60 * MINUTE);
    await watch(pause, 0.5 * MINUTE);
    assert.deepEqual(await asked(pause), ["archiving"]);
    await watch(pause, MINUTE);
    assert.deepEqual(await asked(pause), after);
  }
});

test("a hold that could not be taken out of the file ends as soon as the file can be written again, with what the operation left behind before", async () => {
  const { clock, disk, start, text } = computer(), before = start();
  await before.pause.hold({ reason: "moving the store", operationId: "store" });
  before.quit();
  const { pause } = start(), token = await pause.hold({ reason: "moving the store", operationId: "store" });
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
