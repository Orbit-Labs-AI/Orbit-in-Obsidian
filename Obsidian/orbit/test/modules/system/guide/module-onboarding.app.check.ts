// First-entry module guides in the real product: Board, Settings and Export trigger once, step through, stay silent after a reload, replay and reset from the guide, and dock on a phone.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../../e2e/app.ts";
import { pastFirstPage, walk } from "../../../e2e/hand.ts";
import { Touch } from "../../../e2e/touch.ts";

const ESCAPE = ["Escape", "Escape", 27] as const;
const folder = process.env.ORBIT_GATE_OUT ?? process.env.ORBIT_APP_PICTURES;
const session = await openOrbitApp({ name: "module-onboarding", deadlineMs: 300_000, seedFiles: { "Plan.md": "# Plan\n\nA note to export.\n" } });
const hand = new Touch(session), steps: [string, () => Promise<void>][] = [], step = (name: string, work: () => Promise<void>) => steps.push([name, work]);
const running = () => !!(window as any).app?.plugins?.plugins?.orbit?.running;
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));

async function call(name: string, input: unknown = {}) {
  return await hand.run(async (name: string, input: unknown) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    return (await orbit.me.call(orbit.named(name), input)).out;
  }, name, input) as Record<string, any>;
}
async function reloaded(change: () => Promise<unknown>) {
  const before = await hand.run(() => performance.timeOrigin);
  await change();
  for (const end = Date.now() + 30_000; Date.now() < end; await sleep(150))
    if (await hand.run(before => performance.timeOrigin !== before && !!(window as any).app?.plugins?.plugins?.orbit?.running, before).catch(() => false)) return;
  throw new Error("Obsidian did not come back");
}
const openGuide = async () => {
  await call("system.open-guide");
  await hand.until("the guide", () => !!document.querySelector(".workspace-leaf.mod-active .orbit-disclosure"));
};
const findCard = () => {
  const card = document.querySelector<HTMLElement>(".orbit-coach-card");
  if (!card || !card.getClientRects().length) return null;
  const at = document.querySelector<HTMLElement>(".orbit-coach-target");
  const where = at ? at.closest(".orbit-dialog") ? "dialog" : at.closest(".modal.mod-settings") ? "settings" : at.closest(".orbit-page") ? "page" : at.closest(".orbit-split") ? "split" : "other" : "none";
  return {
    badge: card.querySelector(".orbit-coach-badge")?.textContent ?? "",
    counter: card.querySelector(".orbit-coach-step")?.textContent ?? "",
    title: card.querySelector(".orbit-coach-title")?.textContent ?? "",
    role: card.getAttribute("role"),
    dialogs: document.querySelectorAll("[role=dialog]:not([data-leaving])").length,
    target: at ? { where, visible: at.getClientRects().length > 0, action: at.getAttribute("data-orbit-action"), orbitOption: at.getAttribute("data-orbit-option") } : null,
    docked: card.dataset.docked,
    buttons: [...card.querySelectorAll<HTMLButtonElement>("button")].map(one => one.innerText.trim()),
  };
};
const waitCard = async (label = "the coach card") => {
  await hand.until(label, () => { const card = document.querySelector<HTMLElement>(".orbit-coach-card"); return !!card && card.getClientRects().length > 0; });
  return await hand.run(findCard) as NonNullable<ReturnType<typeof findCard>>;
};
const noCard = async (label: string, ms = 800) => { await sleep(ms); const found = await hand.run(() => { const card = document.querySelector<HTMLElement>(".orbit-coach-card"); return card ? card.innerText : null; }); assert.equal(found, null, label + (found ? ": " + found : "")); };
const cardButton = (label: string) => [...document.querySelectorAll<HTMLElement>(".orbit-coach-card button")].find(one => one.getClientRects().length && one.innerText.trim() === label);
const hasCardButton = (label: string) => [...document.querySelectorAll<HTMLElement>(".orbit-coach-card button")].some(one => one.getClientRects().length && one.innerText.trim() === label);
const pressCard = (label: string) => hand.reach(`the coach button ${label}`, cardButton, label);
const hasButton = (label: string) => [...document.querySelectorAll<HTMLElement>("button, [role=button]")].some(one => one.getClientRects().length && one.innerText.trim() === label);
const guideButton = (label: string) => [...document.querySelectorAll<HTMLElement>("button, [role=button]")].find(one => one.getClientRects().length && one.innerText.trim() === label);
const guideFold = () => [...document.querySelectorAll<HTMLElement>(".orbit-disclosure button")].find(one => one.getClientRects().length && ["modules, replay any time", "个模块，随时可以重看", "Module guides", "模块操作引导"].some(words => one.innerText.includes(words)));
const guideAction = async (label: string) => {
  await hand.until("the module guides launcher", () => [...document.querySelectorAll<HTMLElement>(".orbit-disclosure button")].some(one => ["modules, replay any time", "个模块，随时可以重看"].some(words => one.innerText.includes(words))));
  if (!await hand.run(hasButton, label)) await hand.reach("the module guides fold", guideFold);
  await hand.until(`${label} stands in the guide`, hasButton, label);
  await hand.reach(label, guideButton, label);
};
const capture = async (name: string) => {
  await sleep(450);
  if (!folder) return;
  const { data } = await session.host.cdp!.send("Page.captureScreenshot", { format: "png" }) as { readonly data: string };
  await writeFile(join(folder, name), Buffer.from(data, "base64"));
  console.log("picture: " + name);
};

