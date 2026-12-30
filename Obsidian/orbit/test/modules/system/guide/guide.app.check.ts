// Somebody new goes from the first page through the first steps and the tour of the real product, leaves the tour and comes back after a restart: node test/modules/system/guide/guide.app.check.ts [computer|phone|tablet|computer-zh] [folder for pictures]
import { appCheckArgs } from "../../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Name } from "../../../../src/kernel/index.ts";
import { steps as firstSteps } from "../../../../src/modules/system/guide/steps.ts";
import { stops } from "../../../../src/modules/system/guide/stops.ts";
import { openOrbitApp } from "../../../e2e/app.ts";
import { shows, walk } from "../../../e2e/hand.ts";
import { Touch } from "../../../e2e/touch.ts";

export const appParts = ["computer", "phone", "tablet", "computer-zh"] as const;
const forms: Record<(typeof appParts)[number], { form: "computer" | "phone" | "tablet"; language: "en" | "zh" }> = {
  computer: { form: "computer", language: "en" },
  phone: { form: "phone", language: "en" },
  tablet: { form: "tablet", language: "en" },
  "computer-zh": { form: "computer", language: "zh" },
};
const { part, shots: folder } = appCheckArgs(appParts), { form, language } = forms[part], touch = form !== "computer";
const say = ({ zh, en }: Name) => language === "zh" ? zh : en, two = (zh: string, en: string) => say({ zh, en });
const step = (id: string) => say(firstSteps.find(one => one.id === id)!.name), stop = (id: string) => stops.find(one => one.id === id)!;
const STEPS = ".workspace-leaf.mod-active .orbit-disclosure";
const HOW: Name = JSON.parse(readFileSync(new URL("../../../../../../docs/guide/pages.json", import.meta.url), "utf8")).pages.find((page: { id: string }) => page.id === "tasks").sections.find((section: { id: string }) => section.id === "write");
const OF_A_TEAM = /\b(?:colleague|teammate|team space|sign in|everybody vote)\b|同事|团队|登录|投票/i;
const TASK = "Count the terns 清点燕鸥", COMMENT = "Which tide was it? 当时是什么潮位？", ESCAPE = ["Escape", "Escape", 27] as const;

const session = await openOrbitApp({ name: "guide-" + form, deadlineMs: 230_000, guide: true, seedFiles: { "Terns.md": "# Terns\n\nThey came at high tide.\n" } });
const hand = new Touch(session);
const picture = async (name: string) => {
  await new Promise(done => setTimeout(done, 350));
  if (!folder) return;
  const { data } = await session.host.cdp!.send("Page.captureScreenshot", { format: "png" }) as { readonly data: string };
  await writeFile(join(folder, `guide-${form}-${language}-${name}.png`), Buffer.from(data, "base64"));
};

