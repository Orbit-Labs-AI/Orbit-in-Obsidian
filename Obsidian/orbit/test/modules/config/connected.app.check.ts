// The settings on the real kernel in the real Obsidian, with a module of the tests: node test/modules/config/connected.app.check.ts [kept|off|first|again|looks-en|looks-zh|find] [folder for pictures]
import assert from "node:assert/strict";
import { join } from "node:path";
import { Hand, installWith } from "../../e2e/hand.ts";
import { openOrbitApp } from "../../e2e/app.ts";

const [scenario = "kept", shots] = process.argv.slice(2);
const steps: [string, () => Promise<void>][] = [], step = (name: string, work: () => Promise<void>) => steps.push([name, work]);
const session = await openOrbitApp({ name: "settings-" + scenario, deadlineMs: 170_000, seedFiles: { "Alpha.md": "# Alpha\n" } });
await installWith(session.pluginDir, "../../test/modules/config/card.ts");
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, scenario + "-"));
const shows = (words: string) => document.body.innerText.includes(words);
const said = (words: string) => [...document.querySelectorAll<HTMLElement>(".setting-item")].some(one => one.innerText.replace(/\s+/g, " ").includes(words));
const ready = () => hand.until("the kernel runs", () => (window as any).app.plugins.plugins.orbit?.running && (window as any).app.commands.commands["orbit:config.open"]);
/** Obsidian may draw its settings in a window of their own; here they stay in the first one. */
const open = async (page?: string) => {
  await hand.run(() => { (window as any).app.vault.setConfig("settingsPopoutWindow", false); });
  await hand.run(async page => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("config.open"), page ? { page } : {}); }, page ?? null);
};
const close = () => hand.run(() => { (window as any).app.setting.close(); });

const page = () => document.querySelector<HTMLElement>(".orbit-setting-sheet")?.innerText.replace(/\s+/g, " ") ?? "";
const stands = (words: string) => (document.querySelector<HTMLElement>(".orbit-setting-sheet")?.innerText ?? "").includes(words);
const gone = () => !document.querySelector(".orbit-setting-sheet, .orbit-dialog");
/** Long enough for a page that should not come: the kernel runs and has nothing left to do. */
const quiet = async () => { await hand.run(async () => { await (window as any).app.plugins.plugins.orbit.running.orbit.still(); }); await new Promise(done => setTimeout(done, 500)); };

