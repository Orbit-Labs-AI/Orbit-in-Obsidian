import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as realDelay } from "node:timers/promises";

import loader from "../loader.cjs";
import { createMemoryDisk } from "../disk.mjs";
import { DEFAULT_NOW, FRAME_MS, createClock, withTimeZone } from "../clock.mjs";

const START_MS = Date.parse(DEFAULT_NOW);

describe("time that a test moves", () => {
  it("runs due callbacks by time, then by the order they were asked for, with the time each one was due", async () => {
    const clock = createClock();
    const seen = [];
    const note = name => () => seen.push([name, clock.now() - START_MS]);
    clock.setTimeout(note("late"), 30);
    clock.setTimeout(note("first"), 10);
    clock.setTimeout(note("second"), 10);
    clock.setTimeout(() => { clock.setTimeout(note("nested"), 5); }, 10);
    assert.equal(await clock.advance(29), 4);
    assert.deepEqual(seen, [["first", 10], ["second", 10], ["nested", 15]]);
    await clock.advance(1);
    assert.deepEqual(seen.at(-1), ["late", 30]);
  });

  it("lets every promise a callback resolved run before the next callback, as a browser does between two tasks", async () => {
    const clock = createClock();
    const seen = [];
    clock.setTimeout(() => { Promise.resolve().then(() => seen.push("microtask")).then(() => seen.push("second microtask")); }, 5);
    clock.setTimeout(() => seen.push("next timer"), 5);
    await clock.advance(5);
    assert.deepEqual(seen, ["microtask", "second microtask", "next timer"]);
  });

  it("treats a missing, negative or overlong delay as zero, as browsers do", async () => {
    const clock = createClock();
    let ran = 0;
    for (const delay of [undefined, -5, Number.NaN, 2 ** 31, "x"]) clock.setTimeout(() => { ran += 1; }, delay);
    await clock.advance(0);
    assert.equal(ran, 5);
  });

  it("repeats an interval until either clear function drops it", async () => {
    const clock = createClock();
    let ticks = 0;
    const id = clock.setInterval(() => { ticks += 1; }, 100);
    await clock.advance(350);
    assert.equal(ticks, 3);
    clock.clearTimeout(id);
    await clock.advance(1000);
    assert.equal(ticks, 3);
    assert.equal(clock.size, 0);
  });

  it("runs all callbacks of one animation frame together and puts the frames they ask for into the next one", async () => {
    const clock = createClock();
    const seen = [];
    clock.requestAnimationFrame(at => { seen.push(["a", at]); clock.requestAnimationFrame(later => seen.push(["again", later])); });
    clock.requestAnimationFrame(at => seen.push(["b", at]));
    await clock.frame();
    assert.deepEqual(seen, [["a", FRAME_MS], ["b", FRAME_MS]]);
    await clock.frame();
    assert.deepEqual(seen.at(-1), ["again", 2 * FRAME_MS]);
  });

  it("a frame callback cancelled by an earlier callback of the same frame does not run", async () => {
    const clock = createClock();
    const seen = [];
    let second = 0;
    clock.requestAnimationFrame(() => { seen.push("first"); clock.cancelAnimationFrame(second); });
    second = clock.requestAnimationFrame(() => seen.push("second"));
    await clock.frame();
    assert.deepEqual(seen, ["first"]);
  });

  it("calls an idle callback after the tasks that are due, and by its timeout with no time remaining when the window stays busy", async () => {
    const clock = createClock();
    const seen = [];
    clock.requestIdleCallback(deadline => seen.push(["idle", deadline.didTimeout, deadline.timeRemaining() > 0]));
    clock.setTimeout(() => seen.push(["task"]), 1);
    await clock.advance(1);
    assert.deepEqual(seen, [["task"], ["idle", false, true]]);
    clock.hide();
    clock.requestIdleCallback(deadline => seen.push(["late", deadline.didTimeout, deadline.timeRemaining()]), { timeout: 200 });
    await clock.advance(199);
    assert.equal(seen.length, 2);
    await clock.advance(1);
    assert.deepEqual(seen.at(-1), ["late", true, 0]);
  });
});

