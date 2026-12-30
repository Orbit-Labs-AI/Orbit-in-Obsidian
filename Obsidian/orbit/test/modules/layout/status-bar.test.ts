import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  layoutHost,
  layoutModule,
  settingStatusBarEntries,
  status as layoutStatus,
  type LayoutHost,
  type RenderedStatusEntry,
  type StatusBarHandlers,
} from "../../../src/contracts/layout.ts";
import {
  contract,
  give,
  implement,
  offer,
  Orbit,
  statusItems,
  switchModule,
  updateSettings,
  view,
  type Given,
  type Module,
  type Stay,
} from "../../../src/kernel/index.ts";
import { screens, state as signal, type Screens } from "../../../src/ui/index.ts";
import { WindowStatusBar } from "../../../src/ui/shell/status-bar.ts";
import layoutImpl from "../../../src/modules/layout/index.ts";
import { Device, World } from "../../kit/world/world.ts";

interface MockStatusState {
  visible: readonly RenderedStatusEntry[];
  overflow: readonly RenderedStatusEntry[];
  handlers: StatusBarHandlers | null;
  clears: number;
  capacity: number;
}

function createFakeLayoutHost(desktop = true, capacity = 4): { host: LayoutHost; state: MockStatusState } {
  const state: MockStatusState = { visible: [], overflow: [], handlers: null, clears: 0, capacity };
  return {
    state,
    host: {
      desktop,
      statusBarCapacity: () => state.capacity,
      renderStatusBar(visible, overflow, handlers) {
        state.visible = visible;
        state.overflow = overflow;
        state.handlers = handlers;
      },
      clearStatusBar() {
        state.visible = [];
        state.overflow = [];
        state.handlers = null;
        state.clears += 1;
      },
    },
  };
}

function createFakeScreens(getOrbit: () => Orbit, opened: Given[], reported: unknown[]): Screens {
  return {
    host: {
      language: signal<"en" | "zh">("en"),
      report: (error: unknown) => { reported.push(error); },
      life: { ended: false } as never,
    } as never,
    stay: signal => {
      const orbit = getOrbit();
      return orbit.stay(orbit.me, signal);
    },
    again() {},
    pressed: () => undefined,
    here: {} as never,
    note: { value: null, peek: () => null } as never,
    notes: {} as never,
    async open(what) { opened.push(what); },
    lines: () => [],
  };
}

type ShowFn = (state: { readonly words: string; readonly tone?: "quiet" | "attention" }) => void;

function makeGuest(spec: {
  id: string;
  itemId: string;
  order?: number;
  name: { zh: string; en: string };
  icon?: string;
  when?: { workspace?: "solo" | "team"; device?: "computer" | "phone" };
  withOpens?: boolean;
  sign?: boolean;
  onStart?: (stay: Stay, show: ShowFn) => (() => void) | void;
}): { module: Module; targetView?: Given | undefined; push: (state: { words: string; tone?: "quiet" | "attention" }) => void; stopped: () => boolean } {
  const featureId = `${spec.id}.status` as `${string}.${string}`;
  const targetView = spec.withOpens
    ? view({ id: `${spec.id}.panel`, feature: `${spec.id}.open` as `${string}.${string}`, name: spec.name, icon: spec.icon ?? "activity", place: "side" })
    : undefined;
  const guestContract = contract({
    id: spec.id,
    name: spec.name,
    what: spec.name,
    gives: [
      ...(targetView ? [targetView] : []),
      give(statusItems, {
        id: spec.itemId,
        feature: featureId,
        ...(spec.order !== undefined ? { order: spec.order } : {}),
        ...(spec.when ? { when: spec.when } : {}),
        data: {
          id: spec.itemId,
          feature: featureId,
          name: spec.name,
          icon: spec.icon ?? "activity",
          ...(targetView ? { opens: targetView } : {}),
          ...(spec.sign ? { sign: true } : {}),
        },
      }),
    ],
  });
  let currentShow: ShowFn | null = null;
  let isStopped = false;
  const gives: Record<string, unknown> = {
    [spec.itemId]: (stay: Stay, show: ShowFn) => {
      currentShow = show;
      isStopped = false;
      stay.signal.addEventListener("abort", () => { isStopped = true; }, { once: true });
      return spec.onStart?.(stay, show);
    },
  };
  if (targetView) gives[targetView.id] = () => {};
  const mod: Module = {
    of: guestContract,
    load: async () => ({
      default: implement(guestContract, () => ({ gives: gives as never })),
    }),
  };
  return {
    module: mod,
    targetView,
    push: next => { currentShow?.(next); },
    stopped: () => isStopped,
  };
}

