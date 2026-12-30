// The look of the window in the real Obsidian, with the package as it is built: node test/modules/ui/look.app.check.ts [first|start|own|updated|refused|looks-en|looks-zh] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { carried } from "../../../src/modules/ui/files.ts";
import { samples } from "../../../src/modules/ui/theme.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage } from "../../e2e/hand.ts";
import { Touch } from "../../e2e/touch.ts";

export const appParts = ["first", "start", "own", "updated", "refused", "looks-en", "looks-zh"] as const;
const { part: scenario, shots } = appCheckArgs(appParts), zh = scenario === "start" || scenario === "looks-zh";
const beforeRestart: string[] = [];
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
  ? {
      notice: "Orbit 有一套自己的外观。", try: "试试看", applied: "已换上 Orbit 的外观。", undo: "撤销",
      row: "窗口的外观", orbit: "Orbit", own: "Obsidian 默认", paper: "Paper",
      kept: "是你改过的，更新不会替换它",
    }
  : {
      notice: "Orbit has a look of its own.", try: "Try it", applied: "Orbit's own look is on.", undo: "Undo",
      row: "Look of the window", orbit: "Orbit", own: "Obsidian default", paper: "Paper",
      kept: "so updates leave it alone",
    };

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
const notice = (at = hand) => at.until("the notice offers the look", notice => document.body.innerText.includes(notice), words.notice);
const toastGone = (text: string, at = hand) => at.until("the notice has gone", text => !document.body.innerText.includes(text), text);
const rest = () => new Promise(done => setTimeout(done, 700));
/** The sentence stands where a person can read and press it: Obsidian's settings slide in, and a page on its way is there already. */
const says = (sentence: string, at = hand) => at.until("it says: " + sentence, sentence => {
  const one = [...document.querySelectorAll<HTMLElement>(".setting-item")].find(one => one.innerText.replace(/\s+/g, " ").trim().includes(sentence));
  if (!one) return false;
  one.scrollIntoView({ block: "center" });
  const { left, top, width, height } = one.getBoundingClientRect();
  const seen = document.elementFromPoint(left + width / 2, top + height / 2);
  return Boolean(seen && one.contains(seen));
}, sentence);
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
const openGeneral = () => hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("config.open"), { page: "general" }); });
const general = async () => {
  await openGeneral();
};
/** The row of the look, marked so that a finger finds it too. Short names stand side by side; longer ones open a menu. */
const lookRow = (now: string, at = hand) => at.until("the look is " + now, (name, now) => {
  const row = [...document.querySelectorAll<HTMLElement>(".setting-item")].find(one => one.querySelector<HTMLElement>(".orbit-setting-row-name")?.innerText.trim() === name), select = row?.querySelector<HTMLElement>(".orbit-setting-select"), segmented = row?.querySelector<HTMLElement>(".orbit-segmented");
  const shown = select ? select.querySelector<HTMLElement>(".orbit-setting-select-now")?.innerText.trim() : segmented?.querySelector<HTMLElement>('[role=radio][aria-checked="true"]')?.innerText.trim();
  const control = shown === now ? select ?? segmented : undefined;
  if (!row || !control) return false;
  row.dataset.look = "";
  row.scrollIntoView({ block: "center" });
  const point = control.querySelector<HTMLElement>('[role=radio][aria-checked="true"]') ?? control, { left, top, width, height } = point.getBoundingClientRect(), seen = document.elementFromPoint(left + width / 2, top + height / 2);
  return Boolean(seen && control.contains(seen));
}, words.row, now);
const openLooks = async () => { if (await hand.run(() => Boolean(document.querySelector("[data-look] .orbit-setting-select")))) await hand.reach("the look", () => document.querySelector("[data-look] .orbit-setting-select")); };
const pickLook = (name: string) => hand.press("the look " + name, name);
/** Nothing of the look row leaves the settings page, and what is pressed is large enough. */
const rowHolds = async (target: number) => assert.deepEqual(await hand.run(target => {
  const root = document.querySelector<HTMLElement>("[data-look]")!, { left, right } = root.getBoundingClientRect(), wrong: string[] = [];
  if (left < -1 || right > innerWidth + 1) wrong.push(`the row leaves the window (${Math.round(left)}..${Math.round(right)} of ${innerWidth})`);
  for (const one of root.querySelectorAll<HTMLElement>(".orbit-root *")) {
    const box = one.getBoundingClientRect();
    // The room around a word that can be pressed may lie beside the column, never outside the window.
    if (box.width > 1 && (box.left < Math.max(0, left - 11) || box.right > Math.min(innerWidth, right + 11))) wrong.push(one.className + " sticks out");
    if (one.matches(".orbit-setting-select") && (box.height < target || box.width < target)) wrong.push(one.innerText + " is too small");
  }
  return wrong;
}, target), []);
/** The menu of the looks lies in the window and its lines are large enough. */
const slipHolds = async (target: number) => assert.deepEqual(await hand.run(target => {
  const wrong: string[] = [];
  for (const one of document.querySelectorAll<HTMLElement>("[role=menuitemcheckbox]")) {
    const box = one.getBoundingClientRect();
    if (box.left < -1 || box.right > innerWidth + 1) wrong.push(one.innerText + " leaves the window");
    if (box.height < target || box.width < target) wrong.push(one.innerText + " is too small");
  }
  return wrong;
}, target), []);
const shape = (width: number, height: number) => session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
const dark = (on: boolean) => hand.run(on => { (window as any).app.changeTheme(on ? "obsidian" : "moonstone"); }, on);