describe("waiting on the clock", () => {
  it("until() moves the time just as far as a promise needs", async () => {
    const clock = createClock();
    const { sleep } = clock.globals();
    const value = await clock.until((async () => { await sleep(1000); await sleep(500); return clock.now() - START_MS; })());
    assert.equal(value, 1500);
  });

  it("until() names a deadlock: a promise that nothing on the clock can wake fails at once", async () => {
    const clock = createClock();
    await assert.rejects(clock.until(new Promise(() => {})), /can never settle/);
    clock.setTimeout(function saveLater() {}, 5000);
    await assert.rejects(clock.until(new Promise(() => {}), { maxMs: 1000 }), /did not settle within 1000 ms[\s\S]*timeout in 5000 ms: function saveLater/);
  });

  it("a wait inside another wait finishes first, and the outer one does not take the pause between them for a standstill", async () => {
    const clock = createClock();
    const { sleep } = clock.globals();
    const inner = async () => {
      for (let round = 0; round < 3; round += 1) await clock.until(sleep(100));
      await clock.advance(50);
      return clock.now() - START_MS;
    };
    assert.equal(await clock.until(inner()), 350);
  });

  it("until() passes on the rejection of the promise", async () => {
    const clock = createClock();
    const { sleep } = clock.globals();
    await assert.rejects(clock.until(sleep(10).then(() => { throw new Error("refused"); })), /refused/);
  });

  it("drain() runs everything that is planned and refuses to go on for ever", async () => {
    const clock = createClock();
    let left = 3;
    const again = () => { left -= 1; if (left) clock.setTimeout(again, 1000); };
    clock.setTimeout(again, 1000);
    clock.setInterval(() => {}, 700);
    await clock.drain();
    assert.equal(left, 0);
    const forever = () => clock.setTimeout(forever, 1000);
    forever();
    await assert.rejects(clock.drain({ maxMs: 10_000 }), /still planned/);
  });

  it("an error of a callback does not stop the other callbacks and fails the call that moved the time", async () => {
    const clock = createClock();
    let ran = false;
    clock.setTimeout(() => { throw new Error("broken callback"); }, 1);
    clock.setTimeout(() => { ran = true; }, 2);
    await assert.rejects(clock.advance(5), /broken callback/);
    assert.equal(ran, true);
    await clock.advance(5);
  });

  it("waits for real work a part reports, so a timer never overtakes a file that is still being read", async () => {
    const clock = createClock();
    const seen = [];
    clock.setTimeout(() => {
      void clock.track(realDelay(20)).then(() => seen.push("file read"));
    }, 1);
    clock.setTimeout(() => seen.push("next timer"), 2);
    await clock.advance(2);
    assert.deepEqual(seen, ["file read", "next timer"]);
    assert.equal(clock.inFlight, 0);
  });

  it("assertIdle() lists what is still planned with an excerpt of its callback", () => {
    const clock = createClock();
    clock.assertIdle();
    clock.setTimeout(function forgotten() {}, 10_000);
    assert.throws(() => clock.assertIdle(), /timeout in 10000 ms: function forgotten/);
    clock.assertIdle({ allow: ["timeout"] });
  });
});

