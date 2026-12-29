import { strict as assert } from "node:assert";
import { test, type TestContext } from "node:test";
import { Orbit } from "../../../src/kernel/index.ts";
import { clock, lacks } from "../../../src/platform/host/clock.ts";
import { Device, World } from "../../kit/world/world.ts";

test("a quiet hour schedules no wake-up; only a real wake or clock change calls back", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const page = new EventTarget(), win = new EventTarget(), life = new AbortController();
  const time = clock(win, page, life.signal);
  let calls = 0;
  time.woke(() => calls++, life.signal);
  t.mock.timers.tick(3_600_000);
  assert.equal(calls, 0);
  page.dispatchEvent(new Event("resume"));
  assert.equal(calls, 1);
  win.dispatchEvent(new Event("timechange"));
  assert.equal(calls, 2);
  const waiting = time.wait(5_000, life.signal);
  life.abort();
  await waiting;
  page.dispatchEvent(new Event("resume"));
  assert.equal(calls, 2);
});

test("only a phone checks the log on a routine return to a visible window", t => {
  t.mock.timers.enable({ apis: ["Date"] });
  for (const mobile of [false, true]) {
    const page = new EventTarget(), win = new EventTarget(), life = new AbortController();
    const time = clock(win, page, life.signal, mobile);
    let calls = 0;
    time.woke(() => calls++, life.signal);
    page.dispatchEvent(new Event("visibilitychange"));
    assert.equal(calls, Number(mobile));
    t.mock.timers.tick(5_000);
    win.dispatchEvent(new Event("focus"));
    assert.equal(calls, Number(mobile) + 1);
    life.abort();
  }
});

test("a suspended startup wakes once on return, again on reconnect, and never after unload", { tags: ["sync.wake"] }, t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  for (const mobile of [true, false]) {
    const page = Object.assign(new EventTarget(), { hidden: true }), win = new EventTarget(), life = new AbortController();
    const time = clock(win, page, life.signal, mobile);
    let wakes = 0;
    time.woke(() => wakes++, life.signal);
    page.dispatchEvent(new Event("resume"));
    win.dispatchEvent(new Event("online"));
    assert.equal(wakes, 0);
    t.mock.timers.tick(60_000);
    page.hidden = false;
    page.dispatchEvent(new Event("visibilitychange"));
    for (const event of ["focus", "pageshow", "online"]) win.dispatchEvent(new Event(event));
    page.dispatchEvent(new Event("resume"));
    assert.equal(wakes, 1);
    t.mock.timers.tick(1_000);
    win.dispatchEvent(new Event("online"));
    assert.equal(wakes, 2);
    t.mock.timers.tick(1_000);
    win.dispatchEvent(new Event("focus"));
    assert.equal(wakes, 3);
    life.abort();
    t.mock.timers.tick(1_000);
    win.dispatchEvent(new Event("pageshow"));
    page.dispatchEvent(new Event("resume"));
    assert.equal(wakes, 3);
  }
});

