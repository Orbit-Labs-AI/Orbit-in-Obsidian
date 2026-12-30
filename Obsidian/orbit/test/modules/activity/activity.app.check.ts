// Activity in the real Obsidian: node test/modules/activity/activity.app.check.ts [en|zh] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage, walk } from "../../e2e/hand.ts";
import { Touch } from "../../e2e/touch.ts";

export const appParts = ["en", "zh"] as const;
const { part: language, shots } = appCheckArgs(appParts), say = (zh: string, en: string) => language === "zh" ? zh : en;
const words = {
  label: say("订购标签", "Order the labels"), print: say("把书送去印刷", "Send the book to the printer"), fee: say("第二张表里的费用还是去年的。", "The fees in the second table are last year’s."),
  question: say("封面用哪一版？", "Which cover do we take?"), map: say("画港口的地图", "Draw the map of the harbour"), project: say("港口指南", "Harbour guide"),
};
if (shots) process.env.ORBIT_APP_PICTURES = shots;
const session = await openOrbitApp({ name: "activity", deadlineMs: 55_000, seedFiles: { "Harbour guide.md": "# Harbour guide\n\nThe fees.\n" } });
const send = (name: string, input?: Record<string, unknown>) => session.host.cdp!.send(name, input);
const hand = new Hand(send, shots && join(shots, language + "-"));
const ready = () => hand.until("kernel and commands", () => !!(window as any).app?.plugins?.plugins?.orbit?.running && !!(window as any).app.commands.commands["orbit:activity.open"]);
const call = (who: "me" | "agent", id: string, input: object, expect?: string) => hand.run(async (who, id, input, expect) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running, speaker = who === "me" ? orbit.me : orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "agent");
  return (await speaker.call(orbit.named(id), input, expect ? { expect } : {})).out;
}, who, id, input, expect ?? "");
const view = ".workspace-leaf-content[data-type='orbit-activity.main']", row = view + " [role=row][data-kind='row']";
const texts = () => hand.run(selector => [...document.querySelectorAll<HTMLElement>(selector)].map(el => el.innerText.replace(/\s+/g, " ")), row);
const has = (words: string) => hand.until("a line with " + words, (selector, words) => [...document.querySelectorAll<HTMLElement>(selector)].some(el => el.innerText.includes(words)), row, words);
const focusOn = (title: string) => hand.until("focus on " + title, (selector, title) => { const el = [...document.querySelectorAll<HTMLElement>(selector)].find(one => one.innerText.includes(title)); el?.focus(); return !!el && document.activeElement === el; }, row, title);
const theme = (dark: boolean) => hand.run(dark => { document.body.classList.toggle("theme-dark", dark); document.body.classList.toggle("theme-light", !dark); }, dark);
const open = () => hand.run(() => { (window as any).app.commands.executeCommandById("orbit:activity.open"); });
const inside = () => hand.run(selector => { const el = document.querySelector<HTMLElement>(selector)!; return el.scrollWidth - el.clientWidth; }, view + " .view-content");