if (scenario === "first") {
  step("a new vault shows the page once, with everything running behind it", async () => {
    await hand.until("the page stands", stands, "never text, titles, paths or names");
    const words = await hand.run(page);
    assert.match(words, /Orbit speaks .* Orbit sends/);
    assert.doesNotMatch(words, /team|member|colleague/i);
    assert.ok(await hand.run(() => "orbit:card.refresh" in (window as any).app.commands.commands));
  });
  step("the line on usage data is changed there, and Escape closes the page", async () => {
    await hand.press("the word", "sends");
    await hand.press("no", "sends no");
    await hand.until("the sentence follows", stands, "sends no usage data");
    await hand.until("the slip has closed", () => document.querySelectorAll(".orbit-layer").length === 1);
    await hand.key("Escape", "Escape", 27);
    await hand.until("the page is gone", gone);
  });
  step("after a restart it does not come again, and the word is kept", async () => {
    await session.relaunch();
    await ready();
    await quiet();
    assert.ok(await hand.run(gone));
    await open("maintenance");
    await hand.until("the word is kept", said, "Orbit sends no usage data.");
  });
} else if (scenario === "again") {
  step("Obsidian ends while the page stands: it comes once more, and a press outside closes it", async () => {
    await hand.until("the page stands", stands, "Orbit speaks");
    await session.relaunch();
    await ready();
    await hand.until("the page stands again", stands, "Orbit speaks");
    for (const type of ["mousePressed", "mouseReleased"]) await session.host.cdp!.send("Input.dispatchMouseEvent", { type, x: 8, y: 300, button: "left", clickCount: 1 });
    await hand.until("the page is gone", gone);
    await session.relaunch();
    await ready();
    await quiet();
    assert.ok(await hand.run(gone));
  });
} else if (scenario.startsWith("looks-")) {
  const zh = scenario.endsWith("zh"), names = zh ? { go: "开始使用", cause: "这台设备不联网加载链接卡片。" } : { go: "Start", cause: "This device stays offline for link cards." };
  /** In light and dark at three widths: nothing leaves this frame, and there is a picture of each. */
  const everywhere = async (name: string, frame: string) => {
    for (const dark of [false, true]) {
      await hand.run(dark => { (window as any).app.changeTheme(dark ? "obsidian" : "moonstone"); }, dark);
      for (const width of [360, 580, 700]) {
        await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height: 720, deviceScaleFactor: 1, mobile: false });
        await new Promise(done => setTimeout(done, 300));
        const wrong = await hand.run(selector => {
          const frame = document.querySelector(selector)!, { left, right, bottom } = frame.getBoundingClientRect(), found: string[] = [];
          if (left < 0 || right > innerWidth || selector === ".orbit-dialog" && bottom > innerHeight) found.push("it leaves the window");
          for (const one of frame.querySelectorAll(".orbit-setting-sheet *, .orbit-setting-find *")) { const box = one.getBoundingClientRect(); if (box.width > 1 && (box.left < left - 1 || box.right > right + 1)) found.push(one.className + " sticks out"); }
          return found;
        }, frame);
        assert.deepEqual(wrong, [], String(width));
        await hand.picture(`${name}-${dark ? "dark" : "light"}-${width}`);
      }
    }
  };
  step("the first page holds at three widths, light and dark", async () => {
    if (zh) { await hand.run(() => { localStorage.setItem("language", "zh"); }); await session.relaunch(); await ready(); }
    await hand.until("the page stands", stands, names.go);
    await everywhere("first", ".orbit-dialog");
    await hand.press("go", names.go);
  });
  step("the results of the search hold there too", async () => {
    await hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("config.update"), { set: { "card.fetch-online": false }, for: "device" }); });
    await open();
    await hand.until("the search has the focus", () => document.activeElement?.matches(".orbit-setting-find input"));
    await hand.type("网页卡片不出来");
    await hand.until("the cause is said", shows, names.cause);
    await everywhere("find", ".orbit-setting-find");
  });
} else if (scenario === "find") {
  const type = async (words: string) => {
    await hand.run(() => { document.querySelector<HTMLInputElement>(".orbit-setting-find input")!.select(); });
    await hand.type(words);
  };
  const found = (words: string) => (document.querySelector<HTMLElement>(".orbit-setting-find-results")?.innerText ?? "").replace(/\s+/g, " ").includes(words);
  const focus = () => hand.run(() => (document.activeElement as HTMLElement).innerText.trim());
  /** With the keyboard alone, from the search to this control. */
  const walk = async (to: string) => {
    await hand.key("ArrowDown", "ArrowDown", 40);
    for (let step = 0; step < 6 && await focus() !== to; step += 1) await hand.key("Tab", "Tab", 9);
    assert.equal(await focus(), to);
  };
  step("the command leads into the search", async () => {
    await hand.run(() => { const { app } = window as any; app.vault.setConfig("settingsPopoutWindow", false); app.plugins.plugins.orbit.services.surroundings.setCarrier("git"); app.commands.executeCommandById("orbit:config.open"); });
    await hand.until("the search has the focus", () => document.activeElement?.matches(".orbit-setting-find input"));
  });
  step("pinyin leads to the sentence, which is changed by keyboard alone", async () => {
    await type("fenzhi");
    await hand.until("the branch is found", found, "branch");
    assert.ok(await hand.run(() => ![...document.querySelectorAll<HTMLElement>(".setting-item")].some(one => one.offsetParent && one.innerText.startsWith("Features"))), "the pages make room");
    await hand.picture("pinyin");
    await type("langauge");
    await hand.until("a typing mistake is forgiven", found, "Orbit speaks");
    await walk("the same language as Obsidian");
    await hand.key("Enter", "Enter", 13);
    await hand.until("the slip opens", shows, "Simplified Chinese");
    await hand.key("ArrowDown", "ArrowDown", 40);
    await hand.key("Enter", "Enter", 13);
    await hand.until("the word has changed", (before: string) => { const now = document.querySelector<HTMLElement>(".orbit-setting-find-results [role=button].orbit-editable-word, .orbit-setting-find-results .orbit-editable-word [role=button], .orbit-setting-find-results [role=button]"); return now && !document.querySelector(".orbit-setting-find-results")!.textContent!.includes(before); }, "the same language as Obsidian");
  });
  step("a complaint leads to its cause, and its button mends it", async () => {
    await hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("config.update"), { set: { "card.fetch-online": false }, for: "device" }); });
    await type("网页卡片不出来");
    await hand.until("the cause is said", found, "This device stays offline for link cards.");
    await hand.picture("cause");
    await walk("Go online");
    await hand.key("Enter", "Enter", 13);
    await hand.until("it is mended", found, "Done. If it still happens");
    await hand.picture("mended");
  });
  step("a feature that is off is named first and switched on there", async () => {
    await hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("runtime.switch-module"), { module: "card", on: false, for: "device" }, { press: orbit.press() }); });
    await type("link card missing");
    await hand.until("the cause is said", found, "This feature is off.");
    await walk("Switch it on");
    await hand.key("Enter", "Enter", 13);
    await hand.until("it is on", () => "orbit:card.refresh" in (window as any).app.commands.commands);
    assert.equal(await hand.run(() => document.querySelector<HTMLInputElement>(".orbit-setting-find input")!.value), "link card missing");
  });
  step("an action is done from there, and an empty search shows the pages again", async () => {
    await type("");
    await hand.key("Backspace", "Backspace", 8);
    await hand.until("the pages are back", said, "Features");
    await type("open the cards");
    await walk("Open the cards");
    await hand.key("Enter", "Enter", 13);
    await hand.until("the view stands", shows, "cards stand here");
  });
} else if (scenario === "kept") {
  step("the command opens the list of pages, with nothing about a team", async () => {
    await hand.run(() => { (window as any).app.vault.setConfig("settingsPopoutWindow", false); (window as any).app.commands.executeCommandById("orbit:config.open"); });
    await hand.until("the pages stand", said, "Features");
    await hand.picture("pages");
    const words = await hand.run(() => document.querySelector<HTMLElement>(".vertical-tab-content-container")!.innerText);
    assert.doesNotMatch(words, /team|member|colleague/i);
    await close();
  });
  step("a word of this device and a word of mine are changed", async () => {
    await open("writing");
    await hand.until("the page stands", said, "This device goes online to load link cards.");
    await hand.press("the device's word", "goes online");
    await hand.press("the other choice", "stays offline");
    await hand.until("the sentence follows", said, "This device stays offline");
    await hand.press("mine", "becomes a link card");
    await hand.press("the other choice", "stays a plain link");
    await hand.until("the sentence follows", said, "stays a plain link");
    await hand.picture("changed");
  });
  step("both are there after a restart", async () => {
    await session.relaunch();
    await ready();
    await open("writing");
    await hand.until("the device's stands", said, "This device stays offline");
    await hand.until("mine stands", said, "stays a plain link");
  });
} else {
  const standing = () => hand.run(() => ({ command: "orbit:card.refresh" in (window as any).app.commands.commands, views: (window as any).app.workspace.getLeavesOfType("orbit-card.list").length }));
  step("switched off on its page, its command goes and its view says so", async () => {
    await hand.run(() => { (window as any).app.commands.executeCommandById("orbit:card.refresh"); });
    await hand.until("the view stands", shows, "cards stand here");
    await open("features");
    await hand.until("the features stand", said, "Link cards");
    await hand.picture("features");
    await hand.press("off", "Switch off", "left", 0);
    await hand.until("what goes with it is named", shows, "Without Link cards, these stop too: Thumbnails.");
    await hand.picture("takes");
    await hand.run(() => { document.querySelector<HTMLElement>(".orbit-dialog button.is-main, .orbit-dialog [data-tone=main]")?.focus(); });
    await hand.press("yes", "Switch off");
    await hand.until("it is off", said, "Off; its notes and records are still there");
    assert.equal((await standing()).command, false);
    await close();
    await hand.until("the view says so", shows, "Link cards is switched off.");
  });
  step("switched on again, both are back", async () => {
    await open("features");
    await hand.press("on", "Switch on");
    await hand.until("the command is back", () => "orbit:card.refresh" in (window as any).app.commands.commands);
    await close();
    await hand.until("the view is back", shows, "cards stand here");
  });
}

let failed = 0;
try {
  await session.launch({ enableOrbit: true });
  steps.unshift(["the kernel runs", ready]);
  if (["kept", "off", "find"].includes(scenario)) steps.splice(1, 0, ["the first page is there and leaves with its button", async () => { await hand.press("start", "Start"); await hand.until("it is gone", gone); }]);
  for (const [name, work] of steps) {
    const began = Date.now();
    try { await work(); console.log(`✔ ${name} (${Date.now() - began} ms)`); }
    catch (error) { failed += 1; console.log(`✖ ${name}\n    ${String(error instanceof Error ? error.message : error).slice(0, 1500)}`); await hand.picture("wrong-" + failed).catch(() => {}); break; }
  }
  const errors = session.host.consoleErrors;
  if (errors.length) { failed += 1; console.log("✖ the console holds errors\n    " + errors.slice(0, 5).join("\n    ").slice(0, 1500)); }
} finally {
  const { dirGone, allPidsGone } = await session.close();
  if (!dirGone || !allPidsGone) { failed += 1; console.log("✖ Obsidian did not end"); }
}
process.exit(failed ? 1 : 0);
