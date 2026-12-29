// The look of the window in the real Obsidian, with the package as it is built: node test/modules/ui/look.app.check.ts [one of appParts] [folder for pictures]
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { carried } from "../../../src/modules/ui/files.ts";
import { samples } from "../../../src/modules/ui/theme.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, otherWindow } from "../../e2e/hand.ts";
import { Touch } from "../../e2e/touch.ts";

export const appParts = ["first", "start", "own", "updated", "refused", "looks-en", "looks-zh"] as const;
const [scenario = appParts[0], shots] = process.argv.slice(2), zh = scenario === "start" || scenario === "looks-zh";
const steps: [string, () => Promise<void>][] = [], step = (name: string, work: () => Promise<void>) => steps.push([name, work]);
const paper = { "theme.css": "body { --background-primary: #fbf3e4; --background-secondary: #efe3cc; }\n.theme-dark { --background-primary: #2b2418; --background-secondary: #221c12; }\n", "manifest.json": JSON.stringify({ name: "Paper", version: "1.0.0", minAppVersion: "1.0.0", author: "Ada" }) };
/** Light, whatever this machine is; nothing else has been chosen in Obsidian. */
const light = { theme: "moonstone" };
const seedFiles: Record<string, string> = {
  ".obsidian/appearance.json": JSON.stringify(light),
  "Marsh.md": "# Birds of the marsh\n\nThe reed warbler hangs its nest between four stalks.\n\n- [ ] Count the nests at the north bank\n- [x] Mend the boardwalk\n",
  ...scenario === "own" && {
    ".obsidian/themes/Paper/theme.css": paper["theme.css"], ".obsidian/themes/Paper/manifest.json": paper["manifest.json"], ".obsidian/snippets/mine.css": "body { --h1-size: 3em; }\n",
    ".obsidian/appearance.json": JSON.stringify({ ...light, cssTheme: "Paper", accentColor: "#2f7d4f", enabledCssSnippets: ["mine"] }),
  },
  ...scenario === "refused" && { ".obsidian/themes": "This is a file where Obsidian has a folder." },
};
const session = await openOrbitApp({ name: "look-" + scenario, deadlineMs: 150_000, seedFiles });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, scenario + "-"));
const words = zh
  ? { go: "开始使用", orbit: "Orbit 的外观", own: "Obsidian 的外观", wears: { orbit: "窗口使用 Orbit 的外观。", own: "窗口使用 Obsidian 的外观。" }, kept: "是你改过的，更新不会替换它", notice: "Orbit 有一套自己的外观。", try: "试试看" }
  : { go: "Start", orbit: "Orbit's look", own: "Obsidian's look", wears: { orbit: "The window wears Orbit's look.", own: "The window wears Obsidian's look." }, kept: "so updates leave it alone", notice: "Orbit has a look of its own.", try: "Try it" };

