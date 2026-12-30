// Inbox in the real Obsidian: node test/modules/inbox/inbox.app.check.ts [en|zh] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

export const appParts = ["en", "zh"] as const;
const { part: language, shots } = appCheckArgs(appParts);
const say = (zh: string, en: string) => language === "zh" ? zh : en;
const words = {
  label: say("订购标签", "Order the labels"), print: say("把书送去印刷", "Send the book to the printer"),
  fee: say("第二张表里的费用还是去年的，要按新的价目改吗？", "The fees in the second table are last year’s. Shall I take the new price list?"),
  tide: say("潮汐表缺了三月", "The tide table lacks March"), answer: say("是的，用新的", "Yes, take the new one"),
  dueWord: say("今天截止", "due today"), acceptWord: say("请你验收", "handed it in"),
  tomorrow: say("明天", "Tomorrow"),
};
const session = await openOrbitApp({ name: "inbox", deadlineMs: 55_000, seedFiles: { "Harbour guide.md": "# Harbour guide\n\nThe fees.\n" } });
const send = (name: string, input?: Record<string, unknown>) => session.host.cdp!.send(name, input);
const hand = new Hand(send, shots && join(shots, language + "-"));
const ready = () => hand.until("kernel and commands", () => !!(window as any).app?.plugins?.plugins?.orbit?.running && !!(window as any).app.commands.commands["orbit:inbox.open"]);
const call = (who: "me" | "agent", id: string, input: object, expect?: string) => hand.run(async (who, id, input, expect) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  const speaker = who === "me" ? orbit.me : orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "agent");
  return (await speaker.call(orbit.named(id), input, expect ? { expect } : {})).out;
}, who, id, input, expect ?? "");
const view = ".workspace-leaf-content[data-type='orbit-inbox.main']", row = view + " [role=row][data-id*='/']";
const texts = () => hand.run(selector => [...document.querySelectorAll<HTMLElement>(selector)].map(el => el.innerText.replace(/\s+/g, " ")), row);
const rows = (n: number) => hand.until(n + " rows", (selector, n) => document.querySelectorAll(selector).length === n, row, n);
const focusOn = async (title: string) => { await hand.until("focus on " + title, (selector, title) => {
  const el = [...document.querySelectorAll<HTMLElement>(selector)].find(one => one.innerText.includes(title));
  el?.focus(); return !!el && document.activeElement === el;
}, row, title); };
const theme = (dark: boolean) => hand.run(dark => { document.body.classList.toggle("theme-dark", dark); document.body.classList.toggle("theme-light", !dark); }, dark);
const side = (px: number) => hand.run(px => { (window as any).app.workspace.rightSplit.setSize(px); }, px);

