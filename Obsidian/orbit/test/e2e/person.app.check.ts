// The way of one person through the whole package, in one empty vault and across a restart and a crash; what one module does alone is checked beside that module: node test/e2e/person.app.check.ts [folder for pictures]
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { addDays, localDay } from "../../src/shared/day.ts";
import { formatDay } from "../../src/ui/parts/date-field/calendar.ts";
import { collectText, validateDocxPackage } from "../modules/export/word/ooxml-validator.ts";
import { openOrbitApp } from "./app.ts";
import { Hand } from "./hand.ts";

const [shots] = process.argv.slice(2), ENTER = ["Enter", "Enter", 13] as const, ESCAPE = ["Escape", "Escape", 27] as const, MOD = process.platform === "darwin" ? 4 : 2;
const TYPED = [
  "# 秋季观鸟 Autumn birds", "", "含 **粗体强调**、*italics* 与公式 $e^{i\\pi}$。%%SECRET%%", "", "编号 2026-24 stands in the last line.",
];
const NOTE = TYPED.join("\n"), FIRST = "整理秋季观鸟记录并核对环志编号 with a title that is long enough to wrap", CHILD = "核对潮沟图注", AFTER = "Send out the winter report";
const TEXT = "**重点核对** of *forty* rings", COMMENT = "这条**评论** asks @harbour-master", COMMENT_SHOWN = "这条评论 asks @harbour-master", REPLY = "收到，*二次确认*", REPLY_SHOWN = "收到，二次确认";
const UNSENT = "未发送的回复 half a reply", MORE = " and more", CSS = "h1 { color: teal }", UNDO_TASK = "Done just before the export, with a title so long that its notice is as high as the buttons below";

const session = await openOrbitApp({ name: "person", deadlineMs: 280_000, guide: true });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && shots + "/", 20_000);
const call = (name: string, input: unknown): Promise<any> => hand.run(async (name: string, input: unknown) => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return (await orbit.me.call(orbit.named(name), input)).out; }, name, input);
const command = (id: string) => hand.run(id => { if (!(window as any).app.commands.executeCommandById(id)) throw new Error("no command " + id); }, id);
const until = async <T>(label: string, test: () => Promise<T | false | null | undefined | "">): Promise<T> => { for (const end = Date.now() + 20_000; Date.now() < end; await new Promise(done => setTimeout(done, 100))) { const found = await test(); if (found) return found; } throw new Error("never came: " + label); };