await walk(session, hand, "activity", ready, [
  ["an empty page says what makes its first line", async () => {
    if (language === "zh") { await hand.run(() => localStorage.setItem("language", "zh")); await session.relaunch(); await ready(); }
    await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
    await hand.run(() => { const { app } = window as any; app.workspace.leftSplit.collapse(); app.workspace.rightSplit.collapse(); });
    await open();
    await hand.until("the empty page", (selector, words) => document.querySelector<HTMLElement>(selector)?.innerText.includes(words), view, say("还没有动态", "Nothing has happened yet"));
    await hand.picture("empty");
  }],
  ["what has happened stands there with who did it, and what has come since the visit is marked", async () => {
    const { project } = await call("me", "project.create", { name: words.project });
    const { tasks: [task] } = await call("me", "task.create", { title: words.label, project });
    await call("me", "task.create", { title: words.print });
    const { file } = await call("me", "document.ensure-key", { path: "Harbour guide.md" });
    await call("agent", "comment.create", { on: { item: file }, text: words.fee });
    await call("me", "decision.create", { question: words.question, options: [{ words: "A" }, { words: "B" }] });
    await has(words.question);
    await call("me", "activity.mark-seen", { arrived: (await call("me", "activity.list", {})).arrived });
    const seen = await hand.run(task => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return orbit.me.get(orbit.part("task").of.collections.find((one: { id: string }) => one.id === "task.tasks"), task).$.revision as string; }, task);
    await call("agent", "task.submit", { tasks: [task], report: "Ordered" }, seen);
    await call("agent", "task.create", { title: words.map, project });
    await has(words.map);
    for (const dark of [false, true]) { await theme(dark); await hand.picture("list-" + (dark ? "dark" : "light")); }
    await theme(false);
    const shown = await texts();
    assert.ok(shown.some(text => text.includes(words.label) && text.includes("AlphainO") && text.includes(say("任务待验收", "Task awaits acceptance"))), shown.join("\n"));
    assert.ok(shown.some(text => text.includes(words.fee) && text.includes("AlphainO") && text.includes("Harbour guide")), shown.join("\n"));
    assert.ok(shown.every(text => /\d\d:\d\d/.test(text)), "every line says when: " + shown.join("\n"));
    assert.doesNotMatch(shown.join(), /同事|成员|\b(colleague|member)\b/i);
    assert.equal(await hand.run(selector => document.querySelectorAll(selector).length, row + "[data-unread]"), 2, "only what has come since the visit is marked");
    assert.ok(await inside() <= 1, "nothing scrolls sideways");
  }],
  ["a line opens by key", async () => {
    await focusOn(words.map);
    await hand.key("Enter", "Enter", 13);
    await hand.until("the task is open", words => !!document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes(words), words.map);
    await hand.key("Escape", "Escape", 27);
    await hand.until("the task is closed", () => !document.querySelector(".orbit-dialog"));
  }],
  ["who did it narrows the list, and Back brings the choice again", async () => {
    await hand.reach("the filter of the page", selector => document.querySelector(selector), view + " .orbit-page-tool[data-tool='activity.filter'] button");
    await hand.reach("who did it", () => document.querySelector("[data-line='activity.who']"));
    await hand.reach("the agent", () => [...document.querySelectorAll<HTMLElement>("[data-line^='activity.who.']")].find(one => one.innerText.includes("AlphainO")));
    await hand.until("only what the agent did", (selector, mine) => { const all = [...document.querySelectorAll<HTMLElement>(selector)].map(el => el.innerText); return all.length > 0 && !all.some(text => text.includes(mine)); }, row, words.print);
    await hand.picture("narrowed");
    await hand.run(() => (window as any).app.workspace.openLinkText("Harbour guide.md", "", false));
    await hand.until("the note is there instead", selector => !document.querySelector(selector), view);
    await hand.run(() => { (window as any).app.commands.executeCommandById("app:go-back"); });
    await has(words.map);
    assert.ok(!(await texts()).some(text => text.includes(words.print)), "Back brings the choice again");
    const away = view + " .orbit-filter-chip[data-removable]";
    assert.match(await hand.run(selector => document.querySelector<HTMLElement>(selector)?.innerText ?? "", away), /AlphainO/, "the filter in effect says who");
    await hand.reach("the filter taken off", selector => document.querySelector(selector), away);
    await has(words.print);
  }],
  ["grouped by who did it, all headings collapse and open again at once", async () => {
    const more = async (...lines: readonly string[]) => {
      await hand.reach("more of the page", selector => document.querySelector(selector), view + " .orbit-page-more button");
      for (const line of lines) await hand.reach(line, line => document.querySelector(`[data-line='${line}']`), line);
    };
    const count = (kind: string) => hand.run(selector => document.querySelectorAll(selector).length, `${view} [role=row][data-kind='${kind}']`);
    await more("activity.group", "activity.group.who");
    await hand.until("two headings", selector => document.querySelectorAll(selector).length === 2, view + " [role=row][data-kind='group']");
    await hand.picture("by-who");
    await more("activity.fold");
    await hand.until("no line is left", selector => !document.querySelector(selector), row);
    assert.equal(await count("group"), 2);
    await more("activity.fold");
    await has(words.print);
    await more("activity.group", "activity.group.day");
  }],
  ["what is typed into a note is one line that opens the note, and the record holds none of its words", async () => {
    await hand.run(() => (window as any).app.workspace.openLinkText("Harbour guide.md", "", "tab"));
    await hand.until("the editor", () => { const { activeEditor } = (window as any).app.workspace; activeEditor?.editor?.focus(); activeEditor?.editor?.setCursor(activeEditor.editor.lastLine(), 0); return activeEditor?.editor?.hasFocus(); });
    await hand.type("High water at noon. ");
    await open();
    const edited = say("修改了笔记", "Edited");
    // Orbit gathers what happens to files for a moment; leaving writes down what it has heard without the pause of 30 seconds.
    await hand.until("the edited note", async (selector, title, words) => {
      await (window as any).app.plugins.plugins.orbit.running.orbit.leaving();
      return [...document.querySelectorAll<HTMLElement>(selector)].some(el => el.innerText.startsWith(title) && el.innerText.includes(words));
    }, row, "Harbour guide", edited);
    await hand.picture("note");
    const { lines } = await call("me", "activity.list", { what: ["document"] });
    assert.deepEqual(lines.map((one: { path: string; from: string; times: number }) => [one.path, one.from]), [["Harbour guide.md", "here"]]);
    assert.ok(!JSON.stringify(await hand.run(() => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return [...orbit.me.all(orbit.part("activity").of.collections.find((one: { id: string }) => one.id === "activity.notes"))]; })).includes("High water"));
    await hand.reach("the line of the note", (selector, words) => [...document.querySelectorAll<HTMLElement>(selector)].find(el => el.innerText.includes(words)), row, edited);
    await hand.until("the note is open in the place of the list", selector => {
      const { workspace } = (window as any).app, view = workspace.activeLeaf?.view;
      return !document.querySelector(selector) && workspace.getActiveFile()?.path === "Harbour guide.md"
        && view?.getViewType?.() === "markdown" && Boolean(workspace.activeEditor?.editor?.hasFocus());
    }, view);
    await open();
    await hand.until("the list is back in front", selector => {
      const el = document.querySelector<HTMLElement>(selector);
      return !!el?.closest(".workspace-leaf.mod-active") && el.getClientRects().length > 0;
    }, view);
  }],
  ["one press marks everything as seen, and a tab that was open comes back by itself", async () => {
    await hand.press("mark everything as seen", say("全部标为已看", "Mark everything as seen"));
    await hand.until("no mark is left", selector => !document.querySelector(selector), row + "[data-unread]");
    const problems = await hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.problems.map((one: { where: string; error: unknown }) => one.where + ": " + String((one.error as Error)?.stack ?? one.error)) as string[]);
    const [mine, others] = [true, false].map(own => problems.filter(one => /^(activity|notify)\b/.test(one) === own));
    if (others!.length) console.log("    reported by other modules: " + others!.map(one => one.slice(0, 300)).join("\n    "));
    assert.equal(mine!.length, 0, "Activity or notify has reported: " + mine!.join("\n"));
    await session.relaunch(); await ready();
    await hand.until("the tab that was open", selector => !!document.querySelector(selector), view);
  }],
  ...(["phone", "tablet", "split"] as const).map((form): [string, () => Promise<void>] => [`in the form of a ${form} the page stands in its width and a finger opens a line`, async () => {
    const finger = new Touch(session);
    await finger.emulate(form);
    if (form === "phone") await pastFirstPage(hand);
    await finger.command("activity.open");
    await has(words.print);
    for (const dark of form === "phone" ? [false, true] : [false]) { await theme(dark); await finger.picture(`${language}-${form}-${dark ? "dark" : "light"}`); }
    await theme(false);
    assert.ok(await inside() <= 1, "nothing scrolls sideways");
    const least = await hand.run(selector => Math.min(...[...document.querySelectorAll<HTMLElement>(selector)].map(el => el.getBoundingClientRect().height)), row);
    assert.ok(least >= 40, "a finger can hit every line: " + least);
    const id = await hand.run((selector, words) => [...document.querySelectorAll<HTMLElement>(selector)].find(el => el.innerText.includes(words))!.dataset.id!, row, words.print);
    await finger.tap(row + "[data-id=" + JSON.stringify(id) + "]");
    await hand.until("the task is open", words => !!document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes(words), words.print);
    if (form === "phone") await finger.picture(language + "-phone-opened");
  }]),
], /reading 'containerEl'\)\s+at app:\/\/obsidian\.md\/app\.js/);
