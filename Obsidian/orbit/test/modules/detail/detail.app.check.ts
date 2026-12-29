// The dialog of an item in the real Obsidian, with the real field and the real store, in an isolated profile and vault: node test/modules/detail/detail.app.check.ts [folder for pictures] [desk | phone | tablet | judged | history]
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage, shows, walk } from "../../e2e/hand.ts";
import { Touch } from "../../e2e/touch.ts";

export const appParts = ["desk", "phone", "tablet", "judged", "history"] as const;
const [shots, scenario = appParts[0]] = process.env.ORBIT_APP_BUILD ? [process.env.ORBIT_APP_PICTURES, process.argv[2]] : process.argv.slice(2), TEXT = "核对环志编号 with Ada", ENTER = ["Enter", "Enter", 13] as const, ESCAPE = ["Escape", "Escape", 27] as const, META = 4;
const isTouch = scenario === "phone" || scenario === "tablet";
if (isTouch && shots && !process.env.ORBIT_APP_PICTURES) process.env.ORBIT_APP_PICTURES = join(shots, scenario);
const steps: [string, () => Promise<void>][] = [];
const step = (name: string, work: () => Promise<void>) => steps.push([name, work]);
const session = await openOrbitApp({ name: "detail-" + scenario, deadlineMs: 195_000, seedFiles: { "Alpha.md": "# Alpha\n" } });
const touch = isTouch ? new Touch(session) : null;
const hand: Hand = touch ?? new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, scenario === "desk" ? "obsidian-" : scenario + "-"));

