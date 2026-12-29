// The dialog of an item in the real Obsidian, with the real field and the real store, in an isolated profile and vault: node test/modules/detail/detail.app.check.ts [folder for pictures] [phone | judged | history]
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage, shows, walk } from "../../e2e/hand.ts";

export const appParts = ["desk", "phone", "judged", "history"] as const;
const [shots, scenario = appParts[0]] = process.env.ORBIT_APP_BUILD ? [process.env.ORBIT_APP_PICTURES, process.argv[2]] : process.argv.slice(2), TEXT = "核对环志编号 with Ada", ENTER = ["Enter", "Enter", 13] as const, ESCAPE = ["Escape", "Escape", 27] as const, META = 4;
const steps: [string, () => Promise<void>][] = [];
const step = (name: string, work: () => Promise<void>) => steps.push([name, work]);
const session = await openOrbitApp({ name: "detail", deadlineMs: 170_000, seedFiles: { "Alpha.md": "# Alpha\n" } });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, scenario === "desk" ? "obsidian-" : scenario + "-"));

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
  await hand.until("the next one stands", () => document.querySelector(".orbit-dialog .orbit-text .orbit-shown")?.textContent?.trim() === "Second");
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
  const dueAt = await hand.run(() => {
    const el = [...document.querySelectorAll<HTMLElement>(".orbit-dialog .orbit-editable-word")].find(one => {
      const id = one.getAttribute("aria-labelledby")?.split(" ")[0];
      return id && document.getElementById(id)?.textContent?.startsWith("Due date");
    })!;
    const { left, top, width, height } = el.getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2 };
  });
  await hand.click(dueAt.x, dueAt.y);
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

const field = (task: string, name: string) => call("task.get", { task }).then((done: any) => done.fields[name]);
const holds = (name: string, task: string, field: string, wanted: string) => hand.until(name, async (task: string, field: string, wanted: string) => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return JSON.stringify((await orbit.me.call(orbit.named("task.get"), { task })).out.fields[field]).includes(wanted); }, task, field, wanted);
const says = (words: string) => hand.until("it says: " + words, (words: string) => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.replace(/\s+/g, " ").includes(words), words);
/** Two devices that did not know of each other write a title and a text. */
const apart = (task: string, versions: readonly (readonly [string, string])[]) => hand.run(async (task: string, versions: readonly (readonly [string, string])[]) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running, made = orbit.store.table({ id: "task.tasks" }).get(task).$.made.act;
  for (const [title, description] of versions) await orbit.store.commit({ op: "task.update", via: "window", by: { person: orbit.me.me }, do: [{ in: "task.tasks", id: task, set: { title, description }, seen: [made], over: { title: [made], description: [made] } }] });
}, task, versions);
let given = "";
const history: typeof steps = [
  ["Read all opens the report, and an older title can be taken without undoing the submission", async () => {
    const [key] = (await call("task.create", { title: "Early edition", description: "Verify the names against the species index." }) as any).tasks;
    await call("task.update", { tasks: [key], set: { title: "Captions for the waders" } });
    await call("task.submit", { tasks: [key], report: "All 28 captions now match the index. The plumage chart is on page 83." });
    await call("detail.open", { item: key });
    await says("All 28 captions now match");
    await hand.press("open the report", "Read all");
    await says("All changes");
    await hand.press("show the whole history", "All changes");
    await says("Early edition");
    await hand.run(() => [...document.querySelectorAll("button")].find(one => one.innerText === "Take this value")?.scrollIntoView({ block: "center" }));
    await hand.picture("changes");
    await hand.press("take the earlier title", "Take this value", "left", 0);
    await holds("the title was taken", key, "title", "Early edition");
    assert.equal(await field(key, "status"), "in-review");
  }],
];