const ready = () => hand.until("the kernel runs", () => (window as any).app?.plugins?.plugins?.orbit?.running && (window as any).app.commands.commands["orbit:ui.use-orbit-look"]);
/** Long enough for something that should not come. */
const quiet = async () => { await hand.run(async () => { await (window as any).app.plugins.plugins.orbit.running.orbit.still(); }); await new Promise(done => setTimeout(done, 500)); };
const command = (id: string) => hand.run(id => { (window as any).app.commands.executeCommandById("orbit:" + id); }, id);
const theme = () => hand.run(() => (window as any).app.vault.getConfig("cssTheme") ?? "");
const colorOf = (name: string) => hand.run(name => getComputedStyle(document.body).getPropertyValue(name).trim(), name);
const wears = (color: string, at = hand) => at.until("the window wears " + color, color => getComputedStyle(document.body).getPropertyValue("--background-primary").trim() === color, color);
const names = Object.keys((JSON.parse(readFileSync(new URL("../../../scripts/look/obsidian.json", import.meta.url), "utf8")) as { places: object }).places);
/** Every variable that the look sets, as the window has it now. */
const everything = () => hand.run(names => { const seen = getComputedStyle(document.body); return Object.fromEntries(names.map(name => [name, seen.getPropertyValue(name)])); }, names);
const marked = () => hand.run(() => document.querySelector<HTMLElement>(".orbit-segmented [aria-checked=true] .orbit-segmented-words")?.innerText.trim());
const pageStands = () => hand.until("the first page stands with both pictures", () => document.querySelectorAll(".orbit-setting-sheet .orbit-window-sample").length === 2);
/** Since the look is offered by a quiet notice, the first page carries the settings of this device alone. */
const firstPageStands = () => hand.until("the first page stands", () => Boolean(document.querySelector(".orbit-setting-sheet")));
const pageGone = () => hand.until("the first page has gone", () => !document.querySelector(".orbit-setting-sheet, .orbit-dialog"));
const tile = (label: string) => hand.reach(label, label => [...document.querySelectorAll<HTMLElement>(".orbit-segmented-option")].find(one => one.querySelector<HTMLElement>(".orbit-segmented-words")?.innerText.trim() === label)?.querySelector(".orbit-window-sample"), label);
/** The window in which the walk is, for the picture of what went wrong. */
let front = hand;
/** What has the focus, and where a key of the keyboard goes. */
const focused = () => hand.run(() => { const one = document.activeElement as HTMLElement; return (one.querySelector<HTMLElement>(".orbit-segmented-words") ?? one).innerText.trim(); });
const enter = () => hand.key("Enter", "Enter", 13);
const openGeneral = () => hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("config.open"), { page: "general" }); });
const general = async () => {
  await hand.run(() => { (window as any).app.vault.setConfig("settingsPopoutWindow", false); });
  await openGeneral();
};
const rest = () => new Promise(done => setTimeout(done, 700));
/** The sentence stands where a person can read and press it: Obsidian's settings slide in, and a page on its way is there already. */
const says = (sentence: string, at = hand) => at.until("it says: " + sentence, sentence => [...document.querySelectorAll<HTMLElement>(".setting-item")].some(one => {
  const { left, top, width, height } = one.getBoundingClientRect();
  return one.innerText.replace(/\s+/g, " ").trim().includes(sentence) && one.contains(document.elementFromPoint(left + width / 2, top + height / 2));
}), sentence);
const closeSettings = () => hand.run(() => { (window as any).app.setting.close(); });
const file = async (name: string) => (await session.readVaultFile(".obsidian/themes/Orbit/" + name)).text;
/** Obsidian writes its configuration a second after a change; whoever reloads it before gets the old one. */
const saved = async (theme: string) => {
  let now: unknown;
  for (const end = Date.now() + 6000; Date.now() < end; await new Promise(done => setTimeout(done, 200))) {
    now = (JSON.parse((await session.readVaultFile(".obsidian/appearance.json")).text || "{}") as Record<string, unknown>)["cssTheme"] ?? "";
    if (now === theme) return;
  }
  assert.equal(now, theme, "Obsidian has saved the theme");
};