const OPEN = ".orbit-dialog, .modal-container .modal, [role=grid], .orbit-margin-card[data-open]:not([data-card='new'])";
const COMMENT_BOX = ".orbit-dialog, .orbit-margin-card[data-open]";
const COMMENT_ROW = ".orbit-dialog .orbit-list-line[data-kind='row'], .orbit-dialog .orbit-item-link, .orbit-margin .orbit-margin-brief, .orbit-margin .orbit-margin-mark";
const COMMENT_COMPOSER = ".orbit-dialog .orbit-composer .cm-content, .orbit-margin-card[data-open] .orbit-composer .cm-content";
const shows = (within: string, words: string) => [...document.querySelectorAll<HTMLElement>(within)].some(one => one.innerText.replace(/\s+/g, " ").includes(words));
/** The innermost thing in view with these words. */
const words = (within: string, words: string) => [...document.querySelectorAll<HTMLElement>(within + " *")].filter(one => one.getClientRects().length && one.innerText?.includes(words)).at(-1);
const button = (within: string, name: string) => [...document.querySelectorAll<HTMLElement>(within)].flatMap(one => [...one.querySelectorAll<HTMLElement>("button, [role=button], [role=radio], [role=tab], [role=menuitem], [role=option]")]).filter(one => one.getClientRects().length && (one.innerText.trim() === name || one.getAttribute("aria-label") === name)).at(-1);
const press = (name: string, within = ".orbit-dialog") => hand.reach(`the button “${name}”`, button, within, name);
const into = async (label: string, selector: string, at = 0) => {
  await hand.reach(label, (selector: string, at: number) => document.querySelectorAll(selector)[at], selector, at);
  await hand.until(label + " can be written in", (selector: string, at: number) => document.querySelectorAll(selector)[at]?.contains(document.activeElement), selector, at);
};
const leave = async () => {
  for (let turn = 0; turn < 8 && await hand.run(open => !!document.querySelector(open), OPEN); turn += 1) {
    await hand.run(() => {
      if (!document.querySelector(".orbit-dialog, .modal-container .modal, [role=grid]")) {
        const card = document.querySelector<HTMLElement>(".orbit-margin-card[data-open]:not([data-card='new'])");
        if (card && !card.contains(document.activeElement)) card.focus({ preventScroll: true });
      }
    });
    await hand.key(...ESCAPE);
    await new Promise(done => setTimeout(done, 200));
  }
  await hand.until("Escape closes every dialog", open => !document.querySelector(open), OPEN);
};
/** A picture, and what holds for everything a person who works alone sees. */
const look = async (name: string, selector: string) => {
  await hand.picture(name);
  const { said, out } = await hand.run(selector => {
    const one = [...document.querySelectorAll<HTMLElement>(selector)].at(-1)!, { left, right, top, bottom } = one.getBoundingClientRect();
    return { said: one.innerText, out: left < -1 || top < -1 || right > innerWidth + 1 || bottom > innerHeight + 1 };
  }, selector);
  assert.doesNotMatch(said, /\b(?:member|colleague|sign in|log in|login|assign to|undefined)\b|成员|同事|登录|指派给/i, name);
  assert.equal(out, false, name + " leaves the window");
};
const openNote = async (path: string) => {
  await hand.run(async path => { const { app } = window as any; await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(path)); }, path);
  await hand.until("the note is open", path => (window as any).app.workspace.activeEditor?.file?.path === path, path);
};
const openBoard = async () => { await command("orbit:board.open"); await hand.until("the board", () => document.querySelector("[data-type='orbit-board.main'] .orbit-page")); };
const rows = (count: number) => hand.until(count + " tasks in the list", count => document.querySelectorAll("[data-type='orbit-board.main'] .orbit-list-line[data-kind=row]").length === count, count);
const dueLabel = (day: string) => {
  const text = formatDay(day, "en");
  return "Due " + (/^(?:Today|Tomorrow|Yesterday)\b/.test(text) ? text[0]!.toLowerCase() + text.slice(1) : text);
};
const shownDue = (expected: string) => [...document.querySelectorAll<HTMLElement>(".orbit-dialog .orbit-editable-word")].some(one => {
  if (!one.getClientRects().length || one.hasAttribute("data-missing") || getComputedStyle(one).visibility === "hidden") return false;
  const [labelId, valueId] = (one.getAttribute("aria-labelledby") ?? "").split(/\s+/), value = valueId ? document.getElementById(valueId) : one, rect = value?.getClientRects()[0];
  return document.getElementById(labelId ?? "")?.textContent?.trim() === "Due date:" && !!value && !!rect && rect.width > 0 && rect.height > 0 && getComputedStyle(value).visibility !== "hidden" && value.innerText.trim() === expected;
});
const undoNotice = (title: string) => [...document.querySelectorAll<HTMLElement>(".orbit-toast-card")].some(card => {
  if (!card.getClientRects().length || card.hasAttribute("data-waits") || getComputedStyle(card).visibility === "hidden") return false;
  const text = (card.querySelector<HTMLElement>(".orbit-toast-text") ?? card).innerText.replace(/\s+/g, " ");
  return text.includes(title) && [...card.querySelectorAll<HTMLElement>("button, [role=button]")].some(one => one.getClientRects().length > 0 && getComputedStyle(one).visibility !== "hidden" && (one.innerText.trim() === "Undo" || one.getAttribute("aria-label") === "Undo"));
});


