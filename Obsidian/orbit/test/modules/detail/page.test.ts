import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test, type TestContext } from "node:test";
import type { TaskKey } from "../../../src/contracts/task.ts";
import { addDays, localDay } from "../../../src/shared/day.ts";
import { openChrome } from "../../ui/kit/chrome.ts";
import type { Screen } from "../../ui/kit/screen.ts";
import { serve } from "../../ui/kit/serve.ts";
import type { Bench } from "./page/page.ts";

let files: Awaited<ReturnType<typeof serve>>, chrome: Awaited<ReturnType<typeof openChrome>>;
before(async () => { [files, chrome] = await Promise.all([serve(), openChrome()]); });
after(() => { chrome?.close(); files?.close(); });
declare const detail: Bench;

const shown = () => [...document.querySelectorAll<HTMLElement>(".orbit-dialog .standin-text, .orbit-dialog .standin-field")].filter(one => !one.hidden).map(one => one instanceof HTMLTextAreaElement ? one.value : one.textContent);
const none = () => document.querySelectorAll(".orbit-dialog").length === 0;

async function use(t: TestContext, work: (one: { screen: Screen; make(input: object): Promise<TaskKey[]>; open(item: TaskKey, among?: TaskKey[]): Promise<void>; press(words: string, which?: number): Promise<void>; until<A extends unknown[]>(test: (...all: A) => boolean, ...all: A): Promise<void> }) => Promise<void>, { width = 1280, height = 900, touch = false, query = "", language = "en" } = {}) {
  const screen = await chrome.page(`${files.url}/test/modules/detail/page/index.html?lang=${language}${query}`);
  t.after(() => screen.close());
  await screen.size(width, height, touch);
  const until = async <A extends unknown[]>(test: (...all: A) => boolean, ...all: A) => {
    for (let turn = 0; turn < 150; turn += 1) { if (await screen.run(test, ...all).catch(() => false)) return; await new Promise(done => setTimeout(done, 40)); }
    throw new Error(`never: ${test} ${JSON.stringify(all)}\n${await screen.run(() => document.body.innerText.slice(0, 900) + "\n" + JSON.stringify('detail' in window ? detail.errors : []))}\n${chrome.logs.join("\n")}`);
  };
  await until(() => "detail" in window);
  const spot = (words: string, which: number) => {
    const all = [...document.querySelectorAll<HTMLElement>("button, [role=button], [role=menuitem], [role=option]")].filter(one => one.getClientRects().length && getComputedStyle(one).visibility === "visible");
    const heard = (one: HTMLElement) => { const copy = one.cloneNode(true) as HTMLElement; for (const mute of copy.querySelectorAll('[aria-hidden="true"]')) mute.remove(); return copy.textContent!.trim(); };
    const found = all.filter(one => [one.innerText.trim(), one.getAttribute("aria-label"), one.textContent!.trim(), heard(one)].some(name => name === words)).at(which);
    if (!found) return null;
    found.scrollIntoView({ block: "nearest" });
    const { left, top, width, height } = found.getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2 };
  };
  await work({
    screen, until, make: input => screen.run((input: object) => detail.make(input), input),
    async open(item, among) { await screen.run(async (item: TaskKey, among: TaskKey[] | null) => { await detail.open(item, among ?? undefined); }, item, among ?? null); await until(() => { const dialog = document.querySelector(".orbit-dialog"); return dialog !== null && getComputedStyle(dialog).visibility === "visible"; }); await screen.rest(0); },
    async press(words, which = -1) { await until((words: string, which: number, spot: string) => (0, eval)(`(${spot})`)(words, which) !== null, words, which, String(spot)); await screen.click((await screen.run(spot, words, which))!); await screen.rest(0); },
  });
  deepStrictEqual(await screen.run(() => detail.errors), []);
}

async function outsideSlip(screen: Screen) {
  const spot = await screen.run(() => {
    const { left, top, bottom } = document.querySelector(".orbit-dialog")!.getBoundingClientRect();
    const x = left + 10;
    const y = bottom - 10;
    return { x, y: document.elementFromPoint(x, y)?.closest(".orbit-popover, [data-kind='popover']") ? top + 10 : y };
  });
  await screen.click(spot);
}

