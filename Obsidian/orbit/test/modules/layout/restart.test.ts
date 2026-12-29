import assert from "node:assert/strict";
import { test } from "node:test";
import { layoutHost, layoutModule, type LayoutHost } from "../../../src/contracts/layout.ts";
import { offer, Orbit, switchModule, type Module } from "../../../src/kernel/index.ts";
import { screens, type Screens } from "../../../src/ui/index.ts";
import layoutImpl from "../../../src/modules/layout/index.ts";
import { Device, World } from "../../kit/world/world.ts";

test("width and workspace callbacks stop reading and measuring when the module's lifetime ends", async () => {
  const world = new World(19);
  let handlers: Parameters<NonNullable<LayoutHost["watchWorkspace"]>>[0] | null = null;
  let refreshed = 0, tabsRead = 0, stopped = 0;
  const host: LayoutHost = {
    desktop: true,
    statusBarCapacity: () => 4,
    renderStatusBar() {},
    clearStatusBar() {},
    applyDeviceWidth() {},
    clearWidths() {},
    refreshLeafWidths: () => { refreshed += 1; return { activeNoteWidth: null }; },
    hasStoredWorkspace: async () => true,
    getOpenMarkdownTabs: () => { tabsRead += 1; return { paths: [], active: null }; },
    watchWorkspace(next) {
      handlers = next;
      let ended = false;
      return () => { if (!ended) { ended = true; stopped += 1; } };
    },
  };
  const modules: readonly Module[] = [{ of: layoutModule, load: async () => ({ default: layoutImpl }) }];
  const mac = new Device(world, modules);
  let orbit!: Orbit;
  const fakeScreens: Screens = {
    host: { language: { value: "en", peek: () => "en" } as never, report() {}, life: { ended: false } as never } as never,
    stay: signal => orbit.stay(orbit.me, signal),
    pressed: () => undefined,
    here: {} as never,
    note: { value: null, peek: () => null } as never,
    notes: {} as never,
    open: async () => {},
    lines: () => [],
    again() {},
  };
  const base = mac.setup();
  orbit = await world.finish(Orbit.open(mac.host(), modules, {
    ...base,
    workspace: { kind: "team", name: "Crew" },
    environment: { device: "computer" },
    services: [...(base.services ?? []), offer(layoutHost, host), offer(screens, fakeScreens)],
  }));
  await world.finish(orbit.part("layout").start());
  await world.finish(orbit.still());
  const getHandlers = () => handlers;
  assert.ok(getHandlers(), "workspace callbacks registered");

  await world.finish(orbit.me.call(switchModule, { module: "layout", on: false, for: "device" }, { press: orbit.press() }));
  await world.finish(orbit.still());
  assert.equal(stopped, 1, "workspace watch stopped once");
  const before = { refreshed, tabsRead };

  const live = getHandlers()!;
  live.onNoteWidthChange();
  live.onLayoutChange();
  live.onActiveLeafChange("markdown", false);

  assert.deepEqual({ refreshed, tabsRead }, before, "no width or workspace read runs after the lifetime ended");
  assert.equal(stopped, 1, "the watch is not ended a second time");
  await world.finish(orbit.close());
});
