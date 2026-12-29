// The settings on the real kernel in the real Obsidian, with a module of the tests: node test/modules/config/connected.app.check.ts [kept|off|first|again|looks-en|looks-zh|find|ways-one|ways-six|ways-ribbon], with -own in Obsidian's settings window of its own [folder for pictures]
import assert from "node:assert/strict";
import { join } from "node:path";
import { Hand, installWith, otherWindow } from "../../e2e/hand.ts";
import { openOrbitApp } from "../../e2e/app.ts";

export const appParts = ["kept", "off", "first", "again", "find", "looks-en", "looks-zh", "ways-one", "ways-six", "ways-ribbon", "kept-own", "off-own", "find-own"] as const;
const [asked = appParts[0], shots] = process.argv.slice(2), own = asked.endsWith("-own"), scenario = asked.replace("-own", "");
const steps: [string, () => Promise<void>][] = [], step = (name: string, work: () => Promise<void>) => steps.push([name, work]);
const session = await openOrbitApp({ name: "settings-" + asked, deadlineMs: 170_000, seedFiles: { "Alpha.md": "# Alpha\n", ...scenario.startsWith("ways-") ? { ".obsidian/appearance.json": JSON.stringify({ showRibbon: scenario === "ways-ribbon" }) } : {} } });
await installWith(session.pluginDir, "../../test/modules/config/card.ts", scenario === "ways-one" ? "oneWay" : scenario.startsWith("ways-") ? "sixWays" : "modules");
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, asked + "-"));
/** Where the settings are: the first window, or the one of their own. */
let pane = hand;
const shows = (words: string) => document.body.innerText.includes(words);
const said = (words: string) => [...document.querySelectorAll<HTMLElement>(".setting-item")].some(one => one.innerText.replace(/\s+/g, " ").includes(words));
const ready = () => hand.until("the kernel runs", () => (window as any).app.plugins.plugins.orbit?.running && (window as any).app.commands.commands["orbit:config.open"]);
const lead = async (work: () => Promise<unknown>) => {
  await hand.run(own => { (window as any).app.vault.setConfig("settingsPopoutWindow", own); }, own);
  if (own && pane === hand) pane = await otherWindow(session, work, shots && join(shots, asked + "-")); else await work();
};
const open = (page?: string) => lead(() => hand.run(async page => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("config.open"), page ? { page } : {}); }, page ?? null));
const close = async () => { await hand.run(() => { (window as any).app.setting.close(); }); pane = hand; };

const page = () => document.querySelector<HTMLElement>(".orbit-setting-sheet")?.innerText.replace(/\s+/g, " ") ?? "";
const stands = (words: string) => (document.querySelector<HTMLElement>(".orbit-setting-sheet")?.innerText ?? "").includes(words);
const gone = () => !document.querySelector(".orbit-setting-sheet, .orbit-dialog");
/** Long enough for a page that should not come: the kernel runs and has nothing left to do. */
const quiet = async () => { await hand.run(async () => { await (window as any).app.plugins.plugins.orbit.running.orbit.still(); }); await new Promise(done => setTimeout(done, 500)); };