if (scenario === "first") {
  let before: Record<string, string>;
  step("both looks stand on the first page, Orbit's is marked, and nothing has changed yet", async () => {
    await pageStands();
    before = await everything();
    assert.equal(await marked(), words.orbit);
    assert.deepEqual([await theme(), await file("theme.css")], ["", null]);
    await hand.picture("offered");
  });
  step("the first focus is on the button; with the keyboard one goes to the pictures, and Enter puts on also what is only marked", async () => {
    assert.equal(await focused(), words.go);
    for (let at = 0; at < 6 && await focused() !== words.orbit; at++) await hand.key("Tab", "Tab", 9, 8);
    assert.deepEqual([await focused(), await theme()], [words.orbit, ""]);
    await enter();
    await wears(samples.light["--background-primary"]);
    await hand.key("ArrowLeft", "ArrowLeft", 37);
    assert.deepEqual([await focused(), await marked(), await theme()], [words.own, words.orbit, "Orbit"]);
    await rest();
    await hand.picture("keyboard");
    await enter();
    await wears(before["--background-primary"]!);
    assert.deepEqual([await marked(), await everything()], [words.own, before]);
  });
  step("a press puts a look on the window at once, and the picture of the other one stays", async () => {
    await tile(words.orbit);
    await wears(samples.light["--background-primary"]);
    assert.deepEqual([await marked(), await theme(), await file("theme.css"), await file("manifest.json")], [words.orbit, "Orbit", carried["theme.css"], carried["manifest.json"]]);
    const own = await hand.run(() => getComputedStyle(document.querySelector(".orbit-window-sample")!).backgroundColor);
    assert.equal(own, "rgb(255, 255, 255)");
    await hand.picture("tried");
    await tile(words.own);
    await wears(before["--background-primary"]!);
    assert.deepEqual(await everything(), before);
  });
  step("Escape ends the page and leaves the window as it is, also after a restart", async () => {
    await hand.key("Escape", "Escape", 27);
    await pageGone();
    await session.relaunch();
    await ready();
    await quiet();
    assert.ok(await hand.run(() => !document.querySelector(".orbit-setting-sheet")));
    assert.equal(await theme(), "");
  });
  step("the page General says what the window wears, and its word changes it, in the window of their own that Obsidian gives its settings", async () => {
    const pane = front = await otherWindow(session, openGeneral, shots && join(shots, scenario + "-"));
    await says(words.wears.own, pane);
    await pane.press("the word", words.own);
    await pane.press("the other look", words.orbit);
    for (const at of [hand, pane]) await wears(samples.light["--background-primary"], at);
    await says(words.wears.orbit, pane);
    await rest();
    await pane.picture("general");
    await closeSettings();
    front = hand;
  });
  step("the look is there from the first moment after a restart, and stays when Orbit is switched off", async () => {
    await saved("Orbit");
    await session.relaunch();
    await wears(samples.light["--background-primary"]);
    await ready();
    await hand.run(async () => { await (window as any).app.plugins.disablePlugin("orbit"); });
    assert.equal(await colorOf("--background-primary"), samples.light["--background-primary"]);
    await hand.run(async () => { await (window as any).app.plugins.enablePlugin("orbit"); });
    await ready();
  });
  step("the command gives the window back as it was", async () => {
    await command("ui.use-own-theme");
    await wears(before["--background-primary"]!);
    assert.deepEqual(await everything(), before);
  });
} else if (scenario === "start") {
  step("Start closes the first page, and the quiet notice puts on Orbit's look when asked", async () => {
    await hand.run(() => { localStorage.setItem("language", "zh"); });
    await session.relaunch();
    await ready();
    await firstPageStands();
    assert.equal(await theme(), "");
    await hand.press("start", words.go);
    await pageGone();
    await hand.until("the notice offers the look", notice => document.body.innerText.includes(notice), words.notice);
    await hand.press("try it", words.try);
    await wears(samples.light["--background-primary"]);
  });
  const mine = carried["theme.css"].replace("body {", "body { --radius-s: 0px; ");
  step("a file that somebody has changed stays, which is said once", async () => {
    await session.quit();
    await writeFile(join(session.vault, ".obsidian/themes/Orbit/theme.css"), mine);
    await session.launch();
    await ready();
    await hand.until("it is said", words => document.body.innerText.includes(words), words.kept);
    await hand.picture("kept");
    assert.equal(await file("theme.css"), mine);
    await general();
    await says(words.kept);
    await rest();
    await hand.picture("kept-general");
    await closeSettings();
    await session.relaunch();
    await ready();
    await quiet();
    assert.ok(!await hand.run(words => document.body.innerText.includes(words), words.kept));
  });
  step("what is missing or older is written at the start, and the window wears it", async () => {
    await session.quit();
    await writeFile(join(session.vault, ".obsidian/themes/Orbit/theme.css"), "");
    await writeFile(join(session.vault, ".obsidian/themes/Orbit/theme.css.part"), carried["theme.css"]);
    await session.launch();
    await ready();
    await wears(samples.light["--background-primary"]);
    assert.equal(await file("theme.css"), carried["theme.css"]);
    assert.equal(await file("theme.css.part"), null);
  });
} else if (scenario === "own") {
  let before: Record<string, string>;
  step("somebody who has chosen a theme finds his own marked, and Start changes nothing", async () => {
    await pageStands();
    await wears("#fbf3e4");
    before = await everything();
    assert.equal(await marked(), "My theme “Paper”");
    await hand.picture("offered");
    await hand.press("the button", words.go);
    await pageGone();
    await quiet();
    assert.deepEqual([await theme(), await file("theme.css")], ["Paper", null]);
  });
  step("with Orbit's look his accent and his snippet still count", async () => {
    await command("ui.use-orbit-look");
    await wears(samples.light["--background-primary"]);
    assert.equal(await colorOf("--h1-size"), "3em");
    const accent = await hand.run(() => { const probe = document.body.appendChild(document.createElement("i")); probe.style.color = "var(--interactive-accent)"; const { color } = getComputedStyle(probe); probe.remove(); return color; });
    assert.match(accent, /^rgb\(4[5-9], 12[3-7], (7[6-9]|8[0-2])\)$/);
  });
  step("the settings follow what he picks in Obsidian, and that holds", async () => {
    await general();
    await says(words.wears.orbit);
    await hand.run(() => { (window as any).app.customCss.setTheme(""); });
    await says(words.wears.own);
    await hand.run(() => { (window as any).app.customCss.setTheme("Orbit"); });
    await says(words.wears.orbit);
    await closeSettings();
  });
  step("his own theme comes back as it was", async () => {
    await command("ui.use-own-theme");
    await wears("#fbf3e4");
    assert.equal(await theme(), "Paper");
    assert.deepEqual(await everything(), before);
  });
} else if (scenario === "updated") {
  const main = join(session.pluginDir, "main.js"), now = await readFile(main, "utf8"), earlier = now.replace(/(at:"general\/basics",order:20),first:20/, "$1");
  assert.notEqual(earlier, now, "an Orbit whose first page doesn't have the choice");
  await writeFile(main, earlier);
  step("somebody has used Orbit since before the choice came", async () => {
    await hand.press("the button", words.go);
    await pageGone();
  });
  step("the update offers him the look by itself, and speaks of nothing that isn't there", async () => {
    await session.quit();
    await writeFile(main, now);
    await session.launch();
    await ready();
    await pageStands();
    await rest();
    await hand.picture("page");
    const page = await hand.run(() => document.querySelector<HTMLElement>(".orbit-dialog")!.innerText);
    assert.match(page, /Orbit was updated[^]*The update brings this choice\./);
    assert.doesNotMatch(page, /underlined/);
    assert.deepEqual([await marked(), await theme()], [words.orbit, ""]);
  });
} else if (scenario === "refused") {
  step("where the files can't be written, nothing changes and the person reads why", async () => {
    await firstPageStands();
    const before = await everything();
    await hand.until("the notice offers the look", notice => document.body.innerText.includes(notice), words.notice);
    await hand.press("try it", words.try);
    await hand.until("the reason stands there", () => document.body.innerText.includes("so nothing has changed"));
    await rest();
    await hand.picture("reason");
    assert.deepEqual([await theme(), await everything()], ["", before]);
    assert.equal((await session.readVaultFile(".obsidian/themes")).text, "This is a file where Obsidian has a folder.");
  });
} else {
  const shape = (width: number, height: number) => session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  const dark = (on: boolean) => hand.run(on => { (window as any).app.changeTheme(on ? "obsidian" : "moonstone"); }, on);
  /** Nothing of the page leaves it, and what is pressed is large enough. */
  const holds = async (target: number) => assert.deepEqual(await hand.run(target => {
    const sheet = document.querySelector(".orbit-dialog")!, { left, right } = sheet.getBoundingClientRect(), wrong: string[] = [];
    if (left < -1 || right > innerWidth + 1) wrong.push("the page leaves the window");
    for (const one of sheet.querySelectorAll<HTMLElement>(".orbit-setting-sheet *")) { const box = one.getBoundingClientRect(); if (box.width > 1 && (box.left < left - 1 || box.right > right + 1)) wrong.push(one.className + " sticks out"); }
    for (const one of sheet.querySelectorAll<HTMLElement>("[role=radio]")) { const box = one.getBoundingClientRect(); if (box.height < target || box.width < target) wrong.push(one.innerText + " is too small"); }
    return wrong;
  }, target), []);
  step("the page in both looks, light and dark, wide and narrow", async () => {
    if (zh) { await hand.run(() => { localStorage.setItem("language", "zh"); }); await session.relaunch(); await ready(); }
    await hand.run(async () => { const { app } = window as any; await app.workspace.getLeaf().openFile(app.vault.getAbstractFileByPath("Marsh.md")); });
    await pageStands();
    assert.equal(await focused(), words.go, "also when Obsidian opens a note behind the page");
    for (const night of [false, true]) {
      await dark(night);
      for (const [width, height] of [[1100, 760], [360, 720]] as const) {
        await shape(width, height);
        await rest();
        await holds(24);
        await hand.picture(`offered-${night ? "dark" : "light"}-${width}`);
      }
      await shape(1100, 760);
      await tile(words.orbit);
      await wears(samples[night ? "dark" : "light"]["--background-primary"]);
      await rest();
      await hand.picture(`orbit-${night ? "dark" : "light"}-1100`);
      await shape(360, 720);
      await rest();
      await hand.picture(`orbit-${night ? "dark" : "light"}-360`);
      await tile(words.own);
      await hand.until("it is off again", () => !(window as any).app.vault.getConfig("cssTheme"));
    }
  });
  step("on a phone and on a tablet a finger puts it on, and the settings say so", async () => {
    const finger = new Touch(session);
    await dark(false);
    await saved("");
    for (const name of ["phone", "tablet"] as const) {
      await finger.emulate(name);
      if (name === "phone") {
        await pageStands();
        await holds(44);
        await hand.picture("phone-offered");
        await finger.tap(".orbit-segmented-option:not(:first-of-type)");
        await wears(samples.light["--background-primary"]);
        await rest();
        await hand.picture("phone-orbit");
        await finger.tap(".orbit-setting-sheet button[data-tone=main]");
        await pageGone();
        await saved("Orbit");
      }
      await general();
      await says(words.wears.orbit);
      await rest();
      await hand.picture(name + "-general");
      await closeSettings();
    }
  });
}