type Task = Record<string, unknown> & { key: string; title: string };
type Kept = { note: string | undefined; editor: string[]; tasks: Task[] };
let path = "", due = "";
const disk = async () => path ? (await session.readVaultFile(path)).text ?? undefined : undefined;
const holds = async (): Promise<Kept> => ({
  tasks: await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    await orbit.still();
    const { tasks } = (await orbit.me.call(orbit.named("task.list"), { in: "all" })).out;
    return Promise.all(tasks.map(async (task: any) => ({ ...task, description: (await orbit.me.call(orbit.named("task.get-description"), { task: task.key })).out?.text ?? "" })));
  }),
  editor: await hand.run(path => (window as any).app.workspace.getLeavesOfType("markdown").filter((one: any) => one.view.file?.path === path).map((one: any) => one.view.editor.getValue()), path),
  note: await disk(),
});
const lost = (was: Kept, is: Kept) => [
  ...is.note === was.note ? [] : [`the note on disk was changed, from ${JSON.stringify(was.note?.slice(-60))} to ${JSON.stringify(is.note?.slice(-60))} at its end`],
  ...is.editor.every(text => text === is.note) ? [] : ["the open note is not what stands on disk"],
  ...was.tasks.flatMap(task => {
    const now = is.tasks.find(({ key }) => key === task.key);
    if (!now) return [`the task “${task.title}” is gone`];
    return Object.keys({ ...task, ...now }).filter(field => JSON.stringify(task[field]) !== JSON.stringify(now[field])).map(field => `${field} of the task “${task.title}” was ${JSON.stringify(task[field])} and is ${JSON.stringify(now[field])}`);
  }),
  ...is.tasks.filter(({ key }) => !was.tasks.some(task => task.key === key)).map(({ title }) => `a task “${title}” that nobody made`),
];

