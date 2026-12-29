import assert from "node:assert/strict";
import { test } from "node:test";
import { effect, signal } from "@preact/signals";
import { one, shape, text, whole, type Json } from "../../src/kernel/index.ts";
import { long } from "../../src/ui/long.ts";
import { Looks } from "../../src/ui/shell/looks.ts";
import type { Ground } from "../../src/ui/component.ts";
import type { Host } from "../../src/ui/host.ts";
import { Life, type Win } from "../../src/ui/life.ts";
import { bindSurface, createSurface, type KernelScreen, type KernelStay } from "../../src/ui/surface.ts";
import type { Language, Words } from "../../src/ui/words.ts";
import { fakeClock, fakeKeep, fakeFrame } from "./fakes.ts";

function fakeHost() {
  const language = signal<Language>("zh"), errors: string[] = [], clock = fakeClock();
  const around = { win: signal({} as Win), clock, report: (e: unknown) => host.report(e) };
  const host: Host = {
    ...fakeFrame(),
    get home() { return ground; },
    life: new Life(around),
    language,
    clock,
    keep: fakeKeep(),
    icon: () => null,
    keys: () => () => {},
    front: () => ({ elements: [], presses: "", bars: [] }),
    above: () => false,
    report: error => { errors.push(error instanceof Error ? error.message : String(error)); },
  };
  const ground: Ground = { ...around, host, view: host.life };
  return { host, language, errors, ground, life: new Life(around) };
}

function fakeKernel() {
  const screenStop = new AbortController(), moduleStop = new AbortController();
  const stayStop = AbortSignal.any([screenStop.signal, moduleStop.signal]);
  const titles: string[] = [], leavingCbs: (() => void)[] = [];
  let closed = 0;
  const active = { live: 0, settings: 0, rights: 0, items: 0, answer: 0, running: 0, modules: 0 };
  const livePushers: { query: unknown; push(rows: readonly unknown[]): void }[] = [];
  const settingValues = new Map<unknown, unknown>();
  const settingListeners = new Set<() => void>();
  const rightsListeners = new Set<() => void>();
  const itemListeners = new Set<(items: readonly unknown[]) => void>();
  const answerPushers: { input: unknown; ok(v: unknown): void; fail(e: unknown): void }[] = [];
  const runningListeners = new Set<(w: readonly unknown[]) => void>();
  const moduleListeners = new Set<(m: readonly unknown[]) => void>();
  let allowed = true;

  const screen: KernelScreen = {
    el: {} as HTMLElement,
    signal: screenStop.signal,
    input: { id: "T-1" },
    title: words => { titles.push(words); },
    close: () => { closed += 1; screenStop.abort(); },
    pressed: () => undefined,
  };

  const stay: KernelStay = {
    signal: stayStop,
    leaving: cb => { leavingCbs.push(() => { void cb(); }); },
    setting: <T>(of: { readonly normal: T }) => (settingValues.has(of) ? settingValues.get(of) : of.normal) as T,
    live: <R>(_of: unknown, question: unknown, show: (rows: readonly R[], change: unknown) => void) => {
      active.live += 1;
      const entry = { query: question, push: (rows: readonly unknown[]) => show(rows as readonly R[], {}) };
      livePushers.push(entry);
      return () => { active.live -= 1; };
    },
    settings: (_of, show) => {
      active.settings += 1;
      settingListeners.add(show);
      return () => { active.settings -= 1; settingListeners.delete(show); };
    },
    rights: show => {
      active.rights += 1;
      rightsListeners.add(show);
      return () => { active.rights -= 1; rightsListeners.delete(show); };
    },
    items: <Item>(_of: unknown, show: (items: readonly Item[]) => void) => {
      active.items += 1;
      const fn = (list: readonly unknown[]) => show(list as readonly Item[]);
      itemListeners.add(fn);
      return () => { active.items -= 1; itemListeners.delete(fn); };
    },
    may: (_op, _input) => (allowed ? { yes: true } : { yes: false, code: "denied", says: { zh: "无权", en: "Denied" } }),
    answer: <I, O>(_op: unknown, input: I, show: (answer: O) => void, failed?: (why: unknown) => void) => {
      active.answer += 1;
      answerPushers.push({ input, ok: v => show(v as O), fail: e => failed?.(e) });
      return () => { active.answer -= 1; };
    },
    running: show => {
      active.running += 1;
      runningListeners.add(show);
      return () => { active.running -= 1; runningListeners.delete(show); };
    },
    modules: show => {
      active.modules += 1;
      moduleListeners.add(show);
      return () => { active.modules -= 1; moduleListeners.delete(show); };
    },
  };

  return {
    screen, stay, screenStop, moduleStop, titles, active, livePushers, answerPushers,
    closed: () => closed,
    fireLeaving: () => { for (const cb of leavingCbs.splice(0)) cb(); },
    setSetting: (of: unknown, value: unknown) => { settingValues.set(of, value); for (const fn of settingListeners) fn(); },
    setAllowed: (value: boolean) => { allowed = value; for (const fn of rightsListeners) fn(); },
    pushItems: (items: readonly unknown[]) => { for (const fn of itemListeners) fn(items); },
    pushRunning: (work: readonly unknown[]) => { for (const fn of runningListeners) fn(work); },
    pushModules: (mods: readonly unknown[]) => { for (const fn of moduleListeners) fn(mods); },
  };
}