step("the first entry to Board opens one non-modal card on a real control, walks back and forth and finishes seen", async () => {
  await call("task.create", { title: "Plan the walkthrough" });
  await call("task.create", { title: "Capture the screens" });
  await call("board.open");
  await hand.until("the board", () => !!document.querySelector(".orbit-page .orbit-list, .orbit-page .orbit-table-view, .orbit-page .orbit-board-first"));
  const one = await waitCard("the Board coach card");
  assert.equal(one.badge, "Board and views");
  assert.equal(one.counter, "Step 1 of 5");
  assert.equal(one.title, "Switch the layout");
  assert.equal(one.role, "region");
  assert.equal(one.dialogs, 0, "the card is never a dialog");
  assert.equal(one.target?.where, "page");
  assert.equal(one.target?.visible, true);
  await pressCard("Next");
  await hand.until("the second step", () => document.querySelector(".orbit-coach-step")?.textContent === "Step 2 of 5");
  assert.equal(await hand.run(() => document.querySelector(".orbit-coach-title")?.textContent), "Search and filter");
  await pressCard("Back");
  await hand.until("the first step again", () => document.querySelector(".orbit-coach-step")?.textContent === "Step 1 of 5");
  for (const at of [2, 3, 4, 5]) {
    await pressCard("Next");
    await hand.until(`step ${at}`, number => document.querySelector(".orbit-coach-step")?.textContent === `Step ${number} of 5`, at);
  }
  const last = await hand.run(findCard) as NonNullable<ReturnType<typeof findCard>>;
  assert.ok(last.buttons.includes("Done"), "the last step ends with Done: " + last.buttons.join(", "));
  await pressCard("Done");
  await hand.until("the card has gone", () => !document.querySelector(".orbit-coach-card") && !document.querySelector(".orbit-coach-target"));
  assert.equal(await hand.run(() => document.querySelectorAll("[role=dialog]").length), 0);
  await openGuide();
  await call("board.open");
  await hand.until("the board again", () => !!document.querySelector(".orbit-page .orbit-list, .orbit-page .orbit-table-view, .orbit-page .orbit-board-first"));
  await noCard("a module guide that was finished does not come by itself again");
});

step("after a reload the seen Board guide stays away", async () => {
  await reloaded(() => hand.run(() => { setTimeout(() => location.reload(), 0); }));
  await pastFirstPage(hand);
  await call("board.open");
  await hand.until("the board after reload", () => !!document.querySelector(".orbit-page .orbit-list, .orbit-page .orbit-table-view, .orbit-page .orbit-board-first"));
  await noCard("the recorded module stays seen after a reload");
});

