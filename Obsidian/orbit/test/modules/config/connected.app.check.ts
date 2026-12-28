// The settings on the real kernel in the real Obsidian, with a module of the tests: node test/modules/config/connected.app.check.ts [kept|off|first|again|looks-en|looks-zh] [folder for pictures]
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
  step("the page holds at three widths, light and dark", async () => {
    const zh = scenario.endsWith("zh");
    if (zh) { await hand.run(() => { localStorage.setItem("language", "zh"); }); await session.relaunch(); await ready(); }
    await hand.until("the page stands", stands, zh ? "开始使用" : "Start");
    for (const dark of [false, true]) {
      await hand.run(dark => { (window as any).app.changeTheme(dark ? "obsidian" : "moonstone"); }, dark);
      for (const width of [360, 580, 700]) {
        await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height: 720, deviceScaleFactor: 1, mobile: false });
        await new Promise(done => setTimeout(done, 350));
        const wrong = await hand.run(() => {
          const frame = document.querySelector(".orbit-dialog")!.getBoundingClientRect(), found: string[] = [];
          if (frame.left < 0 || frame.right > innerWidth || frame.bottom > innerHeight) found.push("the page leaves the window");
          for (const one of document.querySelectorAll(".orbit-setting-sheet *")) { const box = one.getBoundingClientRect(); if (box.width > 1 && (box.left < frame.left - 1 || box.right > frame.right + 1)) found.push(one.className + " sticks out"); }
          return found;
        });
        assert.deepEqual(wrong, [], String(width));
        await hand.picture(`${dark ? "dark" : "light"}-${width}`);
      }
    }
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
  if (scenario === "kept" || scenario === "off") steps.splice(1, 0, ["the first page is there and leaves with its button", async () => { await hand.press("start", "Start"); await hand.until("it is gone", gone); }]);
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
