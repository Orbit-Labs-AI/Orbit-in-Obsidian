import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import type { App, ViewState, WorkspaceLeaf } from "obsidian";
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

const { substitute } = await import("../../../src/ui/shell/view.ts");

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