step("the first opening of Settings and of Export triggers their own contextual tours cleanly", async () => {
  await call("config.open");
  await hand.until("the settings of Orbit", () => !!document.querySelector(".modal.mod-settings"));
  const settings = await waitCard("the Settings coach card");
  assert.equal(settings.badge, "Settings and hybrid sync");
  assert.equal(settings.counter, "Step 1 of 4");
  assert.equal(settings.title, "Find a setting in your own words");
  assert.equal(settings.role, "region");
  assert.equal(settings.dialogs, 0);
  assert.equal(settings.target?.where, "settings");
  assert.equal(settings.target?.visible, true);
  await pressCard("Next");
  await hand.until("the second Settings step", () => document.querySelector(".orbit-coach-step")?.textContent === "Step 2 of 4");
  await pressCard("Skip");
  await hand.until("the Settings card has gone", () => !document.querySelector(".orbit-coach-card"));
  await sleep(400);
  await hand.run(() => { (window as any).app.setting?.close?.(); });
  await hand.until("the settings have closed", () => !document.querySelector(".modal.mod-settings"));
  await call("config.open");
  await hand.until("the settings again", () => !!document.querySelector(".modal.mod-settings"));
  await noCard("Settings does not come again once seen");
  await hand.run(() => { (window as any).app.setting?.close?.(); });
  await hand.until("the settings have closed again", () => !document.querySelector(".modal.mod-settings"));

  await call("export.open", { path: "Plan.md" });
  await hand.until("the export dialog", () => !!document.querySelector(".orbit-export-window .orbit-dialog, .orbit-dialog"));
  const exported = await waitCard("the Export coach card");
  assert.equal(exported.badge, "Export to PDF, Word and Markdown");
  assert.equal(exported.counter, "Step 1 of 4");
  assert.equal(exported.title, "Choose the format");
  assert.equal(exported.role, "region");
  assert.equal(exported.dialogs, 1, "the export dialog stays the only dialog while the card points into it");
  assert.equal(exported.target?.where, "dialog");
  assert.equal(exported.target?.visible, true);
  await pressCard("Skip");
  await hand.until("the Export card has gone", () => !document.querySelector(".orbit-coach-card"));
  await sleep(300);
  await hand.key(...ESCAPE);
  await hand.until("the export dialog has closed", () => !document.querySelector(".orbit-export-window, .orbit-dialog"));
});

step("Reset all guides and Start from the guide bring module tours back end-to-end", async () => {
  await openGuide();
  await guideAction("Reset all guides");
  await sleep(250);
  await call("board.open");
  await hand.until("the board again", () => !!document.querySelector(".orbit-page .orbit-list, .orbit-page .orbit-table-view, .orbit-page .orbit-board-first"));
  const returned = await waitCard("the Board guide after the reset");
  assert.equal(returned.counter, "Step 1 of 5");
  await pressCard("Skip");
  await hand.until("the card has gone", () => !document.querySelector(".orbit-coach-card"));
  await sleep(300);
  await openGuide();
  await guideAction("Start Board and views");
  const replayed = await waitCard("the replayed Board guide");
  assert.equal(replayed.counter, "Step 1 of 5");
  assert.equal(replayed.title, "Switch the layout");
  assert.equal(replayed.target?.where, "page");
  await pressCard("Skip");
  await hand.until("the replayed card has gone", () => !document.querySelector(".orbit-coach-card"));
  await sleep(300);
  await openGuide();
  await guideAction("Start Export to PDF, Word and Markdown");
  await hand.until("the replayed export dialog", () => !!document.querySelector(".orbit-export-window .orbit-dialog, .orbit-dialog"));
  const replayedExport = await waitCard("the replayed Export guide");
  assert.equal(replayedExport.badge, "Export to PDF, Word and Markdown");
  assert.equal(replayedExport.target?.where, "dialog");
  await pressCard("Skip");
  await hand.until("the replayed Export card has gone", () => !document.querySelector(".orbit-coach-card"));
  await sleep(250);
  await hand.key(...ESCAPE);
  await hand.until("the replayed export dialog has closed", () => !document.querySelector(".orbit-export-window, .orbit-dialog"));
  await openGuide();
  await guideAction("Start Task details");
  await hand.until("the replayed detail dialog", () => !!document.querySelector(".orbit-dialog"));
  const replayedDetail = await waitCard("the replayed Task details guide");
  assert.equal(replayedDetail.badge, "Task details");
  assert.equal(replayedDetail.target?.where, "dialog");
  await pressCard("Skip");
  await hand.until("the replayed Detail card has gone", () => !document.querySelector(".orbit-coach-card"));
  await sleep(250);
  await hand.key(...ESCAPE);
  await hand.until("the replayed detail dialog has closed", () => !document.querySelector(".orbit-dialog"));
});

