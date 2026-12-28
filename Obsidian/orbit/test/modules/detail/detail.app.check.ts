// The dialog of an item in the real Obsidian, with the real field and the real store, in an isolated profile and vault: node test/modules/detail/detail.app.check.ts [folder for pictures] [phone]
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, shows, walk } from "../../e2e/hand.ts";

const [shots, scenario = "desk"] = process.argv.slice(2), TEXT = "核对环志编号 with Ada", ENTER = ["Enter", "Enter", 13] as const, ESCAPE = ["Escape", "Escape", 27] as const, META = 4;
const steps: [string, () => Promise<void>][] = [];
const step = (name: string, work: () => Promise<void>) => steps.push([name, work]);
const session = await openOrbitApp({ name: "detail", deadlineMs: 170_000, seedFiles: { "Alpha.md": "# Alpha\n" } });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, scenario === "phone" ? "phone-" : "obsidian-"));

const ready = () => hand.until("the kernel runs", () => (window as any).app.plugins.plugins.orbit?.running && (window as any).app.commands.commands["orbit:task.new"]);
const call = (name: string, input: unknown) => hand.run(async (name: string, input: unknown) => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return (await orbit.me.call(orbit.named(name), input)).out; }, name, input);
const dialog = () => document.querySelector(".orbit-dialog"), none = () => !document.querySelector(".orbit-dialog");
const rests = (at: number) => document.querySelectorAll(".orbit-dialog .orbit-text").length > at && document.querySelectorAll(".orbit-dialog .orbit-text")[at]!.getBoundingClientRect().height > 0;
/** Presses the title (0) or the text (1) where it stands, and waits for its field. */
const into = async (at: 0 | 1) => {
  await hand.until("it stands there", rests, at);
  const { x, y } = await hand.run((at: number) => { const { left, top, width, height } = document.querySelectorAll(".orbit-dialog .orbit-text")[at]!.getBoundingClientRect(); return { x: left + width - 30, y: top + height / 2 }; }, at);
  await hand.click(x, y);
  await hand.until("it can be written in", (at: number) => document.querySelectorAll(".orbit-dialog .orbit-text")[at]?.contains(document.activeElement), at);
};
const titles = async () => ((await call("task.list", {})) as any).tasks.map((one: any) => one.title).sort();
let made = "";

