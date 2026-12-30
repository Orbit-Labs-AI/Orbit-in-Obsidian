import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { test } from "node:test";
import { signal } from "@preact/signals";
import { Life, type Around, type Win } from "../../../src/ui/life.ts";
import { anyLeafShown, whenTabVisible, type LeafWorkspace, type WatchableLeaf } from "../../../src/ui/shell/visibility.ts";
import { fakeClock } from "../fakes.ts";

class FakeIntersectionObserver {
  readonly #report: (entries: { readonly isIntersecting: boolean }[]) => void;
  readonly targets: unknown[] = [];
  disconnected = false;
  constructor(report: (entries: { readonly isIntersecting: boolean }[]) => void) {
    this.#report = report;
  }
  observe(target: unknown) { this.targets.push(target); }
  unobserve() {}
  disconnect() { this.disconnected = true; }
  seen(isIntersecting: boolean) { this.#report([{ isIntersecting }]); }
}

function fakeWindow(hidden: boolean) {
  const doc = Object.assign(new EventTarget(), { hidden, defaultView: null as unknown });
  const observers: FakeIntersectionObserver[] = [];
  let nextId = 0;
  let requested = 0;
  const queue = new Map<number, () => void>();
  const win = {
    document: doc,
    IntersectionObserver: class extends FakeIntersectionObserver {
      constructor(report: (entries: { readonly isIntersecting: boolean }[]) => void) {
        super(report);
        observers.push(this);
      }
    },
    requestAnimationFrame(run: () => void) {
      requested += 1;
      const id = ++nextId;
      queue.set(id, run);
      return id;
    },
    cancelAnimationFrame(id: number) {
      queue.delete(id);
    },
    flush() {
      const pending = [...queue.values()];
      queue.clear();
      for (const run of pending) run();
    },
    setHidden(value: boolean) {
      doc.hidden = value;
      doc.dispatchEvent(new Event("visibilitychange"));
    },
    get requested() { return requested; },
    get pending() { return queue.size; },
    get listeners() { return getEventListeners(doc, "visibilitychange").length; },
    get observers() { return observers; },
  };
  doc.defaultView = win;
  return win;
}

test("Life.frame spends zero frames while hidden and runs once when shown or moved to a visible window", { tags: ["jobs.visible-work"] }, () => {
  const winA = fakeWindow(true);
  const winB = fakeWindow(false);
  const current = signal(winA as unknown as Win);
  const clock = fakeClock();
  const around: Around = { win: current, clock, report: error => { throw error; } };
  const life = new Life(around);

  let drawn = 0;
  life.frame(() => { drawn += 1; });
  assert.deepEqual([winA.requested, winA.pending, winA.listeners, drawn], [0, 0, 1, 0]);

  winA.setHidden(false);
  assert.deepEqual([winA.requested, winA.pending, winA.listeners, drawn], [1, 1, 0, 0]);
  winA.flush();
  assert.equal(drawn, 1);

  winA.setHidden(true);
  let movedDraw = 0;
  life.frame(() => { movedDraw += 1; });
  assert.deepEqual([winA.requested, winA.listeners, movedDraw], [1, 1, 0]);

  current.value = winB as unknown as Win;
  assert.deepEqual([winA.requested, winA.listeners, winB.requested, movedDraw], [1, 0, 1, 0]);
  winB.flush();
  assert.equal(movedDraw, 1);

  winB.setHidden(true);
  const cancel = life.frame(() => { movedDraw += 1; });
  assert.deepEqual([winB.requested, winB.listeners], [1, 1]);
  cancel();
  assert.deepEqual([winB.requested, winB.listeners, movedDraw], [1, 0, 1]);
  life.end();
});

test("whenTabVisible draws at once when shown, else when an observer sees the element, also after it moves to another window", { tags: ["jobs.visible-work"] }, () => {
  const winA = fakeWindow(false);
  const winB = fakeWindow(true);
  let shown = false;
  let probes = 0;
  const migrations: (() => void)[] = [];
  let migrationReleased = 0;
  const el = {
    ownerDocument: winA.document,
    isShown: () => { probes += 1; return shown; },
    onWindowMigrated: (run: () => void) => {
      migrations.push(run);
      return () => {
        migrationReleased += 1;
        const idx = migrations.indexOf(run);
        if (idx >= 0) migrations.splice(idx, 1);
      };
    },
  };

  const around = { clock: fakeClock(), report: (error: unknown) => { throw error; } };
  let drawn = 0;
  whenTabVisible(around, el, () => {
    drawn += 1;
    winA.requestAnimationFrame(() => {});
  });
  assert.deepEqual([drawn, probes, winA.listeners, winA.observers.length, winA.observers[0]!.targets], [0, 1, 0, 1, [el]]);

  winA.observers[0]!.seen(false);
  assert.deepEqual([drawn, probes], [0, 1]);
  winA.observers[0]!.seen(true);
  assert.deepEqual([drawn, probes, winA.observers[0]!.disconnected, migrationReleased], [1, 1, true, 1]);

  shown = false;
  let secondDraw = 0;
  whenTabVisible(around, el, () => {
    secondDraw += 1;
    (el.ownerDocument === winB.document ? winB : winA).requestAnimationFrame(() => {});
  });
  assert.deepEqual([secondDraw, winA.observers.length, winA.observers[1]!.targets], [0, 2, [el]]);

  el.ownerDocument = winB.document;
  winA.observers[1]!.seen(true);
  assert.equal(secondDraw, 0, "a queued observation from before a silent move cannot show the new tab");
  assert.equal(winB.observers.length, 1);
  for (const run of [...migrations]) run();
  assert.deepEqual([secondDraw, winA.observers[1]!.disconnected, winB.observers.length, winB.observers[0]!.targets], [0, true, 1, [el]]);
  winB.observers[0]!.seen(true);
  assert.deepEqual([secondDraw, winB.observers[0]!.disconnected, migrationReleased], [1, true, 2]);

  shown = false;
  let cancelledDraw = 0;
  const stop = whenTabVisible(around, el, () => { cancelledDraw += 1; });
  const observer = winB.observers[1]!;
  assert.deepEqual([cancelledDraw, observer.targets], [0, [el]]);
  stop();
  assert.equal(observer.disconnected, true);
  observer.seen(true);
  assert.deepEqual([cancelledDraw, migrationReleased], [0, 3]);
});

test("a view is visible only while one of its leaves stands in a window that is not hidden", { tags: ["jobs.visible-work"] }, () => {
  const popout = Object.assign(new EventTarget(), { hidden: true });
  const main = Object.assign(new EventTarget(), { hidden: false });
  const leaf = (doc: EventTarget & { hidden: boolean }, shown: () => boolean) => ({ view: { containerEl: { ownerDocument: doc, isShown: shown } } });
  const workspace = (leaves: readonly { type: string; leaf: WatchableLeaf }[]): LeafWorkspace => ({
    getLeavesOfType: (type: string) => leaves.filter(one => one.type === type).map(one => one.leaf),
  });
  const type = "orbit-detail.side";
  assert.deepEqual([
    anyLeafShown(workspace([{ type, leaf: leaf(popout, () => true) }]), [type]),
    anyLeafShown(workspace([{ type, leaf: leaf(main, () => true) }]), [type]),
    anyLeafShown(workspace([{ type, leaf: leaf(main, () => false) }, { type, leaf: leaf(popout, () => true) }]), [type]),
    anyLeafShown(workspace([{ type: "orbit-other", leaf: leaf(main, () => true) }]), [type]),
  ], [false, true, false, false]);
});