async function boot(options: {
  guests: readonly Module[];
  desktop?: boolean;
  capacity?: number;
  workspace?: { kind: "solo" | "team"; name: string };
}) {
  const world = new World(42);
  const { host, state } = createFakeLayoutHost(options.desktop ?? true, options.capacity ?? 4);
  const opened: Given[] = [];
  const reported: unknown[] = [];
  const modules: readonly Module[] = [
    { of: layoutModule, load: async () => ({ default: layoutImpl }) },
    ...options.guests,
  ];
  const mac = new Device(world, modules);
  let orbit!: Orbit;
  const fakeScreens = createFakeScreens(() => orbit, opened, reported), statusBar = new WindowStatusBar();
  const baseSetup = mac.setup();
  orbit = await world.finish(Orbit.open(mac.host(), modules, {
    ...baseSetup,
    ...(options.workspace ? { workspace: options.workspace } : {}),
    environment: { device: (options.desktop ?? true) ? "computer" : "phone" },
    services: [
      ...(baseSetup.services ?? []),
      offer(layoutHost, { ...host, statusBar }),
      offer(screens, fakeScreens),
    ],
  }));
  statusBar.attach(orbit.me, host, fakeScreens);
  await world.finish(orbit.part("layout").start());
  await world.finish(orbit.still());
  return { world, orbit, state, opened, reported };
}

