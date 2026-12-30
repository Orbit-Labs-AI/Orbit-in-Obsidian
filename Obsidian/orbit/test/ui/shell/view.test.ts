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
    if (url === "orbit-test://view-obsidian") return { format: "module", shortCircuit: true, source: "export class ItemView { constructor(leaf) { this.leaf = leaf; this.app = leaf.app; this.contentEl = leaf.contentEl; this.containerEl = leaf.contentEl; } getState() { return {}; } async setState(state) { this.state = state; } }\nexport const Keymap = { isModEvent: () => false };\n" };
    return next(url, context);
  },
});

const { change, substitute, viewOf } = await import("../../../src/ui/shell/view.ts");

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
  let duplicate = false, selected = 0;
  const listeners = new Map<string, () => void>();
  const extra = {
    getRoot: () => root,
    get parent(): { currentTab: number; children: readonly unknown[] } { return { currentTab: selected, children: [leaf, extra] }; },
    detach: () => { duplicate = false; },
  };
  const leaf = {
    getRoot: () => root,
    getViewState: () => state,
    setViewState: async (next: ViewState) => { state = next; type = next.type; calls.push(next.type); },
    detach: () => { detached = true; },
  } as unknown as WorkspaceLeaf;
  let layout: () => void = () => {};
  const workspace = {
    leftSplit: root,
    getLeavesOfType: (name: string) => type === name ? [leaf] : name === "old-sample-list" && duplicate ? [extra] : [],
    on: (name: string, change: () => void) => { listeners.set(name, change); return name; },
    offref: (name: string) => { listeners.delete(name); },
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
  duplicate = true;
  listeners.get("layout-change")?.();
  await settled();
  assert.equal(duplicate, false, "an extra native tab restored by the host is removed");
  duplicate = true;
  selected = 1;
  listeners.get("layout-change")?.();
  await settled();
  assert.equal(duplicate, true, "using the native tab keeps it open");
  selected = 0;
  listeners.get("active-leaf-change")?.();
  await settled();
  assert.equal(duplicate, false, "leaving the native tab removes it");
  await last!();
  assert.equal(listeners.size, 0);
  assert.deepEqual(ended.sort(), ["items", "settings"]);
  assert.deepEqual([itemShows.length, settingShows.length], [0, 0]);
  assert.deepEqual(calls, ["orbit-sample.side", "old-sample-list"]);
  assert.deepEqual([state, detached, errors], [{ type: "old-sample-list", active: false, state: { filter: "x" } }, false, []]);
});

test("a substituted view gets its own type back even when restoring the native view rejects", async () => {
  const when = { id: "sample.instead" } as unknown as Setting<boolean>;
  const declared = {
    module: "sample",
    what: {
      id: "sample.side", icon: "panel-right", name: { zh: "样例侧栏", en: "Sample side" },
      data: { name: { zh: "样例侧栏", en: "Sample side" }, icon: "panel-right", place: "side", instead: { type: "old-sample-list", when } },
    },
  } as unknown as Declared;
  const root = {};
  let type = "old-sample-list", state: ViewState = { type, active: false, state: { filter: "x" } };
  let restored: string | null = null;
  const errors: unknown[] = [];
  const view = { restoreAs: (next: string | null) => { restored = next; } };
  const leaf = {
    getRoot: () => root,
    getViewState: () => state,
    setViewState: async (next: ViewState) => {
      if (next.type === "old-sample-list") throw new Error("native view refused");
      state = next;
      type = next.type;
    },
    view,
    detach: () => {},
  } as unknown as WorkspaceLeaf;
  let layout: () => void = () => {};
  const workspace = {
    leftSplit: root,
    getLeavesOfType: (name: string) => type === name ? [leaf] : [],
    on: () => ({}),
    offref: () => {},
    onLayoutReady: (ready: () => void) => { layout = ready; },
  };
  const itemShows: Array<(items: readonly { readonly id: string }[]) => void> = [];
  let last: (() => void | Promise<void>) | undefined;
  const stay = {
    signal: { aborted: false },
    setting: () => true,
    items: (_point: unknown, show: (items: readonly { readonly id: string }[]) => void) => { itemShows.push(show); return () => {}; },
    settings: () => () => {},
    leaving: (leave: () => void | Promise<void>) => { last = leave; },
  } as unknown as Stay;
  substitute({ workspace } as unknown as App, declared, stay, error => { errors.push(error); });
  layout();
  for (const show of [...itemShows]) show([{ id: "sample.side" }]);
  await settled();
  await last!();
  assert.equal(restored, null);
  assert.equal(errors.length, 1);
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

test("change() by keyboard keeps focus on the new page's title after async stage redraws", async () => {
  const { Looks } = await import("../../../src/ui/shell/looks.ts");
  const { decisionList } = await import("../../../src/contracts/decision.ts");
  const doc = { body: { id: "body" }, activeElement: null as unknown };
  doc.activeElement = doc.body;
  const makeButton = (id: string) => ({
    id,
    closest: (sel: string) => (sel === ".orbit-page-title" ? { id: "title" } : null),
    focus() { doc.activeElement = this; },
  });
  let currentTitle: ReturnType<typeof makeButton> | null = null;
  let finishStage: (() => void) | null = null;
  const heading = { id: "heading-h2", focus() {} };
  const contentEl = {
    ownerDocument: doc,
    addClass() {},
    querySelector: (sel: string) => {
      if (sel === ".orbit-page-title button") return currentTitle;
      if (sel === ".orbit-page-title") return heading;
      return heading;
    },
  };
  const declared = { module: "decision", what: decisionList } as unknown as Declared;
  const around = {
    host: { clock: { now: () => 0 }, report: (error: unknown) => { throw error; } },
    looks: new Looks({ read: () => null, write: () => true } as never),
    stage: (_place: unknown, _declared: unknown, seat: { onReady?(): void }) => {
      currentTitle = makeButton("loading-title");
      finishStage = () => {
        currentTitle = makeButton("live-title");
        doc.activeElement = doc.body;
        seat.onReady?.();
      };
    },
    places: () => ({ value: [] }),
  } as unknown as Around;
  const View = viewOf(declared, () => "en", () => true, around);
  const leaf: Record<string, unknown> = {
    id: "leaf-1",
    contentEl,
    app: null as unknown,
    view: { getViewType: () => "orbit-sheets.page", givesWay: true, containerEl: contentEl },
    getViewState: () => ({ type: "orbit-sheets.page", pinned: false }),
    getRoot: () => ({}),
    getContainer: () => ({ win: { focus() {} } }),
    async setViewState(next: ViewState) {
      const view = new View(leaf as unknown as WorkspaceLeaf);
      leaf.view = view;
      await view.setState(next.state ?? {}, {} as never);
    },
  };
  const workspace = {
    leftSplit: {},
    rightSplit: {},
    setActiveLeaf() {},
    revealLeaf: async () => {},
    requestSaveLayout() {},
  };
  leaf.app = { workspace };
  await change({ workspace } as unknown as App, leaf as unknown as WorkspaceLeaf, declared, { detail: 0 } as unknown as Event);
  assert.equal((doc.activeElement as { id?: string })?.id, "loading-title");
  finishStage!();
  assert.equal((doc.activeElement as { id?: string })?.id, "live-title", "focus must land on the live page title once loading finishes");
});