/** In light and dark at three widths, with room for what stands beside it: nothing leaves this frame, and there is a picture of each. */
const everywhere = async (name: string, frame: string, beside = 0) => {
  for (const dark of [false, true]) {
    await hand.run(dark => { (window as any).app.changeTheme(dark ? "obsidian" : "moonstone"); }, dark);
    for (const width of [360, 580, 700]) {
      await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: width + beside, height: 720, deviceScaleFactor: 1, mobile: false });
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

if (scenario === "first") {
  step("a new vault shows the page once, with everything running behind it", async () => {
    await hand.until("the page stands", stands, "never text, titles, paths or names");
    const words = await hand.run(page);
    assert.match(words, /Orbit speaks .* Orbit sends/);
    assert.doesNotMatch(words, /team|member|colleague/i);
    assert.ok(await hand.run(() => "orbit:card.refresh" in (window as any).app.commands.commands));
  });
  step("the line on usage data is changed there, and Escape closes the page", async () => {
    await hand.press("the word", "sends its makers");
    await hand.press("no", "sends no");
    await hand.until("the sentence follows", stands, "sends no usage data");
    await hand.until("the slip has closed", () => document.querySelectorAll(".orbit-layer").length === 1);
    await hand.key("Escape", "Escape", 27);
    await hand.until("the page is gone", gone);
  });
  step("after a restart it does not come again, and the word is kept", async () => {
    pane = hand; await session.relaunch();
    await ready();
    await quiet();
    assert.ok(await hand.run(gone));
    await open("maintenance");
    await hand.until("the word is kept", said, "Orbit sends no usage data.");
  });
} else if (scenario === "again") {
  step("Obsidian ends while the page stands: it comes once more, and a press outside closes it", async () => {
    await hand.until("the page stands", stands, "Orbit speaks");
    pane = hand; await session.relaunch();
    await ready();
    await hand.until("the page stands again", stands, "Orbit speaks");
    for (const type of ["mousePressed", "mouseReleased"]) await session.host.cdp!.send("Input.dispatchMouseEvent", { type, x: 8, y: 300, button: "left", clickCount: 1 });
    await hand.until("the page is gone", gone);
    pane = hand; await session.relaunch();
    await ready();
    await quiet();
    assert.ok(await hand.run(gone));
  });
} else if (scenario.startsWith("looks-")) {
  const zh = scenario.endsWith("zh"), names = zh ? { go: "开始使用", cause: "这台设备不联网加载链接卡片。" } : { go: "Start", cause: "This device stays offline for link cards." };
  step("the first page holds at three widths, light and dark", async () => {
    if (zh) { await hand.run(() => { localStorage.setItem("language", "zh"); }); pane = hand; await session.relaunch(); await ready(); }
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
    await everywhere("find", ".setting-item:has(.orbit-setting-find)", 340);
  });
} else if (scenario.startsWith("ways-")) {
  const count = scenario === "ways-one" ? 1 : 6;
  step("the first page shows the ways in, whether the ribbon is there or not", async () => {
    await hand.until("the ways stand", stands, "Open sample view " + count);
    assert.equal(await hand.run(() => document.querySelectorAll(".orbit-setting-ways button, .orbit-setting-ways [role=button]").length), count);
    assert.ok(await hand.run(stands, "Later you find them in the command palette, under Orbit."));
    const signs = await hand.run(() => [...document.querySelectorAll(".side-dock-ribbon-action")].filter(one => one.getClientRects().length && one.getAttribute("aria-label")?.startsWith("Open sample view")).length);
    assert.equal(signs, scenario === "ways-ribbon" ? 6 : 0);
    await hand.picture("window");
    await everywhere("page", ".orbit-dialog");
  });
  step("one of them closes the page and opens its view, and the page is over", async () => {
    await hand.press("the way", "Open sample view 1");
    await hand.until("the view stands", shows, "sample view 1 stands");
    assert.ok(await hand.run(gone));
    await session.relaunch();
    await ready();
    await quiet();
    assert.ok(await hand.run(gone));
  });
} else if (scenario === "find") {
  const type = async (words: string) => {
    await pane.run(() => { document.querySelector<HTMLInputElement>(".orbit-setting-find input")!.select(); });
    await pane.type(words);
  };
  const found = (words: string) => (document.querySelector<HTMLElement>(".orbit-setting-find-results")?.innerText ?? "").replace(/\s+/g, " ").includes(words);
  const focus = () => pane.run(() => (document.activeElement as HTMLElement).innerText.trim());
  /** With the keyboard alone, from the search to this control. */
  const walk = async (to: string) => {
    await pane.key("ArrowDown", "ArrowDown", 40);
    for (let step = 0; step < 6 && await focus() !== to; step += 1) await pane.key("Tab", "Tab", 9);
    assert.equal(await focus(), to);
  };
  step("the command leads into the search", async () => {
    await lead(() => hand.run(() => { const { app } = window as any; app.plugins.plugins.orbit.services.surroundings.setCarrier("git"); app.commands.executeCommandById("orbit:config.open"); }));
    await pane.until("the search has the focus", () => document.activeElement?.matches(".orbit-setting-find input"));
  });
  step("pinyin leads to the sentence, which is changed by keyboard alone", async () => {
    await type("fenzhi");
    await pane.until("the branch is found", found, "branch");
    assert.ok(await pane.run(() => ![...document.querySelectorAll<HTMLElement>(".setting-item")].some(one => one.offsetParent && one.innerText.startsWith("Features"))), "the pages make room");
    await pane.picture("pinyin");
    await type("langauge");
    await pane.until("a typing mistake is forgiven", found, "Orbit speaks");
    await walk("the same language as Obsidian");
    await pane.key("Enter", "Enter", 13);
    await pane.until("the slip opens", () => document.activeElement?.getAttribute("role") === "radio");
    await pane.key("ArrowDown", "ArrowDown", 40);
    await pane.key("Enter", "Enter", 13);
    await pane.until("the word has changed", (before: string) => { const now = document.querySelector<HTMLElement>(".orbit-setting-find-results [role=button].orbit-editable-word, .orbit-setting-find-results .orbit-editable-word [role=button], .orbit-setting-find-results [role=button]"); return now && !document.querySelector(".orbit-setting-find-results")!.textContent!.includes(before); }, "the same language as Obsidian");
  });
  step("a complaint leads to its cause, and its button mends it", async () => {
    await hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("config.update"), { set: { "card.fetch-online": false }, for: "device" }); });
    await type("网页卡片不出来");
    await pane.until("the cause is said", found, "This device stays offline for link cards.");
    await pane.picture("cause");
    await walk("Go online");
    await pane.key("Enter", "Enter", 13);
    await pane.until("it is mended", found, "Done. If it still happens");
    await pane.picture("mended");
  });
  step("a feature that is off is named first and switched on there", async () => {
    await hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("runtime.switch-module"), { module: "card", on: false, for: "device" }, { press: orbit.press() }); });
    await type("link card missing");
    await pane.until("the cause is said", found, "This feature is off.");
    await walk("Switch it on");
    await pane.key("Enter", "Enter", 13);
    await hand.until("it is on", () => "orbit:card.refresh" in (window as any).app.commands.commands);
    assert.equal(await pane.run(() => document.querySelector<HTMLInputElement>(".orbit-setting-find input")!.value), "link card missing");
  });
  step("an action is done from there, and an empty search shows the pages again", async () => {
    await type("");
    await pane.key("Backspace", "Backspace", 8);
    await pane.until("the pages are back", said, "Features");
    await type("open the cards");
    await walk("Open the cards");
    await pane.key("Enter", "Enter", 13).catch(error => { if (!own) throw error; });
    await hand.until("the view stands", shows, "cards stand here");
  });
} else if (scenario === "kept") {
  step("the command opens the list of pages, with nothing about a team", async () => {
    await lead(() => hand.run(() => { (window as any).app.commands.executeCommandById("orbit:config.open"); }));
    await pane.until("the pages stand", said, "Features");
    await pane.picture("pages");
    const words = await pane.run(() => document.querySelector<HTMLElement>(".vertical-tab-content-container")!.innerText);
    assert.doesNotMatch(words, /team|member|colleague/i);
    await close();
  });
  step("a word of this device and a word of mine are changed", async () => {
    await open("writing");
    await pane.until("the page stands", said, "This device goes online to load link cards.");
    await pane.press("the device's word", "goes online");
    await pane.press("the other choice", "stays offline");
    await pane.until("the sentence follows", said, "This device stays offline");
    await pane.press("mine", "becomes a link card");
    await pane.press("the other choice", "stays a plain link");
    await pane.until("the sentence follows", said, "stays a plain link");
    await pane.picture("changed");
  });
  step("both are there after a restart", async () => {
    pane = hand; await session.relaunch();
    await ready();
    await open("writing");
    await pane.until("the device's stands", said, "This device stays offline");
    await pane.until("mine stands", said, "stays a plain link");
  });
} else {
  const command = () => "orbit:card.refresh" in (window as any).app.commands.commands;
  const switches = () => pane.run(() => [...document.querySelectorAll<HTMLElement>(".vertical-tab-content [role=switch]")].map(one => ({ on: one.getAttribute("aria-checked"), right: Math.round(one.getBoundingClientRect().right), top: one.getBoundingClientRect().top })));
  const turn = async (at: number) => { await pane.run(at => { document.querySelectorAll<HTMLElement>(".vertical-tab-content [role=switch]")[at]!.focus(); }, at); await pane.key(" ", "Space", 32); };
  step("the page has one line per feature, its switches on one edge", async () => {
    await hand.run(() => { (window as any).app.commands.executeCommandById("orbit:card.refresh"); });
    await hand.until("the view stands", shows, "cards stand here");
    await open("features");
    await pane.until("the features stand", said, "Shows links as cards");
    await pane.until("a line is as high as its words", () => { const [one, two] = [...document.querySelectorAll(".vertical-tab-content [role=switch]")].map(one => one.getBoundingClientRect().top); return two! - one! > 20 && two! - one! < 90; });
    const all = await switches();
    assert.deepEqual([all.length, new Set(all.map(({ right }) => right)).size, all.every(({ on }) => on === "true")], [2, 1, true]);
    await pane.picture("features");
  });
  step("switched off, its command goes, its view and its page say so", async () => {
    await turn(0);
    await pane.until("what goes with it is named", shows, "Without Link cards, these stop too: Thumbnails.");
    await pane.picture("takes");
    await pane.press("yes", "Switch off");
    await pane.until("it is off", said, "Its notes and records are still there.");
    await pane.until("the other one says why", said, "Needs Link cards, which is off.");
    assert.equal(await hand.run(command), false);
    await pane.picture("off");
    await open("writing");
    await pane.until("the page says so", said, "Link cards is off; its settings appear when it is on.");
    await close();
    await hand.until("the view says so", shows, "Link cards is switched off.");
  });
  step("switched on again, both are back, and the focus stays on the switch", async () => {
    await open("features");
    await pane.until("the features stand", said, "Needs Link cards");
    await turn(0);
    await hand.until("the command is back", command);
    await pane.until("the focus is back on the switch", () => document.activeElement?.getAttribute("role") === "switch");
    assert.deepEqual((await switches()).map(({ on }) => on), ["true", "true"]);
    await close();
    await hand.until("the view is back", shows, "cards stand here");
  });
  step("Obsidian's own search finds a feature by its name in the other language", async () => {
    await open();
    await pane.run(() => { document.querySelector<HTMLInputElement>(".vertical-tab-header input[type=search], .modal-sidebar input[type=search], input[placeholder^=Search]")!.focus(); });
    await pane.type("缩略图");
    await pane.until("it is found", () => document.body.innerText.includes("Thumbnails"));
    await pane.picture("obsidian-search");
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
    catch (error) { failed += 1; console.log(`✖ ${name}\n    ${String(error instanceof Error ? error.message : error).slice(0, 1500)}`); await pane.picture("wrong-" + failed).catch(() => {}); break; }
  }
  const errors = session.host.consoleErrors;
  if (errors.length) { failed += 1; console.log("✖ the console holds errors\n    " + errors.slice(0, 5).join("\n    ").slice(0, 1500)); }
} finally {
  const { dirGone, allPidsGone } = await session.close();
  if (!dirGone || !allPidsGone) { failed += 1; console.log("✖ Obsidian did not end"); }
}
process.exit(failed ? 1 : 0);
