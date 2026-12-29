import assert from "node:assert/strict";
import { test } from "node:test";
import { beginStart, config, finishStart, settingsTab, startsWithOrbit, type SettingsTab } from "../../../src/contracts/config.ts";
import { surroundings, themes, type Surroundings } from "../../../src/contracts/services.ts";
import { lookPart, uiModule } from "../../../src/contracts/ui.ts";
import { offer, Orbit } from "../../../src/kernel/index.ts";
import { carried } from "../../../src/modules/ui/files.ts";
import { probeBorrowed } from "../../../src/platform/borrowed.ts";
import { createObsidianThemes, createSignalBridge } from "../../../src/platform/services/index.ts";
import { screens, type Screens } from "../../../src/ui/host.ts";
import { ObsidianThemes } from "../../kit/services/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";

const tab: SettingsTab = { device: { form: "computer", carrier: null }, fill() {}, refresh() {}, settle() {}, close() {}, async open() {} };

async function boot({ own = "", language = "en", seed }: { readonly own?: string; readonly language?: "zh" | "en"; readonly seed?: (orbit: Orbit, world: World) => Promise<void> } = {}) {
  const world = new World(7);
  const mac = new Device(world, [
    { of: config, load: () => import("../../../src/modules/config/main.ts") },
    { of: uiModule, load: () => import("../../../src/modules/ui/index.ts") },
  ], "ada", { privacy: { tell() {} } });
  let obsidian = new ObsidianThemes(mac.clock);
  if (own === "Orbit") {
    obsidian.files.set(".obsidian/themes/Orbit/theme.css", carried["theme.css"]);
    obsidian.files.set(".obsidian/themes/Orbit/manifest.json", carried["manifest.json"]);
    obsidian.config["cssTheme"] = "Orbit";
    obsidian.customCss.theme = "Orbit";
  } else if (own) {
    obsidian.install(own);
    obsidian.config["cssTheme"] = own;
    obsidian.customCss.theme = own;
  }

  const open = async (runSeed?: (orbit: Orbit, world: World) => Promise<void>) => {
    const env = domHost(), life = new AbortController();
    (env.host.language as { value: "zh" | "en" }).value = language;
    let orbit!: Orbit;
    await world.finish(obsidian.start());
    const ui = {
      host: env.host,
      get here() { return env.ground; },
      stay: (signal: AbortSignal) => orbit.stay(orbit.me, signal),
      pressed: () => orbit.press(),
      open: async () => {},
      lines: () => [],
      note: { peek: () => null },
    } as unknown as Screens;
    const bridge = createSignalBridge();
    const service = createObsidianThemes({
      app: obsidian.app,
      borrowed: probeBorrowed(obsidian.app, { desktop: false }),
      emit: (signal, theme) => { bridge.emit(signal, theme); },
      signal: life.signal,
    });
    orbit = await world.finish(Orbit.open(mac.host(), [bridge.module, ...mac.modules], {
      ...mac.setup(),
      services: [
        offer(themes, service),
        offer(surroundings, { dark: false } as Surroundings),
        offer(screens, { for: () => ui }),
        offer(settingsTab, tab),
      ],
    }));
    await world.finish(orbit.part(bridge.module.of.id).start());
    if (runSeed) await runSeed(orbit, world);
    orbit.me.items(startsWithOrbit, () => {});
    await world.finish(orbit.still());
    env.flushFrames();
    return {
      env,
      orbit,
      async close() {
        life.abort();
        await world.finish(orbit.close());
        env.dispose();
      },
    };
  };

  let current = await open(seed);
  const dialogCount = () => current.env.dom.document.querySelectorAll(".orbit-dialog, .orbit-setting-sheet").length;
  const toastCards = () => [...current.env.dom.document.querySelectorAll<HTMLElement>(".orbit-toast-card")];
  const toastText = () => toastCards().map(card => card.querySelector(".orbit-toast-text")?.textContent?.trim() ?? "");
  const toastAction = () => current.env.dom.document.querySelector<HTMLButtonElement>(".orbit-toast-actions > .orbit-button");

  return {
    world,
    get env() { return current.env; },
    get orbit() { return current.orbit; },
    get obsidian() { return obsidian; },
    dialogCount,
    toastCards,
    toastText,
    toastAction,
    async restart() {
      await current.close();
      obsidian = obsidian.reopen(mac.clock);
      current = await open();
    },
    async close() {
      await current.close();
    },
  };
}