step("light high-DPI pictures in English and Chinese show the live card on Board and Settings", async () => {
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await sleep(300);
  await hand.run(() => { (window as any).app.changeTheme("moonstone"); });
  await openGuide();
  await call("system.reset-module-guides");
  await call("board.open");
  const englishBoard = await waitCard("the English Board card");
  assert.equal(englishBoard.counter, "Step 1 of 5");
  await capture("onboarding-board-en.png");
  await pressCard("Skip");
  await call("config.open");
  await hand.until("the settings for the English picture", () => !!document.querySelector(".modal.mod-settings"));
  const englishSettings = await waitCard("the English Settings card");
  assert.equal(englishSettings.counter, "Step 1 of 4");
  await capture("onboarding-settings-en.png");
  await pressCard("Skip");
  await hand.run(() => { (window as any).app.setting?.close?.(); });
  await hand.until("the settings have closed", () => !document.querySelector(".modal.mod-settings"));

  await hand.run(() => { localStorage.setItem("language", "zh"); });
  await reloaded(() => hand.run(() => { setTimeout(() => location.reload(), 0); }));
  await pastFirstPage(hand);
  await hand.run(() => { (window as any).app.changeTheme("moonstone"); });
  await openGuide();
  await call("system.reset-module-guides");
  await call("board.open");
  await hand.until("the Chinese board", () => !!document.querySelector(".orbit-page"));
  const chineseBoard = await waitCard("the Chinese Board card");
  assert.equal(chineseBoard.badge, "看板与视图");
  assert.equal(chineseBoard.counter, "步骤 1 / 5");
  assert.equal(chineseBoard.title, "换一种布局");
  await capture("onboarding-board-zh.png");
  await pressCard("跳过");
  await call("config.open");
  await hand.until("the settings for the Chinese picture", () => !!document.querySelector(".modal.mod-settings"));
  const chineseSettings = await waitCard("the Chinese Settings card");
  assert.equal(chineseSettings.badge, "统一设置中心与混合同步");
  assert.equal(chineseSettings.counter, "步骤 1 / 4");
  assert.equal(chineseSettings.title, "用自己的话找设置");
  await capture("onboarding-settings-zh.png");
  await pressCard("跳过");
  await hand.run(() => { (window as any).app.setting?.close?.(); });
  await hand.until("the settings have closed", () => !document.querySelector(".modal.mod-settings"));
});

step("on an emulated phone the coach card docks at the bottom without clipping or overflow", async () => {
  await hand.emulate("phone");
  await pastFirstPage(hand);
  await openGuide();
  await call("system.reset-module-guides");
  await call("board.open");
  const card = await waitCard("the phone coach card");
  assert.equal(card.docked, "true", "the card docks at the bottom on a phone");
  assert.equal(card.role, "region");
  const box = await hand.run(() => {
    const card = document.querySelector<HTMLElement>(".orbit-coach-card")!, rect = card.getBoundingClientRect();
    const buttons = [...card.querySelectorAll<HTMLElement>("button")].map(one => { const at = one.getBoundingClientRect(); return { label: one.innerText.trim(), left: at.left, right: at.right, top: at.top, bottom: at.bottom }; });
    return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height, innerWidth, innerHeight, scrollWidth: card.scrollWidth, clientWidth: card.clientWidth, scrollHeight: card.scrollHeight, clientHeight: card.clientHeight, buttons, target: document.querySelector(".orbit-coach-target")?.getBoundingClientRect().toJSON() ?? null, rootWidth: document.documentElement.scrollWidth };
  });
  assert.ok(box.left >= 0 && box.right <= box.innerWidth + 1, `card fits horizontally: ${JSON.stringify(box)}`);
  assert.ok(box.top >= 0 && box.bottom <= box.innerHeight + 1, `card fits vertically: ${JSON.stringify(box)}`);
  assert.ok(box.scrollWidth <= box.clientWidth + 1, `card has no horizontal overflow: ${JSON.stringify(box)}`);
  assert.ok(box.scrollHeight <= box.clientHeight + 1, `card has no clipped content: ${JSON.stringify(box)}`);
  assert.ok(box.buttons.length >= 2 && box.buttons.every(one => one.left >= 0 && one.right <= box.innerWidth + 1 && one.top >= 0 && one.bottom <= box.innerHeight + 1), "every card button stands inside the phone window: " + JSON.stringify(box.buttons));
  assert.ok(box.rootWidth <= box.innerWidth + 1, "the page does not scroll sideways because of the card: " + box.rootWidth + " > " + box.innerWidth);
  if (folder) await capture("onboarding-board-phone.png");
  await hand.tap(".orbit-coach-card button[data-tone='main']").catch(async () => { await pressCard("下一步"); });
  await hand.until("the phone card moves to step 2", () => document.querySelector(".orbit-coach-step")?.textContent === "步骤 2 / 5");
  await pressCard("跳过");
  await hand.until("the phone card has gone", () => !document.querySelector(".orbit-coach-card"));
});

await walk(session, hand, "module onboarding", async () => {
  await hand.until("Obsidian and Orbit run", running);
  await hand.run(() => { (window as any).app.vault.setConfig("settingsPopoutWindow", false); });
}, steps);
