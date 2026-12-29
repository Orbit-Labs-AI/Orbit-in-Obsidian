import { strict as assert } from "node:assert";
import { test } from "node:test";
import { clock, lacks } from "../../../src/platform/host/clock.ts";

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