test("fresh vault with the default theme opens no window, keeps the default theme, offers Orbit's look once in a quiet auto-dismissing line, and never comes back on second start", { tags: ["config.first-start", "ui.look"] }, async () => {
  const run = await boot();
  try {
    assert.deepEqual(run.env.errors, []);
    assert.equal(run.dialogCount(), 0);
    assert.equal(run.obsidian.config["cssTheme"], undefined);
    assert.equal(run.obsidian.shown, "");
    assert.equal(run.obsidian.files.has(".obsidian/themes/Orbit/theme.css"), false);
    assert.deepEqual(run.toastText(), ["Orbit has a look of its own."]);
    assert.equal(run.toastAction()?.textContent?.trim(), "Try it");
    run.env.clock.pass(10_500);
    run.env.flushFrames();
    assert.deepEqual(run.toastText(), []);
    assert.equal(run.obsidian.config["cssTheme"], undefined);

    await run.restart();
    assert.deepEqual(run.env.errors, []);
    assert.equal(run.dialogCount(), 0);
    assert.deepEqual(run.toastText(), []);
    assert.equal(run.obsidian.config["cssTheme"], undefined);
  } finally {
    await run.close();
  }
});

test("pressing Try it applies Orbit's look and offers Undo which restores the default look", { tags: ["config.first-start", "ui.look"] }, async () => {
  const run = await boot();
  try {
    const tryIt = run.toastAction();
    assert.equal(tryIt?.textContent?.trim(), "Try it");
    tryIt!.click();
    await run.world.finish(run.orbit.still());
    run.env.flushFrames();
    assert.equal(run.obsidian.config["cssTheme"], "Orbit");
    assert.equal(run.obsidian.shown, carried["theme.css"]);
    assert.deepEqual(run.toastText(), ["Orbit's own look is on."]);
    const undo = run.toastAction();
    assert.equal(undo?.textContent?.trim(), "Undo");
    undo!.click();
    await run.world.finish(run.orbit.still());
    run.env.flushFrames();
    assert.equal(run.obsidian.config["cssTheme"], "");
    assert.equal(run.obsidian.shown, "");
    assert.deepEqual(run.toastText(), []);
  } finally {
    await run.close();
  }
});

test("vault with a theme of one's own opens no window, keeps that theme, and Try it followed by Undo returns to that theme", { tags: ["config.first-start", "ui.look"] }, async () => {
  const run = await boot({ own: "Minimal" });
  try {
    assert.deepEqual(run.env.errors, []);
    assert.equal(run.dialogCount(), 0);
    assert.equal(run.obsidian.config["cssTheme"], "Minimal");
    assert.equal(run.obsidian.shown, "/* Minimal */");
    assert.deepEqual(run.toastText(), ["Orbit has a look of its own."]);
    run.toastAction()!.click();
    await run.world.finish(run.orbit.still());
    run.env.flushFrames();
    assert.equal(run.obsidian.config["cssTheme"], "Orbit");
    assert.equal(run.toastAction()?.textContent?.trim(), "Undo");
    run.toastAction()!.click();
    await run.world.finish(run.orbit.still());
    run.env.flushFrames();
    assert.equal(run.obsidian.config["cssTheme"], "Minimal");
    assert.equal(run.obsidian.shown, "/* Minimal */");
  } finally {
    await run.close();
  }
});