const viewType = shape({ search: text(60), tab: one("active", "past"), order: shape({ by: text(16), limit: whole(1, 100) }) });
const normal = { search: "", tab: "active", order: { by: "title", limit: 20 } } as const;

test("a tab keeps each field that still fits and forgets removed fields, without trusting the old shape", { tags: ["ui.move-window"] }, () => {
  const { life, ground } = fakeHost(), { screen, stay } = fakeKernel();
  const look = { search: "半句", tab: "deleted", order: { by: "day", limit: -1 }, removed: "old" };
  const saved: Json[] = [];
  const value = createSurface({ ...screen, look, keep: (v: Json) => saved.push(v) }, stay, ground, life).keeps(viewType, normal);
  assert.deepEqual(value.value, { search: "半句", tab: "active", order: { by: "day", limit: 20 } });
  assert.deepEqual(saved, [value.value]);
  value.value = { ...value.value, tab: "past" };
  assert.deepEqual(saved[1], value.value);
  life.end();
  value.value = { ...value.value, search: "ended" };
  assert.equal(saved.length, 2);
});

test("a copied tab starts with the same controls but keeps its own changes across a restart", { tags: ["ui.move-window"] }, () => {
  const storage = fakeKeep(), looks = new Looks(storage);
  const tab = (key?: string) => {
    const { life, ground } = fakeHost(), { screen, stay } = fakeKernel();
    const opened = looks.open(key, () => {});
    const held = createSurface({ ...screen, look: opened.value, keep: opened.keep }, stay, ground, life).keeps(viewType, normal);
    return { held, key: opened.key, stop: () => { life.end(); opened.end(); } };
  };
  const first = tab();
  assert.deepEqual(first.held.value, normal);
  first.held.value = { ...normal, search: "map" };
  const copy = tab(first.key);
  assert.deepEqual(copy.held.value, first.held.value);
  assert.notEqual(copy.key, first.key);
  copy.held.value = { ...copy.held.value, search: "map copy" };
  first.stop(); copy.stop();
  const restart = new Looks(storage);
  assert.deepEqual(restart.open(first.key, () => {}).value, { ...normal, search: "map" });
  assert.deepEqual(restart.open(copy.key, () => {}).value, { ...normal, search: "map copy" });
});

test("a long list draws the focus outside the visible slice and follows its key after a removal", { tags: ["ui.chunked-lists"] }, () => {
  const { life, ground } = fakeHost();
  const keys = signal(Array.from({ length: 10_000 }, (_, i) => String(i)));
  const rows = long({ life, ground }, keys, { guess: signal(30) });
  const last = () => rows.drawn(rows.index("9999"));
  assert.ok(last().length < 30);
  assert.deepEqual(last().at(-1), { index: 9999, away: 9999 * 30 });
  keys.value = keys.value.slice(1);
  assert.equal(rows.index("0"), -1);
  assert.deepEqual(last().at(-1), { index: 9998, away: 9998 * 30 });
  life.end();
});

