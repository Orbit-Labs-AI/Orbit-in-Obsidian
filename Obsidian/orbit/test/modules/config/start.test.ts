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