let failed = 0;
try {
  await session.launch({ enableOrbit: true });
  steps.unshift(["the kernel runs", ready]);
  for (const [name, work] of steps) {
    const began = Date.now();
    try { await work(); console.log(`✔ ${name} (${Date.now() - began} ms)`); }
    catch (error) { failed += 1; console.log(`✖ ${name}\n    ${String(error instanceof Error ? error.message : error).slice(0, 1500)}`); await front.picture("wrong-" + failed).catch(() => {}); break; }
  }
  /** Obsidian 1.16.2 itself, on an emulated iPhone: loading any theme asks for the size of a workspace that doesn't stand yet. It says so without Orbit too. */
  const itsOwn = /reading 'containerEl'\)\s+at app:\/\/obsidian\.md\/app\.js/, putThere = /ENOTDIR: not a directory, scandir .*\.obsidian\/themes'\s+at async .*app:\/\/obsidian\.md\/app\.js/, errors = session.host.consoleErrors.filter(error => scenario === "refused" ? !putThere.test(error) : !scenario.startsWith("looks-") || !itsOwn.test(error));
  if (errors.length) { failed += 1; console.log("✖ the console holds errors\n    " + errors.slice(0, 5).join("\n    ").slice(0, 1500)); }
} finally {
  const { dirGone, allPidsGone } = await session.close();
  if (!dirGone || !allPidsGone) { failed += 1; console.log("✖ Obsidian did not end"); }
}
process.exit(failed ? 1 : 0);