describe("the page in a real window", { concurrency: 3 }, () => {
  for (const [language, title, next, action, cancel] of [
    ["en", "Check the proofs", "Send the proofs to print", "Stop waiting", "Cancel"],
    ["zh", "核对校样", "将校样交付印刷", "不再等待", "取消"],
  ] as const) test(`stop waiting for a lost change requires confirmation on the affected item (${language})`, { tags: ["store.stop-waiting"] }, t => use(t, async ({ screen, make, open, press, until }) => {
    const [key] = await make({ title });
    await screen.run(async (item: TaskKey, title: string) => {
      const { me, orbit, tasks } = detail, missing = "lostdev00001.2", last = me.get(tasks, item)!.$.last.act;
      await orbit.store.commit({ by: me.by, via: "window", op: "task.update", do: [
        { in: tasks.id, id: item, seen: [last, missing], over: { title: [last, missing] }, set: { title } },
      ] });
    }, key!, next);
    await open(key!);
    const waiting = () => screen.run((item: TaskKey) => detail.me.get(detail.tasks, item)?.$.open.find(one => one.is === "incomplete")?.waiting, key!);
    const offered = (action: string) => [...document.querySelectorAll("button")].some(one => one.textContent!.trim() === action);
    strictEqual(await waiting(), 1);
    ok(await screen.run(offered, action), "the missing change has an action on the item");
    const out = process.env["ORBIT_GATE_OUT"];
    if (out) writeFileSync(join(out, `waiting-${language}.png`), await screen.picture());
    await press(action);
    await until(() => Boolean(document.querySelector("[role=alertdialog]")));
    const question = await screen.run(() => document.querySelector("[role=alertdialog]")!.textContent!);
    ok(question.includes(language === "en" ? "device" : "设备"));
    ok(question.includes(language === "en" ? "incomplete" : "不完整"));
    if (out) writeFileSync(join(out, `confirm-waiting-${language}.png`), await screen.picture());
    await press(cancel);
    await until(() => !document.querySelector("[role=alertdialog]"));
    strictEqual(await waiting(), 1);
    strictEqual(await screen.run((item: TaskKey) => detail.get(item)?.title, key!), title);
    if (language === "en") {
      await press(action);
      await until(() => Boolean(document.querySelector("[role=alertdialog]")));
      await screen.run((item: TaskKey) => detail.change(item, { estimate: 50 }), key!);
      await until(() => Boolean(document.querySelector('[role=alertdialog] button[aria-disabled="true"]')));
      await press(cancel);
      await until(() => !document.querySelector("[role=alertdialog]"));
      strictEqual(await waiting(), 1);
    }
    await press(action);
    await until(() => Boolean(document.querySelector("[role=alertdialog]")));
    await press(action);
    await until((item: TaskKey, title: string) => !document.querySelector("[role=alertdialog]") && detail.get(item)?.title === title, key!, next);
    strictEqual(await waiting(), 0);
    strictEqual(await screen.run(offered, action), false);
  }, { width: 1000, height: 740, language }));

  test("history waits for the disclosure, follows Read all and restores only the value that was chosen", t => use(t, async ({ screen, make, open, press, until }) => {
    const [key] = await make({ title: "Early edition" });
    await screen.run(async (key: TaskKey) => {
      await detail.change(key, { title: "Revised edition" });
      await detail.submit(key, "All pages have captions. ".repeat(14) + "Last page: 83");
    }, key!);
    await open(key!);
    await until(() => document.body.innerText.includes("All pages have captions."));
    ok(!await screen.run(() => document.body.innerText.includes("Last page: 83")));
    strictEqual(await screen.run(() => [...document.querySelectorAll("button")].find(button => button.innerText === "History")?.getAttribute("aria-expanded")), "false");
    await press("Read all");
    await until(() => document.body.innerText.includes("Last page: 83"));
    await press("All changes");
    await until(() => document.body.innerText.includes("Early edition"));
    await press("Take this value", 0);
    await until((key: TaskKey) => detail.get(key)?.title === "Early edition", key!);
    strictEqual(await screen.run((key: TaskKey) => detail.get(key)?.status, key!), "in-review");
  }));

  test("on a touch screen history loads the next page when it comes into sight and keeps the action readable in Chinese", t => use(t, async ({ screen, make, open, press, until }) => {
    const [key] = await make({ title: "第一稿" });
    await screen.run(async (key: TaskKey) => {
      for (let n = 0; n < 23; n++) await detail.change(key, { title: "第" + (n + 2) + "稿" });
    }, key!);
    await open(key!);
    await press("历史");
    await until(() => document.body.innerText.includes("第23稿"));
    await screen.run(() => [...document.querySelectorAll("button")].find(button => button.innerText === "更早的修改")?.scrollIntoView());
    await until(() => document.body.innerText.includes("第一稿"));
    const targets = await screen.run(() => [...document.querySelectorAll("button")].filter(button => button.innerText === "采用这个值").map(button => button.getBoundingClientRect()).map(({ width, height, right }) => Math.min(width, height) >= 44 && right <= innerWidth + 1));
    ok(targets.length > 0 && targets.every(Boolean));
  }, { width: 360, height: 740, touch: true, language: "zh" }));

  test("the next task takes the place of everything the one before had, and words in a title go to the task they were written for", t => use(t, async ({ screen, make, open, press, until }) => {
    const [a] = await make({ title: "First", description: "Of the first" }), [b] = await make({ title: "Second", description: "Of the second" });
    await open(a!, [a!, b!]);
    await screen.click(await screen.at(".orbit-dialog-title .standin-text"));
    await screen.type(" twice");
    await press("More"); await press("Next");
    await until((shown: string) => JSON.stringify((0, eval)(`(${shown})`)()) === '["Second","Of the second"]', String(shown));
    await screen.click(await screen.at(".orbit-dialog-title .standin-text"));
    await screen.type("!");
    await screen.key("Enter");
    await until((a: TaskKey, b: TaskKey) => detail.get(a)?.title === "First twice" && detail.get(b)?.title === "Second!", a!, b!);
  }));

  test("every task opens as wide as the dialog for a new one; moving it sizes nothing, and a width that a person has set stays", t => use(t, async ({ screen, make, open, until }) => {
    const [alone] = await make({ title: "Alone" }), [waits] = await make({ title: "Waits", prerequisites: [alone] }), wide = () => screen.run(() => Math.round(document.querySelector(".orbit-dialog")!.getBoundingClientRect().width));
    const shown = async (item: TaskKey) => { await open(item); await until(() => getComputedStyle(document.querySelector(".orbit-dialog")!).visibility === "visible"); await screen.rest(250); const now = await wide(); return now; };
    const close = async () => { for (let turn = 0; turn < 2 && await screen.run(() => document.querySelector(".orbit-dialog") !== null); turn += 1) { await screen.key("Escape"); await screen.rest(60); } await until(() => !document.querySelector(".orbit-dialog")); };
    const byKeys = async (...keys: string[]) => { await screen.run(() => { document.querySelector<HTMLElement>(".orbit-dialog-move button")!.focus(); }); for (const key of keys) await screen.key(key); await screen.rest(60); };
    const [last] = await make({ title: "Alone as well" });
    strictEqual(await shown(last!), 640);
    await byKeys("ArrowRight", "ArrowDown");
    await close();
    strictEqual(await shown(waits!), 640);
    await byKeys("Shift+ArrowLeft");
    const his = await wide();
    ok(his < 640 && his > 560);
    await close();
    strictEqual(await shown(last!), his);
  }));

  test("a press beside it and Escape close it, and fifty times over nothing is left", t => use(t, async ({ screen, make, open, until }) => {
    const [a] = await make({ title: "First", description: "Words", subtasks: [{ title: "Part" }] });
    await open(a!);
    await screen.click({ x: 5, y: 890 });
    await until(none);
    const count = async () => ({ ...await screen.held(), shown: await screen.run(() => document.querySelectorAll("*").length), timers: await screen.run(() => detail.waiting.size) });
    await screen.rest(400);
    const first = await count();
    await screen.run(async (item: TaskKey) => {
      for (let turn = 0; turn < 50; turn += 1) {
        await detail.open(item);
        [...document.querySelectorAll<HTMLElement>(".orbit-dialog-controls button")].at(-1)!.click();
        await new Promise(done => setTimeout(done));
      }
    }, a!);
    await until(none);
    await screen.rest(400);
    const last = await count();
    t.diagnostic(`After collection, before and after 50 more closes: ${JSON.stringify({ first, last })}`);
    deepStrictEqual(last, first);
  }));

  test("Done and Delete take what is below along at once; one line says so, names nothing hidden, and Undo brings it back", t => use(t, async ({ screen, make, open, press, until }) => {
    const all = await make({ title: "Report on tides", status: "in-progress", subtasks: [{ title: "Secret line" }, { title: "Open line" }] }), [report, secret] = all;
    const are = (status: string) => until((all: TaskKey[], status: string) => all.every(key => detail.get(key)?.status === status), all.slice(1), status), said = () => screen.run(() => document.querySelector(".orbit-toast")!.textContent!);
    await open(report!);
    await press("Done");
    await are("done");
    ok((await said()).includes("with 2 subtasks"), await said());
    await press("Undo");
    await are("todo");
    await screen.run((key: TaskKey) => detail.hide(key), secret!);
    await press("More");
    await press("Delete");
    await until((key: TaskKey) => detail.get(key) === undefined, report!);
    strictEqual(await screen.run(() => document.querySelector("[role=alertdialog]")), null);
    const line = await said();
    ok(line.includes("Moved to the trash") && !line.includes("Secret line"), line);
  }, { query: "&rights" }));

  test("a new task is written, put into a new project by its name and created with the keyboard; a subtask is typed and stands there", t => use(t, async ({ screen, make, open, press, until }) => {
    await screen.run(async () => { await detail.openNew(); });
    await until(() => document.activeElement?.closest(".orbit-dialog-title") !== null);
    await screen.type("Order the labels");
    await press("Add");
    await press("Project");
    await until(() => document.activeElement?.matches("input[role=combobox]") === true);
    await screen.type("Guide");
    await screen.key("Enter");
    await until(() => document.querySelector(".orbit-dialog")!.textContent!.includes("Guide"));
    await screen.key("Control+Enter");
    await until(none);
    const [key] = await screen.run(() => detail.all());
    strictEqual(await screen.run((key: TaskKey) => detail.get(key)!.title, key!), "Order the labels");
    await open(key!);
    ok(await screen.run(() => document.querySelector('.orbit-dialog-text .orbit-property-list[data-along="row"]')!.textContent!.includes("Guide")));
    const project = await screen.run((key: TaskKey) => detail.me.get(detail.tasks, key)!.project, key!), high = () => document.querySelector(".orbit-dialog")!.getBoundingClientRect().height, before = await screen.run(high);
    for (let n = 1; n < 9; n += 1) await make({ title: `Plate ${n}`, project });
    await screen.run(() => { document.querySelector<HTMLElement>('.orbit-dialog-text .orbit-property-list[data-along="row"] [role=link]')!.focus(); });
    await screen.key("Enter");
    await until(() => document.querySelector<HTMLElement>(".orbit-dialog-title")!.innerText.trim() === "Guide");
    await until(() => { const rows = [...document.querySelectorAll(".orbit-dialog-body:not([inert]) [role=row][data-id]")]; return rows.length === 7 && rows.at(-1)!.getBoundingClientRect().bottom < document.querySelector(".orbit-dialog")!.getBoundingClientRect().bottom; });
    ok(await screen.run(high) > before, "a window that was as high as a short task grows for its project");
    ok(await screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-dialog-body:not([inert]) [role=row][data-id]")].every(row => /(?<!due )\b\d{1,2} [A-Z][a-z]{2}$/.test(row.innerText.trim()))), "a row writes its day as the board does");
    await press("New task");
    await until(() => document.activeElement?.closest(".standin-field, .standin-text, textarea") !== null);
    await screen.type("Print the map");
    await press("Create");
    await until(() => document.querySelector<HTMLElement>(".orbit-dialog")!.innerText.includes("0 of 10 tasks done"));
    await screen.key("Escape");
    await until(() => document.activeElement?.matches(".orbit-dialog button[data-tone='main']") === true);
    await screen.key("Alt+ArrowLeft");
    await until(() => document.querySelector<HTMLElement>(".orbit-dialog-title")!.innerText.trim() === "Order the labels");
    await press("Subtasks");
    await press("Add a subtask");
    await until(() => document.activeElement?.matches("input, textarea") === true);
    await screen.type("Ask the printer");
    await screen.key("Enter");
    await until(() => [...document.querySelectorAll('.orbit-dialog [role="row"]')].some(row => row.textContent!.includes("Ask the printer")));
  }));

  test("with the keys alone: a row that has the focus is moved, all actions open, and the next task comes; opened at a part, that part is in sight", t => use(t, async ({ screen, make, open, until }) => {
    const [book] = await make({ title: "Book", description: "A line.\n\n".repeat(120), subtasks: [{ title: "One" }, { title: "Two" }, { title: "Three" }] }), [other] = await make({ title: "Other" });
    await screen.run(async (item: TaskKey, other: TaskKey) => { await detail.open(item, [item, other], "subtasks"); }, book!, other!);
    const rows = () => [...document.querySelectorAll<HTMLElement>('.orbit-dialog [role="row"][data-id]')], order = (wanted: string) => [...document.querySelectorAll<HTMLElement>('.orbit-dialog [role="row"][data-id]')].map(row => /One|Two|Three/.exec(row.textContent!)![0]).join() === wanted;
    await until(() => { const row = document.querySelector('.orbit-dialog [role="row"][data-id]')?.getBoundingClientRect(); return row !== undefined && row.top > 0 && row.bottom < innerHeight; });
    await screen.run((rows: string) => { ((0, eval)(`(${rows})`)() as HTMLElement[])[0]!.focus(); }, String(rows));
    await screen.key("Alt+ArrowDown");
    await until(order, "Two,One,Three");
    await until(() => document.activeElement?.textContent?.includes("One") === true);
    await screen.key("Alt+ArrowDown");
    await until(order, "Two,Three,One");
    await screen.key("Control+k");
    await until(() => [...document.querySelectorAll('[role="menuitem"]')].some(one => one.textContent!.includes("Cancel task")));
    await screen.key("Escape");
    await screen.run(() => { document.querySelector<HTMLElement>(".orbit-dialog-title")!.focus(); });
    await screen.key("Alt+ArrowDown");
    await until(() => document.querySelector(".orbit-dialog-title")!.textContent!.includes("Other"));
  }));

  test("who accepts is chosen with a press and with the keys, and the press of the person comes through the picker", t => use(t, async ({ screen, make, open, press, until }) => {
    const [key] = await make({ title: "Report", assignees: [{ to: "person", person: "bob" }] }), chosen = (key: TaskKey, who: string) => detail.get(key)?.acceptor === who;
    await open(key!);
    await press("Acceptor: Me");
    await press("Bob Chen");
    await until(chosen, key!, "bob");
    await press("Acceptor: Bob Chen");
    await until(() => document.activeElement?.matches("input[role=combobox]") === true);
    await screen.type("Me");
    await screen.key("Enter");
    await until(chosen, key!, "ada");
  }, { query: "&team" }));

  test("a calendar that stays open while the day changes elsewhere writes nothing by itself: it is said, and one press sets it all the same", t => use(t, async ({ screen, make, open, press, until }) => {
    const [key] = await make({ title: "Send", due: "2027-01-06" });
    await open(key!);
    await press("Due Wed 6 Jan");
    await until(() => document.querySelector('[data-day="2027-01-20"]') !== null);
    await screen.run((key: TaskKey) => detail.change(key, { due: "2027-01-07" }), key!);
    await screen.click(await screen.at('[data-day="2027-01-20"]'));
    await until(() => document.querySelector(".orbit-dialog")!.textContent!.includes("It was just changed elsewhere"));
    strictEqual(await screen.run((key: TaskKey) => detail.get(key)!.due, key!), "2027-01-07");
    await press("Change it to Wed 20 Jan");
    await until((key: TaskKey) => detail.get(key)!.due === "2027-01-20" && !document.querySelector(".orbit-dialog")!.textContent!.includes("changed elsewhere"), key!);
  }));

  test("back at a task that lies below, the window shows it and the keys act on it", t => use(t, async ({ screen, make, open, until }) => {
    const [parent] = await make({ title: "Parent" }), [child] = await make({ title: "Child" }), titled = (words: string) => document.querySelector(".orbit-dialog-title")!.textContent!.includes(words), aim = () => screen.run(() => { document.querySelector<HTMLElement>(".orbit-dialog-title")!.focus(); });
    await open(child!, [parent!, child!]);
    await open(parent!);
    await until(titled, "Parent");
    for (const [key, words] of [["Alt+ArrowUp", "Parent"], ["Alt+ArrowDown", "Child"]] as const) { await aim(); await screen.key(key); await until(titled, words); }
    await aim();
    await screen.key("Control+Enter");
    await until((child: TaskKey, parent: TaskKey) => detail.get(child)?.status === "in-progress" && detail.get(parent)?.status === "todo", child!, parent!);
  }));

  test("while one is asked what is missing, the key for the next step accepts nothing", t => use(t, async ({ screen, make, open, press, until }) => {
    const [key] = await make({ title: "Report" });
    await screen.run((key: TaskKey) => detail.submit(key), key!);
    await open(key!);
    await press("Send back", 0);
    await until(() => document.querySelector(".standin-bar") !== null);
    await screen.key("Escape");
    await until(() => document.querySelector(".standin-bar") === null && document.querySelector(".orbit-dialog") !== null);
    await press("Send back", 0);
    await until(() => document.querySelector(".standin-bar") !== null);
    await screen.run(() => { [...document.querySelectorAll<HTMLElement>(".orbit-dialog-controls button")].at(-1)!.focus(); });
    await screen.key("Control+Enter");
    await screen.rest(200);
    strictEqual(await screen.run((key: TaskKey) => detail.get(key)!.status, key!), "in-review");
    await screen.click(await screen.at(".orbit-dialog .standin-field"));
    await screen.type("The figures");
    await press("Send back", -1);
    await until((key: TaskKey) => detail.get(key)!.status === "in-progress", key!);
    await screen.run((key: TaskKey) => detail.submit(key), key!);
    await until(() => document.querySelector(".orbit-dialog")!.textContent!.includes("Waiting for you to accept."));
    await press("Accept", 0);
    await until((key: TaskKey) => detail.get(key)!.status === "done", key!);
  }));

  test("over words that this device can't keep the dialog asks before it closes, stays when one says no, and tells nothing afterwards", t => use(t, async ({ screen, make, open, press, until }) => {
    const [a] = await make({ title: "First" }), [b] = await make({ title: "Second" }), asked = () => document.querySelector('[role="alertdialog"]') !== null, stands = () => document.querySelector('[role="alertdialog"]') === null && document.querySelector(".orbit-dialog .standin-field") !== null;
    await open(a!, [a!, b!]);
    await screen.run(() => {
      detail.room.full = true;
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => { document.body.dataset.copied = text; } } });
    });
    await screen.click(await screen.at(".orbit-dialog-title .standin-text"));
    await screen.type(" half");
    for (const leave of [() => screen.click({ x: 5, y: 890 }), async () => { await press("More"); await press("Next"); }, () => press("Close")]) {
      await leave();
      await until(asked);
      await press("Cancel");
      await until(stands);
    }
    await press("Close");
    await until(asked);
    await press("Copy text");
    await until(() => document.body.dataset.copied?.includes("half") === true);
    await until(asked);
    await press("Close anyway");
    await until(none);
    strictEqual(await screen.run(() => document.querySelector(".orbit-toast")?.textContent?.includes("Copied unsaved text")), true);
  }));

  test("on a phone nothing is cut off at the side, and what one can do is told in words", t => use(t, async ({ screen, make, open }) => {
    const [wait] = await make({ title: "沈以宁交回鸻鹬类的图注", due: "2026-12-01" }), long = "定稿第三章：鸻鹬类二十八个物种页，".repeat(8);
    const [key] = await make({ title: long, status: "in-progress", due: "2027-01-06", prerequisites: [wait], tags: ["Averylongtagwithoutanyspaceinitwhatsoever"], description: "x".repeat(400), subtasks: [{ title: long }] });
    await open(key!);
    deepStrictEqual(await screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-dialog *")].filter(one => { const { right, width } = one.getBoundingClientRect(); return width > 0 && right > innerWidth + 1; }).map(one => one.className)), []);
    const layout = await screen.run(() => {
      const rows = [...document.querySelectorAll<HTMLElement>(".orbit-dialog .orbit-action-row button")].map(one => { const { width, height } = one.getBoundingClientRect(); return { words: one.innerText.trim(), big: Math.min(width, height) >= 44 }; });
      const tabLine = document.querySelector(".orbit-dialog .orbit-disclosure-line")!;
      const tabButtons = [...tabLine.querySelectorAll<HTMLElement>(":scope > button")];
      const lastTabRight = tabButtons.length ? tabButtons.at(-1)!.getBoundingClientRect().right : 0;
      const endButtons = [...tabLine.querySelectorAll<HTMLElement>(".orbit-disclosure-end button")].filter(b => b.getClientRects().length);
      const addAtEnd = endButtons.find(b => ((b.textContent ?? "") + (b.getAttribute("aria-label") ?? "") + (b.innerText ?? "")).includes("Add a subtask"));
      const factTops = new Set([...document.querySelectorAll<HTMLElement>(".orbit-dialog .orbit-property-list[data-along='row'] .orbit-property-list-line")].map(el => Math.round(el.getBoundingClientRect().top))).size;
      const inlineSubtaskAdd = [...document.querySelectorAll<HTMLElement>(".orbit-dialog .orbit-disclosure-body .orbit-action-row")].some(r => ((r.textContent ?? "") + (r.innerText ?? "")).includes("Add a subtask"));
      return { rows, lastTabRight, addLeft: addAtEnd?.getBoundingClientRect().left ?? 0, addRight: addAtEnd?.getBoundingClientRect().right ?? 0, factTops, inlineSubtaskAdd };
    });
    deepStrictEqual(layout.rows, ["Done", "More"].map(words => ({ words, big: true })), "no 添加子任务 ActionRow line stands apart from the tabs");
    ok(layout.addLeft >= layout.lastTabRight - 1 && layout.addRight > 0, "the + for a subtask stands at the end of the line of tabs: " + JSON.stringify(layout));
    ok(layout.factTops <= 2, "the facts keep to two lines at most, got " + layout.factTops);
    strictEqual(layout.inlineSubtaskAdd, false, "no inline subtask add row in the open tab body");
  }, { width: 360, height: 740, touch: true }));

  test("a long text and two hundred subtasks open quickly, and a change of one fact leaves the text, the title and the rows as they stand", t => use(t, async ({ screen, make, open, until }) => {
    const [key] = await make({ title: "Large", due: "2027-01-06", description: "字".repeat(200_000), subtasks: Array.from({ length: 50 }, (_, n) => ({ title: `Part ${n}` })) });
    for (let more = 0; more < 3; more += 1) await screen.run((key: TaskKey, more: number) => Promise.all(Array.from({ length: 50 }, (_, n) => detail.make({ title: `More ${more}-${n}`, parent: key }))).then(() => null), key!, more);
    const began = await screen.run(() => performance.now());
    await open(key!);
    const opened = await screen.run((began: number) => performance.now() - began, began);
    const elements = await screen.run(() => document.querySelectorAll(".orbit-dialog *").length);
    const touched = await screen.run(async (key: TaskKey) => {
      const kept = [".orbit-dialog-title .standin-text", ".orbit-dialog-body .standin-text", '.orbit-dialog [role="row"]'].map(one => document.querySelector(one)!), nodes = new Set<Node>(), watcher = new MutationObserver(all => { for (const one of all) nodes.add(one.target); });
      watcher.observe(document.querySelector(".orbit-dialog")!, { subtree: true, childList: true, characterData: true, attributes: true });
      const began = performance.now();
      await detail.change(key, { due: "2027-02-07" });
      while (!document.querySelector(".orbit-dialog")!.textContent!.includes("Sun 7 Feb")) {
        if (performance.now() - began > 6_000) throw new Error("The changed due date did not appear in the dialog");
        await new Promise(done => requestAnimationFrame(done));
      }
      const took = performance.now() - began;
      watcher.disconnect();
      return { same: kept.every(one => one.isConnected), nodes: nodes.size, took };
    }, key!);
    t.diagnostic(`opened in ${Math.round(opened)} ms with ${elements} elements; one fact: ${touched.nodes} nodes in ${Math.round(touched.took)} ms`);
    ok(touched.same);
    ok(touched.nodes <= 20, `${touched.nodes} nodes were touched`);
    ok(elements <= 1500, `${elements} elements`);
    await until(() => true);
  }));

  test("work-17 & work-18: a rejected estimate stays editable with its allowed range, Escape restores the old value, and estimates name working days", t => use(t, async ({ screen, make, open, press, until }) => {
    const [key] = await make({ title: "Sized", estimate: 90 }), [oneDay] = await make({ title: "Quick", estimate: 1 });
    await open(oneDay!);
    await until(() => document.querySelector(".orbit-dialog")!.textContent!.includes("1 working day") && !document.querySelector(".orbit-dialog")!.textContent!.includes("1 working days"));
    await press("1 working day");
    const beside = (words: string) => until((words: string) => document.querySelector(".orbit-plain-field-unit")?.textContent === words, words);
    await beside("working day");
    await screen.run(() => { document.querySelector<HTMLInputElement>('.orbit-plain-field[data-kind="number"] input')!.select(); });
    await screen.type("12");
    await beside("working days");
    await screen.key("Escape");
    await screen.key("Escape");
    await until(() => !document.querySelector(".orbit-popover"));
    await screen.key("Escape");
    await until(none);

    await open(key!);
    await until(() => document.querySelector(".orbit-dialog")!.textContent!.includes("90 working days"));
    await press("90 working days");
    await until(() => document.querySelector<HTMLInputElement>('.orbit-plain-field[data-kind="number"] input') !== null);
    await screen.run(() => { const input = document.querySelector<HTMLInputElement>('.orbit-plain-field[data-kind="number"] input')!; input.focus(); input.select(); });
    await screen.type("99999");
    await screen.key("Enter");
    await until(() => document.querySelector<HTMLInputElement>('.orbit-plain-field[data-kind="number"] input')?.value === "99999" && /0 to 1000/.test(document.querySelector(".orbit-popover")?.textContent ?? ""));
    strictEqual(await screen.run(() => /permission/i.test(document.querySelector(".orbit-popover")?.textContent ?? "")), false);
    strictEqual(await screen.run((key: TaskKey) => detail.get(key)!.estimate, key!), 90);
    await screen.key("Escape");
    await until(() => document.querySelector<HTMLInputElement>('.orbit-plain-field[data-kind="number"] input')?.value === "90");
    await screen.key("Escape");
    await until(() => document.querySelector(".orbit-popover") === null);
    strictEqual(await screen.run((key: TaskKey) => detail.get(key)!.estimate, key!), 90);

    await screen.click(await screen.at(".orbit-dialog-title .standin-text"));
    await screen.run(() => { const area = document.querySelector<HTMLTextAreaElement>(".orbit-dialog-title .standin-field")!; area.select(); });
    await screen.key("Backspace");
    await screen.key("Enter");
    await until(() => document.querySelector(".orbit-dialog-title .standin-error") !== null);
    strictEqual(await screen.run(() => document.querySelector(".orbit-dialog-title .standin-field") !== null), true);
    strictEqual(/permission/i.test(await screen.run(() => document.querySelector(".orbit-dialog-title .standin-error")!.textContent ?? "")), false);
    await screen.key("Escape");
    await until(() => document.querySelector(".orbit-dialog-title .standin-text")?.textContent === "Sized");
  }));

  test("an existing task opens without a focus ring on its title, and Tab moves keyboard focus to the title", t => use(t, async ({ screen, make, open, until }) => {
    const [key] = await make({ title: "Quiet open" });
    await open(key!);
    const onOpen = await screen.run(() => {
      const active = document.activeElement as HTMLElement | null;
      return {
        isTitleText: Boolean(active?.classList.contains("standin-text")),
        insideTitle: Boolean(active?.closest(".orbit-dialog-title")),
        outline: active ? getComputedStyle(active).outlineStyle : "",
      };
    });
    deepStrictEqual(onOpen, { isTitleText: false, insideTitle: true, outline: "none" });
    await screen.key("Tab");
    await until(() => document.activeElement?.classList.contains("standin-text") === true);
  }));

  test("a finished task says when it was finished and never reads as overdue or due", t => use(t, async ({ screen, make, open, press, until }) => {
    const [key] = await make({ title: "Past due", due: "2026-01-01" });
    await open(key!);
    await until(() => /overdue/i.test(document.querySelector(".orbit-dialog")!.textContent!));
    await press("Done", 0);
    await until(() => {
      const rowText = document.querySelector('.orbit-dialog-body .orbit-property-list[data-along="row"]')?.textContent ?? "";
      return rowText.includes("Done") && rowText.includes("On ") && !/due |overdue/i.test(rowText);
    });
    strictEqual(await screen.run(() => /overdue/i.test(document.querySelector(".orbit-dialog")!.textContent!)), false);
  }));

  test("task.default-due: empty page shows the default due day, one press clears it, and creating keeps either the default or none", { tags: ["task.default-due"] }, t => use(t, async ({ screen, press, until }) => {
    const week = addDays(localDay(Date.now()), 7);
    await screen.run(() => detail.openNew());
    await until(() => document.querySelector(".orbit-dialog") !== null && document.querySelector('.orbit-dialog .orbit-property-list[data-along="row"] .orbit-property-list-line .orbit-unfolding-action') !== null);
    const before = await screen.run(() => {
      const line = document.querySelector<HTMLElement>('.orbit-dialog .orbit-property-list[data-along="row"]')!;
      const place = [...line.querySelectorAll<HTMLElement>(".orbit-property-list-line")].find(el => el.querySelector(".orbit-unfolding-action"))!;
      const word = place.querySelector<HTMLElement>(".orbit-editable-word")!.getBoundingClientRect();
      const btn = place.querySelector<HTMLElement>(".orbit-unfolding-action")!.getBoundingClientRect();
      const dlg = document.querySelector<HTMLElement>(".orbit-dialog")!.getBoundingClientRect();
      return { text: line.innerText, w: btn.width, h: btn.height, inside: btn.left >= dlg.left && btn.right <= dlg.right, atCorner: Math.abs(btn.top - word.bottom) < 16 };
    });
    ok(before.text.includes("Due ") && !before.text.includes("No due date"), before.text);
    ok(before.w >= 24 && before.h >= 24 && before.inside && before.atCorner, JSON.stringify(before));
    await press("Clear due date");
    await until(() => {
      const line = document.querySelector<HTMLElement>('.orbit-dialog .orbit-property-list[data-along="row"]');
      return Boolean(line && line.innerText.includes("No due date") && !line.querySelector(".orbit-property-list-line .orbit-unfolding-action"));
    });
    await screen.click(await screen.at(".orbit-dialog-title .standin-field"));
    await screen.type("Cleared due task");
    await press("Create");
    await until(none);
    const firstKey = await screen.run(() => detail.all()[0]!);
    strictEqual(await screen.run((k: TaskKey) => detail.get(k)?.due, firstKey), null);

    await screen.run(() => detail.openNew());
    await until(() => document.querySelector('.orbit-dialog .orbit-property-list[data-along="row"] .orbit-property-list-line .orbit-unfolding-action') !== null);
    await screen.click(await screen.at(".orbit-dialog-title .standin-field"));
    await screen.type("Default due task");
    await press("Create");
    await until(none);
    const secondKey = await screen.run((first: TaskKey) => detail.all().find(k => k !== first)!, firstKey);
    strictEqual(await screen.run((k: TaskKey) => detail.get(k)?.due, secondKey), week);
  }));

  test("task.default-due: under a finger no cross stands at the date, and its slip takes the date away", { tags: ["task.default-due"] }, t => use(t, async ({ screen, until, press }) => {
    await screen.media({ hover: "none", pointer: "coarse" });
    await screen.run(() => detail.openNew());
    await until(() => document.querySelector('.orbit-dialog .orbit-property-list[data-along="row"] .orbit-property-list-line .orbit-unfolding-action') !== null);
    for (const [w, h] of [[820, 1180], [1180, 820]] as const) {
      await screen.size(w, h, true);
      await screen.rest(60);
      strictEqual(await screen.run(() => [...document.querySelectorAll('.orbit-dialog .orbit-property-list[data-along="row"] .orbit-property-list-line > .orbit-unfolding-action')].filter(one => one.getClientRects().length).length), 0, `${w}x${h}`);
    }
    await screen.click(await screen.at('.orbit-dialog .orbit-property-list[data-along="row"] .orbit-property-list-line:has(> .orbit-unfolding-action) .orbit-editable-word'));
    await until(() => document.querySelector(".orbit-popover") !== null);
    await press("Clear date");
    await until(() => document.querySelector('.orbit-dialog .orbit-property-list[data-along="row"]')!.textContent!.includes("No due date"));
  }, { width: 820, height: 1180, touch: true }));

  test("W1: estimate draft survives reopen, Escape reverts and clears without closing dialog, foreign edit offers Keep mine / Take theirs, and click outside commits valid or preserves invalid", t => use(t, async ({ screen, make, open, press, until }) => {
    const [key] = await make({ title: "Estimate draft", estimate: 17 });
    await open(key!);
    await press("17 working days");
    await until(() => document.querySelector<HTMLInputElement>('.orbit-popover .orbit-plain-field[data-kind="number"] input') !== null);
    await screen.run(() => { const input = document.querySelector<HTMLInputElement>('.orbit-popover .orbit-plain-field[data-kind="number"] input')!; input.focus(); input.select(); });
    await screen.type("42");
    await outsideSlip(screen);
    await until(() => document.querySelector(".orbit-popover") === null);
    await until((key: TaskKey) => detail.get(key)?.estimate === 42, key!);
    strictEqual(await screen.run(() => document.querySelector(".orbit-dialog")!.textContent!.includes("Not saved yet")), false);

    await press("42 working days");
    await until(() => document.querySelector<HTMLInputElement>('.orbit-popover .orbit-plain-field[data-kind="number"] input') !== null);
    await screen.run(() => { const input = document.querySelector<HTMLInputElement>('.orbit-popover .orbit-plain-field[data-kind="number"] input')!; input.focus(); input.select(); });
    await screen.type("99999");
    await outsideSlip(screen);
    await until(() => document.querySelector(".orbit-popover") === null);
    await until(() => document.querySelector<HTMLInputElement>('.orbit-dialog .orbit-plain-field[data-kind="number"] input')?.value === "99999" && document.querySelector(".orbit-dialog")!.textContent!.includes("Not saved yet"));
    strictEqual(await screen.run((key: TaskKey) => detail.get(key)?.estimate, key!), 42);

    await screen.click(await screen.at(".orbit-dialog-controls > button"));
    await until(none);
    await open(key!);
    await until(() => document.querySelector<HTMLInputElement>('.orbit-dialog .orbit-plain-field[data-kind="number"] input')?.value === "99999" && document.querySelector(".orbit-dialog")!.textContent!.includes("Not saved yet"));

    await screen.run(() => { const input = document.querySelector<HTMLInputElement>('.orbit-dialog .orbit-plain-field[data-kind="number"] input')!; input.focus(); input.select(); });
    await screen.type("60");
    await until(() => document.querySelector<HTMLInputElement>('.orbit-dialog .orbit-plain-field[data-kind="number"] input')?.value === "60");
    await screen.key("Escape");
    await until(() => document.querySelector('.orbit-dialog .orbit-plain-field[data-kind="number"]') === null && document.querySelector(".orbit-dialog")!.textContent!.includes("42 working days"));
    ok(await screen.run(() => document.querySelector(".orbit-dialog") !== null), "Escape on focused restored field must not close dialog");

    await press("42 working days");
    await until(() => document.querySelector<HTMLInputElement>('.orbit-popover .orbit-plain-field[data-kind="number"] input') !== null);
    await screen.run(() => { const input = document.querySelector<HTMLInputElement>('.orbit-popover .orbit-plain-field[data-kind="number"] input')!; input.focus(); input.select(); });
    await screen.type("99999");
    await outsideSlip(screen);
    await until(() => document.querySelector<HTMLInputElement>('.orbit-dialog .orbit-plain-field[data-kind="number"] input')?.value === "99999");
    await screen.run(() => { const input = document.querySelector<HTMLInputElement>('.orbit-dialog .orbit-plain-field[data-kind="number"] input')!; input.focus(); input.select(); });
    await screen.key("Backspace");
    await screen.type("75");
    await until(() => document.querySelector<HTMLInputElement>('.orbit-dialog .orbit-plain-field[data-kind="number"] input')?.value === "75");
    ok(await screen.run(() => document.activeElement?.matches('.orbit-dialog .orbit-plain-field[data-kind="number"] input') === true), "backspacing restored draft must keep focus");

    await screen.click(await screen.at(".orbit-dialog-controls > button"));
    await until(none);
    await open(key!);
    await until(() => document.querySelector<HTMLInputElement>('.orbit-dialog .orbit-plain-field[data-kind="number"] input')?.value === "75" && document.querySelector(".orbit-dialog")!.textContent!.includes("Not saved yet"));

    await screen.run((key: TaskKey) => detail.change(key, { estimate: 50 }), key!);
    await until(() => {
      const text = document.querySelector(".orbit-dialog")!.textContent!;
      return text.includes("Elsewhere") && text.includes("50 working days") && text.includes("Keep mine") && text.includes("Take theirs");
    });
    strictEqual(await screen.run((key: TaskKey) => detail.get(key)?.estimate, key!), 50);

    await press("Keep mine");
    await until(() => [...document.querySelectorAll(".orbit-dialog button")].some(one => one.textContent?.trim() === "Save"));
    await press("Save");
    await until((key: TaskKey) => detail.get(key)?.estimate === 75 && !document.querySelector(".orbit-dialog")!.textContent!.includes("Not saved yet"), key!);
  }));

  test("W1: subtask draft typed into + popover survives click outside and reopen, can be added or thrown away, and clears on Escape", t => use(t, async ({ screen, make, open, press, until }) => {
    const [key] = await make({ title: "Parent task" });
    await open(key!);
    await press("Subtasks");
    await press("Add a subtask");
    await until(() => document.activeElement?.matches("input[role=combobox]") === true);
    await screen.type("Cleared child");
    await screen.key("Escape");
    await screen.key("Escape");
    await until(() => document.querySelector(".orbit-popover") === null);
    strictEqual(await screen.run(() => document.querySelector(".orbit-dialog")!.textContent!.includes("Cleared child")), false);

    await press("Add a subtask");
    await until(() => document.activeElement?.matches("input[role=combobox]") === true);
    await screen.type("Draft child");
    await outsideSlip(screen);
    await until(() => document.querySelector(".orbit-popover") === null);
    await until(() => document.querySelector(".orbit-dialog")!.textContent!.includes("Add a subtask not saved yet: “Draft child”"));

    await press("Close");
    await until(none);
    await open(key!);
    await until(() => document.querySelector(".orbit-dialog")!.textContent!.includes("Add a subtask not saved yet: “Draft child”"));
    strictEqual(await screen.run(() => document.querySelectorAll('.orbit-dialog [role="rowgroup"] [role="row"]').length), 0);

    await press("Add", -1);
    await until(() => [...document.querySelectorAll('.orbit-dialog [role="rowgroup"] [role="row"]')].some(row => row.textContent!.includes("Draft child")) && !document.querySelector(".orbit-dialog")!.textContent!.includes("not saved yet"));

    await press("Add a subtask");
    await until(() => document.activeElement?.matches("input[role=combobox]") === true);
    await screen.type("Discard child");
    await outsideSlip(screen);
    await until(() => document.querySelector(".orbit-dialog")!.textContent!.includes("Discard child"));
    await press("Throw it away");
    await until(() => !document.querySelector(".orbit-dialog")!.textContent!.includes("Discard child"));
  }));

  test("W1: J5 typed project on an empty new page can be resumed", t => use(t, async ({ screen, press, until }) => {
    await screen.run(async () => { await detail.openNew(); });
    await until(() => !!document.querySelector(".orbit-dialog"));
    await press("Add");
    await press("Project");
    await until(() => !!document.querySelector("input[role=combobox]"));
    await screen.run(() => document.querySelector<HTMLInputElement>("input[role=combobox]")!.focus());
    await screen.type("Polar Atlas");
    await outsideSlip(screen);
    await until(() => !document.querySelector(".orbit-popover"));
    await until(() => !!document.querySelector(".orbit-dialog")?.textContent?.includes("Polar Atlas"));
    await press("Close");
    await until(none);
    await screen.run(async () => { await detail.openNew(); });
    await until(() => !!document.querySelector(".orbit-dialog"));
    await press("Go on with it");
    await until(() => !!document.querySelector(".orbit-dialog")?.textContent?.includes("Polar Atlas"));
  }, { width: 390, height: 844, touch: true }));

  test("W1: date draft typed into calendar slip survives click outside and reopen, respects foreign edits, and clears on Save or Throw it away", t => use(t, async ({ screen, make, open, press, until }) => {
    const [key] = await make({ title: "Dated task", due: "2027-01-06" });
    await open(key!);
    await press("Due Wed 6 Jan");
    await until(() => document.querySelector<HTMLInputElement>('.orbit-popover input[type="text"]') !== null);
    await screen.run(() => { document.querySelector<HTMLInputElement>('.orbit-popover input[type="text"]')!.focus(); });
    await screen.type("2027-02-15");
    await outsideSlip(screen);
    await until(() => document.querySelector(".orbit-popover") === null);
    await until(() => document.querySelector(".orbit-dialog")!.textContent!.includes("Due date not saved yet: “2027-02-15”"));
    strictEqual(await screen.run((key: TaskKey) => detail.get(key)?.due, key!), "2027-01-06");

    await press("Close");
    await until(none);
    await open(key!);
    await until(() => document.querySelector(".orbit-dialog")!.textContent!.includes("Due date not saved yet: “2027-02-15”"));

    await screen.run((key: TaskKey) => detail.change(key, { due: "2027-01-20" }), key!);
    await until(() => document.querySelector(".orbit-dialog")!.textContent!.includes("currently saved") && [...document.querySelectorAll(".orbit-dialog button")].some(one => one.textContent?.trim() === "Keep mine"));
    strictEqual(await screen.run((key: TaskKey) => detail.get(key)?.due, key!), "2027-01-20");

    await press("Keep mine");
    await until(() => [...document.querySelectorAll(".orbit-dialog button")].some(one => one.textContent?.trim() === "Save"));
    await press("Save");
    await until((key: TaskKey) => detail.get(key)?.due === "2027-02-15" && !document.querySelector(".orbit-dialog")!.textContent!.includes("not saved yet"), key!);
  }));

  test("dialog redraw 2.2: facts row values open slips by press and by Enter/Space, and overdue attaches to the due control without an AlertBar", t => use(t, async ({ screen, make, open, until }) => {
    const [key] = await make({ title: "Overdue item", due: "2026-01-01", priority: "high" });
    await open(key!);
    await until(() => document.querySelector('.orbit-dialog [data-orbit-property="due"] .orbit-editable-word[data-tone="crit"]') !== null);
    strictEqual(await screen.run(() => document.querySelectorAll(".orbit-dialog .orbit-alert-bar").length), 0, "overdue line attaches to due control instead of rendering an AlertBar");
    const dueText = await screen.run(() => document.querySelector<HTMLElement>('.orbit-dialog [data-orbit-property="due"] .orbit-editable-word')!.innerText);
    ok(/overdue/i.test(dueText), dueText);
    for (const [prop, how] of [["state", "click"], ["due", "Enter"], ["priority", " "]] as const) {
      const sel = `.orbit-dialog [data-orbit-property="${prop}"] .orbit-editable-word`;
      if (how === "click") {
        await screen.click(await screen.at(sel));
      } else {
        await screen.run((s: string) => { document.querySelector<HTMLElement>(s)!.focus(); }, sel);
        await screen.key(how);
      }
      await until(() => document.querySelector(".orbit-popover, .orbit-menu") !== null);
      await screen.key("Escape");
      await until(() => document.querySelector(".orbit-popover, .orbit-menu") === null);
    }
  }));

  test("dialog redraw 2.2: at=related opens the Relations tab and scrolls to the related mark", t => use(t, async ({ screen, make, until }) => {
    const [other] = await make({ title: "Linked peer" });
    const [key] = await make({ title: "Long note", description: "Line.\n\n".repeat(90), related: [other], subtasks: [{ title: "Sub one" }] });
    await screen.run(async (item: TaskKey) => { await detail.open(item, undefined, "related"); }, key!);
    await until(() => document.querySelector('.orbit-dialog [data-fold="relations"][aria-expanded="true"]') !== null);
    await until(() => {
      const mark = document.querySelector('.orbit-dialog [data-part="related"]')?.getBoundingClientRect();
      return mark !== undefined && mark.top >= 0 && mark.top < innerHeight;
    });
  }));

  test("dialog redraw 2.2: drafts of comment, subtask and step reason survive unmounted tab switches by click, by link and when an undone subtask arrives", t => use(t, async ({ screen, make, open, press, until }) => {
    const [other] = await make({ title: "Related item" });
    const [key] = await make({ title: "Draft survival", related: [other], estimate: 5 });
    await open(key!);

    await press("Comments");
    await until(() => document.querySelector(".orbit-dialog .orbit-disclosure-body textarea.standin-field") !== null);
    await screen.click(await screen.at(".orbit-dialog .orbit-disclosure-body textarea.standin-field"));
    await screen.type("Keep this comment draft");
    await until(() => document.querySelector<HTMLTextAreaElement>(".orbit-dialog .orbit-disclosure-body textarea.standin-field")?.value === "Keep this comment draft");

    await press("Subtasks");
    await press("Add a subtask");
    await until(() => document.activeElement?.matches("input[role=combobox]") === true);
    await screen.type("Keep this subtask draft");
    await outsideSlip(screen);
    await until(() => document.querySelector(".orbit-popover") === null);
    await until(() => document.querySelector(".orbit-dialog")!.textContent!.includes("Add a subtask not saved yet: “Keep this subtask draft”"));

    await screen.run((k: TaskKey) => detail.submit(k), key!);
    await press("Send back", 0);
    await until(() => document.querySelector(".orbit-dialog .standin-bar") !== null);
    await screen.click(await screen.at(".orbit-dialog .standin-field"));
    await screen.type("Keep this reason draft");

    await press("History");
    await until(() => document.querySelector('.orbit-dialog [data-fold="detail.history"][aria-expanded="true"]') !== null);
    strictEqual(await screen.run(() => document.querySelector<HTMLTextAreaElement>(".orbit-dialog .standin-field")?.value), "Keep this reason draft");

    await screen.run(async (item: TaskKey) => { await detail.open(item, undefined, "related"); }, key!);
    await until(() => document.querySelector('.orbit-dialog [data-fold="relations"][aria-expanded="true"]') !== null);
    strictEqual(await screen.run(() => document.querySelector<HTMLTextAreaElement>(".orbit-dialog .standin-field")?.value), "Keep this reason draft");

    await make({ title: "Arrived undone subtask", parent: key! });
    await until(() => document.querySelector('.orbit-dialog [data-fold="subtasks"]')?.textContent?.includes("0/1") === true);
    strictEqual(await screen.run(() => document.querySelector<HTMLTextAreaElement>(".orbit-dialog .standin-field")?.value), "Keep this reason draft");

    await press("Subtasks, not saved yet");
    await until(() => document.querySelector(".orbit-dialog")!.textContent!.includes("Add a subtask not saved yet: “Keep this subtask draft”"));

    await press("Comments");
    await until(() => document.querySelector<HTMLTextAreaElement>(".orbit-dialog .orbit-disclosure-body textarea.standin-field")?.value === "Keep this comment draft");
  }, { query: "&comments" }));

  test("a changed checklist keeps repeated draft titles and duplicate steps until a fresh split", { tags: ["task.split"] }, t => use(t, async ({ screen, make, open, press, until }) => {
    const description = "- [ ] Keep\n- [ ] Send\n- [ ] Keep\n- [ ] Archive\n";
    const [parent] = await make({ title: "Print run", description });
    await open(parent!);
    await press("Subtasks");
    const choose = async (type: boolean) => {
      await press("Split into subtasks");
      await until(() => document.activeElement?.matches("textarea") === true);
      if (type) await screen.type("校对\n校对");
      const left = await screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-checkbox")].filter(el => el.getClientRects().length).map(el => el.innerText.trim()));
      deepStrictEqual(left, ["Send", "Archive"]);
      await screen.click(await screen.run(() => {
        const r = document.querySelector(".orbit-checkbox label")!.getBoundingClientRect();
        return { x: r.left + 8, y: r.top + r.height / 2 };
      }));
    };
    await choose(true);
    const changed = description + "Edited on the train.\n";
    await screen.run((key: TaskKey, description: string) => detail.change(key, { description }), parent!, changed);
    await press("Create 3 subtasks");
    await until(() => document.body.innerText.includes("changed elsewhere"));
    strictEqual(await screen.run(() => detail.all().length), 1);
    const read = () => screen.run(async (key: TaskKey) => (await detail.me.text(detail.tasks, key, "description")).text, parent!);
    strictEqual(await read(), changed);
    await screen.key("Escape");
    await choose(false);
    await press("Create 3 subtasks");
    await until(() => detail.all().length === 4);
    strictEqual(await read(), changed.replace("- [ ] Send\n", ""));
    deepStrictEqual(await screen.run((key: TaskKey) => detail.all().map(k => detail.get(k)!).filter(r => r.parent === key).map(r => r.title).sort(), parent!), ["Send", "校对", "校对"]);
  }));

  test("the split preview distinguishes a completed and an open step named alike", { tags: ["task.split"] }, t => use(t, async ({ screen, make, open, press, until }) => {
    const [key] = await make({ title: "Two runs", description: "- [x] Deliver\n- [ ] Deliver" });
    await open(key!);
    await press("Subtasks");
    await press("Split into subtasks");
    await until(() => document.activeElement?.matches("textarea") === true);
    const labels = await screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-checkbox")].filter(el => el.getClientRects().length).map(el => el.innerText.trim()));
    ok(labels.some(text => text.includes("Deliver")));
    strictEqual(new Set(labels).size, labels.length, JSON.stringify(labels));
    deepStrictEqual(labels, ["Deliver"]);
    await screen.click(await screen.at(".orbit-checkbox label"));
    await press("Create 1 subtask");
    await until(() => document.querySelector('.orbit-dialog [data-fold="subtasks"]')?.textContent?.includes("0/1") === true);
    strictEqual(await screen.run(async (key: TaskKey) => (await detail.me.text(detail.tasks, key, "description")).text, key!), "- [x] Deliver");
    deepStrictEqual(await screen.run((parent: TaskKey) => detail.all().map(id => detail.get(id)!).filter(row => row.parent === parent).map(row => [row.title, row.status]), key!), [["Deliver", "todo"]]);
  }));

  test("Subtasks previews typed titles and only the chosen checklist steps, then splits once", { tags: ["task.split", "detail.subtasks"] }, t => use(t, async ({ screen, make, open, press, until }) => {
    const guide = "Before\n- [ ] Keep in the note\n- [ ] 核对图例\n- [ ] Print maps\n\n```\n- [ ] Example\n```";
    const [parent] = await make({ title: "Field guide", description: guide });
    await open(parent!);
    await press("Subtasks");
    ok(await screen.run(() => [...document.querySelectorAll(".orbit-dialog button")].some(one => one.getAttribute("aria-label") === "Split into subtasks" || one.textContent?.trim() === "Split into subtasks")), "Split into subtasks belongs next to Add a subtask");
    await press("Split into subtasks");
    await until(() => document.activeElement?.matches("textarea") === true);
    const steps = () => [...document.querySelectorAll<HTMLElement>(".orbit-checkbox")].filter(row => row.getClientRects().length).map(row => row.innerText.trim());
    deepStrictEqual(await screen.run(steps), ["Keep in the note", "核对图例", "Print maps"]);
    await screen.type("Book a van\n\nCall the printer");
    await screen.key("Escape");
    strictEqual(await screen.run(() => detail.all().length), 1);
    await press("Split into subtasks");
    await until(() => document.querySelector<HTMLTextAreaElement>(".orbit-writing-field textarea")?.value === "Book a van\n\nCall the printer");
    for (const index of [1, 2]) await screen.click(await screen.run((i: number) => {
      const box = document.querySelectorAll(".orbit-checkbox label")[i]!.getBoundingClientRect();
      return { x: box.left + 10, y: box.top + box.height / 2 };
    }, index));
    await until(() => document.body.innerText.includes("Create 4 subtasks"));
    strictEqual(await screen.run(() => detail.all().length), 1);
    await press("Create 4 subtasks");
    await until(() => document.querySelector('.orbit-dialog [data-fold="subtasks"]')?.textContent?.includes("0/4") === true);
    const result = await screen.run(async (parent: TaskKey) => {
      const children = detail.all().map(key => detail.me.get(detail.tasks, key)!).filter(row => row.parent === parent);
      return {
        titles: children.map(row => row.title).sort(),
        acts: new Set(children.map(row => row.$.made.act)).size,
        description: (await detail.me.text(detail.tasks, parent, "description")).text,
      };
    }, parent!);
    deepStrictEqual(result.titles, ["Book a van", "Call the printer", "Print maps", "核对图例"]);
    strictEqual(result.acts, 1);
    strictEqual(result.description, guide.replace("- [ ] 核对图例\n- [ ] Print maps\n", ""));
  }));

  test("Subtasks keeps titles for review when the parent changes and retries the whole list once", { tags: ["task.split", "detail.subtasks"] }, t => use(t, async ({ screen, make, open, press, until }) => {
    const [parent] = await make({ title: "Prepare maps", description: "- [ ] Archive" });
    await open(parent!);
    await press("Subtasks");
    await press("Split into subtasks");
    await until(() => document.activeElement?.matches("textarea") === true);
    await screen.type("Bind\nDeliver");
    await screen.run(async (key: TaskKey) => { await detail.change(key, { title: "Updated maps" }); }, parent!);
    await press("Create 2 subtasks");
    await until(() => document.body.innerText.includes("changed elsewhere"));
    strictEqual(await screen.run(() => detail.all().length), 1);
    await screen.key("Escape");
    await press("Split into subtasks");
    await press("Create 2 subtasks");
    await until(() => document.querySelector('.orbit-dialog [data-fold="subtasks"]')?.textContent?.includes("0/2") === true);
    deepStrictEqual(await screen.run((parent: TaskKey) => detail.all().map(key => detail.get(key)!).filter(row => row.parent === parent).map(row => row.title).sort(), parent!), ["Bind", "Deliver"]);
    strictEqual(await screen.run(async (parent: TaskKey) => (await detail.me.text(detail.tasks, parent, "description")).text, parent!), "- [ ] Archive");
  }));

  test("dialog redraw 2.2: forty subtasks typed one after another all appear and count as 0/40", t => use(t, async ({ screen, make, open, press, until }) => {
    const [key] = await make({ title: "Forty children", estimate: 2 });
    await open(key!);
    await press("Subtasks");
    await press("Add a subtask");
    await until(() => document.activeElement?.matches("input[role=combobox]") === true);
    for (let n = 1; n <= 40; n += 1) {
      await screen.type(`Child ${n}`);
      await screen.key("Enter");
      await until((want: number) => detail.all().length === want + 1, n);
    }
    await screen.key("Escape");
    await until(() => document.querySelector('.orbit-dialog [data-fold="subtasks"] .orbit-disclosure-count')?.textContent === "0/40");
  }));

  test("dialog redraw 2.2: at 360 px the facts row shows bare values in at most two lines with nothing clipped", t => use(t, async ({ screen, make, open, until }) => {
    const project = await screen.run(() => detail.project("Guide"));
    const [key] = await make({ title: "Compact facts", status: "in-progress", due: "2027-01-06", priority: "high", project });
    await open(key!);
    await until(() => {
      const text = document.querySelector<HTMLElement>('.orbit-dialog .orbit-property-list[data-along="row"]')?.innerText ?? "";
      return text.includes("In progress") && text.includes("Wed 6 Jan") && text.includes("High") && text.includes("Guide");
    });
    const layout = await screen.run(() => {
      const row = document.querySelector<HTMLElement>('.orbit-dialog .orbit-property-list[data-along="row"]')!;
      const items = [...row.querySelectorAll<HTMLElement>(".orbit-property-list-line")];
      const tops = new Set(items.map(el => Math.round(el.getBoundingClientRect().top / 10)));
      const clipped = [...document.querySelectorAll<HTMLElement>(".orbit-dialog *")].filter(el => {
        const { right, width } = el.getBoundingClientRect();
        return width > 0 && right > innerWidth + 1;
      }).map(el => el.className);
      return { text: row.innerText, lines: tops.size, clipped };
    });
    ok(!layout.text.includes("Due "), layout.text);
    ok(!layout.text.includes("priority"), layout.text);
    ok(layout.lines <= 2, `expected <= 2 lines, got ${layout.lines}: ${layout.text}`);
    deepStrictEqual(layout.clipped, []);
  }, { width: 360, height: 740, touch: true }));
});