if (scenario === "first") {
  let before: Record<string, string>;
  step("a fresh vault keeps its look until a change is requested", async () => {
    await notice();
    assert.ok(await hand.run(() => !document.querySelector(".orbit-setting-sheet, .orbit-dialog")));
    before = await everything();
    assert.deepEqual([await theme(), await file("theme.css"), await file("manifest.json")], ["", null, null]);
    await hand.picture("offered");
  });
  step("Try it puts Orbit's look on the window at once, and Undo puts it back", async () => {
    await hand.press("try it", words.try);
    await wears(samples.light["--background-primary"]);
    assert.deepEqual([await theme(), await file("theme.css"), await file("manifest.json")], ["Orbit", carried["theme.css"], carried["manifest.json"]]);
    await hand.until("it says it is on", words => document.body.innerText.includes(words), words.applied);
    await hand.press("undo", words.undo);
    await wears(before["--background-primary"]!);
    assert.deepEqual([await theme(), await everything()], ["", before]);
    await hand.picture("undone");
  });
  step("the notice is not offered again, and the command puts the look on from the first moment and takes it off", async () => {
    await session.relaunch();
    await ready();
    await quiet();
    assert.ok(!await hand.run(words => document.body.innerText.includes(words), words.notice));
    assert.ok(await hand.run(() => !document.querySelector(".orbit-setting-sheet, .orbit-dialog")));
    await command("ui.use-orbit-look");
    await wears(samples.light["--background-primary"]);
    await saved("Orbit");
    await session.relaunch();
    await wears(samples.light["--background-primary"]);
    await ready();
    await hand.run(async () => { await (window as any).app.plugins.disablePlugin("orbit"); });
    assert.equal(await colorOf("--background-primary"), samples.light["--background-primary"]);
    await hand.run(async () => { await (window as any).app.plugins.enablePlugin("orbit"); });
    await ready();
    await command("ui.use-own-theme");
    await wears(before["--background-primary"]!);
    assert.deepEqual(await everything(), before);
  });
} else if (scenario === "start") {
  step("the quiet notice puts Orbit's look on when asked", async () => {
    await hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("config.update"), { set: { "ui.language": "zh-CN" }, for: "person" }); });
    await notice();
    assert.equal(await theme(), "");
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
  step("somebody who has chosen a theme keeps it, and the quiet notice offers Orbit's look with a way back", async () => {
    await notice();
    assert.ok(await hand.run(() => !document.querySelector(".orbit-setting-sheet, .orbit-dialog")));
    await wears("#fbf3e4");
    before = await everything();
    assert.deepEqual([await theme(), await file("theme.css")], ["Paper", null]);
    await hand.press("try it", words.try);
    await wears(samples.light["--background-primary"]);
    assert.equal(await file("theme.css"), carried["theme.css"]);
    assert.equal(await colorOf("--h1-size"), "3em");
    const accent = await hand.run(() => { const probe = document.body.appendChild(document.createElement("i")); probe.style.color = "var(--interactive-accent)"; const { color } = getComputedStyle(probe); probe.remove(); return color; });
    assert.match(accent, /^rgb\(4[5-9], 12[3-7], (7[6-9]|8[0-2])\)$/);
    await hand.press("undo", words.undo);
    await wears("#fbf3e4");
    assert.deepEqual([await theme(), await everything()], ["Paper", before]);
  });
  step("the settings follow what he picks, and that holds", async () => {
    await general();
    await lookRow(words.paper);
    await openLooks();
    await pickLook(words.orbit);
    await wears(samples.light["--background-primary"]);
    await lookRow(words.orbit);
    await openLooks();
    await pickLook(words.paper);
    await wears("#fbf3e4");
    await lookRow(words.paper);
    await hand.run(() => { (window as any).app.customCss.setTheme(""); });
    await lookRow(words.own);
    await hand.run(() => { (window as any).app.customCss.setTheme("Orbit"); });
    await lookRow(words.orbit);
    await rest();
    await hand.picture("general");
    await closeSettings();
  });
  step("his own theme comes back as it was", async () => {
    await command("ui.use-own-theme");
    await wears("#fbf3e4");
    assert.equal(await theme(), "Paper");
    assert.deepEqual(await everything(), before);
  });
} else if (scenario === "updated") {
  step("a vault that has used Orbit opens no window and says nothing on the next start", async () => {
    await notice();
    assert.ok(await hand.run(() => !document.querySelector(".orbit-setting-sheet, .orbit-dialog")));
    await hand.run(() => { document.querySelector<HTMLButtonElement>(".orbit-toast-actions button")?.focus(); });
    await hand.key("Escape", "Escape", 27);
    await toastGone(words.notice);
    const before = await everything();
    await session.relaunch();
    await ready();
    await quiet();
    assert.ok(!await hand.run(words => document.body.innerText.includes(words), words.notice));
    assert.ok(await hand.run(() => !document.querySelector(".orbit-setting-sheet, .orbit-dialog")));
    assert.deepEqual([await theme(), await file("theme.css"), await everything()], ["", null, before]);
  });
} else if (scenario === "refused") {
  step("where the files can't be written, nothing changes and the person reads why", async () => {
    await notice();
    const before = await everything();
    await hand.press("try it", words.try);
    await hand.until("the reason stands there", () => document.body.innerText.includes("so nothing has changed"));
    await rest();
    await hand.picture("reason");
    assert.deepEqual([await theme(), await everything()], ["", before]);
    assert.equal((await session.readVaultFile(".obsidian/themes")).text, "This is a file where Obsidian has a folder.");
    beforeRestart.push(...session.host.consoleErrors);
    await session.relaunch();
    await pastFirstPage(hand, "restart");
  });
} else {
  step("the look in General holds in both looks, light and dark, wide and narrow", async () => {
    if (zh) { await hand.run(() => { localStorage.setItem("language", "zh"); }); await session.relaunch(); await ready(); }
    await general();
    await lookRow(words.own);
    for (const night of [false, true]) {
      await dark(night);
      for (const [width, height] of [[1100, 760], [700, 720]] as const) {
        await shape(width, height);
        await rest();
        await rowHolds(24);
        await hand.picture(`general-${night ? "dark" : "light"}-${width}`);
      }
      await shape(1100, 760);
      await openLooks();
      await slipHolds(24);
      await hand.picture(`slip-${night ? "dark" : "light"}`);
      await pickLook(words.orbit);
      await wears(samples[night ? "dark" : "light"]["--background-primary"]);
      await lookRow(words.orbit);
      await openLooks();
      await pickLook(words.own);
      await hand.until("it is off again", () => !(window as any).app.vault.getConfig("cssTheme"));
      await lookRow(words.own);
    }
  });
  step("on a phone and on a tablet a finger puts it on, and the settings say so", async () => {
    const finger = new Touch(session);
    await dark(false);
    await saved("");
    for (const name of ["phone", "tablet"] as const) {
      await finger.emulate(name);
      await dark(false);
      await hand.until("Obsidian's light theme", () => !document.body.classList.contains("theme-dark"));
      await general();
      if (name === "phone") {
        await lookRow(words.own);
        await rest();
        await rowHolds(44);
        await finger.tap("[data-look] .orbit-setting-select");
        await hand.until("the slip with the looks", () => Boolean(document.querySelector("[role=menuitemcheckbox]")));
        await rest();
        await slipHolds(44);
        await hand.picture("phone-offered");
        await finger.tap("[role=menuitemcheckbox][aria-checked=false]");
        await wears(samples.light["--background-primary"]);
        await lookRow(words.orbit);
        await rest();
        await hand.picture("phone-orbit");
        await saved("Orbit");
      }
      await lookRow(words.orbit);
      await rest();
      await hand.picture(name + "-general");
      await closeSettings();
    }
  });
}

