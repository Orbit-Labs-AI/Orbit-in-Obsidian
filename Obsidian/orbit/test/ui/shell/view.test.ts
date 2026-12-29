import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import type { App, ViewState, WorkspaceLeaf } from "obsidian";
import type { Setting, Stay } from "../../../src/kernel/index.ts";
import type { Declared } from "../../../src/ui/shell/stage.ts";
import type { Around } from "../../../src/ui/shell/view.ts";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "obsidian") return { url: "orbit-test://view-obsidian", shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === "orbit-test://view-obsidian") return { format: "module", shortCircuit: true, source: "export class ItemView { constructor(leaf) { this.leaf = leaf; this.app = leaf.app; this.contentEl = leaf.contentEl; } getState() { return {}; } async setState(state) { this.state = state; } }\nexport const Keymap = {};\n" };
    return next(url, context);
  },
});

const { substitute, viewOf } = await import("../../../src/ui/shell/view.ts");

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
test("activity.startup: a tab with Activity that was open when Obsidian closed is open again at the next start, with its filters", { tags: ["activity.startup"] }, async () => {
  const { activityMain } = await import("../../../src/contracts/activity.ts");
  const { Looks } = await import("../../../src/ui/shell/looks.ts");
  const filters = { period: "week", who: ["me"] }, kept = new Map<string, unknown>(), inputs: unknown[] = [], looks: unknown[] = [];
  const around = {
    host: { clock: { now: () => 0 }, report: (error: unknown) => { throw error; } },
    looks: new Looks({ read: (key: string) => kept.get(key) ?? null, write: (key: string, value: unknown) => { kept.set(key, value); } } as never),
    stage: (_place: unknown, _declared: unknown, seat: { readonly input: unknown; draw(code: (screen: { readonly look?: unknown; keep(value: unknown): void }) => unknown, screen: object, stay: unknown): unknown }) => {
      inputs.push(seat.input);
      seat.draw(screen => { looks.push(screen.look); screen.keep({ filters: { period: "month" } }); }, {}, {});
    },
    places: () => ({ value: [] }),
  } as unknown as Around;
  type Opened = { onOpen(): Promise<void>; setState(state: unknown, result: unknown): Promise<void>; getState(): Record<string, unknown>; onClose(): Promise<void> };
  const leaf = () => ({ id: "tab", app: { workspace: { requestSaveLayout() {} } }, contentEl: { ownerDocument: { hidden: false }, addClass() {} } });
  const View = viewOf({ module: "activity", what: activityMain } as unknown as Declared, () => "zh", () => true, around) as unknown as new (leaf: unknown) => Opened;
  const open = new View(leaf());
  await open.setState({ input: filters }, {});
  const saved = open.getState();
  await open.onClose();
  const again = new View(leaf());
  await again.setState(saved, {});
  assert.deepEqual([saved.input, typeof saved.look], [filters, "string"]);
  assert.deepEqual(inputs, [filters, filters], "the new view gets the filters of the tab that was open");
  assert.deepEqual(looks, [undefined, { filters: { period: "month" } }], "and what the page kept under its look");
});