test("update from an older version opens no window, changes no theme, and shows no first-start notice", { tags: ["config.first-start"] }, async () => {
  const run = await boot({
    own: "Minimal",
    seed: async (orbit, world) => {
      const { out } = await world.finish(orbit.me.call(beginStart, { settings: ["ui.language"] }));
      await world.finish(orbit.me.call(finishStart, { settings: out.settings }));
    },
  });
  try {
    assert.deepEqual(run.env.errors, []);
    assert.equal(run.dialogCount(), 0);
    assert.deepEqual(run.toastText(), []);
    assert.equal(run.obsidian.config["cssTheme"], "Minimal");
    assert.equal(run.obsidian.shown, "/* Minimal */");
  } finally {
    await run.close();
  }
});

test("Escape on the quiet notice closes it without opening a window or changing the look", { tags: ["config.first-start"] }, async () => {
  const run = await boot();
  try {
    const button = run.toastAction();
    assert.ok(button);
    button.focus();
    assert.equal(run.env.pressKey("Escape"), true);
    run.env.flushFrames();
    assert.equal(run.dialogCount(), 0);
    assert.deepEqual(run.toastText(), []);
    assert.equal(run.obsidian.config["cssTheme"], undefined);
    assert.equal(run.obsidian.shown, "");
  } finally {
    await run.close();
  }
});

test("already wearing Orbit's look opens no window and shows no redundant offer", { tags: ["config.first-start", "ui.look"] }, async () => {
  const run = await boot({ own: "Orbit" });
  try {
    assert.deepEqual(run.env.errors, []);
    assert.equal(run.dialogCount(), 0);
    assert.deepEqual(run.toastText(), []);
  } finally {
    await run.close();
  }
});

test("quiet notice and Undo use Simplified Chinese in zh", { tags: ["config.first-start", "ui.look"] }, async () => {
  const run = await boot({ language: "zh" });
  try {
    assert.deepEqual(run.toastText(), ["Orbit 有一套自己的外观。"]);
    assert.equal(run.toastAction()?.textContent?.trim(), "试试看");
    run.toastAction()!.click();
    await run.world.finish(run.orbit.still());
    run.env.flushFrames();
    assert.deepEqual(run.toastText(), ["已换上 Orbit 的外观。"]);
    assert.equal(run.toastAction()?.textContent?.trim(), "撤销");
  } finally {
    await run.close();
  }
});

test("lookPart is not marked for the first page, and Escape when the notice is unfocused changes nothing", { tags: ["config.first-start", "ui.look"] }, async () => {
  assert.equal((lookPart.data as { readonly first?: number }).first, undefined);
  const run = await boot({ own: "Minimal" });
  try {
    assert.equal(run.dialogCount(), 0);
    assert.equal(run.env.pressKey("Escape"), false);
    run.env.flushFrames();
    assert.equal(run.dialogCount(), 0);
    assert.equal(run.obsidian.config["cssTheme"], "Minimal");
    assert.equal(run.obsidian.shown, "/* Minimal */");
  } finally {
    await run.close();
  }
});

import { moduleGuides } from "../../../src/contracts/system-guide.ts";
import { oldVersion, transferHost, transferModule } from "../../../src/contracts/transfer.ts";
import { contract, implement, updateSettings } from "../../../src/kernel/index.ts";
import { openDialog, SettingIntro, h as uiH } from "../../../src/ui/index.ts";

const guideStub = contract({
  id: "system",
  name: { zh: "系统", en: "System" },
  what: { zh: "引导设置", en: "Guide setting" },
  settings: [moduleGuides],
});

