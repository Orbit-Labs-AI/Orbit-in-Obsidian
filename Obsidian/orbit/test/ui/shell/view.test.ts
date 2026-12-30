import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import type { App, Plugin, View, ViewState, WorkspaceLeaf } from "obsidian";
import type { Setting, Stay } from "../../../src/kernel/index.ts";
import type { Declared } from "../../../src/ui/shell/stage.ts";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "obsidian") return { url: "orbit-test://view-obsidian", shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === "orbit-test://view-obsidian") return { format: "module", shortCircuit: true, source: "export class ItemView {}\nexport const Keymap = {};\n" };
    return next(url, context);
  },
});

const viewMod = await import("../../../src/ui/shell/view.ts");
const { substitute } = viewMod;

const settled = () => new Promise<void>(done => { setImmediate(done); });

test("a view that stands in for another ends both of its subscriptions when its stay leaves, and gives the place back", async () => {
  const when = { id: "sample.instead" } as unknown as Setting<boolean>;
  const declared = {
    module: "sample",
    what: {
      id: "sample.side", icon: "panel-right", name: { zh: "样例侧栏", en: "Sample side" },
      data: { name: { zh: "样例侧栏", en: "Sample side" }, icon: "panel-right", place: "side", instead: { type: "old-sample-list", when } },
    },
  } as unknown as Declared;
  const root = {};
  let type = "old-sample-list", state: ViewState = { type, active: true, state: { filter: "x" } }, detached = false;
  const calls: string[] = [];
  const leaf = {
    getRoot: () => root,
    getViewState: () => state,
    setViewState: async (next: ViewState) => { state = next; type = next.type; calls.push(next.type); },
    detach: () => { detached = true; },
  } as unknown as WorkspaceLeaf;
  let layout: () => void = () => {};
  const workspace = {
    leftSplit: root,
    getLeavesOfType: (name: string) => type === name ? [leaf] : [],
    onLayoutReady: (ready: () => void) => { layout = ready; },
  };
  const itemShows: Array<(items: readonly { readonly id: string }[]) => void> = [], settingShows: Array<() => void> = [], ended: string[] = [], errors: unknown[] = [];
  let last: (() => void | Promise<void>) | undefined;
  const stay = {
    signal: { aborted: false },
    setting: () => true,
    items: (_point: unknown, show: (items: readonly { readonly id: string }[]) => void) => {
      itemShows.push(show);
      return () => { ended.push("items"); itemShows.splice(itemShows.indexOf(show), 1); };
    },
    settings: (_of: unknown, show: () => void) => {
      settingShows.push(show);
      return () => { ended.push("settings"); settingShows.splice(settingShows.indexOf(show), 1); };
    },
    leaving: (leave: () => void | Promise<void>) => { last = leave; },
  } as unknown as Stay;

  substitute({ workspace } as unknown as App, declared, stay, error => { errors.push(error); });
  assert.deepEqual([itemShows.length, settingShows.length, typeof last], [1, 1, "function"]);

  layout();
  for (const show of [...itemShows]) show([{ id: "sample.side" }]);
  await settled();
  assert.deepEqual(calls, ["orbit-sample.side"]);

  await last!();
  assert.deepEqual(ended.sort(), ["items", "settings"]);
  assert.deepEqual([itemShows.length, settingShows.length], [0, 0]);
  assert.deepEqual(calls, ["orbit-sample.side", "old-sample-list"]);
  assert.deepEqual([state, detached, errors], [{ type: "old-sample-list", active: false, state: { filter: "x" } }, false, []]);
});

