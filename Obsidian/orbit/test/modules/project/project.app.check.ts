// The page of a project in the real Obsidian, from a task and back, mostly by keyboard: node test/modules/project/project.app.check.ts [en|zh] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

export const appParts = ["en", "zh"] as const;
const { part: language, shots } = appCheckArgs(appParts);
const say = (zh: string, en: string) => language === "zh" ? zh : en;
const name = say("春季观鸟手册", "Spring bird guide"), plates = say("整理第三篇的图版", "Sort the plates of chapter three"), first = say("画海图", "Draw the chart"), second = say("量潮位", "Measure the tide");
const notes = Object.fromEntries(Array.from({ length: 24 }, (_, n) => [`Guides/Harbour/${say("笔记", "Note")} ${n + 1}.md`, "# Note\n"]));
const session = await openOrbitApp({ name: "project", deadlineMs: 55_000, seedFiles: { "Guide.md": "# Guide\n", ...notes } });
const send = (method: string, input?: Record<string, unknown>) => session.host.cdp!.send(method, input);
const hand = new Hand(send, shots && join(shots, language + "-"));
const ready = () => hand.until("kernel and commands", () => !!(window as any).app?.plugins?.plugins?.orbit?.running && !!(window as any).app.commands.commands["orbit:project.create"]);
const call = (id: string, input: object, expect: string | null = null): Promise<any> => hand.run(async (id, input, expect) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await orbit.me.call(orbit.named(id), input, { press: orbit.press(), ...expect && { expect } })).out;
}, id, input, expect);
const size = async (width: number, height: number) => { await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false }); await new Promise(done => setTimeout(done, 200)); };
const MOD = process.platform === "darwin" ? 4 : 2, ALT = 1;
const enter = (modifiers = 0) => hand.key("Enter", "Enter", 13, modifiers), escape = () => hand.key("Escape", "Escape", 27);
/** Until three looks in a row find every part where it was, so that a picture shows the page at rest. */
const rest = async () => {
  const look = () => hand.run(() => JSON.stringify([...document.querySelectorAll(".orbit-dialog, .orbit-dialog *, .workspace-leaf.mod-active .orbit-view *")].slice(0, 400).map(one => { const { left, top, width, height } = one.getBoundingClientRect(); return [left, top, width, height].map(Math.round); })));
  for (let last = await look(), still = 0, turn = 0; still < 3 && turn < 40; turn += 1) { await new Promise(done => setTimeout(done, 50)); const now = await look(); still = now === last ? still + 1 : 0; last = now; }
};
const picture = async (name: string) => { await rest(); await hand.picture(name); };
const toMain = () => hand.run(() => { document.querySelector<HTMLElement>(".orbit-dialog-body:not([inert]) button[data-tone='main']")!.focus(); });
const text = () => hand.run(() => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText ?? "");
const stands = (words: string) => hand.until(`"${words}" stands in the dialog`, words => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes(words), words);
const notesTab = (n: number) => hand.until(`the notes tab shows ${n}`, (n: number, name: string) => {
  const tab = document.querySelector<HTMLElement>('.orbit-dialog [data-fold="notes"]');
  return tab?.querySelector<HTMLElement>(".orbit-disclosure-name")?.innerText.trim() === name && tab.querySelector<HTMLElement>(".orbit-disclosure-count")?.innerText.trim() === String(n);
}, n, say("笔记", "Notes"));
const titled = (title: string) => hand.until(`the page of "${title}"`, title => document.querySelector<HTMLElement>(".orbit-dialog-title :is(.cm-content, .markdown-rendered)")?.innerText.trim() === title, title);
/** Each step begins on the page of the project in a dialog of its own, whatever the one before left behind. */
const onPage = async () => {
  for (let turn = 0; turn < 6 && await hand.run(() => document.querySelector(".orbit-dialog") !== null); turn += 1) { await escape(); await new Promise(done => setTimeout(done, 150)); }
  await call("detail.open", { item: project });
  await titled(name);
};
/** What leaves the dialog at its side. */
const wrong = () => hand.run(() => {
  const el = document.querySelector<HTMLElement>(".orbit-dialog")!, { left, right } = el.getBoundingClientRect();
  return [...el.querySelectorAll<HTMLElement>("button, .orbit-list, .orbit-dialog-title, .orbit-dialog-body, .orbit-sentence-pattern, .orbit-action-row, .orbit-composer")].flatMap(one => {
    const box = one.getBoundingClientRect();
    return box.width && (box.right > right + 1 || box.left < left - 1) ? [`${one.className}: ${Math.round(box.left)} to ${Math.round(box.right)} of ${Math.round(right)}`] : [];
  });
});
let project = "", task = "";

