import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { test } from "node:test";
import { signal } from "@preact/signals";
import type { Host } from "../../src/ui/host.ts";
import { watchInput } from "../../src/ui/layers.ts";
import { Life, type Around, type Win } from "../../src/ui/life.ts";
import { fakeClock } from "./fakes.ts";

function setting() {
  const errors: string[] = [], clock = fakeClock();
  const around: Around = { win: signal({} as Win), clock, report: error => { errors.push((error as Error).message); } };
  return { errors, clock, life: new Life(around) };
}

test("a life ends everything once, newest first, and one that fails does not keep the others alive", () => {
  const { life, errors } = setting(), order: string[] = [];
  life.own(() => { order.push("first"); });
  life.own(() => { throw new Error("broken"); });
  const early = life.own(() => { order.push("early"); });
  life.own(() => { order.push("last"); });
  early(); early();
  life.end(); life.end();
  assert.deepEqual([order, errors, life.ended], [["early", "last", "first"], ["broken"], true]);
});

test("what arrives after the end is ended at once and starts nothing", () => {
  const { life, clock } = setting(), target = new EventTarget();
  let late = 0, heard = 0;
  life.end();
  life.own(() => { late += 1; });
  life.on(target, "x", () => { heard += 1; });
  life.after(10, () => { heard += 1; });
  life.effect(() => { heard += 1; });
  target.dispatchEvent(new Event("x")); clock.pass(100);
  assert.deepEqual([late, heard, clock.waiting(), life.signal.aborted], [1, 0, 0, true]);
});

test("what is started while a life ends is ended too", () => {
  const { life, clock } = setting(), order: string[] = [];
  life.own(() => { life.own(() => { order.push("late"); }); life.after(5, () => { order.push("never"); }); });
  life.end(); clock.pass(10);
  assert.deepEqual([order, clock.waiting()], [["late"], 0]);
});

test("a child ends with its parent, and a child that ended is no longer held", () => {
  const { life } = setting(), order: string[] = [];
  const child = life.child(), other = life.child();
  child.own(() => { order.push("child"); });
  other.own(() => { order.push("other"); });
  other.end();
  life.end();
  assert.deepEqual([order, child.ended], [["other", "child"], true]);
});

test("listeners, timers and effects are gone at the end", () => {
  const { life, clock } = setting(), target = new EventTarget(), value = signal(0), seen: number[] = [];
  let heard = 0, rang = 0;
  life.on(target, "x", () => { heard += 1; });
  life.after(50, () => { rang += 1; });
  life.after(500, () => { rang += 1; });
  life.effect(() => { seen.push(value.value); });
  target.dispatchEvent(new Event("x")); clock.pass(60); value.value = 1;
  life.end();
  target.dispatchEvent(new Event("x")); clock.pass(1000); value.value = 2;
  assert.deepEqual([heard, rang, seen, clock.waiting()], [1, 1, [0, 1], 0]);
});

test("an error in one reader never reaches the writer of a signal or the other readers", () => {
  const { life, errors } = setting(), value = signal(0), seen: number[] = [];
  life.effect(() => { if (value.value === 1) throw new Error("reader"); });
  life.effect(() => { seen.push(value.value); });
  value.value = 1;
  assert.deepEqual([errors, seen], [["reader"], [0, 1]]);
});

test("watchInput tracks the last input modality without timing out and ends its listeners on pagehide", () => {
  const { life, clock } = setting();
  const host = { clock, life } as unknown as Host;
  const pop = new EventTarget() as unknown as Win;
  const data = watchInput(host, pop) as { byKey?: boolean };
  const listeners = () => [
    getEventListeners(pop as unknown as EventTarget, "keydown").length,
    getEventListeners(pop as unknown as EventTarget, "pointerdown").length,
    getEventListeners(pop as unknown as EventTarget, "pagehide").length,
  ];
  assert.deepEqual(listeners(), [1, 1, 1]);
  assert.equal(data.byKey, false);
  const key = Object.assign(new Event("keydown"), { key: "Enter" });
  (pop as unknown as EventTarget).dispatchEvent(key);
  clock.pass(10_000);
  assert.equal(data.byKey, true, "keyboard modality does not expire with time");
  (pop as unknown as EventTarget).dispatchEvent(new Event("pointerdown"));
  assert.equal(data.byKey, false, "pointerdown switches modality back to pointer");
  (pop as unknown as EventTarget).dispatchEvent(key);
  assert.equal(data.byKey, true);
  (pop as unknown as EventTarget).dispatchEvent(new Event("pagehide"));
  assert.deepEqual(listeners(), [0, 0, 0], "pagehide removes all listeners on the closed window");
  (pop as unknown as EventTarget).dispatchEvent(new Event("pointerdown"));
  assert.equal(data.byKey, true, "closed window entry stops reacting after pagehide");
  life.end();
});

test("life.seen passes rootMargin when given a margin", () => {
  const seenOptions: unknown[] = [];
  const reports: boolean[] = [];
  let disconnected = false;
  class FakeIO {
    readonly #cb: (entries: { isIntersecting: boolean }[]) => void;
    constructor(cb: (entries: { isIntersecting: boolean }[]) => void, opts?: unknown) {
      this.#cb = cb;
      seenOptions.push(opts);
    }
    observe() { this.#cb([{ isIntersecting: true }]); }
    disconnect() { disconnected = true; }
  }
  const clock = fakeClock();
  const life = new Life({ win: signal({ IntersectionObserver: FakeIO } as unknown as Win), clock, report: err => { throw err; } });
  const stop = life.seen({} as Element, v => reports.push(v), 600);
  assert.deepEqual(seenOptions, [{ rootMargin: "600px" }]);
  assert.deepEqual(reports, [true]);
  stop();
  assert.equal(disconnected, true);
  life.end();
});