let wrong: string[] = [];
const failed: string[] = [], passed = new Set<string>();
let kept: Kept = { note: undefined, editor: [], tasks: [] }, runs = false;
/** One step, judged before the next begins: by its own checks, by the console, and by the note and the tasks, which stay as they were unless it `writes`. It passes when it went to its end; what it needs and didn't get is not tried and not blamed on it. */
const step = async (name: string, { needs = [], writes = false }: { needs?: string[]; writes?: boolean }, work: () => Promise<void>) => {
  const without = needs.find(one => !passed.has(one));
  if (without) { failed.push(name); console.log(`– ${name}: not tried, it needs “${without}”`); return; }
  wrong = [];
  const began = Date.now(), check = async (work: () => Promise<unknown>) => { try { await work(); } catch (error) { wrong.push(String(error instanceof Error ? error.message : error).slice(0, 1200)); await hand.failure(name, error); } };
  await check(async () => { if (runs) await leave(); await work(); passed.add(name); });
  if (runs) await check(async () => {
    const is = await holds(), errors = session.host.consoleErrors.splice(0);
    if (!writes) wrong.push(...lost(kept, is));
    if (errors.length) wrong.push("the console holds errors: " + errors.slice(0, 3).join(" | ").slice(0, 600));
    kept = is;
  });
  if (wrong.length) failed.push(name);
  console.log(`${wrong.length ? "✖" : "✔"} ${name} (${Date.now() - began} ms)${wrong.map(one => "\n    " + one).join("")}`);
};
const start = async (first: boolean) => {
  await session.launch({ enableOrbit: first });
  runs = true;
  await hand.until("Orbit runs", () => (window as any).app?.plugins?.plugins?.orbit?.running && (window as any).app.commands.commands["orbit:export.run"]);
};
const stop = async (kill: boolean) => {
  runs = false;
  if (kill) process.kill(session.host.pid, "SIGKILL");
  const { gone, portClosed } = await session.quit();
  assert.ok(gone && portClosed, "Obsidian did not end");
  if (await disk() !== kept.note) wrong.push("the note on disk changed while Obsidian closed");
  const folder = join(session.vault, "Orbit-Ob", "log"), files = (await readdir(folder, { recursive: true })).filter(name => name.endsWith(".jsonl")).sort(), acts = new Map<string, Record<string, unknown>>();
  for (const name of files) for (const line of (await readFile(join(folder, name), "utf8")).split("\n")) {
    if (!line.startsWith("{")) continue;
    const parsed = JSON.parse(line) as Record<string, unknown>;
    if (typeof parsed["op"] !== "string" || typeof parsed["act"] !== "string") continue;
    const prior = acts.get(parsed["act"]);
    if (prior) assert.deepEqual(prior, parsed, `joined copy of ${parsed["act"]} differs`); else acts.set(parsed["act"], parsed);
  }
  const log = JSON.stringify([...acts.values()]);
  const missing = [...kept.tasks.flatMap(task => [task.title, task["description"], task["due"]]), ...passed.has("comments") ? [COMMENT, REPLY] : []].filter(one => one && !log.includes(JSON.stringify(one)));
  wrong.push(...missing.map(one => `${JSON.stringify(one)} was written but is not in Orbit-Ob/log`));
};
const thread = (bodies: readonly string[], draft: string | null = null) => hand.until(`${bodies.length} entries${draft === null ? "" : ` and the draft “${draft}”`}`, (bodies: readonly string[], draft: string | null) => {
  const box = document.querySelector(".orbit-dialog") ?? document.querySelector(".orbit-margin-card[data-open]");
  if (!box) return false;
  const entries = [...box.querySelectorAll<HTMLElement>("[data-entry]")];
  if (entries.length !== bodies.length || !bodies.every((want, i) => {
    const body = entries[i]!.querySelector<HTMLElement>(".orbit-thread-entry-body"), rect = body?.getClientRects()[0];
    return !!body && !!rect && rect.width > 0 && rect.height > 0 && getComputedStyle(body).visibility !== "hidden" && body.innerText.replace(/\s+/g, " ").trim() === want;
  })) return false;
  if (draft === null) return true;
  const field = box.querySelector(".orbit-composer .cm-content")?.cloneNode(true) as HTMLElement | undefined;
  field?.querySelectorAll(".cm-placeholder").forEach(one => one.remove());
  return !!field && field.textContent!.trim() === draft;
}, bodies, draft);
const comments = async (path: string) => {
  await openNote(path);
  await command("orbit:comment.open-new");
  await hand.until("the comments of the note", () => document.querySelector(".orbit-dialog .orbit-composer, .orbit-margin-card[data-open] .orbit-composer")?.contains(document.activeElement));
};
const openThread = async () => {
  await openNote(path);
  await until("the comments of the note", async () => hand.run((sel: string) => Boolean(document.querySelector(".orbit-dialog [data-entry], .orbit-margin-card[data-open] [data-entry]") || [...document.querySelectorAll<HTMLElement>(sel)].find(one => one.getClientRects().length)), COMMENT_ROW));
  if (!await hand.run(() => !!document.querySelector(".orbit-dialog [data-entry], .orbit-margin-card[data-open] [data-entry]")))
    await hand.reach("the thread in the list", (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].find(one => one.getClientRects().length), COMMENT_ROW);
  await hand.until("the thread opens", () => document.querySelector(".orbit-dialog [data-entry], .orbit-margin-card[data-open] [data-entry]"));
};
const unsent = (words: string) => until("the unsent reply is kept", async () => (await call("editor.list-drafts", { module: "comment" })).drafts.some((one: { preview: string }) => one.preview.includes(words)));
const setting = async () => {
  await hand.run(() => { (window as any).app.vault.setConfig("settingsPopoutWindow", false); });
  await command("orbit:config.open");
  await hand.until("the settings", shows, ".setting-item", "Writing and export");
  await hand.reach("the page on writing", words, ".vertical-tab-content", "Writing and export");
};
/** Presses until what should come has come, three times at most, as a person does; more than once is said. */
const again = async (what: string, press: () => Promise<unknown>, came: () => unknown) => {
  for (let turn = 1; turn <= 3; turn += 1) {
    await press();
    for (const end = Date.now() + 2000 * turn; Date.now() < end; await new Promise(done => setTimeout(done, 60))) if (await hand.run(came)) { if (turn > 1) console.log(`  a person had to press ${turn} times: ${what}`); return; }
  }
  throw new Error(what + " does not come");
};
const settingRow = (title: string) => [...document.querySelectorAll<HTMLElement>(".modal .setting-item, .modal .orbit-setting-row")].find(one => one.getClientRects().length && one.innerText.includes(title)) ?? null;
const pdfSwitch = () => {
  const row = [...document.querySelectorAll<HTMLElement>(".modal .setting-item, .modal .orbit-setting-row")].find(one => one.getClientRects().length && one.innerText.includes("Replace built-in PDF export"));
  return row?.querySelector<HTMLElement>("[role=switch], input[type=checkbox], .checkbox-container") ?? null;
};
const cssArea = () => {
  const row = [...document.querySelectorAll<HTMLElement>(".modal .setting-item, .modal .orbit-setting-row")].find(one => one.getClientRects().length && one.innerText.includes("Extra CSS for PDF export"));
  return row?.querySelector<HTMLTextAreaElement>("textarea") ?? document.querySelector<HTMLTextAreaElement>(".orbit-layer textarea");
};
const css = async () => {
  if (!await hand.run(() => Boolean(document.querySelector(".modal textarea")))) {
    const fold = () => [...document.querySelectorAll<HTMLElement>(".modal button")].find(one => one.getClientRects().length && one.innerText.includes("Advanced settings"));
    await hand.reach("advanced writing settings", fold);
    await hand.until("the CSS field", () => [...document.querySelectorAll<HTMLElement>(".modal .setting-item, .modal .orbit-setting-row")].some(one => one.getClientRects().length && one.innerText.includes("Extra CSS for PDF export") && one.querySelector("textarea")));
  }
};
/** Presses Export and waits for the whole file: the dialog closes when it is written. */
const exported = async (file: string, notice?: string) => {
  await hand.run(file => {
    (window as any).require("@electron/remote").require("vm").runInThisContext(`process.mainModule.require("electron").dialog.showSaveDialog = async () => ({ canceled: false, filePath: ${JSON.stringify(file)} }); 0`);
    document.querySelector<HTMLElement>(".orbit-dialog [role=switch][aria-checked=true]")?.click();
  }, file);
  const { waited: over, seen } = notice ? await hand.reachBeside(`the button “Export”`, button, [".orbit-dialog", "Export"], undoNotice, notice) : { waited: await press("Export", ".orbit-dialog"), seen: true };
  await hand.until("the export ends and its dialog closes", () => !document.querySelector(".orbit-dialog"));
  assert.ok(existsSync(file) && (await stat(file)).size > 0, "no file was written");
  if (over) wrong.push("Export could not be pressed at first: " + over);
  if (!seen) wrong.push("the notice with Undo was not shown when Export stood ready");
};
const complete = (text: string) => {
  for (const part of ["秋季观鸟 Autumn birds", "粗体强调", "2026-24"]) assert.ok(text.replace(/\s+/g, " ").includes(part), `“${part}” is missing in the file: ${text.slice(0, 300)}`);
  assert.ok(!text.includes("SECRET"), "the file shows a hidden comment");
};

