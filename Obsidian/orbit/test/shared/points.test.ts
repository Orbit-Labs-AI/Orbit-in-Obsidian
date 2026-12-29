import assert from "node:assert/strict";
import { test } from "node:test";
import { watchItems, watchPoint } from "../../src/shared/points.ts";

const feature = { tags: ["runtime.provider-ownership"] };
type Entry = { code: string | undefined; load(): Promise<string> };

function providers() {
  const life = new AbortController(), shown: (string | undefined)[] = [];
  let emit!: (items: Entry[]) => void, stops = 0;
  const from = {
    signal: life.signal,
    items(_: { code?: string }, tell: typeof emit) { emit = tell; return () => { stops++; }; },
  };
  const watch = watchPoint(from, {} as { code?: string }, value => shown.push(value));
  return { life, shown, watch, emit, stops: () => stops };
}

test("the first answer waits for the current provider, not a superseded one", feature, async () => {
  const { watch, emit, shown, life, stops } = providers();
  const old = Promise.withResolvers<string>(), next = Promise.withResolvers<string>();
  let ready = false;
  void watch.ready.then(() => { ready = true; });
  emit([{ code: undefined, load: () => old.promise }]);
  emit([{ code: undefined, load: () => next.promise }]);
  old.resolve("old");
  await old.promise;
  await Promise.resolve();
  assert.equal(ready, false);
  assert.equal(watch.known, false);
  next.resolve("new");
  await watch.ready;
  assert.deepEqual(shown, ["new"]);
  emit([]);
  assert.equal(watch.now, undefined);
  assert.deepEqual(shown, ["new", undefined]);
  life.abort();
  watch.dispose();
  assert.equal(stops(), 1);
});

test("stopping during load releases readers without publishing; a failed provider can be replaced", feature, async () => {
  const { watch, emit, shown } = providers();
  emit([{ code: undefined, load: async () => { throw new Error("unavailable"); } }]);
  await watch.ready;
  assert.equal(watch.now, undefined);
  emit([{ code: "recovered", load: async () => "unexpected" }]);
  const loading = Promise.withResolvers<string>();
  emit([{ code: undefined, load: () => loading.promise }]);
  watch.dispose();
  loading.resolve("stopped");
  await loading.promise;
  assert.deepEqual(shown, ["recovered", undefined]);
});

test("a list reports owner changes with their caller, never after disposal", feature, () => {
  let emit!: (items: readonly string[], caller: string) => void;
  const changes: string[] = [];
  const list = watchItems<string, string>(new AbortController().signal, show => {
    emit = show;
    return () => {};
  }, (items, before, caller) => changes.push([caller, ...before, ...items].join(" ")));
  emit(["first"], "init");
  emit(["second"], "owner");
  list.dispose();
  emit(["late"], "removed");
  assert.deepEqual(list.now, ["second"]);
  assert.deepEqual(changes, ["owner first second"]);
});

test("aborting before the first list resolves ready and ends the subscription once", feature, async () => {
  const life = new AbortController();
  let stops = 0;
  const list = watchItems<string>(life.signal, () => () => { stops++; });
  life.abort();
  await list.ready;
  list.dispose();
  assert.deepEqual(list.now, []);
  assert.equal(stops, 1);
});

test("reloading a settled provider resets ready until the new load settles", feature, async () => {
  const { watch, emit, shown } = providers();
  emit([{ code: "first", load: async () => "first" }]);
  await watch.ready;
  assert.equal(watch.known, true);
  assert.equal(watch.now, "first");

  const next = Promise.withResolvers<string>();
  emit([{ code: undefined, load: () => next.promise }]);
  assert.equal(watch.known, false);
  let settled = false;
  void watch.ready.then(() => { settled = true; });
  await Promise.resolve();
  assert.equal(settled, false);

  next.resolve("second");
  await watch.ready;
  assert.equal(watch.known, true);
  assert.equal(watch.now, "second");
  assert.deepEqual(shown, ["first", undefined, "second"]);
});