await walk(session, hand, "project", ready, [
  ["a guide with tasks, a decision and the notes of its folder", async () => {
    if (language === "zh") { await hand.run(() => { localStorage.setItem("language", "zh"); }); await session.relaunch({ enableOrbit: true }); await ready(); }
    await size(1100, 800);
    ({ project } = await call("project.create", { name }));
    const make = async (title: string, more: object = {}) => (await call("task.create", { title, project, ...more })).tasks[0] as string;
    task = await make(plates, { status: "in-progress" });
    const done = await make(say("定书名", "Choose the title")), print = await make(say("付印", "Print it"), { prerequisites: [task] });
    for (let n = 1; n < 8; n++) await make(`${say("核对图版", "Check plate")} ${n}`);
    await call("task.finish", { tasks: [done] }, (await call("task.get", { task: done })).revision);
    await call("decision.create", { question: say("用哪种纸？", "Which paper?"), options: [{ words: "A" }, { words: "B" }], waiting: [print] });
    await call("project.connect", { project, folders: { add: ["Guides/Harbour"] } });
  }],
  ["a task names its project, and one press opens it", async () => {
    await call("detail.open", { item: task });
    await titled(plates);
    await hand.reach("the project in the facts of the task", name => [...document.querySelectorAll<HTMLElement>('.orbit-dialog-body:not([inert]) .orbit-property-list[data-along="row"] [data-orbit-property="where"] [role=link]')].find(one => one.innerText.trim() === name), name);
    await titled(name);
    await stands(say("10 项任务完成了 1 项", "1 of 10 tasks done"));
    await notesTab(24);
    await hand.until("what is next is in sight, though the task was shorter", () => { const rows = [...document.querySelectorAll(".orbit-dialog-body:not([inert]) [role=row][data-id]")]; return rows.length === 7 && rows.at(-1)!.getBoundingClientRect().bottom < document.querySelector(".orbit-dialog")!.getBoundingClientRect().bottom; });
    await picture("1-project");
  }],
  ["what it is for is written with bold and a list, and stays", async () => {
    await onPage();
    await hand.reach("the text", () => [...document.querySelectorAll(".orbit-dialog-body:not([inert]) :is(.orbit-hint, .orbit-shown)")].find(one => one.getClientRects().length));
    await hand.until("the text has the focus", () => document.activeElement?.closest(".orbit-text") && !document.activeElement.closest(".orbit-dialog-title"));
    await hand.type(say("一本带去**野外**的手册", "A guide for **the field**"));
    await enter(); await enter();
    await hand.type(say("- 轻", "- light"));
    await enter();
    await hand.type(say("防水", "dry"));
    await hand.until("it is stored", async project => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; (document.activeElement as HTMLElement).blur(); return /\*\*.+\*\*[\s\S]*- .+\n- .+/.test((await orbit.me.call(orbit.named("project.get"), { project })).out.about); }, project);
  }],
  ["new tasks are typed one after the other without the mouse, and Escape gives the button back", async () => {
    await onPage();
    await toMain();
    await enter(MOD);
    await hand.until("the line for a new task has the focus", () => document.activeElement?.closest(".orbit-composer"));
    await picture("2-typing");
    for (const [at, title] of [first, second].entries()) {
      await hand.type(title);
      await enter();
      await stands(say(`${11 + at} 项任务完成了 1 项`, `1 of ${11 + at} tasks done`));
      await hand.until("the line is free for the next", title => document.activeElement?.closest(".orbit-composer") && !document.activeElement.textContent?.includes(title), title);
    }
    await escape();
    await hand.until("New task has the focus", () => document.activeElement?.matches("button[data-tone='main']"));
    await stands(say("12 项任务完成了 1 项", "1 of 12 tasks done"));
  }],
  ["a task opens from the list by its key, and Alt with the arrow comes back", async () => {
    await onPage();
    await hand.run(plates => { [...document.querySelectorAll<HTMLElement>(".orbit-dialog [role='row']")].find(row => row.innerText.includes(plates))!.focus(); }, plates);
    await enter();
    await titled(plates);
    await hand.key("ArrowLeft", "ArrowLeft", 37, ALT);
    await titled(name);
  }],
  ["archived it offers the way back, by keyboard alone", async () => {
    await onPage();
    await toMain();
    await hand.key("k", "KeyK", 75, MOD);
    await hand.until("what can be done", () => document.querySelector("[role='menu']"));
    const marked = () => hand.run(() => document.getElementById(document.querySelector("[aria-activedescendant]")?.getAttribute("aria-activedescendant") ?? "")?.innerText.trim() ?? "");
    for (let turn = 0; turn < 12 && await marked() !== say("归档", "Archive"); turn += 1) await hand.key("ArrowDown", "ArrowDown", 40);
    assert.equal(await marked(), say("归档", "Archive"));
    await enter();
    await stands(say("取消归档", "Take out of the archive"));
    await notesTab(24);
    await picture("3-archived");
    await toMain();
    await enter(MOD);
    await stands(say("进行中", "Active"));
  }],
  ["its notes: the latest twenty, then all of the folder, and a press opens one", async () => {
    await onPage();
    await notesTab(24);
    await hand.reach("the notes tab", () => document.querySelector<HTMLElement>('.orbit-dialog [data-fold="notes"]'));
    await stands(say("“Guides/Harbour”中的全部 24 篇", "All 24 in Guides/Harbour"));
    await picture("4-notes");
    await hand.until("what one has opened is in sight", () => { const dialog = document.querySelector(".orbit-dialog")!.getBoundingClientRect(), row = document.querySelector(".orbit-dialog .orbit-disclosure [role='row'][data-id]")?.getBoundingClientRect(); return row && row.top > dialog.top && row.bottom < dialog.bottom; });
    await hand.reach("all of them", words => [...document.querySelectorAll<HTMLElement>(".orbit-dialog button")].find(one => one.innerText.trim() === words), say("“Guides/Harbour”中的全部 24 篇", "All 24 in Guides/Harbour"));
    await hand.until("the line is gone", () => !document.querySelector<HTMLElement>(".orbit-dialog")!.innerText.includes("24 in Guides/Harbour") && !document.querySelector<HTMLElement>(".orbit-dialog")!.innerText.includes("中的全部"));
    await hand.reach("a note", note => [...document.querySelectorAll<HTMLElement>(".orbit-dialog [role='row']")].find(row => row.innerText.includes(note)), say("笔记", "Note"));
    await hand.until("the note is open and the dialog gone", () => !document.querySelector(".orbit-dialog") && (window as any).app.workspace.getActiveFile()?.path.startsWith("Guides/Harbour/"));
  }],
  ["All on the board shows this project alone", async () => {
    await onPage();
    await hand.press("the way to the board", say("在看板上看全部 11 项", "All 11 on the board"));
    await hand.until("the board with its tasks", plates => !document.querySelector(".orbit-dialog") && document.querySelector<HTMLElement>(".workspace-leaf.mod-active .orbit-view")?.innerText.includes(plates), plates);
    await picture("5-board");
  }],
  ["a long name, three hundred tasks and none at all fit at 360 px", async () => {
    const long = say("一本写给第一次去河口的人的手册".repeat(7).slice(0, 100), "The guide for everybody who comes to the estuary for the first time and wants to know every wader ok".slice(0, 100));
    const { project: big } = await call("project.create", { name: long }), { project: none } = await call("project.create", { name: say("空项目", "An empty one") });
    for (let at = 0; at < 300; at += 100) await call("task.create", { title: `${say("总表", "Sheet")} ${at}`, project: big, subtasks: Array.from({ length: 99 }, (_, n) => ({ title: `${say("核对", "Check")} ${at + n}` })) });
    await size(360, 790);
    await call("detail.open", { item: big });
    await stands(say("300 项任务完成了 0 项", "0 of 300 tasks done"));
    assert.deepEqual(await wrong(), []);
    await picture("6-long-360");
    await escape();
    await call("detail.open", { item: none });
    await titled(say("空项目", "An empty one"));
    assert.deepEqual(await wrong(), []);
    assert.doesNotMatch(await text(), /负责人|成员|决策|\b(lead|members?|decisions?|0 of)\b/i);
    await picture("7-none-360");
  }],
]);