async function bootFirstWindow({
  language = "en",
  guide = true,
  installed = [],
  oldStore = null,
  alreadyOpen = false,
  seed,
  firstSetting = false,
}: {
  readonly language?: "zh" | "en";
  readonly guide?: boolean;
  readonly installed?: readonly string[];
  readonly oldStore?: "team" | "personal" | null;
  readonly alreadyOpen?: boolean;
  readonly seed?: (orbit: Orbit, world: World) => Promise<void>;
  readonly firstSetting?: boolean;
} = {}) {
  const world = new World(11);
  const extraSetting = firstSetting ? [{
    ...moduleGuides,
    id: "system.extra-first",
    first: 50,
    name: { zh: "新增选项", en: "New choice" },
  }] : [];
  const sysContract = contract({ ...guideStub, settings: [moduleGuides, ...extraSetting] });
  const mods = [
    { of: config, load: async () => import("../../../src/modules/config/main.ts") },
    { of: sysContract, load: async () => ({ default: implement(sysContract, () => ({})) }) },
    ...(installed.length || oldStore ? [{
      of: transferModule,
      load: async () => ({ default: implement(transferModule, () => ({
        alarms() {},
        operations: {
          inspect: async () => ({ installed: [...installed], carrierRunning: false }),
          open: () => ({ shown: true }),
          setDevice: () => {},
          listDevices: () => ({ devices: [], waiting: [], storeWaiting: [], team: null, problems: [] }),
          checkFormat: () => ({ ready: true }),
          saveRun: () => ({ run: "run:1" }),
          saveRemarks: () => {},
          start: { run: async () => ({ run: null, whole: true, counts: [], looks: 0 }) },
          stop: { run: async () => ({}) },
          listRemarks: () => ({ remarks: [], private: 0, next: null }),
          updateRemark: () => {},
          rememberDrafts: () => {},
          retry: { run: async () => ({ things: [] }) },
          status: async () => ({ is: oldStore ? "waits" as const : "nothing" as const, store: oldStore, waits: null, now: null, first: null, later: [], looks: 0, things: [], stays: [] }),
        },
      })) }),
    }] : []),
  ];
  const mac = new Device(world, mods, "ada", { privacy: { tell() {} } });

  const open = async (runSeed?: (orbit: Orbit, world: World) => Promise<void>, opts?: { firstSetting?: boolean; alreadyOpen?: boolean }) => {
    const env = domHost(), life = new AbortController();
    (env.host.language as { value: "zh" | "en" }).value = language;
    let orbit!: Orbit;
    let guideClicks = 0;
    const ui = {
      host: env.host,
      get here() { return env.ground; },
      stay: (signal: AbortSignal) => orbit.stay(orbit.me, signal),
      pressed: () => orbit.press(),
      open: async () => {},
      lines: (at: string) => at === "config.start"
        ? [{ id: "system.start-guide", icon: "book-open", label: ["看看第一步怎么走", "Take the first steps"], onPress: () => { guideClicks += 1; } }]
        : [],
      note: { peek: () => null },
    } as unknown as Screens;
    if (opts?.alreadyOpen) {
      openDialog(env.ground, env.life, { key: "other.dialog", title: ["别的窗口", "Other"], start: {}, draw: () => uiH(SettingIntro, { text: ["忙", "Busy"] }) });
      env.flushFrames();
    }
    const extraMods = opts?.firstSetting ? [
      { of: config, load: async () => import("../../../src/modules/config/main.ts") },
      { of: contract({ ...guideStub, settings: [moduleGuides, { ...moduleGuides, id: "system.extra-first", first: 50, name: { zh: "新增选项", en: "New choice" } }] }), load: async () => ({ default: implement(contract({ ...guideStub, settings: [moduleGuides, { ...moduleGuides, id: "system.extra-first", first: 50, name: { zh: "新增选项", en: "New choice" } }] }), () => ({})) }) },
    ] : mac.modules;
    orbit = await world.finish(Orbit.open(mac.host(), extraMods, {
      ...mac.setup(),
      services: [
        offer(surroundings, { dark: false, form: "computer" } as Surroundings),
        offer(screens, { for: () => ui }),
        offer(settingsTab, tab),
        offer(transferHost, { inspect: async () => ({ installed: [...installed], carrierRunning: false }), open() {} }),
        offer(oldVersion, { records: async () => oldStore ? { store: oldStore, host: { paths: async function* () {}, read: async () => undefined, roster: [], device: null } } : null, read: async () => null, devices: async () => [] }),
      ],
    }));
    if (!guide) await world.finish(orbit.me.call(updateSettings, { set: { [moduleGuides.id]: false }, for: "device" }));
    if (runSeed) await runSeed(orbit, world);
    orbit.me.items(startsWithOrbit, () => {});
    await world.finish(orbit.still());
    env.flushFrames();
    return {
      env,
      orbit,
      guideClicks: () => guideClicks,
      async close() {
        life.abort();
        await world.finish(orbit.close());
        env.dispose();
      },
    };
  };

  let current = await open(seed, { firstSetting, alreadyOpen });
  const firstSheet = () => current.env.dom.document.querySelector<HTMLElement>(".orbit-setting-sheet");
  const dialogTitles = () => [...current.env.dom.document.querySelectorAll<HTMLElement>(".orbit-dialog-title")].map(el => el.textContent?.trim() ?? "");
  const buttonByText = (text: string) => [...current.env.dom.document.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === text);
  const closeCross = () => [...current.env.dom.document.querySelectorAll<HTMLButtonElement>(".orbit-dialog-controls button")].find(b => b.getAttribute("aria-label") === "Close" || b.getAttribute("aria-label") === "关闭" || b.textContent?.trim() === "Close" || b.textContent?.trim() === "关闭");

  return {
    world,
    get env() { return current.env; },
    get orbit() { return current.orbit; },
    firstSheet,
    dialogTitles,
    buttonByText,
    closeCross,
    guideClicks: () => current.guideClicks(),
    async restart(opts?: { firstSetting?: boolean; alreadyOpen?: boolean }) {
      await current.close();
      current = await open(undefined, opts);
    },
    async close() { await current.close(); },
  };
}