let failed = 0;
try {
  await session.launch({ enableOrbit: true });
  steps.unshift(["the kernel runs", ready], ["the first start matches the package", () => pastFirstPage(hand, "install")]);
  for (const [name, work] of steps) {
    const began = Date.now();
    try { await work(); console.log(`✔ ${name} (${Date.now() - began} ms)`); }
    catch (error) { failed += 1; console.log(`✖ ${name}\n    ${String(error instanceof Error ? error.message : error).slice(0, 1500)}`); await hand.picture("wrong-" + failed).catch(() => {}); break; }
  }
  /** Obsidian 1.16.2 itself, on an emulated iPhone: loading any theme asks for the size of a workspace that doesn't stand yet. It says so without Orbit too. */
  const itsOwn = /reading 'containerEl'\)\s+at app:\/\/obsidian\.md\/app\.js/, putThere = /ENOTDIR: not a directory, scandir .*\.obsidian\/themes'[\s\S]*app:\/\/obsidian\.md\/app\.js/, errors = [...beforeRestart, ...session.host.consoleErrors].filter(error => scenario === "refused" ? !putThere.test(error) : !scenario.startsWith("looks-") || !itsOwn.test(error));
  if (errors.length) { failed += 1; console.log("✖ the console holds errors\n    " + errors.slice(0, 5).join("\n    ").slice(0, 1500)); }
} finally {
  const { dirGone, allPidsGone } = await session.close();
  if (!dirGone || !allPidsGone) { failed += 1; console.log("✖ Obsidian did not end"); }
}
process.exit(failed ? 1 : 0);