describe("a computer's clock", () => {
  it("while a Mac sleeps the wall clock moves on, and timers and the monotonic clock stand still", async () => {
    const clock = createClock({ platform: "darwin" });
    const power = [];
    clock.onPower(event => power.push(event));
    let fired = false;
    clock.setTimeout(() => { fired = true; }, 1000);
    clock.sleepComputer(3_600_000);
    assert.equal(clock.now() - START_MS, 3_600_000);
    assert.equal(clock.monotonic(), 0);
    await clock.advance(999);
    assert.equal(fired, false);
    await clock.advance(1);
    assert.equal(fired, true);
    assert.deepEqual(power, ["suspend", "resume"]);
  });

  it("on Windows the monotonic clock counts the sleep, and a timer whose time passed fires at the wake", async () => {
    const clock = createClock({ platform: "win32" });
    let fired = false;
    clock.setTimeout(() => { fired = true; }, 1000);
    clock.sleepComputer(3_600_000);
    assert.equal(clock.monotonic(), 3_600_000);
    await clock.advance(0);
    assert.equal(fired, true);
  });

  it("a corrected wall clock jumps without moving a timer or the monotonic clock", async () => {
    const clock = createClock();
    let fired = false;
    clock.setTimeout(() => { fired = true; }, 1000);
    clock.shiftWallClock(-7_200_000);
    assert.equal(clock.now(), START_MS - 7_200_000);
    await clock.advance(1000);
    assert.equal(fired, true);
    clock.setWallClock("2027-01-01T00:00:00Z");
    assert.equal(clock.now(), Date.UTC(2027, 0, 1));
    assert.equal(clock.monotonic(), 1000);
  });

  it("a hidden window gets no frames and only one round of timers a second", async () => {
    const clock = createClock();
    const seen = [];
    clock.hide();
    clock.requestAnimationFrame(() => seen.push("frame"));
    clock.setTimeout(() => seen.push("timer"), 100);
    await clock.advance(999);
    assert.deepEqual(seen, []);
    await clock.advance(1);
    assert.deepEqual(seen, ["timer"]);
    clock.show();
    await clock.advance(0);
    assert.deepEqual(seen, ["timer", "frame"]);
  });

  it("two devices share the passing of time and differ in what their wall clocks show", async () => {
    const clock = createClock();
    const [ahead, behind] = [clock.device({ offsetMs: 90_000 }), clock.device({ offsetMs: -30_000 })];
    assert.equal(ahead.now() - behind.now(), 120_000);
    await clock.advance(500);
    assert.equal(ahead.now(), START_MS + 90_500);
    assert.equal(ahead.monotonic(), behind.monotonic());
    assert.equal(new (clock.globals({ offsetMs: 90_000 }).Date)().getTime(), START_MS + 90_500);
  });
});