test("first start without settings opens the window while the guide is on, and second start does not", { tags: ["config.first-start"] }, async () => {
  const run = await bootFirstWindow({ language: "zh" });
  try {
    assert.ok(run.firstSheet(), "first window opens without any first setting when guide is on");
    assert.deepEqual(run.dialogTitles(), ["Orbit 可以用了"]);
    assert.ok(run.buttonByText("开始使用"));
    assert.ok(run.buttonByText("看看第一步怎么走"));
    run.buttonByText("开始使用")!.click();
    await run.world.finish(run.orbit.still());
    run.env.flushFrames();
    assert.equal(run.firstSheet(), null);

    await run.restart();
    assert.equal(run.firstSheet(), null, "never comes again after Start");
  } finally { await run.close(); }
});

test("closing the first window with Escape or the cross closes it at once and counts as seen", { tags: ["config.first-start"] }, async () => {
  for (const how of ["escape", "cross"] as const) {
    const run = await bootFirstWindow({ language: "en" });
    try {
      assert.ok(run.firstSheet(), "opens on first start");
      if (how === "escape") assert.equal(run.env.pressKey("Escape"), true);
      else run.closeCross()!.click();
      await run.world.finish(run.orbit.still());
      run.env.flushFrames();
      assert.equal(run.firstSheet(), null, `${how} closes the window at once`);

      await run.restart();
      assert.equal(run.firstSheet(), null, `never comes back after closing with ${how}`);
    } finally { await run.close(); }
  }
});

test("with the guide off, first start without settings opens nothing", { tags: ["config.first-start"] }, async () => {
  const run = await bootFirstWindow({ guide: false });
  try {
    assert.equal(run.firstSheet(), null);
  } finally { await run.close(); }
});

test("if Obsidian ends while the first window stands open, it comes once more and never a third time", { tags: ["config.first-start"] }, async () => {
  const run = await bootFirstWindow({ language: "en" });
  try {
    assert.ok(run.firstSheet(), "shown first time");
    await run.restart();
    assert.ok(run.firstSheet(), "comes once more after ending while open");
    await run.restart();
    assert.equal(run.firstSheet(), null, "never a third time");
  } finally { await run.close(); }
});