describe("status bar host", { tags: ["layout.status-bar"] }, () => {
  it("orders enabled desktop status items by declared order and id, and hides empty words from bar and More", async () => {
    const health = makeGuest({
      id: "health",
      itemId: "health.state",
      order: 10,
      name: { zh: "系统健康", en: "System health" },
      onStart: (_stay, show) => { show({ words: "" }); },
    });
    const sync = makeGuest({
      id: "sync",
      itemId: "sync.state",
      order: 30,
      name: { zh: "同步状态", en: "Sync state" },
      withOpens: true,
      onStart: (_stay, show) => { show({ words: "Synced", tone: "quiet" }); },
    });
    const alpha = makeGuest({
      id: "alpha",
      itemId: "alpha.state",
      order: 20,
      name: { zh: "甲条目", en: "Alpha item" },
      onStart: (_stay, show) => { show({ words: "Alpha" }); },
    });
    const beta = makeGuest({
      id: "beta",
      itemId: "beta.state",
      order: 20,
      name: { zh: "乙条目", en: "Beta item" },
      onStart: (_stay, show) => { show({ words: "Beta" }); },
    });
    const gamma = makeGuest({
      id: "gamma",
      itemId: "gamma.state",
      order: 40,
      name: { zh: "丙条目", en: "Gamma item" },
      onStart: (_stay, show) => { show({ words: "Gamma" }); },
    });
    const delta = makeGuest({
      id: "delta",
      itemId: "delta.state",
      order: 50,
      name: { zh: "丁条目", en: "Delta item" },
      onStart: (_stay, show) => { show({ words: "Delta" }); },
    });

    const { world, orbit, state, opened } = await boot({
      guests: [sync.module, delta.module, health.module, beta.module, alpha.module, gamma.module],
      capacity: 4,
    });

    assert.deepEqual(state.visible.map(e => e.id), ["alpha.state", "beta.state", "layout.text-width-status", "sync.state"]);
    assert.deepEqual(state.overflow.map(e => e.id), ["gamma.state", "delta.state"]);

    health.push({ words: "   " });
    assert.equal(state.visible.some(e => e.id === "health.state"), false);
    assert.equal(state.overflow.some(e => e.id === "health.state"), false);
    assert.equal(state.overflow.length, 2);

    health.push({ words: "1 warning", tone: "attention" });
    assert.deepEqual(state.visible.map(e => e.id), ["health.state", "alpha.state", "beta.state", "layout.text-width-status"]);
    assert.equal(state.visible[0]?.tone, "attention");
    assert.deepEqual(state.overflow.map(e => e.id), ["sync.state", "gamma.state", "delta.state"]);

    health.push({ words: "" });
    assert.deepEqual(state.visible.map(e => e.id), ["alpha.state", "beta.state", "layout.text-width-status", "sync.state"]);
    assert.deepEqual(state.overflow.map(e => e.id), ["gamma.state", "delta.state"]);

    state.handlers?.onPress("sync.state", {} as Element, {} as Event);
    await world.finish(Promise.resolve());
    assert.deepEqual(opened, [sync.targetView]);

    const report = await world.finish(orbit.me.call(layoutStatus, {}));
    assert.deepEqual(
      {
        statusVisibleCount: report.out.statusVisibleCount,
        statusOverflowCount: report.out.statusOverflowCount,
        statusHiddenCount: report.out.statusHiddenCount,
        visibleIds: report.out.visibleIds,
        overflowIds: report.out.overflowIds,
      },
      {
        statusVisibleCount: 4,
        statusOverflowCount: 2,
        statusHiddenCount: 0,
        visibleIds: ["alpha.state", "beta.state", "layout.text-width-status", "sync.state"],
        overflowIds: ["gamma.state", "delta.state"],
      },
    );
    await world.finish(orbit.close());
  });

  it("hides entries listed in layout.status-bar-entries by Chinese name, English name, or ID", async () => {
    const sync = makeGuest({
      id: "sync",
      itemId: "sync.state",
      order: 10,
      name: { zh: "同步状态", en: "Sync state" },
      onStart: (_stay, show) => { show({ words: "Synced" }); },
    });
    const notify = makeGuest({
      id: "notify",
      itemId: "notify.count",
      order: 20,
      name: { zh: "待办", en: "To-do" },
      onStart: (_stay, show) => { show({ words: "3" }); },
    });

    const { world, orbit, state } = await boot({ guests: [sync.module, notify.module] });
    assert.deepEqual(state.visible.map(e => e.id), ["sync.state", "layout.text-width-status", "notify.count"]);

    await world.finish(orbit.me.call(updateSettings, { set: { [settingStatusBarEntries.id]: ["同步状态", "正文宽度"] }, for: "device" }));
    await world.finish(orbit.still());
    assert.deepEqual(state.visible.map(e => e.id), ["notify.count"]);
    assert.equal(sync.stopped(), true);

    await world.finish(orbit.me.call(updateSettings, { set: { [settingStatusBarEntries.id]: ["to-do", "Text width"] }, for: "device" }));
    await world.finish(orbit.still());
    assert.deepEqual(state.visible.map(e => e.id), ["sync.state"]);
    assert.equal(notify.stopped(), true);

    await world.finish(orbit.close());
  });

  it("hides team-only status items in solo workspaces and mounts nothing on phones", async () => {
    const teamOnly = makeGuest({
      id: "presence",
      itemId: "presence.online",
      order: 15,
      name: { zh: "在线成员", en: "Online members" },
      when: { workspace: "team" },
      onStart: (_stay, show) => { show({ words: "4 online" }); },
    });
    const general = makeGuest({
      id: "health",
      itemId: "health.state",
      order: 10,
      name: { zh: "系统健康", en: "System health" },
      onStart: (_stay, show) => { show({ words: "OK" }); },
    });

    const solo = await boot({ guests: [teamOnly.module, general.module], workspace: { kind: "solo", name: "Mine" } });
    assert.deepEqual(solo.state.visible.map(e => e.id), ["health.state", "layout.text-width-status"]);
    await solo.world.finish(solo.orbit.close());

    const phone = await boot({ guests: [general.module], desktop: false });
    assert.deepEqual(phone.state.visible, []);
    assert.deepEqual(phone.state.overflow, []);
    assert.ok(phone.state.clears >= 1);
    await phone.world.finish(phone.orbit.close());
  });

  it("takes a status item whose data says sign as an icon-only sign whose words stay for the tooltip", async () => {
    const bell = makeGuest({
      id: "bell",
      itemId: "bell.state",
      order: 10,
      name: { zh: "我的提醒", en: "My reminders" },
      icon: "bell",
      sign: true,
      onStart: (_stay, show) => { show({ words: "3 条未读提醒" }); },
    });
    const { world, orbit, state } = await boot({ guests: [bell.module] });
    const shown = state.visible.find(entry => entry.id === "bell.state");
    assert.deepEqual(shown && [shown.icon, shown.sign, shown.words], ["bell", true, "3 条未读提醒"]);
    bell.push({ words: "" });
    assert.equal(state.visible.some(entry => entry.id === "bell.state"), false);
    await world.finish(orbit.close());
  });

  it("switching off layout removes its width control, not other modules’ live, keyboard-operable items", async () => {
    const broken = makeGuest({
      id: "broken",
      itemId: "broken.state",
      order: 5,
      name: { zh: "故障项", en: "Broken item" },
      onStart: () => { throw new Error("boom"); },
    });
    const good = makeGuest({
      id: "good",
      itemId: "good.state",
      order: 15,
      name: { zh: "正常项", en: "Good item" },
      withOpens: true,
      onStart: (_stay, show) => { show({ words: "Healthy" }); },
    });

    const { world, orbit, state, reported, opened } = await boot({ guests: [broken.module, good.module] });
    assert.deepEqual(state.visible.map(e => e.id), ["good.state", "layout.text-width-status"]);
    assert.equal(reported.length, 1);

    await world.finish(orbit.me.call(switchModule, { module: "layout", on: false, for: "device" }, { press: orbit.press() }));
    await world.finish(orbit.still());
    assert.deepEqual(state.visible.map(entry => [entry.id, entry.clickable]), [["good.state", true]]);
    assert.equal(good.stopped(), false);
    state.handlers?.onPress("good.state", {} as Element, {} as Event);
    await world.finish(Promise.resolve());
    assert.deepEqual(opened, [good.targetView]);
    await world.finish(orbit.me.call(switchModule, { module: "layout", on: true, for: "device" }, { press: orbit.press() }));
    await world.finish(orbit.still());
    assert.deepEqual(state.visible.map(entry => entry.id), ["good.state", "layout.text-width-status"]);
    assert.equal(good.stopped(), false);
    await world.finish(orbit.close());
    assert.equal(good.stopped(), true);
  });
});