await walk(session, hand, "inbox", ready, [["open by command, open an item, set deadline, answer and put away by keyboard, find it all again after a restart", async () => {
  if (language === "zh") { await hand.run(() => localStorage.setItem("language", "zh")); await session.relaunch(); await ready(); }
  await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
  await hand.run(() => { const { app } = window as any; app.workspace.leftSplit.collapse(); return app.workspace.openLinkText("Harbour guide.md", ""); });
  await hand.run(() => { (window as any).app.commands.executeCommandById("orbit:inbox.open"); });
  await hand.until("the empty inbox", (selector, words) => document.querySelector<HTMLElement>(selector)?.innerText.includes(words), view, say("没有等你处理的事", "Nothing waits for you"));
  await hand.picture("empty");
  const { file } = await call("me", "document.ensure-key", { path: "Harbour guide.md" });
  await call("agent", "comment.create", { on: { item: file }, text: words.fee });
  await call("agent", "comment.create", { on: { item: file }, text: words.tide });
  const date = (when: Date) => [when.getFullYear(), String(when.getMonth() + 1).padStart(2, "0"), String(when.getDate()).padStart(2, "0")].join("-");
  const today = new Date(), day = date(today), tomorrow = date(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1));
  await call("me", "task.create", { title: words.print, due: day });
  const { tasks: [task] } = await call("agent", "task.create", { title: words.label });
  await call("agent", "task.submit", { tasks: [task], report: "Ordered" });
  await rows(4);
  const groupCount = await hand.run(selector => document.querySelectorAll(selector).length, view + " [role=row][data-kind='group']");
  assert.equal(groupCount, 0, "one flat list with no kind headings");
  const shown = await texts();
  assert.ok(shown[0]!.includes(words.print) && shown[0]!.includes(words.dueWord), shown.join("\n"));
  assert.ok(shown[1]!.includes(words.label) && shown[1]!.includes(words.acceptWord), shown.join("\n"));
  assert.ok(shown.some(text => text.includes(words.fee) && text.includes("Harbour guide") && text.includes("AlphainO")), shown.join("\n"));
  assert.doesNotMatch(shown.join(), /同事|成员|\b(colleague|member)\b/i);
  for (const dark of [false, true]) { await theme(dark); for (const px of [300, 420]) { await side(px); await hand.picture("list-" + (dark ? "dark" : "light") + "-" + px); } }
  await theme(false);
  const wide = await hand.run(selector => { const el = document.querySelector<HTMLElement>(selector)!; return el.scrollWidth - el.clientWidth; }, view + " .view-content");
  assert.ok(wide <= 1, "nothing scrolls sideways: " + wide);
  const [bed, ground] = await hand.run((row, view) => {
    let el = document.querySelector<HTMLElement>(view)!;
    while (getComputedStyle(el).backgroundColor === "rgba(0, 0, 0, 0)") el = el.parentElement!;
    return [getComputedStyle(document.querySelector(row)!).backgroundColor, getComputedStyle(el).backgroundColor];
  }, row, view + " .view-content");
  assert.equal(bed, ground, "the list stands on the ground of the sidebar");

  await focusOn(words.label);
  await hand.key("d", "KeyD", 68);
  await hand.until("the due date picker popover", words => [...document.querySelectorAll<HTMLElement>(".orbit-layer[data-kind='popover']")].some(one => !one.hasAttribute("data-leaving") && one.getClientRects().length > 0 && one.innerText.includes(words)), words.tomorrow);
  await hand.picture("deadline");
  await hand.press("pick tomorrow", words.tomorrow);
  await hand.until("task due date updated to tomorrow", async (taskKey: string, expected: string) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const got = (await orbit.me.call(orbit.named("task.get"), { task: taskKey })).out;
    return got?.fields?.due === expected;
  }, task, tomorrow);

  await focusOn(words.tide);
  await hand.key("r", "KeyR", 82);
  await hand.until("the reply box has the focus", view => !!document.activeElement?.closest(view + " .orbit-composer"), view);
  await hand.type(words.answer);
  await hand.picture("reply");
  await hand.key("Enter", "Enter", 13, process.platform === "darwin" ? 4 : 2);
  await rows(3);
  await hand.until("the focus is back in the list", view => !!document.activeElement?.closest(view + " [role=row]"), view);

  await focusOn(words.print);
  await hand.key("e", "KeyE", 69);
  await rows(2);
  await focusOn(words.label);
  await hand.key("s", "KeyS", 83);
  await hand.until("the menu", words => document.body.innerText.includes(words), say("1 小时后", "In 1 hour"));
  await hand.picture("later");
  await hand.key("Enter", "Enter", 13);
  await rows(1);

  await focusOn(words.fee);
  await hand.key("Enter", "Enter", 13);
  await hand.until("the thread is open beside it", words => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes(words), words.fee);
  await hand.picture("opened");
  await hand.key("Escape", "Escape", 27);
  await hand.until("the dialog is closed", () => !document.querySelector(".orbit-dialog"));

  await session.relaunch(); await ready();
  await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
  await hand.run(() => { (window as any).app.commands.executeCommandById("orbit:inbox.open"); });
  await rows(1);
  await hand.press("put away", say("已收起 2", "Put away 2"));
  await rows(2);
  await side(420);
  await hand.picture("away");
}]]);