const TASK_DIALOG = ".orbit-dialog:not(:has(.orbit-setting-sheet))";
const PHONE_LANDSCAPE_KEYBOARD = 200;
const ready = () => hand.until("the kernel runs", () => (window as any).app.plugins.plugins.orbit?.running && (window as any).app.commands.commands["orbit:task.new"] && (window as any).app.commands.commands["orbit:config.open"]);
const call = (name: string, input: unknown) => hand.run(async (name: string, input: unknown) => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return (await orbit.me.call(orbit.named(name), input)).out; }, name, input);
const dialog = () => document.querySelector(".orbit-dialog:not(:has(.orbit-setting-sheet))"), none = () => !document.querySelector(".orbit-dialog:not(:has(.orbit-setting-sheet))");
const rests = (at: number) => document.querySelectorAll(".orbit-dialog:not(:has(.orbit-setting-sheet)) .orbit-text").length > at && document.querySelectorAll(".orbit-dialog:not(:has(.orbit-setting-sheet)) .orbit-text")[at]!.getBoundingClientRect().height > 0;
/** Presses the title (0) or the text (1) where it stands, and waits for its field. */
const into = async (at: 0 | 1) => {
  await hand.until("it stands there", rests, at);
  const { x, y } = await hand.run((s: string, at: number) => { const { left, top, width, height } = document.querySelectorAll(s + " .orbit-text")[at]!.getBoundingClientRect(); return { x: left + width - 30, y: top + height / 2 }; }, TASK_DIALOG, at);
  await hand.click(x, y);
  await hand.until("it can be written in", (s: string, at: number) => document.querySelectorAll(s + " .orbit-text")[at]?.contains(document.activeElement), TASK_DIALOG, at);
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
  await hand.press("all", "All actions");
  await hand.press("next", "Next");
  await hand.until("the next one stands", () => document.querySelector(".orbit-dialog .orbit-text .orbit-shown")?.textContent?.trim() === "Second");
  await hand.picture("next");
  assert.deepEqual(await titles(), ["Second", TEXT + " twice"]);
  await hand.key(...ESCAPE);
  await hand.until("it is closed", none);
});
step("it is put into a new project by its name, and taken out again", async () => {
  await call("detail.open", { item: made });
  await hand.press("all", "All actions");
  await hand.press("place", "Put it in a project or task");
  await hand.press("project", "Project");
  await hand.type("Guide");
  await new Promise(done => setTimeout(done, 400));
  await hand.picture("project");
  await hand.key(...ENTER);
  await hand.until("the facts row names it", () => document.querySelector('.orbit-dialog .orbit-property-list[data-along="row"]')?.textContent?.includes("Guide"));
  await hand.press("all", "All actions");
  await hand.press("place", "Put it elsewhere");
  await hand.press("out", "Take it out of Guide");
  await hand.until("it is out", () => !document.querySelector('.orbit-dialog .orbit-property-list[data-along="row"]')?.textContent?.includes("Guide"));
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
  await closeTask();
});
step("a reason that isn’t sent is kept with its task and step, offered again and never sent by itself", async () => {
  await call("detail.open", { item: made });
  await hand.press("all", "All actions");
  await hand.press("cancel", "Cancel task with a few words…");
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
  await hand.press("cancel", "Cancel task with a few words…");
  await hand.until("the words are there", shows, "No birds this winter");
  await hand.press("not now", "Cancel");
  await closeTask();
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
const holds = (name: string, task: string, field: string, wanted: string) => hand.until(name, async (task: string, field: string, wanted: string) => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; try { return JSON.stringify((await orbit.me.call(orbit.named("task.get"), { task })).out.fields[field]).includes(wanted); } catch { return false; } }, task, field, wanted);
const says = (words: string) => hand.until("it says: " + words, (s: string, words: string) => document.querySelector<HTMLElement>(s)?.innerText.replace(/\s+/g, " ").includes(words), TASK_DIALOG, words);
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
    await hand.press("all", "All actions");
    await hand.press("agent", "Agent");
    await hand.press("AlphainO", "AlphainO");
    await hand.until("it is given", async (task: string) => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return JSON.stringify(orbit.store.table({ id: "task.tasks" }).get(task).assignees).includes("alphaino"); }, given);
    await says("Given to AlphainO");
    await hand.picture("given");
  }],
  ["what the agent has handed in is sent back with a reason, handed in again and accepted", async () => {
    await call("task.submit", { tasks: [given], report: "All captions are written." });
    await says("Waiting for you to accept.");
    await hand.picture("handed-in");
    await hand.press("send back", "Send back");
    await hand.until("the field stands", () => document.activeElement?.closest(".orbit-composer"));
    await hand.type("The figures are missing");
    await hand.picture("send-back");
    await hand.key("Enter", "Enter", 13, META);
    await holds("it is sent back", given, "status", "in-progress");
    await call("task.submit", { tasks: [given] });
    await says("Waiting for you to accept.");
    await hand.press("accept", "Accept");
    await holds("it is accepted", given, "status", "done");
    await hand.picture("accepted");
    await hand.key(...ESCAPE);
    await hand.until("it is closed", none);
  }],
  ["two versions of a title and a text stand there with when they were written, and one of each is chosen", async () => {
    const [task] = (await call("task.create", { title: "Plan", description: "Original" }) as any).tasks;
    await apart(task, [["Plan for the printer", "Written on the Mac: the plates go first."], ["Plan for the harbour", "Written on the tablet: the maps go first."]]);
    await call("detail.open", { item: task });
    await says("Two versions of the title");
    await says("Two versions of the description");
    await hand.until("both texts stand there", () => ["on the Mac", "on the tablet"].every(words => document.querySelector(".orbit-dialog")!.textContent!.includes(words)));
    await hand.picture("versions");
    const shown = await field(task, "title"), choose = async (bar: string, which: number) => {
      await hand.reach(`the way to keep one version of "${bar}"`, (bar: string, which: number) => {
        const at = [...document.querySelectorAll<HTMLElement>(".orbit-dialog .orbit-alert-bar")].find(one => one.textContent!.includes(bar));
        return [...at?.querySelectorAll<HTMLElement>("button") ?? []].filter(one => one.innerText.trim() === "Keep this one")[which];
      }, bar, which);
      await hand.until("it is chosen", (bar: string) => !document.querySelector(".orbit-dialog")!.textContent!.includes(bar), bar);
    };
    await choose("Two versions of the title", 1);
    await choose("Two versions of the description", 0);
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

const overflow = () => hand.run((s: string) => {
  const dlg = document.querySelector<HTMLElement>(s);
  if (!dlg) return ["no dialog"];
  return [...dlg.querySelectorAll<HTMLElement>("*")].filter(one => {
    const { right, width } = one.getBoundingClientRect();
    return width > 0 && right > innerWidth + 1;
  }).map(one => one.className);
}, TASK_DIALOG);
const closeTask = async () => {
  const spot = await hand.run((s: string) => {
    const btn = document.querySelector<HTMLElement>(s + " .orbit-dialog-controls > button");
    if (!btn) return null;
    const { left, top, width, height } = btn.getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2 };
  }, TASK_DIALOG);
  assert.ok(spot, "task dialog Close button not found");
  await hand.click(spot.x, spot.y);
  await hand.until("task dialog closed", none);
};
const reloadTouch = async (lang: "zh" | "en", theme: "obsidian" | "moonstone") => {
  const before = await hand.run((lang: string, theme: string) => {
    localStorage.setItem("language", lang);
    (window as any).app.vault?.setConfig?.("theme", theme);
    (window as any).app.changeTheme?.(theme);
    return performance.timeOrigin;
  }, lang, theme);
  await session.host.cdp!.send("Page.reload");
  await hand.until("touch Obsidian reloaded", (origin: number) => {
    const { app } = window as any;
    return performance.timeOrigin !== origin && app?.isMobile && app.workspace?.layoutReady && !!app.plugins?.plugins?.orbit?.running && !!app.commands?.commands["orbit:config.open"];
  }, before);
  await pastFirstPage(hand);
};
const checkTwoVersions = async (lang: "zh" | "en", pic: string) => {
  const zh = lang === "zh";
  const [task] = (await call("task.create", { title: zh ? "图注" : "Captions" }) as any).tasks;
  await apart(task, zh
    ? [["定稿第三章：鸻鹬类 28 个物种页的图注和三张对照图", "在电脑上写的：先排图版。"], ["定稿第三章：鸻鹬类 28 个物种页的图注、对照图和拉丁学名", "在平板上写的：先排地图。"]]
    : [["Chapter 3: 28 wader captions and three plates", "Written on desk: plates first."], ["Chapter 3: 28 wader captions, plates and Latin names", "Written on tablet: map first."]]);
  await call("detail.open", { item: task });
  await hand.until("task dialog stands without welcome", (s: string) => !document.querySelector(".orbit-setting-sheet") && !!document.querySelector(s), TASK_DIALOG);
  const heading = zh ? "标题有两个版本" : "Two versions of the title";
  await says(heading);
  const pair = zh ? ["在电脑上", "在平板上"] : ["Written on desk", "Written on tablet"];
  await hand.until("both texts stand there", (s: string, pair: readonly string[]) => pair.every(w => document.querySelector(s)!.textContent!.includes(w)), TASK_DIALOG, pair);
  await hand.picture(pic);
  assert.deepEqual(await overflow(), []);
  const keep = zh ? "保留这个" : "Keep this one";
  await hand.press("keep one version", keep);
  await hand.until("one version question is left", (s: string, heading: string) => [...document.querySelectorAll<HTMLElement>(s + " .orbit-alert-bar")].filter(one => one.textContent!.includes(heading)).length === 1, TASK_DIALOG, heading);
  await closeTask();
};
const crashSuite = (form: "phone" | "tablet", lang: "zh" | "en", ages: { readonly title: number; readonly desc: number; readonly estimate: number; readonly step: number; readonly blank: number; readonly subtask: number }): typeof steps => {
  const zh = lang === "zh", finger = touch!;
  const w = zh
    ? { notSaved: "尚未保存", save: "保存", discardRich: "丢弃", discard: "丢弃", keepMine: "保留我的", takeTheirs: "采用对方的", add: "添加", subtasks: "子任务", all: "全部操作", sendBack: "退回", stepDraft: "上次未提交的内容，尚未保存", goOn: "接着写", create: "新建", estimateUnit: "12 个工作日", elsewhere: "别处", estimateChanged: "25 个工作日", subDraft: "添加子任务尚未保存：“核对样品袋”" }
    : { notSaved: "Not saved yet", save: "Save", discardRich: "Throw away", discard: "Throw it away", keepMine: "Keep mine", takeTheirs: "Take theirs", add: "Add", subtasks: "Subtasks", all: "All actions", sendBack: "Send back", stepDraft: "Not sent yet from earlier", goOn: "Go on with it", create: "Create", estimateUnit: "12 working days", elsewhere: "Elsewhere", estimateChanged: "25 working days", subDraft: "Add a subtask not saved yet: “Check sample bags”" };
  return [
    [`W1 (${form}): title survives Page.crash at ${ages.title} ms with keyboard open and never overwrites a foreign edit`, async () => {
      const base = zh ? "环志核对" : "Ring check", part1 = zh ? " 零毫秒" : " crash", part2 = zh ? "草稿" : " draft", suffix = part1 + part2, foreign = zh ? "别处改过的标题" : "Title changed elsewhere";
      const [task] = (await call("task.create", { title: base }) as any).tasks;
      await call("detail.open", { item: task });
      await hand.until("the page stands", dialog);
      await into(0);
      await finger.keyboard(336);
      await hand.type(part1);
      await new Promise(done => setTimeout(done, 40));
      await hand.type(part2);
      const typed = performance.now();
      await finger.killAndReturn(typed, ages.title);
      assert.equal(await field(task, "title"), base, "crash must not have auto-saved title");
      await call("task.update", { tasks: [task], set: { title: foreign } });
      await call("detail.open", { item: task });
      await hand.until("title draft and foreign edit stand together", (s: string, a: string, b: string) => {
        const text = document.querySelector<HTMLElement>(s)?.innerText ?? "";
        return text.includes(a) && text.includes(b);
      }, TASK_DIALOG, suffix.trim(), foreign);
      assert.equal(await field(task, "title"), foreign, "restored title draft must never overwrite foreign edit");
      await hand.picture(`${form}-title-crash-${ages.title}ms`);
      await hand.press("take theirs", w.takeTheirs);
      await hand.until("title shows foreign value cleanly", (s: string, a: string, b: string) => {
        const text = document.querySelector<HTMLElement>(s)?.innerText ?? "";
        return text.includes(b) && !text.includes(a);
      }, TASK_DIALOG, suffix.trim(), foreign);
      await closeTask();
    }],
    [`W1 (${form}): description survives Page.crash at ${ages.desc} ms and clears once saved`, async () => {
      const base = zh ? "原说明" : "Original note", suffix = zh ? " 补充细节" : " extra lines";
      const [task] = (await call("task.create", { title: zh ? "潮沟地图" : "Tide map", description: base }) as any).tasks;
      await call("detail.open", { item: task });
      await hand.until("the page stands", dialog);
      await into(1);
      await finger.keyboard(336);
      await hand.type(suffix);
      const typed = performance.now();
      await finger.killAndReturn(typed, ages.desc);
      assert.equal(await field(task, "description"), base, "crash must not have auto-saved description");
      await call("detail.open", { item: task });
      await hand.until("description draft restored and marked not saved yet", (s: string, a: string, mark: string) => {
        const text = document.querySelector<HTMLElement>(s)?.innerText ?? "";
        return text.includes(a) && text.includes(mark);
      }, TASK_DIALOG, suffix.trim(), w.notSaved);
      await hand.press("save description draft", w.save);
      await hand.until("description saved and draft gone", async (task: string, full: string, s: string, mark: string) => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running;
        const got = (await orbit.me.call(orbit.named("task.get"), { task })).out.fields.description;
        return got === full && !document.querySelector(s)?.textContent?.includes(mark);
      }, task, base + suffix, TASK_DIALOG, w.notSaved);
      await closeTask();
    }],
    [`W1 (${form}): estimate plain field survives Page.crash at ${ages.estimate} ms (rotated, keyboard open), respects foreign edit, and saves cleanly`, async () => {
      const [task] = (await call("task.create", { title: zh ? "工期估算" : "Estimate task", estimate: 12 }) as any).tasks;
      await call("detail.open", { item: task });
      await hand.until("the page stands", dialog);
      await finger.turn();
      const pressIn = (label: string, words: string) => hand.reach(label, (s: string, words: string) => {
        const root = document.querySelector(s);
        return root ? [...root.querySelectorAll<HTMLElement>("button, [role=button], [role=menuitem], [role=option]")].filter(one => one.getClientRects().length && (one.innerText.trim() === words || one.getAttribute("aria-label") === words)).at(-1) : null;
      }, TASK_DIALOG, words);
      if (await hand.run((s: string) => !!document.querySelector(s + ' [data-fold="facts"][aria-expanded="false"]'), TASK_DIALOG)) await hand.reach("open facts", (s: string) => document.querySelector<HTMLElement>(s + ' [data-fold="facts"]'), TASK_DIALOG);
      await pressIn("open estimate slip", w.estimateUnit);
      await hand.until("estimate input stands", () => {
        const pop = document.querySelector<HTMLElement>(".orbit-popover");
        const input = pop?.querySelector<HTMLInputElement>('.orbit-plain-field[data-kind="number"] input');
        return Boolean(pop && input && getComputedStyle(pop).visibility === "visible" && (pop.contains(document.activeElement) || document.activeElement?.contains(pop)));
      });
      await hand.run(() => { const input = document.querySelector<HTMLInputElement>('.orbit-popover .orbit-plain-field[data-kind="number"] input')!; input.focus(); input.select(); });
      await finger.keyboard(form === "phone" ? PHONE_LANDSCAPE_KEYBOARD : 336);
      await hand.type("7");
      await new Promise(done => setTimeout(done, 40));
      assert.equal(await hand.run(() => document.querySelector<HTMLInputElement>('.orbit-popover .orbit-plain-field[data-kind="number"] input:focus')?.value), "7", "the estimate stays focused above the landscape keyboard between keystrokes");
      await hand.type("7");
      const typed = performance.now();
      await finger.killAndReturn(typed, ages.estimate);
      await finger.turn();
      assert.equal(await field(task, "estimate"), 12, "crash must not have auto-saved estimate");
      await call("task.update", { tasks: [task], set: { estimate: 25 } });
      await call("detail.open", { item: task });
      await hand.until("estimate draft restored inline beside its field with foreign edit", (s: string, who: string, changed: string, keep: string) => {
        const input = document.querySelector<HTMLInputElement>(s + ' .orbit-plain-field[data-kind="number"] input');
        const text = document.querySelector<HTMLElement>(s)?.innerText ?? "";
        return input?.value === "77" && text.includes(who) && text.includes(changed) && text.includes(keep);
      }, TASK_DIALOG, w.elsewhere, w.estimateChanged, w.keepMine);
      assert.equal(await hand.run((s: string) => document.querySelectorAll(s + " .orbit-alert-bar").length, TASK_DIALOG), 0, "restored plain-field draft must stand inline, never as a bar on top");
      assert.equal(await field(task, "estimate"), 25, "restored estimate draft must never overwrite foreign edit");
      await hand.picture(`${form}-estimate-crash-${ages.estimate}ms`);
      await hand.press("keep my estimate", w.keepMine);
      await hand.until("save button offered after keep mine", (s: string, save: string) => [...document.querySelectorAll<HTMLElement>(s + " button")].some(b => b.innerText.trim() === save), TASK_DIALOG, w.save);
      await hand.press("save estimate", w.save);
      await hand.until("estimate saved as 77 and inline draft gone", async (task: string, s: string) => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running;
        const val = (await orbit.me.call(orbit.named("task.get"), { task })).out.fields.estimate;
        return val === 77 && !document.querySelector(s + ' .orbit-plain-field[data-kind="number"]');
      }, task, TASK_DIALOG);
      await closeTask();
    }],
    [`W1 (${form}): reason of a step survives Page.crash at ${ages.step} ms and clears on discard`, async () => {
      const me = await hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.me.me);
      const reason = zh ? "缺潮汐数据" : "Missing tide figures";
      const [task] = (await call("task.create", { title: zh ? "待验收" : "Await review", assignees: [{ to: "agent", person: me, agent: "alphaino" }] }) as any).tasks;
      await call("task.submit", { tasks: [task], report: "Ready." });
      await call("detail.open", { item: task });
      await hand.until("the page stands", dialog);
      const sendBack = async (label: string) => {
        const direct = await hand.run((s: string, words: string) => [...document.querySelectorAll<HTMLElement>(s + " button, " + s + " [role=button]")].some(one => one.getClientRects().length && (one.innerText.trim() === words || one.getAttribute("aria-label") === words)), TASK_DIALOG, w.sendBack);
        if (!direct) await hand.press(label + ": all actions", w.all);
        await hand.press(label, w.sendBack);
      };
      await sendBack("send back");
      await hand.until("reason composer focused", () => document.activeElement?.closest(".orbit-composer"));
      await finger.keyboard(336);
      await hand.type(reason);
      const typed = performance.now();
      await finger.killAndReturn(typed, ages.step);
      assert.equal(await field(task, "status"), "in-review");
      await call("detail.open", { item: task });
      await hand.until("the page stands", dialog);
      await sendBack("send back again");
      await hand.until("reason draft restored and marked not saved", (s: string, r: string, mark: string) => {
        const text = document.querySelector<HTMLElement>(s)?.innerText ?? "";
        return text.includes(r) && text.includes(mark);
      }, TASK_DIALOG, reason, w.stepDraft);
      await hand.reach("discard step reason", (s: string, words: string) => {
        const root = document.querySelector(s);
        return root ? [...root.querySelectorAll<HTMLElement>("button, [role=button]")].filter(one => one.getClientRects().length && one.innerText.trim() === words).at(-1) : null;
      }, TASK_DIALOG, w.discard);
      await hand.until("reason draft cleared", (s: string, r: string) => !(document.querySelector<HTMLElement>(s)?.innerText ?? "").includes(r), TASK_DIALOG, reason);
      await closeTask();
    }],
    [`W1 (${form}): empty page of a new item survives Page.crash at ${ages.blank} ms without waiting 250 ms`, async () => {
      const title = zh ? "滩涂新任务" : "New mudflat task", body = zh ? "带望远镜" : "Bring binoculars";
      await finger.command("task.new");
      await hand.until("new task dialog stands", dialog);
      await hand.until("new task editors ready", (s: string) => document.querySelectorAll(s + " .cm-content").length >= 2, TASK_DIALOG);
      await hand.run((s: string) => { document.querySelectorAll<HTMLElement>(s + " .cm-content")[0]!.focus(); }, TASK_DIALOG);
      await finger.keyboard(336);
      await hand.type(title);
      await hand.run((s: string) => { document.querySelectorAll<HTMLElement>(s + " .cm-content")[1]!.focus(); }, TASK_DIALOG);
      await hand.type(body);
      const typed = performance.now();
      await finger.killAndReturn(typed, ages.blank);
      assert.equal((await titles()).includes(title), false, "uncreated blank must not appear in task.list");
      await finger.command("task.new");
      await hand.until("unfinished blank notice stands", (s: string, go: string) => (document.querySelector<HTMLElement>(s)?.innerText ?? "").includes(go), TASK_DIALOG, w.goOn);
      await hand.press("go on with blank", w.goOn);
      await hand.until("blank title and description restored", (s: string, t: string, b: string) => {
        const text = document.querySelector<HTMLElement>(s)?.innerText ?? "";
        return text.includes(t) && text.includes(b);
      }, TASK_DIALOG, title, body);
      await hand.press("create resumed task", w.create);
      await hand.until("new task dialog closed", none);
      assert.ok((await titles()).includes(title), "resumed blank was created");
    }],
    [`W1 (${form}): subtask being added survives Page.crash at ${ages.subtask} ms and clears once added or discarded`, async () => {
      const child = zh ? "核对样品袋" : "Check sample bags";
      const [task] = (await call("task.create", { title: zh ? "总任务" : "Parent task" }) as any).tasks;
      await call("detail.open", { item: task });
      await hand.until("the page stands", dialog);
      await hand.press("the tab of the subtasks", w.subtasks);
      await hand.press("add a subtask", zh ? "添加子任务" : "Add a subtask");
      await hand.until("subtask combobox stands", () => document.querySelector<HTMLInputElement>('.orbit-popover input[role="combobox"]') !== null);
      await hand.run(() => { document.querySelector<HTMLInputElement>('.orbit-popover input[role="combobox"]')!.focus(); });
      await finger.keyboard(336);
      await hand.type(child);
      const typed = performance.now();
      await finger.killAndReturn(typed, ages.subtask);
      await call("detail.open", { item: task });
      await hand.until("subtask draft restored inline inside Subtasks", (s: string, msg: string) => (document.querySelector<HTMLElement>(s)?.innerText ?? "").includes(msg), TASK_DIALOG, w.subDraft);
      assert.equal(await hand.run((s: string) => document.querySelectorAll(s + " .orbit-alert-bar").length, TASK_DIALOG), 0, "subtask draft must stand inline in Subtasks, never as a bar on top");
      assert.equal(await hand.run((s: string) => document.querySelectorAll(s + ' [role="rowgroup"] [role="row"]').length, TASK_DIALOG), 0, "subtask must not have been auto-created");
      await hand.picture(`${form}-subtask-crash-${ages.subtask}ms`);
      if (zh) {
        await hand.press("add restored subtask", w.add, "left", -1);
        await hand.until("subtask created and draft gone", (s: string, c: string, msg: string) => {
          const rows = [...document.querySelectorAll(s + ' [role="rowgroup"] [role="row"]')];
          return rows.some(r => r.textContent?.includes(c)) && !(document.querySelector<HTMLElement>(s)?.innerText ?? "").includes(msg);
        }, TASK_DIALOG, child, w.subDraft);
      } else {
        await hand.press("discard restored subtask", w.discard);
        await hand.until("subtask draft discarded", (s: string, msg: string) => !(document.querySelector<HTMLElement>(s)?.innerText ?? "").includes(msg), TASK_DIALOG, w.subDraft);
      }
      await closeTask();
    }],
  ];
};