describe("handing the clock to code", () => {
  it("a sandbox gives a product module the clock's timers without touching the process", async () => {
    const clock = createClock();
    const schedule = loader.createSandbox({}, { globals: clock.globals() }).source("orbit-core/runtime/schedule.js");
    assert.equal(typeof schedule.frameBatched, "function");
    assert.notEqual(Date.now(), clock.now());
  });

  it("install() replaces the globals of the process and puts back exactly what was there", async t => {
    const clock = createClock();
    const before = [globalThis.setTimeout, globalThis.Date, Object.hasOwn(globalThis, "requestAnimationFrame")];
    const restore = clock.install(t);
    assert.equal(Date.now(), START_MS);
    let ran = false;
    setTimeout(() => { ran = true; }, 1000);
    await clock.advance(1000);
    assert.equal(ran, true);
    restore();
    assert.deepEqual([globalThis.setTimeout, globalThis.Date, Object.hasOwn(globalThis, "requestAnimationFrame")], before);
  });

  it("a fixture and its helper can install the same clock without leaking it out of the child test", async t => {
    const clock = createClock();
    const before = { Date, setTimeout };
    await t.test("the child installs twice", child => {
      clock.install(child);
      clock.install(child);
      assert.equal(Date.now(), clock.now());
    });
    assert.ok(Date === before.Date, "the child's Date escaped");
    assert.ok(setTimeout === before.setTimeout, "the child's timer escaped");
  });

  it("an early restore leaves the inner clock active and a later restore skips the ended clock", t => {
    const before = { Date, setTimeout };
    const outer = createClock(), inner = createClock({ now: 123 });
    const restoreOuter = outer.install(t);
    const restoreInner = inner.install(t);
    restoreOuter();
    assert.equal(Date.now(), 123);
    assert.ok(setTimeout === inner.setTimeout, "the inner timer is still active");
    restoreInner();
    restoreOuter();
    assert.ok(Date === before.Date && setTimeout === before.setTimeout, "both layers ended");
  });

  it("a failed cleanup registration leaves the process clock untouched", () => {
    const before = { Date, setTimeout };
    const clock = createClock();
    assert.throws(() => clock.install({ after() { throw new Error("test already ended"); } }), /test already ended/);
    assert.ok(Date === before.Date && setTimeout === before.setTimeout, "the unregistered clock escaped");
  });

  it("an installed clock runs queued microtasks in promise order without advancing time", async t => {
    const clock = createClock();
    clock.install(t);
    const seen = [];
    Promise.resolve().then(() => seen.push("first"));
    queueMicrotask(() => seen.push("microtask"));
    Promise.resolve().then(() => seen.push("last"));
    assert.deepEqual(seen, []);
    await Promise.resolve();
    assert.deepEqual(seen, ["first", "microtask", "last"]);
    clock.assertIdle();
  });

  it("its Date behaves as Date does apart from the present time", () => {
    const { Date: Virtual } = createClock().globals();
    assert.equal(new Virtual().toISOString(), DEFAULT_NOW);
    assert.equal(Virtual.now(), START_MS);
    assert.equal(new Virtual("2026-01-02T03:04:05Z").getTime(), Date.UTC(2026, 0, 2, 3, 4, 5));
    assert.equal(Virtual.parse("2026-01-02"), Date.UTC(2026, 0, 2));
    assert.ok(new Virtual() instanceof Date);
    assert.equal(Virtual(), String(new Date(START_MS)), "Date() without new is text");
  });

  it("a date from outside, such as a file's time, is a date to the program as well", () => {
    const clock = createClock();
    const { Date: Virtual } = clock.globals();
    const disk = createMemoryDisk({ "a.md": "text" }, { clock });
    assert.ok(disk.fs.statSync(disk.at("a.md")).mtime instanceof Virtual);
    assert.deepEqual(new Virtual(5), new Date(5));
  });

  it("around a frame it tells who draws, before the callbacks and after them, also when nothing asked for a callback", async () => {
    const clock = createClock();
    const seen = [];
    const off = clock.onFrame({ before: () => seen.push("before"), after: () => seen.push("after") });
    clock.requestAnimationFrame(() => seen.push("callback"));
    await clock.advance(FRAME_MS);
    clock.wantFrame();
    clock.wantFrame();
    assert.equal(clock.size, 0, "a drawn frame is nobody's unfinished work");
    await clock.advance(FRAME_MS);
    off();
    clock.wantFrame();
    await clock.advance(FRAME_MS);
    assert.deepEqual(seen, ["before", "callback", "after", "before", "after"]);
    clock.assertIdle();
  });

  it("tells once that the window was hidden and once that it shows again", () => {
    const clock = createClock();
    const seen = [];
    const off = clock.device().onVisibility(state => seen.push(state));
    clock.hide();
    clock.hide();
    clock.show();
    clock.show();
    off();
    clock.hide();
    assert.deepEqual(seen, ["hidden", "visible"]);
  });

  it("a message channel delivers in a later task, and a closed port delivers nothing", async () => {
    const clock = createClock();
    const { MessageChannel } = clock.globals();
    const seen = [];
    const open = new MessageChannel();
    open.port1.onmessage = event => seen.push(event.data);
    open.port2.postMessage("one");
    await Promise.resolve();
    assert.deepEqual(seen, []);
    await clock.advance(0);
    assert.deepEqual(seen, ["one"]);
    open.port2.postMessage("two");
    open.port1.close();
    await clock.advance(0);
    assert.deepEqual(seen, ["one"]);
  });

  it("withTimeZone() shows local dates as a member elsewhere sees them and restores the zone", async () => {
    const at = Date.UTC(2026, 10, 30, 23, 30);
    const before = process.env.TZ;
    assert.equal(await withTimeZone("Asia/Shanghai", () => new Date(at).getDate()), 1);
    assert.equal(await withTimeZone("America/New_York", () => new Date(at).getDate()), 30);
    assert.equal(process.env.TZ, before);
  });
});
