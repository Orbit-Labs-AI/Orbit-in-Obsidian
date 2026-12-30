// First start with the real installer and the guide on: Chinese, English, phone, closed and reopened: node test/modules/system/guide/first-start.app.check.ts [zh|en|phone|return] [folder for pictures]
import { appCheckArgs } from "../../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { closeOrbitLayers, findButton, installGuide, makeHand, noOutsiderWords, openGuide, pressMenuItem, pressNamed, ready, sleep, still, toChinese, visibleCjk, visiblePopovers, visibleText, waitFor } from "../../../e2e/walk-kit.ts";
import { Touch } from "../../../e2e/touch.ts";

export const appParts = ["zh", "en", "phone", "return"] as const;
const { part, shots } = appCheckArgs(appParts);
const app = await installGuide({ name: "first-start-" + part, shots, deadlineMs: 320_000 });
const { session } = app;
const hand = part === "phone" ? new Touch(session) : makeHand(session, shots, "first-start-" + part + "-", 20_000);
const shot = (name: string) => hand.picture(part + "-" + name);

const firstPage = () => hand.run(() => {
  const sheet = [...document.querySelectorAll<HTMLElement>(".orbit-dialog, .orbit-layer[data-kind=dialog], [role=dialog]")].filter(one => one.getClientRects().length > 0).at(-1);
  if (!sheet) return null;
  return {
    text: sheet.innerText.replace(/\s+/g, " ").trim(),
    buttons: [...sheet.querySelectorAll<HTMLElement>("button, [role=button]")].filter(one => one.getClientRects().length > 0).map(one => (one.getAttribute("aria-label") || one.innerText).replace(/\s+/g, " ").trim()).filter(Boolean),
  };
});
const waitFirstPage = async (language: "zh" | "en") => {
  await hand.until("the first window opens", (word: string) => {
    const layers = [...document.querySelectorAll<HTMLElement>(".orbit-dialog, .orbit-layer[data-kind=dialog], [role=dialog]")].filter(one => one.getClientRects().length > 0);
    return layers.some(one => one.innerText.includes(word)) || document.body.innerText.includes(word);
  }, language === "zh" ? "Orbit 可以用了" : "Orbit is ready");
  const seen = await firstPage();
  assert.ok(seen, "the first window stands");
  return seen;
};
const noFirstWindowFor = async (durationMs: number) => {
  const end = Date.now() + durationMs;
  for (;;) {
    const seen = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-dialog, .orbit-layer[data-kind=dialog], [role=dialog]")].filter(one => one.getClientRects().length > 0).map(one => one.innerText).find(text => /Orbit 可以用了|Orbit is ready/.test(text)) ?? null);
    assert.equal(seen, null, "the first window came back on the second start");
    if (Date.now() >= end) return;
    await sleep(100);
  }
};
const guideSteps = () => hand.run(() => [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-disclosure .orbit-list-line[data-kind=row] .orbit-list-name")].filter(one => one.getClientRects().length > 0).map(one => one.innerText.replace(/\s+/g, " ").trim()));
const openModuleFold = async () => {
  await openGuide(hand, "zh");
  const expanded = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active button")].some(one => one.getClientRects().length > 0 && one.innerText.replace(/\s+/g, " ").trim().startsWith("开始 ")));
  if (!expanded) await hand.reach("the module guides fold", () => [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-disclosure button")].find(one => one.getClientRects().length > 0 && /个模块/.test(one.innerText)) ?? null);
};
const checkFits = async (label: string, selector: string) => {
  const report = await hand.run((selector: string) => {
    const rootStyle = getComputedStyle(document.documentElement), bodyStyle = getComputedStyle(document.body);
    const inset = (name: string) => parseFloat(rootStyle.getPropertyValue(name) || bodyStyle.getPropertyValue(name) || "0") || 0;
    const safe = {
      left: Math.max(inset("--safe-area-inset-left"), visualViewport?.offsetLeft ?? 0),
      top: Math.max(inset("--safe-area-inset-top"), visualViewport?.offsetTop ?? 0),
      right: Math.min(innerWidth - inset("--safe-area-inset-right"), (visualViewport?.offsetLeft ?? 0) + (visualViewport?.width ?? innerWidth)),
      bottom: Math.min(innerHeight - inset("--safe-area-inset-bottom"), (visualViewport?.offsetTop ?? 0) + (visualViewport?.height ?? innerHeight)),
    };
    const el = [...document.querySelectorAll<HTMLElement>(selector)].filter(one => one.getClientRects().length > 0).at(-1);
    if (!el) return { found: false, safe, fitsSafe: false, badButtons: [{ text: selector, coveredBy: "missing" }] as { text: string; coveredBy: string | null }[] };
    const r = el.getBoundingClientRect();
    const buttons = [...el.querySelectorAll<HTMLElement>("button, [role=button]")].filter(b => b.getClientRects().length > 0 && getComputedStyle(b).visibility !== "hidden").map(b => {
      const br = b.getBoundingClientRect(), cx = br.left + br.width / 2, cy = br.top + br.height / 2, hit = document.elementFromPoint(cx, cy);
      return { coveredBy: hit && !b.contains(hit) ? ((hit.closest('[role=dialog], .orbit-popover, .orbit-layer') as HTMLElement)?.innerText || hit.className || hit.tagName).slice(0, 60) : null, text: (b.getAttribute("aria-label") || b.innerText).replace(/\s+/g, " ").trim().slice(0, 36), inSafe: br.top >= safe.top - 1 && br.bottom <= safe.bottom + 1 && br.left >= safe.left - 1 && br.right <= safe.right + 1, reachable: Boolean(hit && b.contains(hit)) };
    });
    return { found: true, safe, fitsSafe: r.top >= safe.top - 1 && r.bottom <= safe.bottom + 1 && r.left >= safe.left - 1 && r.right <= safe.right + 1, badButtons: buttons.filter(b => !b.inSafe || !b.reachable) };
  }, selector);
  assert.equal(report.found, true, label + " is on screen: " + JSON.stringify(report));
  assert.ok(report.fitsSafe, label + " leaves the safe area: " + JSON.stringify(report));
  assert.deepEqual(report.badButtons, [], label + " buttons out of safe area or covered: " + JSON.stringify(report));
  return report;
};
const taskTitles = () => hand.run(async () => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await orbit.me.call(orbit.named("task.list"), {})).out.tasks.map((one: any) => one.title as string);
});

let failed = 0;
try {
  await session.launch({ enableOrbit: true });
  await ready(hand, "orbit:config.open");
  const startedAt = Date.now();
  if (part === "zh" || part === "return") await toChinese(session, hand, ["orbit:config.open"]);
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  if (part === "phone") {
    await hand.run(() => { localStorage.setItem("language", "zh"); });
    await (hand as Touch).emulate("phone");
    await hand.run(() => { for (const el of [document.documentElement, document.body]) { el.style.setProperty("--safe-area-inset-top", "47px"); el.style.setProperty("--safe-area-inset-bottom", "34px"); } });
  }
  await hand.until("Orbit is settled", () => Boolean((window as any).app?.plugins?.plugins?.orbit?.running) && Boolean((window as any).app?.commands?.commands?.["orbit:config.open"]));

  if (part === "zh") {
    const page = await waitFirstPage("zh");
    const firstWindowMs = Date.now() - startedAt;
    await shot("1-first-window");
    assert.ok(page.buttons.includes("开始使用") && page.buttons.includes("看看第一步怎么走"), "first window offers Start and the guide: " + JSON.stringify(page.buttons));
    assert.ok(page.text.includes("以后从右下角的 Orbit 打开看板、收件箱和设置。"), "first window places Orbit at the bottom right: " + page.text.slice(0, 400));
    noOutsiderWords(page.text, "first window");
    await pressNamed(hand, "the guide button on the first page", ".orbit-dialog", "看看第一步怎么走");
    await hand.until("the guide opens from the first window", () => !document.querySelector(".orbit-dialog") && [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-disclosure")].some(one => one.getClientRects().length > 0 && one.innerText.includes("上手步骤")));
    const steps = await guideSteps();
    for (const step of ["写下一项任务", "评论一篇笔记", "找到一项设置", "熟悉界面"]) assert.ok(steps.some(one => one.includes(step)), "guide home missing step " + step + ": " + JSON.stringify(steps));
    noOutsiderWords(await visibleText(hand), "guide home");
    await shot("2-guide-home");

    await pressNamed(hand, "the New task button in the guide", ".workspace-leaf.mod-active .orbit-disclosure", "新建任务");
    await hand.until("the new task dialog", () => Boolean(document.querySelector(".orbit-dialog")));
    assert.deepEqual(await visiblePopovers(hand), [], "no coach card covers the new task dialog");
    await hand.reach("the task title", () => [...document.querySelectorAll<HTMLElement>(".orbit-dialog [data-first], .orbit-dialog textarea, .orbit-dialog input, .orbit-dialog [contenteditable=true]")].find(one => one.getClientRects().length > 0) ?? null);
    await hand.until("the title takes words", () => Boolean(document.activeElement?.closest(".orbit-dialog")));
    await hand.type("整理秋季观鸟记录");
    await shot("3-new-task");
    await pressNamed(hand, "Create", ".orbit-dialog", "新建");
    await waitFor("the task exists", async () => (await taskTitles()).includes("整理秋季观鸟记录"), 10_000);
    await closeOrbitLayers(hand);
    await openGuide(hand, "zh");
    const afterTask = await guideSteps();
    assert.ok(afterTask.some(one => one.includes("写下一项任务") && one.includes("已完成")), "the task step is ticked: " + JSON.stringify(afterTask));
    await shot("4-task-step-ticked");

    await hand.reach("the bottom-right Orbit status item", () => [...document.querySelectorAll<HTMLElement>(".status-bar-item")].find(one => one.getClientRects().length > 0 && one.innerText.trim() === "Orbit") ?? null);
    await hand.until("the Orbit menu", () => [...document.querySelectorAll<HTMLElement>(".menu-item, .orbit-menu-line, [role=menuitem]")].some(one => one.getClientRects().length > 0 && one.innerText.trim() === "AlphainO"));
    await pressMenuItem(hand, "AlphainO");
    await hand.until("the AlphainO chat page", () => Boolean(document.querySelector(".workspace-leaf.mod-active .orbit-page")) && document.body.innerText.includes("AlphainO"));
    await hand.until("the chat offers Connect an account before anything is sent", () => {
      const leaf = document.querySelector<HTMLElement>(".workspace-leaf.mod-active");
      return Boolean(leaf && leaf.innerText.includes("还没有连接模型账号，所以 AlphainO 还不能回答。") && [...leaf.querySelectorAll<HTMLElement>("button, [role=button]")].some(one => one.getClientRects().length > 0 && one.innerText.trim() === "连接账号"));
    });
    assert.ok(!(await visibleText(hand)).includes("未发送"), "no failed-send line before anything is sent");
    const composer = () => [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-composer .cm-content, .workspace-leaf.mod-active .cm-content")].filter(one => one.getClientRects().length > 0).at(-1) ?? null;
    await hand.reach("the chat composer", composer);
    await hand.type("我下一步该做什么？");
    await shot("5-chat-connect-offer");
    if (await hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-layer[data-kind='popover']:not([data-leaving]) button, .orbit-layer[data-kind='popover']:not([data-leaving]) [role=button]")].some(one => one.getClientRects().length > 0 && (one.innerText.trim() === "跳过引导" || one.getAttribute("aria-label") === "跳过引导")))) {
      await hand.reach("skip the chat guide card", findButton, ".orbit-layer[data-kind='popover']:not([data-leaving])", "跳过引导");
      await hand.until("the chat guide card closes", () => ![...document.querySelectorAll<HTMLElement>(".orbit-layer[data-kind='popover']:not([data-leaving])")].some(one => one.getClientRects().length > 0));
    }
    await pressNamed(hand, "Connect an account", ".workspace-leaf.mod-active", "连接账号");
    await hand.until("the account dialog lists its providers", () => {
      const dialog = [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].filter(one => one.getClientRects().length > 0).at(-1);
      const text = dialog?.innerText ?? "";
      return text.includes("API 密钥") && text.includes("钥匙串") && text.includes("Google") && text.includes("Anthropic");
    });
    const accountText = await hand.run(() => ([...document.querySelectorAll<HTMLElement>(".orbit-dialog")].filter(one => one.getClientRects().length > 0).at(-1)?.innerText ?? "").replace(/\s+/g, " "));
    assert.ok(accountText.includes("API 密钥") && accountText.includes("钥匙串"), "account dialog names the key and the keychain: " + accountText.slice(0, 400));
    assert.ok(accountText.includes("Google") && accountText.includes("Anthropic"), "account dialog lists providers: " + accountText.slice(0, 400));
    await shot("6-account-dialog");
    await closeOrbitLayers(hand);
    const keptText = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-composer .cm-content, .workspace-leaf.mod-active .cm-content")].filter(one => one.getClientRects().length > 0).at(-1)?.innerText ?? "");
    assert.ok(keptText.includes("我下一步该做什么？"), "closing the account dialog keeps the typed question: " + JSON.stringify(keptText));
    assert.ok(!(await visibleText(hand)).includes("未发送"), "no failed-send line after closing the account dialog");

    await session.relaunch({ enableOrbit: false });
    await ready(hand, "orbit:config.open");
    await still(hand);
    await noFirstWindowFor(Math.max(2000, firstWindowMs * 2));
    await shot("7-second-start-without-first-window");
    assert.equal(await session.host.consoleErrors.filter(one => /orbit/i.test(one)).length, 0, "no Orbit console errors");
    console.log("PASS first-start zh: first window opens once with Start and guide; guide task ticks; chat without account offers 连接账号 and keeps the draft; second start has no first window");
  } else if (part === "en") {
    const cjkBefore = await visibleCjk(hand);
    assert.deepEqual(cjkBefore.text, [], "Chinese text on the English first screen: " + JSON.stringify(cjkBefore.text.slice(0, 5)));
    const page = await waitFirstPage("en");
    await shot("1-first-window");
    assert.ok(page.buttons.includes("Start") && page.buttons.includes("Take the first steps"), "English first window offers Start and the guide: " + JSON.stringify(page.buttons));
    noOutsiderWords(page.text, "English first window");
    const cjkPage = await visibleCjk(hand);
    assert.deepEqual(cjkPage, { text: [], placeholders: [], aria: [] }, "Chinese text, placeholders or aria-labels on the English first window");
    await pressNamed(hand, "the guide button on the first page", ".orbit-dialog", "Take the first steps");
    await hand.until("the guide opens from the first window", () => !document.querySelector(".orbit-dialog") && [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-disclosure")].some(one => one.getClientRects().length > 0 && one.innerText.includes("First steps")));
    const steps = await guideSteps();
    for (const step of ["Write down a task", "Comment on a note", "Find a setting", "Look around"]) assert.ok(steps.some(one => one.includes(step)), "English guide home missing step " + step + ": " + JSON.stringify(steps));
    noOutsiderWords(await visibleText(hand), "English guide home");
    assert.deepEqual(await visibleCjk(hand), { text: [], placeholders: [], aria: [] }, "Chinese text, placeholders or aria-labels on the English guide home");
    await shot("2-guide-home");
    await pressNamed(hand, "the New task button in the guide", ".workspace-leaf.mod-active .orbit-disclosure", "New task");
    await hand.until("the new task dialog", () => Boolean(document.querySelector(".orbit-dialog")));
    assert.deepEqual(await visibleCjk(hand), { text: [], placeholders: [], aria: [] }, "Chinese text, placeholders or aria-labels in the English new task dialog");
    assert.deepEqual(await visiblePopovers(hand), [], "no coach card covers the new task dialog");
    await hand.reach("the task title", () => [...document.querySelectorAll<HTMLElement>(".orbit-dialog [data-first], .orbit-dialog textarea, .orbit-dialog input, .orbit-dialog [contenteditable=true]")].find(one => one.getClientRects().length > 0) ?? null);
    await hand.until("the title takes words", () => Boolean(document.activeElement?.closest(".orbit-dialog")));
    await hand.type("Plan the autumn bird survey");
    await shot("3-new-task");
    await pressNamed(hand, "Create", ".orbit-dialog", "Create");
    await waitFor("the task exists", async () => (await taskTitles()).includes("Plan the autumn bird survey"), 10_000);
    await closeOrbitLayers(hand);
    await openGuide(hand, "en");
    const afterTask = await guideSteps();
    assert.ok(afterTask.some(one => one.includes("Write down a task") && one.includes("Done")), "the English task step is Done: " + JSON.stringify(afterTask));
    assert.deepEqual(await visibleCjk(hand), { text: [], placeholders: [], aria: [] }, "Chinese text after creating a task in English");
    await shot("4-task-step-done");
    assert.equal(await session.host.consoleErrors.filter(one => /orbit/i.test(one)).length, 0, "no Orbit console errors");
    console.log("PASS first-start en: English first window and guide carry no Chinese, no team words; task is written and ticked Done");
  } else if (part === "phone") {
    const touch = hand as Touch;
    const page = await waitFirstPage("zh");
    await checkFits("the first window on the phone", ".orbit-dialog");
    assert.ok(page.text.includes("以后从右下角的菜单打开看板和收件箱。"), "phone first window places Orbit in the menu at the bottom right: " + page.text.slice(0, 400));
    noOutsiderWords(page.text, "phone first window");
    await shot("1-first-window");
    await pressNamed(hand, "the guide button on the first page", ".orbit-dialog", "看看第一步怎么走");
    await hand.until("the guide opens from the first window", () => !document.querySelector(".orbit-dialog") && [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-disclosure")].some(one => one.getClientRects().length > 0 && one.innerText.includes("上手步骤")));
    await checkFits("the guide first steps on the phone", ".workspace-leaf.mod-active .orbit-disclosure");
    await shot("2-guide-home");
    await pressNamed(hand, "the New task button in the guide", ".workspace-leaf.mod-active .orbit-disclosure", "新建任务");
    await hand.until("the new task dialog on the phone", () => Boolean(document.querySelector(".orbit-dialog")));
    await checkFits("the new task dialog on the phone", ".orbit-dialog");
    await hand.reach("the task title on the phone", () => [...document.querySelectorAll<HTMLElement>(".orbit-dialog [data-first], .orbit-dialog textarea, .orbit-dialog input, .orbit-dialog [contenteditable=true]")].find(one => one.getClientRects().length > 0) ?? null);
    await hand.until("the title takes words", () => Boolean(document.activeElement?.closest(".orbit-dialog")));
    await hand.type("手机上的第一项任务");
    await touch.keyboard(336);
    await hand.until("the keyboard is up", () => parseFloat(getComputedStyle(document.body).getPropertyValue("--keyboard-height")) === 336);
    assert.deepEqual(await visiblePopovers(hand), [], "no guide card covers Create while the phone keyboard is up");
    const reach = await hand.run(() => {
      const dialog = [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].filter(one => one.getClientRects().length > 0).at(-1);
      const button = [...(dialog?.querySelectorAll<HTMLElement>("button") ?? [])].find(one => one.getClientRects().length > 0 && (one.innerText.trim() === "新建" || one.getAttribute("aria-label") === "新建"));
      if (!button) return { found: false, reachable: false, coveredBy: "missing" };
      const r = button.getBoundingClientRect(), front = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { found: true, reachable: Boolean(front && (button.contains(front) || front.contains(button))), coveredBy: front && !button.contains(front) ? (front.className || front.tagName) : null };
    });
    assert.equal(reach.found, true, "Create is on screen on the phone");
    assert.ok(reach.reachable, "Create is reachable while the phone keyboard is up: " + JSON.stringify(reach));
    await shot("3-new-task-keyboard");
    await pressNamed(hand, "Create", ".orbit-dialog", "新建");
    await waitFor("the task exists on the phone", async () => (await taskTitles()).includes("手机上的第一项任务"), 10_000);
    await touch.keyboard(0);
    await closeOrbitLayers(hand);

    await openModuleFold();
    await pressNamed(hand, "start the board module guide", ".workspace-leaf.mod-active", "开始 看板与视图");
    await hand.until("the board coach card on the phone", () => [...document.querySelectorAll<HTMLElement>(".orbit-layer[data-kind='popover']:not([data-leaving])")].some(one => one.getClientRects().length > 0));
    await checkFits("the board coach card on the phone", ".orbit-layer[data-kind='popover']:not([data-leaving])");
    await shot("4-board-coach-card");
    await closeOrbitLayers(hand);
    await openGuide(hand, "zh");
    await hand.reach("the Look around step", () => [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-list-line, .workspace-leaf.mod-active .orbit-list-name")].find(one => one.getClientRects().length > 0 && one.innerText.includes("熟悉界面")) ?? null);
    await hand.until("the tour card on the phone", () => [...document.querySelectorAll<HTMLElement>(".orbit-layer[data-kind='popover']:not([data-leaving])")].some(one => one.getClientRects().length > 0));
    await checkFits("the tour card on the phone", ".orbit-layer[data-kind='popover']:not([data-leaving])");
    await shot("5-tour-card");
    assert.equal(await session.host.consoleErrors.filter(one => /orbit/i.test(one)).length, 0, "no Orbit console errors");
    console.log("PASS first-start phone: first window, guide, task dialog, board card and tour card fit the phone safe area; no card covers Create with the keyboard up");
  } else {
    const page = await waitFirstPage("zh");
    const firstWindowMs = Date.now() - startedAt;
    assert.ok(page.buttons.includes("开始使用"), "first window offers Start: " + JSON.stringify(page.buttons));
    await pressNamed(hand, "Start on the first window", ".orbit-dialog", "开始使用");
    await hand.until("the first window closes", () => !document.querySelector(".orbit-dialog"));
    await hand.key("Escape", "Escape", 27);
    await hand.reach("the active tab header", () => document.querySelector<HTMLElement>(".workspace-tab-header.is-active") ?? [...document.querySelectorAll<HTMLElement>(".workspace-tab-header")].find(one => one.getClientRects().length > 0) ?? null);
    await hand.key("Escape", "Escape", 27);

    await openModuleFold();
    await pressNamed(hand, "start the board module guide", ".workspace-leaf.mod-active", "开始 看板与视图");
    await hand.until("the board coach card", () => [...document.querySelectorAll<HTMLElement>(".orbit-layer[data-kind='popover']:not([data-leaving])")].some(one => one.getClientRects().length > 0));
    await shot("1-board-coach");
    await hand.reach("Next in the board coach card", findButton, ".orbit-layer[data-kind='popover']:not([data-leaving])", "下一步");
    await hand.reach("skip the board coach card", findButton, ".orbit-layer[data-kind='popover']:not([data-leaving])", "跳过引导");
    await hand.until("the board coach card goes", () => ![...document.querySelectorAll<HTMLElement>(".orbit-layer[data-kind='popover']:not([data-leaving])")].some(one => one.getClientRects().length > 0));
    await closeOrbitLayers(hand);

    await openGuide(hand, "zh");
    await hand.reach("the Look around step", () => [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-list-line, .workspace-leaf.mod-active .orbit-list-name")].find(one => one.getClientRects().length > 0 && one.innerText.includes("熟悉界面")) ?? null);
    await hand.until("the tour card", () => [...document.querySelectorAll<HTMLElement>(".orbit-layer[data-kind='popover']:not([data-leaving])")].some(one => one.getClientRects().length > 0));
    await hand.reach("Next stop in the tour", findButton, ".orbit-layer[data-kind='popover']:not([data-leaving])", "下一处");
    await hand.reach("close the tour card", findButton, ".orbit-layer[data-kind='popover']:not([data-leaving])", "关闭");
    await hand.until("the tour card goes", () => ![...document.querySelectorAll<HTMLElement>(".orbit-layer[data-kind='popover']:not([data-leaving])")].some(one => one.getClientRects().length > 0));
    await shot("2-tour-closed");

    await session.relaunch({ enableOrbit: false });
    await ready(hand, "orbit:config.open");
    await still(hand);
    await noFirstWindowFor(Math.max(2000, firstWindowMs * 2));
    assert.deepEqual(await visiblePopovers(hand), [], "no guide card comes back by itself after a restart");
    await shot("3-after-restart");

    await openGuide(hand, "zh");
    const rows = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-list-line")].filter(one => one.getClientRects().length > 0).map(one => one.innerText.replace(/\s+/g, " ").trim()));
    assert.ok(rows.some(one => one.includes("继续熟悉界面")), "the guide offers to continue the tour: " + JSON.stringify(rows));
    await hand.reach("the continue tour row", () => [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-list-line")].find(one => one.getClientRects().length > 0 && one.innerText.includes("继续熟悉界面")) ?? null);
    await hand.until("the tour resumes where it stopped", () => [...document.querySelectorAll<HTMLElement>(".orbit-layer[data-kind='popover']:not([data-leaving])")].some(one => one.getClientRects().length > 0 && one.innerText.includes("收件箱")));
    await shot("4-tour-resumed");
    await closeOrbitLayers(hand);

    await openModuleFold();
    await pressNamed(hand, "replay the board module guide", ".workspace-leaf.mod-active", "开始 看板与视图");
    await hand.until("the board card comes back from the guide", () => [...document.querySelectorAll<HTMLElement>(".orbit-layer[data-kind='popover']:not([data-leaving])")].some(one => one.getClientRects().length > 0));
    await shot("5-board-card-replayed");
    assert.equal(await session.host.consoleErrors.filter(one => /orbit/i.test(one)).length, 0, "no Orbit console errors");
    console.log("PASS first-start return: first window stays away after restart; no card returns by itself; tour resumes at 收件箱 and board guide replays from the guide");
  }
} catch (error) {
  failed = 1;
  console.log("FAIL " + ((error as Error)?.stack ?? error));
  await hand.failure("first-start-" + part, error).catch(() => {});
} finally {
  await closeOrbitLayers(hand).catch(() => {});
  const proof = await session.close().catch(() => null);
  if (!proof || !proof.dirGone || !proof.allPidsGone) { failed = 1; console.log("FAIL Obsidian did not end cleanly: " + JSON.stringify(proof)); }
}
process.exit(failed ? 1 : 0);