test("ownViews waits for substituted leaves to restore before unregistering so view-unregistered never races with EmptyView", async () => {
  const { ownViews } = viewMod as typeof viewMod & {
    ownViews?: (plugin: Plugin) => {
      add(type: string, creator: (leaf: WorkspaceLeaf) => View, deferUnregister: boolean): void;
      release(waitFor: Promise<void> | null): Promise<void>;
    };
  };
  assert.equal(typeof ownViews, "function");

  const when = { id: "sample.instead" } as unknown as Setting<boolean>;
  const declared = {
    module: "sample",
    what: {
      id: "sample.side", icon: "panel-right", name: { zh: "样例侧栏", en: "Sample side" },
      data: { name: { zh: "样例侧栏", en: "Sample side" }, icon: "panel-right", place: "side", instead: { type: "old-sample-list", when } },
    },
  } as unknown as Declared;

  const root = {};
  let type = "old-sample-list";
  let state: ViewState = { type, active: true, state: { q: "hi" } };
  let emptyViewsOpened = 0;
  const order: string[] = [];
  const leaf = {
    getRoot: () => root,
    getViewState: () => state,
    setViewState: async (next: ViewState) => {
      await Promise.resolve();
      state = next;
      type = next.type;
      order.push("set:" + next.type);
    },
    detach: () => {},
  } as unknown as WorkspaceLeaf;

  const viewByType: Record<string, unknown> = {};
  const workspace = {
    leftSplit: root,
    getLeavesOfType: (name: string) => type === name ? [leaf] : [],
    onLayoutReady: (ready: () => void) => { ready(); },
  };
  const viewRegistry = {
    viewByType,
    registerView(name: string, creator: (leaf: WorkspaceLeaf) => View) {
      if (Object.hasOwn(viewByType, name)) throw new Error(`Attempting to register an existing view type "${name}"`);
      viewByType[name] = creator;
      order.push("reg:" + name);
    },
    unregisterView(name: string) {
      if (!Object.hasOwn(viewByType, name)) return;
      delete viewByType[name];
      order.push("unreg:" + name);
      if (workspace.getLeavesOfType(name).length > 0) emptyViewsOpened += 1;
    },
  };
  const app = { workspace, viewRegistry } as unknown as App;
  const plugin = { app, registerView() { throw new Error("deferred view should use viewRegistry"); } } as unknown as Plugin;

  const viewsHeld = ownViews!(plugin);
  viewsHeld.add("orbit-sample.side", (() => ({})) as unknown as (leaf: WorkspaceLeaf) => View, true);

  let itemShow: ((items: readonly { readonly id: string }[]) => void) | undefined;
  const stay = {
    signal: { aborted: false },
    setting: () => true,
    items: (_point: unknown, show: (items: readonly { readonly id: string }[]) => void) => { itemShow = show; return () => {}; },
    settings: () => () => {},
    leaving: () => {},
  } as unknown as Stay;

  const restore = substitute(app, declared, stay, error => { throw error; }) as unknown as () => Promise<void>;
  assert.equal(typeof restore, "function");
  itemShow!([{ id: "sample.side" }]);
  await settled();
  assert.equal(type, "orbit-sample.side");

  const done = viewsHeld.release(restore());
  assert.equal(emptyViewsOpened, 0);
  await done;
  assert.equal(emptyViewsOpened, 0);
  assert.equal(type, "old-sample-list");
  assert.equal(Object.hasOwn(viewByType, "orbit-sample.side"), false);
  assert.deepEqual(order, ["reg:orbit-sample.side", "set:orbit-sample.side", "set:old-sample-list", "unreg:orbit-sample.side"]);

  const first = ownViews!(plugin);
  first.add("orbit-sample.side", (() => ({})) as unknown as (leaf: WorkspaceLeaf) => View, true);
  const gate = Promise.withResolvers<void>();
  const late = first.release(gate.promise);
  const second = ownViews!(plugin);
  const creator2 = (() => ({})) as unknown as (leaf: WorkspaceLeaf) => View;
  second.add("orbit-sample.side", creator2, true);
  assert.equal(viewByType["orbit-sample.side"], creator2);
  gate.resolve();
  await late;
  assert.equal(viewByType["orbit-sample.side"], creator2);
  await second.release(null);
  assert.equal(Object.hasOwn(viewByType, "orbit-sample.side"), false);
});