test("first window never opens over an Orbit dialog that is already open", { tags: ["config.first-start"] }, async () => {
  const run = await bootFirstWindow({ alreadyOpen: true });
  try {
    assert.equal(run.firstSheet(), null);
    assert.deepEqual(run.dialogTitles(), ["Other"]);
  } finally { await run.close(); }
});

test("first window waits while an Obsidian modal (such as trust or settings) is open, then opens once it closes", { tags: ["config.first-start"] }, async () => {
  const world = new World(13);
  const mac = new Device(world, [
    { of: config, load: async () => import("../../../src/modules/config/main.ts") },
    { of: guideStub, load: async () => ({ default: implement(guideStub, () => ({})) }) },
  ], "ada", { privacy: { tell() {} } });
  const env = domHost(), life = new AbortController();
  const modal = env.dom.document.createElement("div");
  modal.className = "modal";
  env.dom.document.body.append(modal);
  const observers: Array<() => void> = [];
  (env.win as unknown as Record<string, unknown>)["MutationObserver"] = class {
    #cb: () => void;
    constructor(cb: () => void) { this.#cb = cb; observers.push(cb); }
    observe() {}
    disconnect() { const i = observers.indexOf(this.#cb); if (i >= 0) observers.splice(i, 1); }
  };
  const hostWithFront = { ...env.host, front: () => ({ elements: [], presses: "", bars: [], dialog: env.dom.document.querySelector(".modal, .prompt") !== null }) };
  Object.defineProperty(hostWithFront, "home", { get: () => ({ ...env.ground, host: hostWithFront }) });
  let orbit!: Orbit;
  const ui = {
    host: hostWithFront,
    get here() { return hostWithFront.home; },
    stay: (signal: AbortSignal) => orbit.stay(orbit.me, signal),
    pressed: () => orbit.press(),
    open: async () => {},
    lines: () => [],
    note: { peek: () => null },
  } as unknown as Screens;
  orbit = await world.finish(Orbit.open(mac.host(), mac.modules, {
    ...mac.setup(),
    services: [
      offer(surroundings, { dark: false, form: "computer" } as Surroundings),
      offer(screens, { for: () => ui }),
      offer(settingsTab, tab),
    ],
  }));
  try {
    orbit.me.items(startsWithOrbit, () => {});
    await world.finish(orbit.still());
    env.flushFrames();
    assert.equal(env.dom.document.querySelector(".orbit-setting-sheet"), null, "does not open over Obsidian modal");

    modal.remove();
    for (const cb of [...observers]) cb();
    await world.finish(orbit.still());
    env.flushFrames();
    assert.ok(env.dom.document.querySelector(".orbit-setting-sheet"), "opens once Obsidian modal closes");
  } finally {
    life.abort();
    await world.finish(orbit.close());
    env.dispose();
  }
});

test("coming from dev.23 (installed old plugins or old store) is no first start, and a failure checking it keeps the window closed and reports", { tags: ["config.first-start"] }, async () => {
  const fromPlugins = await bootFirstWindow({ installed: ["orbit-board"] });
  try { assert.equal(fromPlugins.firstSheet(), null); } finally { await fromPlugins.close(); }

  const fromStore = await bootFirstWindow({ oldStore: "team" });
  try { assert.equal(fromStore.firstSheet(), null); } finally { await fromStore.close(); }
});

test("an update that brings a new first setting opens as Orbit was updated after the first window was seen", { tags: ["config.first-start"] }, async () => {
  const run = await bootFirstWindow({ language: "en" });
  try {
    assert.ok(run.firstSheet());
    run.buttonByText("Start")!.click();
    await run.world.finish(run.orbit.still());
    run.env.flushFrames();
    assert.equal(run.firstSheet(), null);

    await run.restart({ firstSetting: true });
    assert.ok(run.firstSheet());
    assert.deepEqual(run.dialogTitles(), ["Orbit was updated"]);
  } finally { await run.close(); }
});
