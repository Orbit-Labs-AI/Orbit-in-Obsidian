import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  layoutHost,
  layoutModule,
  parseNoteWidth,
  resetTextWidth,
  setTextWidth,
  settingStatusBarEntries,
  settingTextWidthDefault,
  status as layoutStatus,
  textWidthChangedSignal,
  type LayoutHost,
  type RenderedStatusEntry,
  type ResolvedTextWidth,
} from "../../../src/contracts/layout.ts";
import { offer, Orbit, updateSettings, type Module } from "../../../src/kernel/index.ts";
import { screens, state as signal, type Screens } from "../../../src/ui/index.ts";
import { WindowStatusBar } from "../../../src/ui/shell/status-bar.ts";
import layoutImpl from "../../../src/modules/layout/index.ts";
import { Device, World } from "../../kit/world/world.ts";

function fakeScreens(getOrbit: () => Orbit, language: Screens["host"]["language"]): Screens {
  return {
    host: { language, report: () => {}, life: { ended: false } as never } as never,
    stay: signal => { const orbit = getOrbit(); return orbit.stay(orbit.me, signal); },
    again() {},
    pressed: () => undefined,
    here: {} as never,
    note: { value: null, peek: () => null } as never,
    notes: {} as never,
    open: async () => {},
    lines: () => [],
  };
}

async function openWidthEnv(options: {
  legacyWidth?: number | null;
  activeNoteWidth?: number | null;
  workspace?: { kind: "solo" | "team"; name: string };
} = {}) {
  const world = new World(11);
  let activeNoteWidth = options.activeNoteWidth ?? null;
  const appliedDevice: (number | null)[] = [];
  let visible: readonly RenderedStatusEntry[] = [];
  let cleared = 0;

  const host: LayoutHost = {
    desktop: true,
    statusBarCapacity: () => 4,
    renderStatusBar(v) { visible = v; },
    clearStatusBar() { visible = []; },
    applyDeviceWidth(px) { appliedDevice.push(px); },
    refreshLeafWidths: () => ({ activeNoteWidth }),
    clearWidths() { cleared += 1; },
    readLegacyTextWidth: () => options.legacyWidth ?? null,
    hasStoredWorkspace: async () => true,
  };

  const modules: readonly Module[] = [{ of: layoutModule, load: async () => ({ default: layoutImpl }) }];
  const mac = new Device(world, modules);
  let orbit!: Orbit;
  const base = mac.setup(), language = signal<"en" | "zh">("en");
  const statusBar = new WindowStatusBar(), ui = fakeScreens(() => orbit, language);
  orbit = await world.finish(Orbit.open(mac.host(), modules, {
    ...base, language: () => language.peek(),
    ...(options.workspace ? { workspace: options.workspace } : {}),
    environment: { device: "computer" },
    services: [...(base.services ?? []), offer(layoutHost, { ...host, statusBar }), offer(screens, ui)],
  }));
  statusBar.attach(orbit.me, host, ui);
  await world.finish(orbit.part("layout").start());
  await world.finish(orbit.still());

  return {
    world,
    orbit,
    appliedDevice,
    language, getVisible: () => visible,
    getCleared: () => cleared,
    setNoteWidth(w: number | null) { activeNoteWidth = w; },
  };
}

describe("text width", { tags: ["layout.text-width"] }, () => {
  it("redraws the status badge immediately, without a width change", async () => {
    const env = await openWidthEnv({});
    const badge = () => env.getVisible().find(entry => entry.id === "layout.text-width-status")?.words;
    assert.equal(badge(), "700 px");
    env.language.value = "zh";
    assert.equal(badge(), "700 像素");
    env.language.value = "en";
    assert.equal(badge(), "700 px");
    await env.world.finish(env.orbit.close());
  });

  it("resolves layered precedence note > device > person > team > normal and supports widen/narrow/reset", async () => {
    const env = await openWidthEnv({ workspace: { kind: "team", name: "Crew" } });
    const signals: ResolvedTextWidth[] = [];
    const stay = env.orbit.stay(env.orbit.me, new AbortController().signal);
    stay.on(textWidthChangedSignal, val => { signals.push(val); });

    let st = (await env.world.finish(env.orbit.me.call(layoutStatus, {}))).out;
    assert.deepEqual(st.textWidth, {
      value: 0, pixels: 700, source: "normal", noteOverride: null, fallbackValue: 0, fallbackSource: "normal",
    });

    await env.world.finish(env.orbit.me.call(setTextWidth, { value: 40 }));
    assert.equal(signals.at(-1)?.pixels, 1100);
    assert.equal(signals.at(-1)?.source, "device");

    await env.world.finish(env.orbit.me.call(setTextWidth, { delta: 5 }));
    assert.equal(signals.at(-1)?.pixels, 1150);
    assert.equal(signals.at(-1)?.source, "device");

    await env.world.finish(env.orbit.me.call(setTextWidth, { delta: -5 }));
    assert.equal(signals.at(-1)?.pixels, 1100);

    env.setNoteWidth(75);
    const withNote = (await env.world.finish(env.orbit.me.call(setTextWidth, { delta: 0 }))).out;
    assert.equal(withNote.source, "note");
    assert.equal(withNote.value, 75);
    assert.equal(withNote.pixels, 1450);
    assert.equal(withNote.fallbackSource, "device");
    assert.equal(withNote.fallbackValue, 40);

    env.setNoteWidth(null);
    const reset = (await env.world.finish(env.orbit.me.call(resetTextWidth, { scope: "device" }))).out;
    assert.equal(reset.source, "normal");
    assert.equal(reset.pixels, 700);

    const entry = () => { const { sign, words } = env.getVisible().find(e => e.id === "layout.text-width-status")!; return { sign, words }; };
    assert.deepEqual(entry(), { sign: true, words: "700 px" });
    env.setNoteWidth(75);
    await env.world.finish(env.orbit.me.call(setTextWidth, { delta: 0 }));
    assert.deepEqual(entry(), { sign: false, words: "1450 px, this note" }, "only a width that belongs to the note is said in words");
    env.setNoteWidth(null);

    await env.world.finish(env.orbit.close());
    assert.ok(env.getCleared() >= 1);
  });

  it("Reset wins when the width slider is still saving its preview", async () => {
    const env = await openWidthEnv({ workspace: { kind: "solo", name: "Mine" } });
    const save = env.orbit.me.call(setTextWidth, { pixels: 900 });
    const reset = env.orbit.me.call(resetTextWidth, { scope: "device" });
    await env.world.finish(Promise.all([save, reset]));
    await env.world.finish(env.orbit.still());
    const { textWidth } = (await env.world.finish(env.orbit.me.call(layoutStatus, {}))).out;
    assert.equal(textWidth.source, "normal");
    assert.equal(env.appliedDevice.at(-1), null);
    await env.world.finish(env.orbit.close());
  });

  it("migrates legacy device localStorage width once and parses note editor-width values", async () => {
    assert.equal(parseNoteWidth(35), 35);
    assert.equal(parseNoteWidth(" 42.4 "), 42);
    assert.equal(parseNoteWidth(1100), 40);
    assert.equal(parseNoteWidth("invalid"), null);
    assert.equal(parseNoteWidth(-5), null);

    const env = await openWidthEnv({ legacyWidth: 30, workspace: { kind: "solo", name: "Mine" } });
    const st = (await env.world.finish(env.orbit.me.call(layoutStatus, {}))).out;
    assert.equal(st.textWidth.value, 30);
    assert.equal(st.textWidth.pixels, 1000);
    assert.equal(st.textWidth.source, "device");
    await env.world.finish(env.orbit.close());
  });
});