const running = () => !!(window as any).app?.plugins?.plugins?.orbit?.running;
async function reloaded(change: () => Promise<unknown>) {
  const before = await hand.run(() => performance.timeOrigin);
  await change();
  for (const end = Date.now() + 25_000; Date.now() < end; await new Promise(done => setTimeout(done, 150)))
    if (await hand.run(before => performance.timeOrigin !== before && !!(window as any).app?.plugins?.plugins?.orbit?.running, before).catch(() => false)) return;
  throw new Error("Obsidian did not come back");
}
const row = (name: string) => [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-list-line[data-kind=row] .orbit-list-name")].find(one => one.getClientRects().length && one.innerText.trim().split("\n").at(-1) === name);
const press = async (label: string, name: string) => {
  const visible = (name: string) => [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-disclosure .orbit-list-line[data-kind=row] .orbit-list-name")].some(one => one.getClientRects().length > 0 && one.innerText.trim().split("\n").at(-1) === name);
  if (!await hand.run(visible, name)) await hand.reach("the folded steps", () => document.querySelector<HTMLElement>(".workspace-leaf.mod-active .orbit-disclosure button"));
  await hand.reach(label, row, name);
};
const button = (name: string, within: string) => [...document.querySelectorAll<HTMLElement>(within + " button, " + within + " [role=button]")].find(one => one.getClientRects().length && (one.innerText.trim() === name || one.getAttribute("aria-label") === name));
const card = (title: string) => [...document.querySelectorAll<HTMLElement>("[role=dialog] .orbit-popover-title")].some(one => one.getClientRects().length > 0 && one.firstChild?.textContent === title);
/** What the tour marks: the sign itself, the menu of a phone, or the button of the sidebar in which a tablet keeps the signs. */
const pointed = () => [...document.querySelectorAll(".orbit-guide-pointed")].map(one => one.matches(".mobile-navbar-action-menu") ? "menu" : one.closest(".sidebar-toggle-button") ? "sidebar" : one.getAttribute("aria-label"));
const marked = (id: string) => [form === "phone" ? "menu" : form === "tablet" ? "sidebar" : say(stop(id).by.name)];
const covered = () => {
  const [card, title] = ["[role=dialog]:not([data-leaving])", ".workspace-leaf.mod-active .orbit-page-title"].map(one => document.querySelector(one)!.getBoundingClientRect());
  return card!.left < title!.right && title!.left < card!.right && card!.top < title!.bottom && title!.top < card!.bottom;
};
const inGuide = async () => {
  await hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("system.open-guide"), {}); });
  await hand.until("the first steps stand in the guide", words => [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-disclosure")].some(one => one.innerText.includes(words)), two("上手步骤", "First steps"));
};
const progress = (done: number, of = 4) => done === of ? two("上手步骤，全部完成", "First steps, all done") : two(`上手步骤，已完成 ${done}/${of}`, `First steps, ${done} of ${of} done`);
const closeAll = async () => {
  for (let turn = 0; turn < 6 && await hand.run(() => !!document.querySelector(".orbit-dialog, .modal-container")); turn += 1) { await hand.key(...ESCAPE); await new Promise(done => setTimeout(done, 250)); }
};

await walk(session, hand, `guide on a ${form} in ${language}`, async () => {
  await hand.until("Obsidian and Orbit run", running);
  if (language === "zh") await hand.run(() => { localStorage.setItem("language", "zh"); });
  if (form !== "computer") await hand.emulate(form);
  else if (language === "zh") await reloaded(() => hand.run(() => { setTimeout(() => location.reload(), 0); }));
  await hand.run(theme => { (window as any).app.changeTheme(theme); }, form === "phone" ? "obsidian" : "moonstone");
  await hand.until("Orbit and its settings are ready", () => Boolean((window as any).app?.commands?.commands?.["orbit:config.open"]) && Boolean((window as any).app?.setting) && Boolean((window as any).app?.plugins?.plugins?.orbit?.running));
  await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    await orbit.still();
    await orbit.me.call(orbit.named("config.open"), { page: "general" });
  });
  const guideRow = two("指南", "Guide");
  await hand.until("General settings offer the guide", name => [...document.querySelectorAll<HTMLElement>(".modal.mod-settings .orbit-setting-row, .modal.mod-settings .orbit-setting-state")].some(row => row.getClientRects().length > 0 && row.querySelector<HTMLElement>(".orbit-setting-row-name, .orbit-setting-state-name")?.innerText.trim() === name && row.querySelector("button")), guideRow);
  await picture("1-settings");
  await hand.pressRow(guideRow);
  await hand.until("Settings closes and the guide opens", words => !document.querySelector(".modal.mod-settings") && document.body.innerText.includes(words), progress(0));
}, [
  ["somebody new finds four open steps above the first page of the guide", async () => {
    assert.deepEqual(await hand.run(() => [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-disclosure .orbit-list-name")].map(one => one.innerText.trim().split("\n"))), ["task", "comment", "setting", "tour"].map(id => [two("待完成", "To do"), step(id)]));
    assert.doesNotMatch(await hand.run(() => document.querySelector<HTMLElement>(".workspace-leaf.mod-active .orbit-disclosure")!.innerText), OF_A_TEAM);
    await picture("2-guide-new");
  }],
  ["a task that is written counts at once", async () => {
    assert.deepEqual(await hand.run(() => [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-disclosure .orbit-list button")].filter(one => one.getClientRects().length).map(one => one.innerText.trim())), [two("新建任务", "New task"), two("查看做法", "Read how")], "only the next step has a button and an explanation");
    await hand.reach("the way to the page about it", button, two("查看做法", "Read how"), STEPS);
    await hand.until("the guide explains how, at the right place", words => [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active h2")].some(one => { const { top } = one.getBoundingClientRect(); return one.innerText.trim() === words && top > 0 && top < innerHeight / 2; }), say(HOW));
    await picture("3-how");
    await inGuide();
    await hand.reach("the button of the next step", button, two("新建任务", "New task"), STEPS);
    await hand.until("an empty task", () => !!document.querySelector(".orbit-dialog"));
    if (touch) {
      await hand.reach("the title", () => [...document.querySelectorAll<HTMLElement>(".orbit-dialog input, .orbit-dialog textarea, .orbit-dialog [contenteditable=true]")].find(one => one.getClientRects().length));
    }
    await hand.until("its title takes words", () => !!document.activeElement?.closest(".orbit-dialog") && document.activeElement.matches("input, textarea, [contenteditable]"));
    await hand.type(TASK);
    await picture("3-task");
    await hand.reach("Create", button, two("新建", "Create"), ".orbit-dialog");
    await hand.until("the task is there", async title => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return (await orbit.me.call(orbit.named("task.list"), {})).out.tasks.some((one: any) => one.title === title); }, TASK);
    await closeAll();
    await inGuide();
    await hand.until("one step is done", shows, progress(1));
  }],
  ["a comment from the guide goes to the last note and counts", async () => {
    await press("the step for a comment", step("comment"));
    await hand.until("the box for a comment", () => !!document.querySelector(".orbit-composer .cm-content"));
    await picture("4-comment");
    await hand.reach("the box", () => document.querySelector<HTMLElement>(".orbit-composer .cm-content"));
    await hand.type(COMMENT);
    await hand.reach("send", () => [...document.querySelectorAll<HTMLElement>(".orbit-composer button")].at(-1));
    await hand.until("the comment is there", async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return (await orbit.me.call(orbit.named("comment.list"), { with: "me" })).out.threads.length === 1; });
    await closeAll();
    await inGuide();
    await hand.until("two steps are done", shows, progress(2));
  }],
  ["the settings open from the guide and that counts", async () => {
    await press("the step for a setting", step("setting"));
    await hand.until("the settings of Orbit", () => !!document.querySelector(".modal.mod-settings"));
    await picture("5-settings");
    await closeAll();
    await inGuide();
    await hand.until("three steps are done", shows, progress(3));
    await picture("6-guide-three");
  }],
  ["the tour points at the board, stays while one tries it, and goes on", async () => {
    await press("the tour", step("tour"));
    await hand.until("the card of the board", card, say(stop("board").name));
    assert.deepEqual(await hand.run(pointed), marked("board"));
    assert.equal(await hand.run(words => document.querySelector<HTMLElement>("[role=dialog]")!.innerText.includes(words), two(form === "tablet" ? "在这个侧边栏里" : "在这个菜单里", form === "tablet" ? "In this sidebar." : "In this menu.")), touch, "where the sign is hidden, the card says in what");
    assert.equal(await hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return (await orbit.me.call(orbit.named("system.start-tour"), {})).out.active; }), true, "while the card stands the tour says that it is under way");
    await hand.until("still one card", () => document.querySelectorAll("[role=dialog]:not([data-leaving])").length === 1);
    assert.deepEqual(await hand.run(pointed), marked("board"), "the mark survives a card that takes the place of another");
    await picture("7-tour-board");
    await hand.reach("try the board", button, say(stop("board").by.name), "[role=dialog]");
    await hand.until("the board opens beside the card", () => !!document.querySelector(".workspace-leaf.mod-active [data-type='orbit-board'], .workspace-leaf.mod-active .orbit-page"));
    await picture("8-tour-tried");
    if (form === "phone") await hand.reach("a fold of the board", () => document.querySelector<HTMLElement>(".workspace-leaf.mod-active .orbit-stem-fold"));
    else await hand.reach("a layout tab of the board", name => [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active [role=tab], .workspace-leaf.mod-active button")].find(one => one.getClientRects().length && one.innerText.trim() === name), two("列表", "List"));
    assert.equal(await hand.run(card, say(stop("board").name)), true, "a press in the board leaves the card open");
    await hand.reach("the next stop", button, two("下一处", "Next"), "[role=dialog]");
    await hand.until("the card of the inbox", card, say(stop("inbox").name));
    assert.deepEqual(await hand.run(pointed), marked("inbox"));
    assert.equal(await hand.run(covered), false, "the card leaves the title of the page free");
    await picture("9-tour-inbox");
  }],
  ["a tour that was left waits in the guide, also after a restart, and is finished there", async () => {
    if (form === "phone") await hand.run(() => { history.back(); });
    else await hand.reach("leave", button, two("关闭", "Close"), "[role=dialog]");
    await hand.until("the card is gone", () => !document.querySelector("[role=dialog]") && !document.querySelector(".orbit-guide-pointed"));
    await picture("10-tour-left");
    await reloaded(() => hand.run(() => { setTimeout(() => location.reload(), 0); }));
    assert.equal(await hand.run(async () => { await new Promise(done => setTimeout(done, 1500)); return !!document.querySelector(".orbit-setting-sheet, [role=dialog]"); }), false, "neither the first page nor the tour opens by itself");
    await inGuide();
    await hand.until("three of four", shows, progress(3));
    const goOn = two("继续熟悉界面", "Go on looking around");
    if (!await hand.run(name => [...document.querySelectorAll<HTMLElement>(".orbit-list-name")].some(one => one.getClientRects().length && one.innerText.trim().split("\n").at(-1) === name), goOn)) await hand.reach("the folded steps", () => document.querySelector<HTMLElement>(".workspace-leaf.mod-active .orbit-disclosure button"));
    await hand.until("the tour can go on", shows, goOn);
    await picture("11-guide-again");
    await press("go on", goOn);
    await hand.until("the inbox again", card, say(stop("inbox").name));
    for (const id of ["comments", "decisions"]) {
      await hand.reach("the next stop", button, two("下一处", "Next"), "[role=dialog]");
      await hand.until("the card of " + id, card, say(stop(id).name));
      assert.equal(await hand.run(() => document.querySelectorAll("[role=dialog]:not([data-leaving])").length), 1, "one card, also where two stops share a place");
      assert.deepEqual(await hand.run(pointed), [], "no mark where the stop has no sign of its own");
      assert.equal(await hand.run(covered), false, "the card leaves the title of the page free");
      await picture("12-tour-" + id);
    }
    await hand.reach("the end", button, two("完成", "Done"), "[role=dialog]");
    await hand.until("the guide says that all is done", shows, progress(4));
    await picture("13-guide-done");
  }],
  ["a module that is off takes its step and its stop with it", async () => {
    await hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("runtime.switch-module"), { module: "comment", on: false, for: "device" }); });
    await hand.until("the step for a comment is gone and the others stay", (gone, stays) => {
      const names = [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-disclosure .orbit-list-name")].map(one => one.innerText.trim().split("\n").at(-1));
      return !names.includes(gone) && names.includes(stays);
    }, step("comment"), step("setting"));
  }],
  ["when the vault becomes a team's, Orbit restarts, what was done stays done and one's own name comes first", async () => {
    await hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("runtime.switch-module"), { module: "comment", on: true, for: "device" }); });
    await hand.run(async () => { const { app } = window as any; (window as any).before = app.plugins.plugins.orbit.running; for (const folder of ["Collaboration", "Collaboration/team"]) await app.vault.createFolder(folder); });
    await hand.until("Orbit restarts for the team", () => { const now = (window as any).app.plugins.plugins.orbit.running; return !!now && now !== (window as any).before; });
    await closeAll();
    await inGuide();
    const names = () => [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-disclosure .orbit-list-name")].filter(one => one.getClientRects().length).map(one => one.innerText.trim().split("\n"));
    if (!(await hand.run(names)).length) await hand.reach("the folded steps", () => document.querySelector<HTMLElement>(".workspace-leaf.mod-active .orbit-disclosure button"));
    await hand.until("the step with one's name", shows, step("name"));
    const done = two("已完成", "Done"), open = two("待完成", "To do"), before = [[done, step("task")], [done, step("comment")], [done, step("setting")], [done, step("tour")]];
    assert.deepEqual(await hand.run(names), [[open, step("name")], [open, step("sync")], ...before]);
    await picture("14-guide-team");
    await hand.reach("the button for one's name", button, two("填写名字", "Say your name"), STEPS);
    await hand.until("a field for it", () => !!document.querySelector("[role=dialog] input"));
    if (touch) await hand.reach("the field", () => document.querySelector<HTMLElement>("[role=dialog] input"));
    await hand.until("the field takes words", () => !!document.activeElement?.matches("[role=dialog] input"));
    await hand.type("Ann");
    await picture("15-name");
    await hand.key("Enter", "Enter", 13);
    await hand.until("sync is next", shows, say(firstSteps.find(({ id }) => id === "sync")!.says));
    assert.deepEqual(await hand.run(names), [[done, step("name")], [open, step("sync")], ...before]);
    assert.equal(await hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return (await orbit.me.call(orbit.named("identity.get"), {})).out.called; }), "Ann");
    await hand.reach("the button for sync", button, two("打开同步页", "Open the sync page"), STEPS);
    await hand.until("the page says what carries the vault", shows, two("需要 Git 同步", "Git sync required"));
    await picture("16-sync");
  }],
]);