const phone: typeof steps = [
  ["on a phone, in Chinese and dark, the page fills the window, survives rotation with keyboard open, and edits title", async () => {
    const finger = touch!;
    const [wait] = (await call("task.create", { title: "沈以宁交回鸻鹬类的图注" }) as any).tasks;
    const [task] = (await call("task.create", { title: "定稿第三章：鸻鹬类 28 个物种页", status: "in-progress", due: "2027-01-06", prerequisites: [wait], description: "每一页写清辨认要点。\n\n- [ ] 三张对照图\n", subtasks: [{ title: "重画崇明东滩的潮沟地图" }] }) as any).tasks;
    await call("detail.open", { item: task });
    await hand.until("the page stands", dialog);
    await new Promise(done => setTimeout(done, 400));
    await hand.picture("phone-zh-page");
    assert.deepEqual(await hand.run((s: string) => Math.round(document.querySelector(s)!.getBoundingClientRect().width), TASK_DIALOG), 390);
    assert.deepEqual(await overflow(), []);
    await into(0);
    await finger.keyboard(336);
    await hand.type("。");
    await hand.picture("phone-zh-title-kb");
    await finger.turn();
    await finger.keyboard(PHONE_LANDSCAPE_KEYBOARD);
    assert.deepEqual(await overflow(), []);
    await hand.picture("phone-zh-landscape");
    await finger.turn();
    await finger.keyboard(0);
    await closeTask();
    await hand.until("the title is stored", async (task: string) => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return (await orbit.me.call(orbit.named("task.get"), { task })).out.fields.title.includes("。"); }, task);
  }],
  ["W2 (work-21): on a phone in Chinese two versions of a title stand cleanly and one is chosen", () => checkTwoVersions("zh", "phone-zh-versions")],
  ...crashSuite("phone", "zh", { title: 0, desc: 50, estimate: 0, step: 50, blank: 0, subtask: 500 }),
  ["W2 (work-21): on a phone in English two versions of a title stand cleanly and one is chosen", async () => {
    await reloadTouch("en", "moonstone");
    await checkTwoVersions("en", "phone-en-versions");
  }],
];