try {
  await step("install", { writes: true }, async () => {
    await start(true);
    await hand.until("the quiet look notice", () => document.querySelector(".orbit-toast-card"));
    assert.equal(await hand.run(() => !!document.querySelector(".orbit-setting-sheet")), false, "install opened a first-start dialog");
    await look("1-first-notice", ".orbit-toast-card");
  });
  await step("write a note", { needs: ["install"], writes: true }, async () => {
    await command("file-explorer:new-file");
    path = await until("the new note", () => hand.run(() => (window as any).app.workspace.activeEditor?.file?.path as string | undefined));
    await into("the note", ".workspace-leaf.mod-active .cm-content");
    for (const [i, line] of TYPED.entries()) { if (i) await hand.key(...ENTER); if (line) await hand.type(line); }
    await until("every word of the note on disk", async () => await disk() === NOTE);
    await hand.picture("2-note");
  });
  await step("tasks", { needs: ["install"], writes: true }, async () => {
    await openBoard();
    await into("the field of the empty board", ".orbit-page-body input");
    await hand.type(FIRST);
    const defaultDue = addDays(localDay(Date.now()), 7);
    await hand.key(...ENTER);
    await until("the first task", async () => (await holds()).tasks.length === 1);
    await press("List", "[data-type='orbit-board.main']");
    await rows(1);
    await command("orbit:task.new");
    await hand.until("a new task", () => document.querySelector(".orbit-dialog")?.contains(document.activeElement));
    await hand.type("Left with Escape");
    await leave();
    const [first, ...others] = (await holds()).tasks;
    assert.equal(others.length, 0, "Escape made a task");
    const task = first!.key, field = async (name: string) => (await call("task.get", { task })).fields[name];
    await hand.reach("the name in the row", () => document.querySelector("[data-type='orbit-board.main'] .orbit-list-line[data-kind=row] .orbit-list-name"));
    await hand.until("the task as a dialog", () => document.querySelectorAll(".orbit-dialog .orbit-text").length > 1);
    await into("the description", ".orbit-dialog .orbit-text", 1);
    await hand.type(TEXT);
    await hand.key(...ESCAPE);
    await until("the description", async () => (await holds()).tasks[0]!["description"] === TEXT);
    assert.equal(await field("due"), defaultDue);
    const shown = dueLabel(defaultDue);
    await hand.until("the new task is due in seven days", shownDue, shown);
    await press(shown);
    await hand.reach("the 15th", () => [...document.querySelectorAll("[role=grid] [data-day$='-15']")].at(-1));
    due = await until("the due day", async () => { const day = await field("due"); return typeof day === "string" && /-15$/.test(day) ? day : ""; });
    await hand.until("the due day on screen", shownDue, dueLabel(due));
    await press("Start");
    await until("in progress", async () => await field("status") === "in-progress");
    await press("Undo", "body");
    await until("todo again", async () => await field("status") === "todo");
    await press("Start");
    await until("in progress once more", async () => await field("status") === "in-progress");
    await hand.until("the due day stays on screen", shownDue, dueLabel(due));
    await look("3-task", ".orbit-dialog");
    await leave();
    await call("task.create", { title: CHILD, parent: task });
    const { tasks } = await call("task.create", { title: AFTER });
    await call("task.update", { tasks, set: { prerequisites: { add: [task] } } });
    await rows(3);
    await hand.until("what waits says so", (title: string) => [...document.querySelectorAll<HTMLElement>("[data-type='orbit-board.main'] .orbit-list-line[data-kind=row]")].some(row => row.innerText.includes(title) && /Waits for|等/.test(row.innerText)), AFTER);
    await look("4-board", "[data-type='orbit-board.main'] .orbit-page");
  });
  await step("comments", { needs: ["write a note"] }, async () => {
    await comments(path);
    await hand.type(COMMENT);
    for (const _ of [1, 2]) await hand.key(...ENTER, MOD);
    await hand.until("the comment", () => document.querySelector(".orbit-dialog [data-entry], .orbit-margin-card[data-open] [data-entry]"));
    await holds();
    await thread([COMMENT_SHOWN], "");
    await into("the reply", COMMENT_COMPOSER);
    await hand.type(REPLY);
    await hand.key(...ENTER, MOD);
    await thread([COMMENT_SHOWN, REPLY_SHOWN], "");
    await look("5-thread", COMMENT_BOX);
    await press("Resolve", COMMENT_BOX);
    await hand.until("the thread is resolved", (box: string) => !document.querySelector(box) || [...document.querySelectorAll<HTMLElement>(box)].some(one => [...one.querySelectorAll<HTMLElement>("button, [role=button]")].some(b => b.getClientRects().length && b.innerText.trim() === "Reopen")), COMMENT_BOX);
    if (!await hand.run((box: string) => !!document.querySelector(box), COMMENT_BOX)) {
      await command("orbit:comment.open-list");
      const side = "[data-type='orbit-comment.side']";
      await hand.until("the comment sidebar", (sel: string) => document.querySelector(sel), side);
      await hand.reach("the resolved fold", (sel: string) => [...document.querySelectorAll<HTMLElement>(sel + " button, " + sel + " [role=button]")].find(one => one.getClientRects().length && /^Resolved\b/.test(one.innerText.trim())), side);
      await hand.reach("the resolved thread", (sel: string) => [...document.querySelectorAll<HTMLElement>(sel + " .orbit-list-line[data-kind='row'], " + sel + " .orbit-item-link")].find(one => one.getClientRects().length), side);
      await hand.until("the resolved thread opens", (sel: string) => document.querySelector(sel + " [data-entry]"), side);
      await hand.reach("the button “Reopen”", button, side, "Reopen");
      await hand.until("the thread is open again", button, side, "Resolve");
      await hand.run(() => { (window as any).app.workspace.detachLeavesOfType("orbit-comment.side"); });
    } else {
      await hand.reach("the button “Reopen”", button, COMMENT_BOX, "Reopen");
      await hand.until("the thread is open again", button, COMMENT_BOX, "Resolve");
    }
  });
  await step("an unsent reply", { needs: ["comments"] }, async () => {
    await openThread();
    await thread([COMMENT_SHOWN, REPLY_SHOWN], "");
    await into("the reply", COMMENT_COMPOSER);
    await hand.type(UNSENT);
    await unsent(UNSENT);
    await leave();
    await openThread();
    await thread([COMMENT_SHOWN, REPLY_SHOWN], UNSENT);
  });
  await step("settings", { needs: ["install"] }, async () => {
    await setting();
    await hand.reach("Replace built-in PDF export", pdfSwitch);
    await hand.until("built-in PDF switch is off", () => {
      const row = [...document.querySelectorAll<HTMLElement>(".modal .setting-item, .modal .orbit-setting-row")].find(one => one.getClientRects().length && one.innerText.includes("Replace built-in PDF export"));
      const sw = row?.querySelector<HTMLElement>("[role=switch], input[type=checkbox], .checkbox-container");
      return sw?.getAttribute("aria-checked") === "false" || (sw as HTMLInputElement | null)?.checked === false;
    });
    await css();
    await again("the field can be written in", () => hand.reach("the field", cssArea), () => document.activeElement?.matches("textarea"));
    await hand.type(CSS);
    await hand.until("the CSS is typed", (want: string) => {
      const row = [...document.querySelectorAll<HTMLElement>(".modal .setting-item, .modal .orbit-setting-row")].find(one => one.getClientRects().length && one.innerText.includes("Extra CSS for PDF export"));
      return row?.querySelector<HTMLTextAreaElement>("textarea")?.value === want;
    }, CSS);
    await hand.key(...ENTER, MOD);
    await hand.until("the CSS setting is saved", () => {
      const row = [...document.querySelectorAll<HTMLElement>(".modal .setting-item, .modal .orbit-setting-row")].find(one => one.getClientRects().length && one.innerText.includes("Extra CSS for PDF export"));
      return Boolean(row && /Back to/.test(row.innerText));
    });
    await look("6-settings", ".modal");
    await hand.run(() => { (window as any).app.setting.close(); });
  });
  await step("export to PDF", { needs: ["write a note"] }, async () => {
    await openNote(path);
    await command("orbit:export.open");
    await hand.until("the preview", () => document.querySelector(".orbit-dialog .orbit-export-page canvas"));
    await look("7-export", ".orbit-dialog");
    const file = join(session.root, "note.pdf");
    await exported(file);
    complete(await hand.run(async file => {
      const w = window as any, lib = w.pdfjsLib || (await import("/lib/pdfjs/pdf.min.mjs" as string), w.pdfjsLib);
      lib.GlobalWorkerOptions.workerSrc ||= "/lib/pdfjs/pdf.worker.min.mjs";
      const pdf = await lib.getDocument({ data: new Uint8Array(await w.require("fs").promises.readFile(file)) }).promise, pages: string[] = [];
      for (let i = 1; i <= pdf.numPages; i += 1) pages.push((await (await pdf.getPage(i)).getTextContent()).items.map((one: any) => one.str + (one.hasEOL ? "\n" : "")).join(""));
      return pages.join("\n");
    }, file));
  });
  await step("export to Word", { needs: ["write a note"] }, async () => {
    await openNote(path);
    await command("orbit:export.open");
    await hand.reach("Word", () => [...document.querySelectorAll(".orbit-dialog [role=radio]")].find(one => one.textContent!.trim() === "Word"));
    const file = join(session.root, "note.docx");
    await hand.until("what the file will hold", () => document.querySelector(".orbit-dialog .orbit-export-sheet"));
    await exported(file);
    const { errors, xml } = validateDocxPackage(new Uint8Array(await readFile(file)));
    assert.deepEqual(errors, []);
    complete(collectText(xml.get("word/document.xml")!));
  });
  await step("export while a notice offers Undo", { needs: ["write a note", "tasks"] }, async () => {
    const { tasks } = await call("task.create", { title: UNDO_TASK }), task = tasks[0] as string;
    await openNote(path);
    await call("detail.open", { item: task });
    await press("Done", ".orbit-dialog, [data-type='orbit-detail.side']");
    await until("the task is done", async () => (await call("task.get", { task })).fields.status === "done");
    kept = await holds();
    await leave();
    await hand.run(() => { (window as any).app.workspace.detachLeavesOfType("orbit-detail.side"); });
    await hand.until("the notice with Undo", undoNotice, UNDO_TASK);
    await command("orbit:export.open");
    await exported(join(session.root, "at-once.pdf"), UNDO_TASK);
  });

  await step("close and open again", { needs: ["install"] }, async () => {
    await stop(false);
    await start(false);
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 900, height: 600, deviceScaleFactor: 1, mobile: false });
    await hand.run(() => { (window as any).app.changeTheme("obsidian"); });
    await holds();
    assert.equal(await hand.run(() => !!document.querySelector(".orbit-setting-sheet")), false, "the first page came again");
  });
  await step("the note after the restart", { needs: ["write a note", "close and open again"] }, async () => {
    await openNote(path);
    await hand.until("the note on the screen", shows, ".workspace-leaf.mod-active .cm-content", "stands in the last line");
  });
  await step("the tasks after the restart", { needs: ["tasks", "close and open again"] }, async () => {
    await openBoard();
    await press("List", "[data-type='orbit-board.main']");
    for (const title of [FIRST, CHILD, AFTER]) await hand.until("the task in the list", shows, "[data-type='orbit-board.main'] .orbit-list-line[data-kind=row]", title);
    await look("8-board-again", "[data-type='orbit-board.main'] .orbit-page");
    await hand.reach("the name in the row", () => [...document.querySelectorAll<HTMLElement>("[data-type='orbit-board.main'] .orbit-list-line[data-kind=row] .orbit-list-name")].find(one => one.getClientRects().length && one.innerText.includes("整理秋季观鸟记录")));
    await hand.until("its description", shows, ".orbit-dialog", "forty");
    await hand.until("the due day after restart", shownDue, dueLabel(due));
    await look("9-task-again", ".orbit-dialog");
    await leave();
    await press("Columns", "[data-type='orbit-board.main']");
    await hand.until("the subtask in its column", shows, ".orbit-columns", CHILD);
  });
  await step("the comments after the restart", { needs: ["comments", "close and open again"] }, async () => {
    await openThread();
    await thread([COMMENT_SHOWN, REPLY_SHOWN]);
    await look("10-thread-again", COMMENT_BOX);
  });
  await step("the unsent reply after the restart", { needs: ["an unsent reply", "close and open again"] }, async () => {
    await openThread();
    await thread([COMMENT_SHOWN, REPLY_SHOWN], UNSENT);
  });
  await step("the settings after the restart", { needs: ["settings", "close and open again"] }, async () => {
    await setting();
    await hand.until("the PDF choice stayed off", () => {
      const row = [...document.querySelectorAll<HTMLElement>(".modal .setting-item, .modal .orbit-setting-row")].find(one => one.getClientRects().length && one.innerText.includes("Replace built-in PDF export"));
      const sw = row?.querySelector<HTMLElement>("[role=switch], input[type=checkbox], .checkbox-container");
      return sw?.getAttribute("aria-checked") === "false" || (sw as HTMLInputElement | null)?.checked === false;
    });
    await css();
    assert.equal(await hand.run(() => {
      const row = [...document.querySelectorAll<HTMLElement>(".modal .setting-item, .modal .orbit-setting-row")].find(one => one.getClientRects().length && one.innerText.includes("Extra CSS for PDF export"));
      return row?.querySelector<HTMLTextAreaElement>("textarea")?.value ?? "";
    }), CSS);
    await hand.run(() => { (window as any).app.setting.close(); });
  });
  await step("a crash in the middle of a reply", { needs: ["the unsent reply after the restart"] }, async () => {
    await openThread();
    await into("the reply", COMMENT_COMPOSER);
    await hand.key("End", "End", 35);
    await hand.type(MORE);
    await unsent(UNSENT + MORE);
    await holds();
    await stop(true);
    await start(false);
    await openThread();
    await thread([COMMENT_SHOWN, REPLY_SHOWN], UNSENT + MORE);
  });
} finally {
  const { allPidsGone, allPortsClosed, dirGone } = await session.close();
  if (!allPidsGone || !allPortsClosed || !dirGone) { failed.push("close"); console.log("✖ close: Obsidian, its port or its folder is left"); }
}
console.log(failed.length ? `The package does not hold: ${failed.join(", ")}` : "The package holds.");
process.exit(failed.length ? 1 : 0);
