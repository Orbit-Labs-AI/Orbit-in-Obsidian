import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { test } from "node:test";
import { signal } from "@preact/signals";
import { Life, type Around, type Win } from "../../../src/ui/life.ts";
import { anyLeafShown, whenTabVisible, type LeafWorkspace, type WatchableLeaf } from "../../../src/ui/shell/visibility.ts";
import { fakeClock } from "../fakes.ts";

function fakeWindow(hidden: boolean) {
  const doc = Object.assign(new EventTarget(), { hidden });
  let nextId = 0;
  let requested = 0;
  const queue = new Map<number, () => void>();
  const win = {
    document: doc,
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
  };
  return win;
}

function fakeWorkspace() {
  const listeners = new Map<string, Set<() => void>>();
  return {
    on(name: string, run: () => void) {
      const set = listeners.get(name) ?? new Set<() => void>();
      set.add(run);
      listeners.set(name, set);
      return { name, run };
    },
    offref(ref: unknown) {
      const { name, run } = ref as { name: string; run: () => void };
      listeners.get(name)?.delete(run);
    },
    emit(name: string) {
      for (const run of [...(listeners.get(name) ?? [])]) run();
    },
    get count() {
      let total = 0;
      for (const set of listeners.values()) total += set.size;
      return total;
    },
  };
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

test("whenTabVisible waits for visibilitychange, layout events or window migration before drawing", { tags: ["jobs.visible-work"] }, () => {
  const winA = fakeWindow(false);
  const winB = fakeWindow(true);
  const workspace = fakeWorkspace();
  let shown = false;
  const migrations: (() => void)[] = [];
  let migrationReleased = 0;
  const el = {
    ownerDocument: winA.document,
    isShown: () => shown,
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
  whenTabVisible(around, el, workspace, () => {
    drawn += 1;
    winA.requestAnimationFrame(() => {});
  });
  assert.deepEqual([drawn, winA.requested, winA.listeners, workspace.count], [0, 0, 1, 3]);

  shown = true;
  workspace.emit("active-leaf-change");
  assert.deepEqual([drawn, winA.requested, winA.listeners, workspace.count, migrationReleased], [1, 1, 0, 0, 1]);

  shown = false;
  let secondDraw = 0;
  whenTabVisible(around, el, workspace, () => {
    secondDraw += 1;
    (el.ownerDocument === winB.document ? winB : winA).requestAnimationFrame(() => {});
  });
  assert.deepEqual([secondDraw, winA.requested, winB.requested, winA.listeners], [0, 1, 0, 1]);

  el.ownerDocument = winB.document;
  shown = true;
  for (const run of [...migrations]) run();
  assert.deepEqual([secondDraw, winA.listeners, winB.listeners, winB.requested], [0, 0, 1, 0]);

  winB.setHidden(false);
  assert.deepEqual([secondDraw, winA.listeners, winB.listeners, winB.requested, workspace.count, migrationReleased], [1, 0, 0, 1, 0, 2]);

  shown = false;
  let cancelledDraw = 0;
  const stop = whenTabVisible(around, el, workspace, () => { cancelledDraw += 1; });
  assert.equal(workspace.count, 3);
  stop();
  shown = true;
  workspace.emit("layout-change");
  assert.deepEqual([cancelledDraw, workspace.count, winB.listeners, migrationReleased], [0, 0, 0, 3]);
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