step("the command opens an empty page, and the title is where one writes at once", async () => {
  await hand.run(() => { (window as any).app.commands.executeCommandById("orbit:task.new"); });
  await hand.until("the page stands", dialog);
  await hand.until("the title has the focus", () => document.activeElement?.closest(".orbit-dialog"));
  await hand.type(TEXT);
  await hand.picture("new");
  await hand.key("Enter", "Enter", 13, META);
  await hand.until("it is closed", none);
  const { tasks } = await call("task.list", {}) as any;
  assert.deepEqual(tasks.map((one: any) => one.title), [TEXT]);
  made = tasks[0].key;
});
step("what is written in the text is kept when the page closes", async () => {
  await call("detail.open", { item: made });
  await hand.until("the page stands", dialog);
  await into(1);
  await hand.type("Every ring twice.");
  await new Promise(done => setTimeout(done, 700));
  assert.equal(await hand.run(shows, "can’t be kept"), false, "the draft is kept while one writes");
  await hand.picture("text");
  await hand.key(...ESCAPE);
  await hand.until("the words are at rest", () => !document.querySelector(".orbit-dialog .is-edited"));
  await hand.key(...ESCAPE);
  await hand.until("it is closed", none);
  await hand.until("the words are stored", async (task: string) => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return (await orbit.me.call(orbit.named("task.get-description"), { task })).out.text === "Every ring twice."; }, made);
});
step("a title is written, and the next task comes at once: the words are those of the first, and the second is untouched", async () => {
  const [other] = (await call("task.create", { title: "Second" }) as any).tasks;
  await call("detail.open", { item: made, among: [made, other] });
  await into(0);
  await hand.type(" twice");
  await hand.press("next", "Next");
  await hand.until("the next one stands", () => document.querySelector(".orbit-dialog .orbit-text")?.textContent?.trim() === "Second");
  await hand.picture("next");
  assert.deepEqual(await titles(), ["Second", TEXT + " twice"]);
  await hand.key(...ESCAPE);
  await hand.until("it is closed", none);
});
step("it is put into a new project by its name, and taken out again", async () => {
  await call("detail.open", { item: made });
  await hand.press("place", "Put it in a project or task");
  await hand.press("project", "Project");
  await hand.type("Guide");
  await new Promise(done => setTimeout(done, 400));
  await hand.picture("project");
  await hand.key(...ENTER);
  await hand.until("the path names it", () => document.querySelector(".orbit-dialog-path")?.textContent?.includes("Guide"));
  await hand.press("place", "Put it elsewhere");
  await hand.press("out", "Take it out of Guide");
  await hand.until("it is out", () => !document.querySelector(".orbit-dialog-path")?.textContent?.includes("Guide"));
  await hand.press("due", "no due date");
  await hand.until("the calendar stands", () => document.querySelector('[role="grid"]'));
  await hand.picture("due");
  await hand.key(...ESCAPE);
  await hand.until("the calendar is gone", () => !document.querySelector('[role="grid"]'));
  await hand.key(...ESCAPE);
  await hand.until("it is closed", none);
});
step("a box in the text is ticked where it stands, and the text keeps every other sign", async () => {
  const text = "Before the ship leaves:\n\n- [x] count the rings\n- [ ] copy the list for **Ada**\n- [ ] send it\n", [task] = (await call("task.create", { title: "Pack the rings", description: text, due: "2027-01-06", tags: ["winter"], subtasks: [{ title: "Boxes" }, { title: "Labels", status: "in-progress" }] }) as any).tasks;
  await call("detail.open", { item: task });
  await hand.until("three boxes stand", () => document.querySelectorAll(".orbit-dialog input[type=checkbox]").length === 3);
  const { x, y } = await hand.run(() => { const { left, top, width, height } = document.querySelectorAll(".orbit-dialog input[type=checkbox]")[1]!.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 }; });
  await hand.click(x, y);
  await hand.until("it is stored", async (task: string, wanted: string) => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return (await orbit.me.call(orbit.named("task.get-description"), { task })).out.text === wanted; }, task, text.replace("- [ ] copy", "- [x] copy"));
  await new Promise(done => setTimeout(done, 400));
  await hand.picture("boxes");
  await hand.press("close", "Close");
  await hand.until("it is closed", none);
});
step("a reason that isn’t sent is kept with its task and step, offered again and never sent by itself", async () => {
  await call("detail.open", { item: made });
  await hand.press("all", "All actions");
  await hand.press("cancel", "Cancel task");
  await hand.until("the field stands", () => document.activeElement?.closest(".orbit-composer"));
  await hand.type("No birds this winter");
  await hand.picture("reason");
  await new Promise(done => setTimeout(done, 700));
  await hand.click(5, 500);
  await hand.until("it is closed", none);
  await call("detail.open", { item: made });
  await hand.until("the page stands", dialog);
  assert.equal(await hand.run(shows, "No birds this winter"), false);
  assert.equal((await call("task.get", { task: made }) as any).fields.status, "todo");
  await hand.press("all", "All actions");
  await hand.press("cancel", "Cancel task");
  await hand.until("the words are there", shows, "No birds this winter");
  await hand.press("not now", "Cancel");
  await hand.press("close", "Close");
  await hand.until("it is closed", none);
});
step("killed in the middle of a title, the words are offered in the same field again", async () => {
  await call("detail.open", { item: made });
  await into(0);
  await hand.type(", half");
  await new Promise(done => setTimeout(done, 1200));
  process.kill(session.host.pid, "SIGKILL");
  await session.relaunch();
  await ready();
  assert.equal((await call("task.get", { task: made }) as any).fields.title, TEXT + " twice");
  await call("detail.open", { item: made });
  await hand.until("the words are there", shows, ", half");
  await hand.picture("after-kill");
});

const phone: typeof steps = [["on a phone, in Chinese and dark, the page fills the window, nothing is cut off, and the title is written where it stands", async () => {
  await hand.run(() => { localStorage.setItem("language", "zh"); (window as any).app.changeTheme?.("obsidian"); });
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 780, deviceScaleFactor: 2, mobile: true });
  await hand.run(() => { setTimeout(() => (window as any).app.emulateMobile(true), 0); });
  await new Promise(done => setTimeout(done, 2500));
  await hand.until("the phone stands", () => (window as any).app?.isMobile && (window as any).app.workspace.layoutReady);
  await ready();
  const [wait] = (await call("task.create", { title: "沈以宁交回鸻鹬类的图注" }) as any).tasks;
  const [task] = (await call("task.create", { title: "定稿第三章：鸻鹬类 28 个物种页", status: "in-progress", due: "2027-01-06", prerequisites: [wait], description: "每一页写清辨认要点。\n\n- [ ] 三张对照图\n", subtasks: [{ title: "重画崇明东滩的潮沟地图" }] }) as any).tasks;
  await call("detail.open", { item: task });
  await hand.until("the page stands", dialog);
  await new Promise(done => setTimeout(done, 500));
  await hand.picture("page");
  assert.deepEqual(await hand.run(() => { const frame = document.querySelector(".orbit-dialog")!.getBoundingClientRect(); return [Math.round(frame.width), [...document.querySelectorAll<HTMLElement>(".orbit-dialog *")].filter(one => { const { right, width } = one.getBoundingClientRect(); return width > 0 && right > innerWidth + 1; }).map(one => one.className)]; }), [390, []]);
  await into(0);
  await hand.type("。");
  await hand.picture("title");
  await hand.press("close", "关闭");
  await hand.until("it is closed", none);
  await hand.until("the title is stored", async (task: string) => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return (await orbit.me.call(orbit.named("task.get"), { task })).out.fields.title.includes("。"); }, task);
}]];

await walk(session, hand, "detail", ready, scenario === "phone" ? phone : steps);
