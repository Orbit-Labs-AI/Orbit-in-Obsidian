// First-entry module guides in the real product: shared popover card on Board, Settings (General & Home), and Export; exact target rings; light/dark desktop and phone pictures.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../../e2e/app.ts";
import { pastFirstPage, walk } from "../../../e2e/hand.ts";
import { Touch } from "../../../e2e/touch.ts";

const ESCAPE = ["Escape", "Escape", 27] as const;
const folder = process.env.ORBIT_GATE_OUT ?? process.env.ORBIT_APP_PICTURES;
const session = await openOrbitApp({ name: "module-onboarding", deadlineMs: 360_000, guide: true, seedFiles: { "Plan.md": "# Plan\n\nA note to export.\n" } });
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
  const layer = document.querySelector<HTMLElement>(".orbit-layer[data-kind='popover']:not([data-leaving])");
  if (!layer || !layer.getClientRects().length) return null;
  const at = document.querySelector<HTMLElement>(".orbit-guide-pointed");
  const where = at ? at.closest(".orbit-dialog") ? "dialog" : at.closest(".modal.mod-settings") ? "settings" : at.closest(".orbit-page") ? "page" : at.closest(".orbit-split") ? "split" : "other" : "none";
  const titleEl = layer.querySelector<HTMLElement>(".orbit-popover-title");
  const buttons = [...layer.querySelectorAll<HTMLButtonElement>("button")].filter(one => one.getClientRects().length).map(one => ({
    text: one.innerText.trim(),
    aria: one.getAttribute("aria-label") ?? "",
    rect: one.getBoundingClientRect().toJSON(),
  }));
  const popRect = layer.getBoundingClientRect();
  const visibleToasts = [...document.querySelectorAll<HTMLElement>(".orbit-toast-card:not([data-waits])")].filter(one => one.getClientRects().length && getComputedStyle(one).visibility !== "hidden");
  const toastOverlaps = visibleToasts.some(one => {
    const r = one.getBoundingClientRect();
    return r.left < popRect.right && popRect.left < r.right && r.top < popRect.bottom && popRect.top < r.bottom;
  });
  return {
    counter: layer.querySelector<HTMLElement>(".orbit-popover-aside")?.textContent?.trim() ?? "",
    title: titleEl?.firstChild?.textContent?.trim() ?? "",
    text: layer.innerText,
    stands: layer.dataset.stands ?? "",
    ariaModal: layer.getAttribute("aria-modal"),
    hasIconInPress: Boolean(layer.querySelector(".orbit-sentence-pattern-place > .orbit-icon")),
    modalDialogs: [...document.querySelectorAll<HTMLElement>(".orbit-layer[data-kind='dialog']:not([data-leaving]), .orbit-dialog:not([data-leaving])")].filter(one => !one.parentElement?.closest(".orbit-layer[data-kind='dialog'], .orbit-dialog")).length,
    toastOverlaps,
    target: at ? {
      where,
      visible: at.getClientRects().length > 0,
      tag: at.tagName.toLowerCase(),
      classes: at.className,
      isFindInput: at.matches(".orbit-setting-find input"),
      isFold: at.matches(".orbit-setting-fold"),
      isIntro: at.matches(".orbit-setting-intro"),
      isSegmented: at.matches(".orbit-page-views .orbit-segmented"),
      isPageMore: at.matches(".orbit-page-more > button"),
      isPageSeek: at.matches(".orbit-page-seek > button"),
      isPageFind: at.matches(".orbit-page-find input"),
      isPageAction: at.matches(".orbit-page-actions > button"),
      isPageTitle: at.matches(".orbit-page-title button"),
      settingName: at.querySelector(".setting-item-name")?.textContent?.trim() ?? "",
      text: at.innerText.trim().slice(0, 80),
      rect: at.getBoundingClientRect().toJSON(),
    } : null,
    buttons,
  };
};
const waitCard = async (label = "the coach card") => {
  await hand.until(label, () => {
    const layer = document.querySelector<HTMLElement>(".orbit-layer[data-kind='popover']:not([data-leaving])");
    return !!layer && layer.getClientRects().length > 0;
  });
  await hand.run(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  return await hand.run(findCard) as NonNullable<ReturnType<typeof findCard>>;
};
const noCard = async (label: string, ms = 800) => {
  await sleep(ms);
  const found = await hand.run(() => {
    const layer = document.querySelector<HTMLElement>(".orbit-layer[data-kind='popover']:not([data-leaving])");
    return layer ? layer.innerText : null;
  });
  assert.equal(found, null, label + (found ? ": " + found : ""));
};
const cardButton = (label: string) => [...document.querySelectorAll<HTMLElement>(".orbit-layer[data-kind='popover']:not([data-leaving]) button")]
  .find(one => one.getClientRects().length && (one.innerText.trim() === label || one.getAttribute("aria-label") === label));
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
const buttonNames = (card: NonNullable<ReturnType<typeof findCard>>) => card.buttons.map(one => one.aria || one.text);
const capture = async (name: string) => {
  await sleep(450);
  if (!folder) return;
  const { data } = await session.host.cdp!.send("Page.captureScreenshot", { format: "png" }) as { readonly data: string };
  await writeFile(join(folder, name), Buffer.from(data, "base64"));
  console.log("picture: " + name);
};

step("the first entry to Board opens the shared popover card on exact controls, steps back and forth, and finishes seen", async () => {
  await call("task.create", { title: "Plan the walkthrough" });
  await call("task.create", { title: "Capture the screens" });
  await call("board.open");
  await hand.until("the board", () => !!document.querySelector(".orbit-page .orbit-list, .orbit-page .orbit-table-view, .orbit-page .orbit-board-first"));
  const one = await waitCard("the Board coach card");
  assert.equal(one.counter, "1 / 4", "Today view omits absent board.arrange and shows 4 exact steps");
  assert.equal(one.title, "Switch the layout");
  assert.equal(one.ariaModal, null, "the card is non-modal");
  assert.equal(one.modalDialogs, 0, "the card adds no modal dialog");
  assert.equal(one.hasIconInPress, true, "the press line renders an inline icon");
  assert.equal(one.toastOverlaps, false, "no toast overlaps the card");
  assert.equal(one.target?.where, "page");
  assert.equal(one.target?.visible, true);
  assert.equal(one.target?.isSegmented, true, "step 1 rings the layout segmented control");
  assert.ok(buttonNames(one).includes("Skip this guide"));
  assert.ok(buttonNames(one).includes("Guide"));
  assert.ok(!buttonNames(one).includes("Back"));

  await pressCard("Next");
  await hand.until("the second step", () => document.querySelector(".orbit-popover-aside")?.textContent?.trim() === "2 / 4");
  const two = await hand.run(findCard) as NonNullable<ReturnType<typeof findCard>>;
  assert.equal(two.title, "Search and filter");
  assert.ok(two.target?.isPageFind || two.target?.isPageSeek, "step 2 rings the search control: " + JSON.stringify(two.target));
  assert.ok(buttonNames(two).includes("Back"));

  await pressCard("Back");
  await hand.until("the first step again", () => document.querySelector(".orbit-popover-aside")?.textContent?.trim() === "1 / 4");

  await pressCard("Next");
  await hand.until("step 2 again", () => document.querySelector(".orbit-popover-aside")?.textContent?.trim() === "2 / 4");
  await pressCard("Next");
  await hand.until("step 3", () => document.querySelector(".orbit-popover-aside")?.textContent?.trim() === "3 / 4");
  const three = await hand.run(findCard) as NonNullable<ReturnType<typeof findCard>>;
  assert.equal(three.title, "New task");
  assert.equal(three.target?.isPageAction, true, "step 3 rings the New task button: " + JSON.stringify(three.target));

  await pressCard("Next");
  await hand.until("step 4", () => document.querySelector(".orbit-popover-aside")?.textContent?.trim() === "4 / 4");
  const four = await hand.run(findCard) as NonNullable<ReturnType<typeof findCard>>;
  assert.equal(four.title, "Keep views you use");
  assert.equal(four.target?.isPageTitle, true, "step 4 rings the title menu button: " + JSON.stringify(four.target));
  assert.ok(buttonNames(four).includes("Done"), "the last step ends with Done: " + buttonNames(four).join(", "));

  await pressCard("Done");
  await hand.until("the card has gone", () => !document.querySelector(".orbit-layer[data-kind='popover']:not([data-leaving])") && !document.querySelector(".orbit-guide-pointed"));
  assert.equal(await hand.run(() => document.querySelectorAll(".orbit-layer[data-kind='dialog']:not([data-leaving]), .orbit-dialog:not([data-leaving])").length), 0);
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

step("Settings General omits the missing search box, Settings Home rings each exact control, and Export rings its dialog controls", async () => {
  await call("config.open", { page: "general" });
  await hand.until("Settings General", () => !!document.querySelector(".modal.mod-settings .orbit-setting-fold"));
  const general = await waitCard("the Settings General coach card");
  assert.equal(general.counter, "1 / 1", "General omits search, Features and Sync steps because they are absent on General");
  assert.equal(general.title, "Advanced settings", "General never speaks of the missing search box");
  assert.equal(general.target?.where, "settings");
  assert.equal(general.target?.visible, true);
  assert.equal(general.target?.isFold, true, "General rings the real Advanced fold: " + JSON.stringify(general.target));
  assert.equal(general.target?.isIntro, false, "the ring never lands on the page description");
  await pressCard("Skip this guide");
  await hand.until("the General card has gone", () => !document.querySelector(".orbit-layer[data-kind='popover']:not([data-leaving])"));
  await hand.until("the skip notice waits while Settings covers every corner", () => {
    const card = document.querySelector<HTMLElement>(".orbit-toast-card[data-waits]");
    return Boolean(card?.textContent?.includes("Skipped. Guides still appear") && card.textContent.includes("Don't show again"));
  });
  await hand.run(() => { (window as any).app.setting?.close?.(); });
  await hand.until("settings closed", () => !document.querySelector(".modal.mod-settings"));
  await hand.until("the skip notice appears with Don't show again", () => {
    const card = document.querySelector<HTMLElement>(".orbit-toast-card:not([data-waits])");
    return Boolean(card?.innerText.includes("Skipped. Guides still appear") && card.innerText.includes("Don't show again"));
  });

  await call("system.reset-module-guides");
  await call("config.open");
  await hand.until("the Settings Home page", () => !!document.querySelector(".modal.mod-settings .orbit-setting-find input"));
  const s1 = await waitCard("the Settings Home coach card");
  assert.equal(s1.counter, "1 / 3", "Settings Home shows find, Features and Sync (omitting sub-page Advanced fold)");
  assert.equal(s1.title, "Find a setting in your own words");
  assert.equal(s1.modalDialogs, 0);
  assert.equal(s1.target?.isFindInput, true, "step 1 rings the real search input: " + JSON.stringify(s1.target));
  await pressCard("Next");
  await hand.until("Settings step 2", () => document.querySelector(".orbit-popover-aside")?.textContent?.trim() === "2 / 3");
  const s2 = await hand.run(findCard) as NonNullable<ReturnType<typeof findCard>>;
  assert.equal(s2.title, "Switch modules on or off");
  assert.equal(s2.target?.settingName, "Features", "step 2 rings the Features item: " + JSON.stringify(s2.target));
  await pressCard("Next");
  await hand.until("Settings step 3", () => document.querySelector(".orbit-popover-aside")?.textContent?.trim() === "3 / 3");
  const s3 = await hand.run(findCard) as NonNullable<ReturnType<typeof findCard>>;
  assert.equal(s3.title, "Choose how devices stay in step");
  assert.equal(s3.target?.settingName, "Sync and backup", "step 3 rings the Sync and backup item: " + JSON.stringify(s3.target));
  await pressCard("Done");
  await hand.until("the Settings card has gone", () => !document.querySelector(".orbit-layer[data-kind='popover']:not([data-leaving])"));
  await sleep(300);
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
  assert.equal(exported.title, "Choose the format");
  assert.equal(exported.ariaModal, null);
  assert.equal(exported.modalDialogs, 1, "the export dialog stays the only modal dialog while the card points into it");
  assert.equal(exported.target?.where, "dialog");
  assert.equal(exported.target?.visible, true);
  assert.ok(exported.target?.text.includes("PDF"), "step 1 rings the format picker: " + JSON.stringify(exported.target));
  await pressCard("Skip this guide");
  await hand.until("the Export card has gone", () => !document.querySelector(".orbit-layer[data-kind='popover']:not([data-leaving])"));
  await sleep(250);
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
  assert.equal(returned.counter, "1 / 4");
  await pressCard("Skip this guide");
  await hand.until("the card has gone", () => !document.querySelector(".orbit-layer[data-kind='popover']:not([data-leaving])"));
  await sleep(250);
  await openGuide();
  await guideAction("Start Board and views");
  const replayed = await waitCard("the replayed Board guide");
  assert.equal(replayed.counter, "1 / 4");
  assert.equal(replayed.title, "Switch the layout");
  assert.equal(replayed.target?.where, "page");
  await pressCard("Skip this guide");
  await hand.until("the replayed card has gone", () => !document.querySelector(".orbit-layer[data-kind='popover']:not([data-leaving])"));
  await sleep(250);
  await openGuide();
  await guideAction("Start Export to PDF, Word and Markdown");
  await hand.until("the replayed export dialog", () => !!document.querySelector(".orbit-export-window .orbit-dialog, .orbit-dialog"));
  const replayedExport = await waitCard("the replayed Export guide");
  assert.equal(replayedExport.title, "Choose the format");
  assert.equal(replayedExport.target?.where, "dialog");
  await pressCard("Skip this guide");
  await hand.until("the replayed Export card has gone", () => !document.querySelector(".orbit-layer[data-kind='popover']:not([data-leaving])"));
  await sleep(250);
  await hand.key(...ESCAPE);
  await hand.until("the replayed export dialog has closed", () => !document.querySelector(".orbit-export-window, .orbit-dialog"));
  await openGuide();
  await guideAction("Start Task details");
  await hand.until("the replayed detail dialog", () => !!document.querySelector(".orbit-dialog"));
  const replayedDetail = await waitCard("the replayed Task details guide");
  assert.equal(replayedDetail.target?.where, "dialog");
  await pressCard("Skip this guide");
  await hand.until("the replayed Detail card has gone", () => !document.querySelector(".orbit-layer[data-kind='popover']:not([data-leaving])"));
  await sleep(250);
  await hand.key(...ESCAPE);
  await hand.until("the replayed detail dialog has closed", () => !document.querySelector(".orbit-dialog"));
});

step("desktop light and dark high-DPI pictures of Board and Settings show the lean card cleanly", async () => {
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await sleep(300);
  await hand.run(() => { (window as any).app.changeTheme("moonstone"); });
  await openGuide();
  await call("system.reset-module-guides");
  await call("board.open");
  const enBoard = await waitCard("the English Board card");
  assert.equal(enBoard.counter, "1 / 4");
  assert.equal(enBoard.toastOverlaps, false);
  await capture("onboarding-board-en-light.png");
  await pressCard("Skip this guide");

  await hand.run(() => { localStorage.setItem("language", "zh"); });
  await reloaded(() => hand.run(() => { setTimeout(() => location.reload(), 0); }));
  await pastFirstPage(hand);
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await sleep(250);

  for (const [theme, suffix] of [["moonstone", "light"], ["obsidian", "dark"]] as const) {
    await hand.run(mode => { (window as any).app.changeTheme(mode); }, theme);
    await openGuide();
    await call("system.reset-module-guides");
    await call("board.open");
    await hand.until("the Chinese board", () => !!document.querySelector(".orbit-page"));
    const zhBoard = await waitCard(`the Chinese Board card (${suffix})`);
    assert.equal(zhBoard.counter, "1 / 4");
    assert.equal(zhBoard.title, "换一种布局");
    assert.equal(zhBoard.toastOverlaps, false, `no toast overlaps board card in ${suffix}`);
    await capture(`onboarding-board-desktop-${suffix}.png`);
    await pressCard("跳过引导");
    await hand.until("board card closed", () => !document.querySelector(".orbit-layer[data-kind='popover']:not([data-leaving])"));

    await call("config.open");
    await hand.until("the Chinese settings", () => !!document.querySelector(".modal.mod-settings .orbit-setting-find input"));
    const zhSettings = await waitCard(`the Chinese Settings card (${suffix})`);
    assert.equal(zhSettings.counter, "1 / 3");
    assert.equal(zhSettings.title, "用自己的话找设置");
    assert.equal(zhSettings.target?.isFindInput, true);
    assert.equal(zhSettings.toastOverlaps, false, `no toast overlaps settings card in ${suffix}`);
    await capture(`onboarding-settings-desktop-${suffix}.png`);
    await pressCard("跳过引导");
    await hand.until("settings card closed", () => !document.querySelector(".orbit-layer[data-kind='popover']:not([data-leaving])"));
    await hand.run(() => { (window as any).app.setting?.close?.(); });
    await hand.until("the settings have closed", () => !document.querySelector(".modal.mod-settings"));
  }
});

step("phone light and dark Board cards stand as a sheet with zero toast overlap, unclipped ring, and phone-exact steps", async () => {
  await hand.emulate("phone");
  await pastFirstPage(hand);
  for (const [theme, suffix] of [["moonstone", "light"], ["obsidian", "dark"]] as const) {
    await hand.run(mode => { (window as any).app.changeTheme(mode); }, theme);
    await openGuide();
    await call("system.reset-module-guides");
    await call("board.open");
    await hand.until("the phone board", () => !!document.querySelector(".orbit-page"));
    const card = await waitCard(`the phone coach card (${suffix})`);
    assert.equal(card.stands, "sheet", "the shared popover stands as a sheet on a phone");
    assert.equal(card.counter, "1 / 4");
    assert.equal(card.toastOverlaps, false, `no notice overlaps the phone card in ${suffix}`);
    assert.ok(card.text.includes("…"), "phone step 1 names the … menu instead of desktop tabs: " + card.text);
    assert.ok(!card.text.includes("在标题下方"), "phone step 1 never says below the title: " + card.text);
    assert.equal(card.target?.isPageMore, true, "phone step 1 rings …: " + JSON.stringify(card.target));

    const box = await hand.run(() => {
      const layer = document.querySelector<HTMLElement>(".orbit-layer[data-kind='popover']:not([data-leaving])")!, rect = layer.getBoundingClientRect();
      const buttons = [...layer.querySelectorAll<HTMLElement>("button")].filter(one => one.getClientRects().length).map(one => {
        const at = one.getBoundingClientRect();
        return { label: one.getAttribute("aria-label") || one.innerText.trim(), left: at.left, right: at.right, top: at.top, bottom: at.bottom, width: at.width, height: at.height };
      });
      const targetEl = document.querySelector<HTMLElement>(".orbit-guide-pointed");
      return {
        left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom,
        width: rect.width, height: rect.height, innerWidth, innerHeight,
        scrollWidth: layer.scrollWidth, clientWidth: layer.clientWidth,
        scrollHeight: layer.scrollHeight, clientHeight: layer.clientHeight,
        buttons,
        target: targetEl?.getBoundingClientRect().toJSON() ?? null,
        rootWidth: document.documentElement.scrollWidth,
      };
    });
    assert.ok(box.left >= 0 && box.right <= box.innerWidth + 1, `phone card fits horizontally: ${JSON.stringify(box)}`);
    assert.ok(box.top >= 0 && box.bottom <= box.innerHeight + 1, `phone card fits vertically: ${JSON.stringify(box)}`);
    assert.ok(box.scrollWidth <= box.clientWidth + 1, `phone card has no horizontal overflow: ${JSON.stringify(box)}`);
    assert.ok(box.scrollHeight <= box.clientHeight + 1, `phone card has no clipped content: ${JSON.stringify(box)}`);
    assert.ok(box.buttons.length >= 2 && box.buttons.every(one => one.left >= 0 && one.right <= box.innerWidth + 1 && one.top >= 0 && one.bottom <= box.innerHeight + 1), "every card button stands inside the phone window: " + JSON.stringify(box.buttons));
    assert.ok(box.buttons.every(one => one.width >= 43 && one.height >= 43), "every phone card button meets the 44px touch target: " + JSON.stringify(box.buttons));
    assert.ok(box.target && box.target.top >= 0 && box.target.bottom <= box.top, "the pointed phone target stands cleanly above the bottom sheet without clipping: " + JSON.stringify({ target: box.target, sheetTop: box.top }));
    assert.ok(box.rootWidth <= box.innerWidth + 1, "the page does not scroll sideways because of the card: " + box.rootWidth + " > " + box.innerWidth);
    await capture(`onboarding-board-phone-${suffix}.png`);

    if (suffix === "light") {
      await hand.tap(".orbit-layer[data-kind='popover'] button[data-tone='main']").catch(async () => { await pressCard("下一步"); });
      await hand.until("phone step 2", () => document.querySelector(".orbit-popover-aside")?.textContent?.trim() === "2 / 4");
      const p2 = await hand.run(findCard) as NonNullable<ReturnType<typeof findCard>>;
      assert.ok(p2.target?.isPageSeek || p2.target?.isPageMore, "phone step 2 rings search: " + JSON.stringify(p2.target));
      await hand.tap(".orbit-layer[data-kind='popover'] button[data-tone='main']").catch(async () => { await pressCard("下一步"); });
      await hand.until("phone step 3", () => document.querySelector(".orbit-popover-aside")?.textContent?.trim() === "3 / 4");
      const p3 = await hand.run(findCard) as NonNullable<ReturnType<typeof findCard>>;
      assert.equal(p3.target?.isPageAction, true, "phone step 3 rings +: " + JSON.stringify(p3.target));
      await hand.tap(".orbit-layer[data-kind='popover'] button[data-tone='main']").catch(async () => { await pressCard("下一步"); });
      await hand.until("phone step 4", () => document.querySelector(".orbit-popover-aside")?.textContent?.trim() === "4 / 4");
      const p4 = await hand.run(findCard) as NonNullable<ReturnType<typeof findCard>>;
      assert.equal(p4.target?.isPageTitle, true, "phone step 4 rings title button: " + JSON.stringify(p4.target));
    }
    await pressCard("跳过引导");
    await hand.until("the phone card has gone", () => !document.querySelector(".orbit-layer[data-kind='popover']:not([data-leaving])"));
  }
});

await walk(session, hand, "module onboarding", async () => {
  await hand.until("Obsidian and Orbit run", running);
}, steps);