const judged: typeof steps = [
  ["a task is given to an agent on its page, and with nothing beside it the text has the width of the dialog", async () => {
    const me = await hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.me.me);
    await call("task.create", { title: "Count the rings", assignees: [{ to: "agent", person: me, agent: "alphaino" }] });
    given = (await call("task.create", { title: "Captions for the waders", description: "Twenty-eight species, one line each. ".repeat(6) }) as any).tasks[0];
    await call("detail.open", { item: given });
    await hand.until("the page stands", dialog);
    await hand.until("the text stands", rests, 1);
    const [text, frame] = await hand.run(() => [document.querySelectorAll(".orbit-dialog .orbit-text")[1]!, document.querySelector(".orbit-dialog")!].map(one => one.getBoundingClientRect().width)) as [number, number];
    assert.ok(text > Math.min(690, frame - 80), `the text is ${text} px wide in ${frame}`);
    await hand.press("add", "Add");
    await hand.press("agent", "Agent");
    await hand.press("AlphainO", "AlphainO");
    await hand.until("it is given", async (task: string) => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return JSON.stringify(orbit.store.table({ id: "task.tasks" }).get(task).assignees).includes("alphaino"); }, given);
    await says("given to AlphainO");
    await hand.picture("given");
  }],
  ["what the agent has handed in is sent back with a reason, handed in again and accepted", async () => {
    await call("task.submit", { tasks: [given], report: "All captions are written." });
    await says("It waits for you to accept it.");
    await hand.picture("handed-in");
    await hand.press("send back", "Send back");
    await hand.until("the field stands", () => document.activeElement?.closest(".orbit-composer"));
    await hand.type("The figures are missing");
    await hand.picture("send-back");
    await hand.key("Enter", "Enter", 13, META);
    await holds("it is sent back", given, "status", "in-progress");
    await call("task.submit", { tasks: [given] });
    await says("It waits for you to accept it.");
    await hand.press("accept", "Accept");
    await says("Since you opened it, this was changed elsewhere");
    assert.equal(await field(given, "status"), "in-review");
    await hand.picture("accept");
    await hand.press("accept what is shown", "Accept");
    await holds("it is accepted", given, "status", "done");
    await hand.picture("accepted");
    await hand.key(...ESCAPE);
    await hand.until("it is closed", none);
  }],
  ["two versions of a title and a text stand there with when they were written, and one of each is chosen", async () => {
    const [task] = (await call("task.create", { title: "Plan", description: "Original" }) as any).tasks;
    await apart(task, [["Plan for the printer", "Written on the Mac: the plates go first."], ["Plan for the harbour", "Written on the tablet: the maps go first."]]);
    await call("detail.open", { item: task });
    await says("Title has two versions");
    await says("Description has two versions");
    await hand.until("both texts stand there", () => ["on the Mac", "on the tablet"].every(words => document.querySelector(".orbit-dialog")!.textContent!.includes(words)));
    await hand.picture("versions");
    const shown = await field(task, "title"), choose = async (bar: string, words: string) => {
      const spot = await hand.run((bar: string, words: string) => {
        const at = [...document.querySelectorAll<HTMLElement>(".orbit-dialog .orbit-alert-bar")].find(one => one.textContent!.includes(bar))!, button = [...at.querySelectorAll<HTMLElement>("button")].find(one => one.innerText.trim() === words)!;
        button.scrollIntoView({ block: "center" });
        const { left, top, width, height } = button.getBoundingClientRect();
        return { x: left + width / 2, y: top + height / 2 };
      }, bar, words);
      await hand.click(spot.x, spot.y);
      await hand.until("it is chosen", (bar: string) => !document.querySelector(".orbit-dialog")!.textContent!.includes(bar), bar);
    };
    await choose("Title has two versions", "Take the other one");
    await choose("Description has two versions", "Keep the one here");
    assert.notEqual(await field(task, "title"), shown);
    await hand.picture("chosen");
    await hand.press("done", "Done");
    await holds("it can be finished now", task, "status", "done");
    await hand.press("undo", "Undo");
    await holds("Done is taken back", task, "status", "todo");
    await hand.key(...ESCAPE);
    await hand.until("it is closed", none);
  }],
  ["back at a task that lies below, the window shows it, the keys act on it, and it opens again after closing", async () => {
    const [parent] = (await call("task.create", { title: "Parent" }) as any).tasks, [child] = (await call("task.create", { title: "Child" }) as any).tasks, titled = (words: string) => document.querySelector(".orbit-dialog-title")?.textContent?.includes(words), aim = () => hand.run(() => { document.querySelector<HTMLElement>(".orbit-dialog-title")!.focus(); });
    await call("detail.open", { item: child, among: [parent, child] });
    await hand.until("the child stands", titled, "Child");
    await call("detail.open", { item: parent });
    await hand.until("the parent stands", titled, "Parent");
    for (const [key, code, words] of [["ArrowUp", 38, "Parent"], ["ArrowDown", 40, "Child"]] as const) { await aim(); await hand.key(key, key, code, 1); await hand.until(words + " is in sight", titled, words); }
    await aim();
    await hand.key("Enter", "Enter", 13, META);
    await holds("the child is begun", child, "status", "in-progress");
    assert.equal(await field(parent, "status"), "todo");
    await hand.key(...ESCAPE);
    await hand.until("it is closed", none);
    await call("detail.open", { item: child });
    await hand.until("it opens again", titled, "Child");
  }],
];

const phone: typeof steps = [["on a phone, in Chinese and dark, the page fills the window, nothing is cut off, and the title is written where it stands", async () => {
  await hand.run(() => { localStorage.setItem("language", "zh"); (window as any).app.changeTheme?.("obsidian"); });
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 780, deviceScaleFactor: 2, mobile: true });
  await hand.run(() => { setTimeout(() => (window as any).app.emulateMobile(true), 0); });
  await new Promise(done => setTimeout(done, 2500));
  await hand.until("the phone stands", () => (window as any).app?.isMobile && (window as any).app.workspace.layoutReady);
  await ready();
  await pastFirstPage(hand);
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
}], ["on a phone two versions stand below each other, nothing is cut off, and one is chosen", async () => {
  const [task] = (await call("task.create", { title: "图注" }) as any).tasks;
  await apart(task, [["定稿第三章：鸻鹬类 28 个物种页的图注和三张对照图", "在电脑上写的：先排图版。"], ["定稿第三章：鸻鹬类 28 个物种页的图注、对照图和拉丁学名", "在平板上写的：先排地图。"]]);
  await call("detail.open", { item: task });
  await says("标题有两个版本");
  await hand.until("both texts stand there", () => ["在电脑上", "在平板上"].every(words => document.querySelector(".orbit-dialog")!.textContent!.includes(words)));
  await hand.picture("versions");
  assert.deepEqual(await hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-dialog *")].filter(one => { const { right, width } = one.getBoundingClientRect(); return width > 0 && right > innerWidth + 1; }).map(one => one.className)), []);
  await hand.press("take the other", "换成另一个");
  await hand.until("one question is left", () => document.querySelector<HTMLElement>(".orbit-dialog")!.innerText.split("换成另一个").length === 2);
}]];

await walk(session, hand, "detail", ready, scenario === "phone" ? phone : scenario === "judged" ? judged : scenario === "history" ? history : steps);