test("bindSurface ends life on leaving, module abort, or screen abort, and ignores already-aborted signals", () => {
  const a = fakeHost(), ka = fakeKernel(), order: string[] = [];
  assert.equal(bindSurface(ka.screen, ka.stay, a.life), true);
  a.life.own(() => { order.push("ended"); });
  ka.fireLeaving();
  ka.moduleStop.abort();
  assert.deepEqual([order, a.life.ended], [["ended"], true]);

  const b = fakeHost(), kb = fakeKernel();
  assert.equal(bindSurface(kb.screen, kb.stay, b.life), true);
  kb.moduleStop.abort();
  assert.equal(b.life.ended, true);

  const c = fakeHost(), kc = fakeKernel();
  kc.screenStop.abort();
  assert.equal(bindSurface(kc.screen, kc.stay, c.life), false);
  assert.equal(c.life.ended, true);
});

test("createSurface turns live, reactive queries, settings, rights, items, answer, running, modules, and title into owned signals", () => {
  const { ground, life, language } = fakeHost();
  const k = fakeKernel();
  bindSurface(k.screen, k.stay, life);
  const surface = createSurface(k.screen, k.stay, ground, life);

  const showRead = { id: "later.show-read", normal: false };
  const setting = surface.setting(showRead);
  assert.equal(setting.value, false);

  const rows = surface.live<{ id: string }>("entries", () => ({ showRead: setting.value }));
  assert.equal(k.active.live, 1);
  k.livePushers[0]!.push([{ id: "e1" }]);
  assert.deepEqual(rows.value, [{ id: "e1" }]);

  k.setSetting(showRead, true);
  assert.equal(setting.value, true);
  assert.equal(k.active.live, 1, "old live query stopped before new one started");
  assert.equal(k.livePushers.length, 2);
  k.livePushers[0]!.push([{ id: "stale" }]);
  assert.deepEqual(rows.value, [{ id: "e1" }], "stale query push is dropped");
  k.livePushers[1]!.push([{ id: "e1" }, { id: "e2" }]);
  assert.deepEqual(rows.value, [{ id: "e1" }, { id: "e2" }]);

  const selected = signal("A");
  const ans = surface.answer<string>("readOp", () => ({ id: selected.value }));
  assert.equal(ans.ready.value, false);
  selected.value = "B";
  k.answerPushers[0]!.ok("stale-A");
  assert.equal(ans.value.value, undefined, "stale answer from superseded input is ignored");
  k.answerPushers[1]!.ok("fresh-B");
  assert.deepEqual([ans.ready.value, ans.value.value, ans.error.value], [true, "fresh-B", null]);

  const seenMay: boolean[] = [];
  const stopEffect = effect(() => { seenMay.push((surface.may("deleteOp") as { yes: boolean }).yes); });
  k.setAllowed(false);
  k.setAllowed(true);
  stopEffect();
  assert.deepEqual([seenMay, k.active.rights], [[true, false, true], 1]);

  const items = surface.items<{ id: string }>("point");
  k.pushItems([{ id: "p1" }]);
  assert.deepEqual(items.value, [{ id: "p1" }]);

  const running = surface.running<string>(), mods = surface.modules<string>();
  k.pushRunning(["job1"]);
  k.pushModules(["later:running"]);
  assert.deepEqual([running.value, mods.value], [["job1"], ["later:running"]]);

  const titleWords = signal<Words>(["稍后阅读", "Read later"]);
  surface.title(titleWords);
  language.value = "en";
  titleWords.value = ["清单", "List"];
  assert.deepEqual(k.titles, ["稍后阅读", "Read later", "List"]);

  k.moduleStop.abort();
  assert.equal(life.ended, true);
  assert.deepEqual(k.active, { live: 0, settings: 0, rights: 0, items: 0, answer: 0, running: 0, modules: 0 });
  k.livePushers[1]!.push([{ id: "after-end" }]);
  assert.deepEqual(rows.value, [{ id: "e1" }, { id: "e2" }], "pushes after end are ignored");
});