const tablet: typeof steps = [
  ["on a tablet, in English and light, portrait and landscape with keyboard open stay clear of cutoff", async () => {
    const finger = touch!;
    const [wait] = (await call("task.create", { title: "Receive shorebird captions" }) as any).tasks;
    const [task] = (await call("task.create", { title: "Finalize Chapter 3: 28 wader pages", status: "in-progress", due: "2027-01-06", prerequisites: [wait], description: "Detail key field marks.\n\n- [ ] Three comparison plates\n", subtasks: [{ title: "Redraw Chongming tidal creek map" }] }) as any).tasks;
    await call("detail.open", { item: task });
    await hand.until("the page stands", dialog);
    await new Promise(done => setTimeout(done, 400));
    await hand.picture("tablet-en-page");
    assert.deepEqual(await overflow(), []);
    await into(0);
    await finger.keyboard(336);
    await hand.type("!");
    await finger.turn();
    assert.deepEqual(await overflow(), []);
    await hand.picture("tablet-en-landscape");
    await finger.turn();
    await finger.keyboard(0);
    await closeTask();
    await hand.until("the title is stored", async (task: string) => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return (await orbit.me.call(orbit.named("task.get"), { task })).out.fields.title.includes("!"); }, task);
  }],
  ["W2 (work-21): on a tablet in English two versions of a title stand cleanly and one is chosen", () => checkTwoVersions("en", "tablet-en-versions")],
  ...crashSuite("tablet", "en", { title: 0, desc: 500, estimate: 50, step: 500, blank: 0, subtask: 50 }),
  ["W2 (work-21): on a tablet in Chinese and dark two versions of a title stand cleanly in portrait and landscape", async () => {
    await reloadTouch("zh", "obsidian");
    await checkTwoVersions("zh", "tablet-zh-versions");
  }],
];

const start = isTouch ? async () => {
  await ready();
  await hand.run((lang: string, theme: string) => {
    localStorage.setItem("language", lang);
    (window as any).app.vault?.setConfig?.("theme", theme);
    (window as any).app.changeTheme?.(theme);
  }, scenario === "phone" ? "zh" : "en", scenario === "phone" ? "obsidian" : "moonstone");
  await touch!.emulate(scenario);
} : ready;

await walk(session, hand, "detail " + scenario, start, scenario === "phone" ? phone : scenario === "tablet" ? tablet : scenario === "judged" ? judged : scenario === "history" ? history : steps, isTouch ? /reading 'containerEl'\)\s+at app:\/\/obsidian\.md\/app\.js/ : undefined);