test("hiding during the first frame releases startup without waiting for a visible frame", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const page = Object.assign(new EventTarget(), { hidden: false }), life = new AbortController();
  const time = clock(new EventTarget(), page, life.signal);
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  let cancelled = 0, frames = 0;
  Object.assign(globalThis, { requestAnimationFrame: () => 7, cancelAnimationFrame: (handle: number) => { cancelled = handle; } });
  try {
    void time.frame().then(() => frames++);
    page.hidden = true;
    page.dispatchEvent(new Event("visibilitychange"));
    t.mock.timers.tick(1);
    await Promise.resolve();
    assert.equal(cancelled, 7);
    assert.equal(frames, 1);
    const hidden = time.frame();
    t.mock.timers.tick(1);
    await hidden;
  } finally {
    life.abort();
    for (const key of ["requestAnimationFrame", "cancelAnimationFrame"] as const) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("a wake listener that ends the window cannot wake a disposed neighbour", t => {
  const page = new EventTarget(), life = new AbortController();
  const time = clock(new EventTarget(), page, life.signal);
  time.woke(() => life.abort(), t.signal);
  let woke = false;
  time.woke(() => { woke = true; }, t.signal);
  page.dispatchEvent(new Event("resume"));
  assert.equal(woke, false);
});

test("a wait longer than the platform timer limit does not fire early", async t => {
  const delays: number[] = [], life = new AbortController();
  t.mock.method(globalThis, "setTimeout", (done: () => void, ms: number) => { delays.push(ms); queueMicrotask(done); });
  const time = clock(new EventTarget(), new EventTarget(), life.signal);
  await time.wait(2_147_483_650, life.signal);
  assert.deepEqual(delays, [2_147_483_647, 3]);
  life.abort();
});

test("on an old engine the missing feature check itself works in both languages", t => {
  t.mock.method(Promise, "withResolvers", () => { throw new Error("cannot call"); });
  const descriptor = Object.getOwnPropertyDescriptor(Map, "groupBy")!;
  try {
    Object.defineProperty(Map, "groupBy", { value: undefined });
    const missing = lacks();
    assert.match(missing!.zh, /更新/);
    assert.match(missing!.en, /[Uu]pdate/);
  } finally { Object.defineProperty(Map, "groupBy", descriptor); }
});

function watchTimers(t: TestContext) {
  const active = new Map<number, { ms: number; fire(): void }>();
  let next = 0;
  t.mock.method(globalThis, "setTimeout", (run: () => void, ms: number) => {
    const handle = ++next;
    active.set(handle, { ms, fire() { active.delete(handle); run(); } });
    return handle as unknown as ReturnType<typeof setTimeout>;
  });
  t.mock.method(globalThis, "clearTimeout", (handle: number) => { active.delete(handle); });
  return active;
}

function stubAnimationFrames(t: TestContext, request: (finish: () => void) => number, cancel: (id: number) => void = () => {}) {
  const saved = (["requestAnimationFrame", "cancelAnimationFrame"] as const)
    .map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  Object.assign(globalThis, { requestAnimationFrame: request, cancelAnimationFrame: cancel });
  t.after(() => {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
}

test("a frame that arrives on the next animation frame clears its fallback timer", async t => {
  const timers = watchTimers(t);
  let arrived: (() => void) | undefined, cancelled = 0;
  stubAnimationFrames(t, finish => { arrived = finish; return 9; }, id => { cancelled = id; });
  const page = Object.assign(new EventTarget(), { hidden: false }), life = new AbortController();
  const time = clock(new EventTarget(), page, life.signal);
  let resolved = 0;
  const frame = time.frame().then(() => resolved++);
  assert.equal(timers.size, 1);
  arrived!();
  await frame;
  assert.deepEqual([resolved, timers.size, cancelled], [1, 0, 0]);
  life.abort();
});

test("a visible window whose animation frames stall still resolves the frame within the fallback time", async t => {
  const timers = watchTimers(t);
  let arrived: (() => void) | undefined, cancelled = 0;
  stubAnimationFrames(t, finish => { arrived = finish; return 11; }, id => { cancelled = id; });
  const page = Object.assign(new EventTarget(), { hidden: false }), life = new AbortController();
  const time = clock(new EventTarget(), page, life.signal);
  let resolved = 0;
  const frame = time.frame().then(() => resolved++);
  const [pending] = [...timers.values()];
  assert.ok(pending, "the frame waits on a bounded timer as well");
  assert.ok(pending.ms > 0 && pending.ms <= 250, `fallback bound is ${pending.ms} ms`);
  assert.equal(resolved, 0);
  pending.fire();
  await frame;
  assert.deepEqual([resolved, timers.size, cancelled], [1, 0, 11]);
  arrived!();
  await Promise.resolve();
  assert.equal(resolved, 1);
  life.abort();
});

test("ending the window or hiding it cancels both the animation frame and its fallback timer", async t => {
  const timers = watchTimers(t);
  const cancelled: number[] = [];
  let asked = 0;
  stubAnimationFrames(t, () => ++asked, id => { cancelled.push(id); });
  for (const reason of ["visibility", "abort"] as const) {
    const page = Object.assign(new EventTarget(), { hidden: false }), life = new AbortController();
    const time = clock(new EventTarget(), page, life.signal);
    let resolved = 0;
    const frame = time.frame().then(() => resolved++);
    assert.equal(timers.size, 1);
    if (reason === "visibility") {
      page.hidden = true;
      page.dispatchEvent(new Event("visibilitychange"));
    } else life.abort();
    await frame;
    assert.deepEqual([resolved, timers.size], [1, 0]);
  }
  assert.deepEqual(cancelled, [1, 2]);
});

test("orbit.still() comes back when a frame waits on an animation frame that never arrives", async t => {
  const timers = watchTimers(t);
  stubAnimationFrames(t, () => 5);
  const page = Object.assign(new EventTarget(), { hidden: false }), life = new AbortController();
  const time = clock(new EventTarget(), page, life.signal);
  const world = new World(5), device = new Device(world, []);
  const base = device.clock;
  let stalled = false;
  const host = { ...device.host(), clock: { ...base, frame: () => stalled ? time.frame() : base.frame() } };
  const orbit = await world.finish(Orbit.open(host, [], device.setup()));
  await world.finish(orbit.caughtUp());
  stalled = true;
  let told = false;
  orbit.work.frame("late", () => { told = true; });
  assert.equal(timers.size, 1);
  const settled = orbit.still();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(timers.size, 2);
  for (const timer of [...timers.values()]) timer.fire();
  await settled;
  assert.deepEqual([told, timers.size, orbit.work.open.frames], [true, 0, 0]);
  stalled = false;
  await orbit.close();
  life.abort();
});
