import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { after, before, describe, test, type TestContext } from "node:test";
import type { TaskKey } from "../../../src/contracts/task.ts";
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

async function use(t: TestContext, work: (one: { screen: Screen; make(input: object): Promise<TaskKey[]>; open(item: TaskKey, among?: TaskKey[]): Promise<void>; press(words: string, which?: number): Promise<void>; until<A extends unknown[]>(test: (...all: A) => boolean, ...all: A): Promise<void> }) => Promise<void>, { width = 1280, height = 900, touch = false, query = "" } = {}) {
  const screen = await chrome.page(`${files.url}/test/modules/detail/page/index.html?lang=en${query}`);
  t.after(() => screen.close());
  await screen.size(width, height, touch);
  const until = async <A extends unknown[]>(test: (...all: A) => boolean, ...all: A) => {
    for (let turn = 0; turn < 150; turn += 1) { if (await screen.run(test, ...all).catch(() => false)) return; await new Promise(done => setTimeout(done, 40)); }
    throw new Error(`never: ${test} ${JSON.stringify(all)}\n${await screen.run(() => document.body.innerText.slice(0, 900))}\n${chrome.logs.join("\n")}`);
  };
  await until(() => "detail" in window);
  const spot = (words: string, which: number) => {
    const all = [...document.querySelectorAll<HTMLElement>("button, [role=button], [role=menuitem], [role=option]")].filter(one => one.getClientRects().length && getComputedStyle(one).visibility === "visible");
    const found = all.filter(one => [one.innerText.trim(), one.getAttribute("aria-label"), one.textContent!.trim()].some(name => name === words)).at(which);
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

describe("the page in a real window", { concurrency: 3 }, () => {
  test("the next task takes the place of everything the one before had, and words in a title go to the task they were written for", t => use(t, async ({ screen, make, open, press, until }) => {
    const [a] = await make({ title: "First", description: "Of the first" }), [b] = await make({ title: "Second", description: "Of the second" });
    await open(a!, [a!, b!]);
    await screen.click(await screen.at(".orbit-dialog-title .standin-text"));
    await screen.type(" twice");
    await press("Next");
    await until((shown: string) => JSON.stringify((0, eval)(`(${shown})`)()) === '["Second","Of the second"]', String(shown));
    await screen.click(await screen.at(".orbit-dialog-title .standin-text"));
    await screen.type("!");
    await screen.key("Enter");
    await until((a: TaskKey, b: TaskKey) => detail.get(a)?.title === "First twice" && detail.get(b)?.title === "Second!", a!, b!);
  }));

  test("with nothing at its right side it opens as wide as the dialog for a new task; moving it sizes nothing, and a width that a person has set stays", t => use(t, async ({ screen, make, open, until }) => {
    const [alone] = await make({ title: "Alone" }), [waits] = await make({ title: "Waits", prerequisites: [alone] }), wide = () => screen.run(() => Math.round(document.querySelector(".orbit-dialog")!.getBoundingClientRect().width));
    const shown = async (item: TaskKey) => { await open(item); await until(() => getComputedStyle(document.querySelector(".orbit-dialog")!).visibility === "visible"); await screen.rest(250); const now = await wide(); return now; };
    const close = async () => { await screen.key("Escape"); await until(() => !document.querySelector(".orbit-dialog")); };
    const byKeys = async (...keys: string[]) => { await screen.run(() => { document.querySelector<HTMLElement>(".orbit-dialog-move button")!.focus(); }); for (const key of keys) await screen.key(key); await screen.rest(60); };
    const [last] = await make({ title: "Alone as well" });
    strictEqual(await shown(last!), 640);
    await byKeys("ArrowRight", "ArrowDown");
    await close();
    strictEqual(await shown(waits!), 920);
    await byKeys("Shift+ArrowLeft");
    const his = await wide();
    ok(his < 920 && his > 640);
    await close();
    strictEqual(await shown(last!), his);
  }));

  test("a press beside it and Escape close it, and fifty times over nothing is left", t => use(t, async ({ screen, make, open, until }) => {
    const [a] = await make({ title: "First", description: "Words", subtasks: [{ title: "Part" }] });
    await open(a!);
    await screen.click({ x: 5, y: 890 });
    await until(none);
    const count = () => screen.run(() => [document.querySelectorAll("*").length, detail.waiting.size]), first = await count();
    await screen.run(async (item: TaskKey) => {
      for (let turn = 0; turn < 50; turn += 1) {
        await detail.open(item);
        [...document.querySelectorAll<HTMLElement>(".orbit-dialog-controls button")].at(-1)!.click();
        await new Promise(done => setTimeout(done));
      }
    }, a!);
    await until(none);
    await screen.rest(400);
    deepStrictEqual(await count(), first);
  }));

  test("a question says what has changed under it, takes no yes before one has looked, and then does exactly what it names", t => use(t, async ({ screen, make, open, press, until }) => {
    const [book, one, two] = await make({ title: "Book", status: "in-progress", subtasks: [{ title: "One" }, { title: "Two" }] });
    await open(book!);
    await press("Done", 0);
    await until(() => document.querySelector(".orbit-dialog")!.textContent!.includes("Done, with these 2"));
    await screen.run((one: TaskKey) => detail.change(one, { title: "One, longer" }), one!);
    await until(() => document.querySelector(".orbit-dialog")!.textContent!.includes("Something changed after the question was asked: One, longer changed."));
    strictEqual(await screen.run(() => document.querySelector(".orbit-dialog")!.textContent!.includes("Done, with these 2")), false);
    await press("I have seen it");
    await press("Done, with these 2");
    await until((all: TaskKey[]) => all.every(key => detail.get(key)?.status === "done"), [book!, one!, two!]);
  }));

  test("a new task is written, put into a new project by its name and created with the keyboard; a subtask is typed and stands there", t => use(t, async ({ screen, open, press, until }) => {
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
    ok(await screen.run(() => document.querySelector(".orbit-dialog-path")!.textContent!.startsWith("Belongs toGuide")));
    await press("Add");
    await press("Subtasks", -1);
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
    await press("Me");
    await press("bob");
    await until(chosen, key!, "bob");
    await press("bob");
    await until(() => document.activeElement?.matches("input[role=combobox]") === true);
    await screen.type("Me");
    await screen.key("Enter");
    await until(chosen, key!, "ada");
  }, { query: "&team" }));

  test("a calendar that stays open while the day changes elsewhere writes nothing by itself: it is said, and one press sets it all the same", t => use(t, async ({ screen, make, open, press, until }) => {
    const [key] = await make({ title: "Send", due: "2027-01-06" });
    await open(key!);
    await press("Wed, Jan 6, 2027");
    await until(() => document.querySelector('[data-day="2027-01-20"]') !== null);
    await screen.run((key: TaskKey) => detail.change(key, { due: "2027-01-07" }), key!);
    await screen.click(await screen.at('[data-day="2027-01-20"]'));
    await until(() => document.querySelector(".orbit-dialog")!.textContent!.includes("It has just been changed elsewhere"));
    strictEqual(await screen.run((key: TaskKey) => detail.get(key)!.due, key!), "2027-01-07");
    await press("Change it to Wed, Jan 20, 2027");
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
    await screen.run(() => { [...document.querySelectorAll<HTMLElement>(".orbit-dialog-controls button")].at(-1)!.focus(); });
    await screen.key("Control+Enter");
    await screen.rest(200);
    strictEqual(await screen.run((key: TaskKey) => detail.get(key)!.status, key!), "in-review");
    await screen.click(await screen.at(".orbit-dialog .standin-field"));
    await screen.type("The figures");
    await press("Send back", -1);
    await until((key: TaskKey) => detail.get(key)!.status === "in-progress", key!);
    await screen.run((key: TaskKey) => detail.submit(key), key!);
    await until(() => document.querySelector(".orbit-dialog")!.textContent!.includes("It waits for you to accept it."));
    await press("Accept", 0);
    await until(() => document.querySelector(".orbit-dialog")!.textContent!.includes("this was changed elsewhere: State."));
    await press("Accept");
    await until((key: TaskKey) => detail.get(key)!.status === "done", key!);
  }));

  test("over words that this device can't keep the dialog asks before it closes, stays when one says no, and tells nothing afterwards", t => use(t, async ({ screen, make, open, press, until }) => {
    const [a] = await make({ title: "First" }), [b] = await make({ title: "Second" }), asked = () => document.querySelector('[role="alertdialog"]') !== null, stands = () => document.querySelector('[role="alertdialog"]') === null && document.querySelector(".orbit-dialog .standin-field") !== null;
    await open(a!, [a!, b!]);
    await screen.run(() => { detail.room.full = true; });
    await screen.click(await screen.at(".orbit-dialog-title .standin-text"));
    await screen.type(" half");
    for (const leave of [() => screen.click({ x: 5, y: 890 }), () => press("Next"), () => press("Close")]) {
      await leave();
      await until(asked);
      await press("Cancel");
      await until(stands);
    }
    await press("Close");
    await until(asked);
    await press("Close anyway");
    await until(none);
    strictEqual(await screen.run(() => document.querySelector(".orbit-toast")), null);
  }));

  test("on a phone nothing is cut off at the side, and what one can do is told in words", t => use(t, async ({ screen, make, open }) => {
    const [wait] = await make({ title: "沈以宁交回鸻鹬类的图注", due: "2026-12-01" }), long = "定稿第三章：鸻鹬类二十八个物种页，".repeat(8);
    const [key] = await make({ title: long, status: "in-progress", due: "2027-01-06", prerequisites: [wait], tags: ["Averylongtagwithoutanyspaceinitwhatsoever"], description: "x".repeat(400), subtasks: [{ title: long }] });
    await open(key!);
    deepStrictEqual(await screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-dialog *")].filter(one => { const { right, width } = one.getBoundingClientRect(); return width > 0 && right > innerWidth + 1; }).map(one => one.className)), []);
    const actions = await screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-dialog .orbit-action-row button")].map(one => { const { width, height } = one.getBoundingClientRect(); return { words: one.innerText.trim(), big: Math.min(width, height) >= 44 }; }));
    deepStrictEqual(actions, ["Done", "Add", "All actions"].map(words => ({ words, big: true })));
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
      while (!document.querySelector(".orbit-dialog")!.textContent!.includes("Feb 7")) await new Promise(done => requestAnimationFrame(done));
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
    await until(() => document.querySelector(".orbit-dialog")!.textContent!.includes("Estimate (working days)") && document.querySelector(".orbit-dialog")!.textContent!.includes("90 working days"));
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
      const sentenceText = document.querySelector(".orbit-dialog-body .orbit-sentence-pattern")?.textContent ?? "";
      return sentenceText.includes("Done on ") && !/due |overdue/i.test(sentenceText);
    });
    strictEqual(await screen.run(() => /overdue/i.test(document.querySelector(".orbit-dialog")!.textContent!)), false);
  }));

  test("work-24: Delete opens a confirm dialog focused on Cancel so Enter cancels, shows subtasks and live changes, and deletes only when confirmed", t => use(t, async ({ screen, make, open, press, until }) => {
    const [book, chapter] = await make({ title: "Book", subtasks: [{ title: "Chapter" }] });
    await open(book!);
    await press("All actions");
    await press("Delete");
    await until(() => document.querySelector('[role="alertdialog"]') !== null);
    const firstFocus = await screen.run(() => ({
      text: (document.activeElement as HTMLElement | null)?.innerText?.trim(),
      body: document.querySelector('[role="alertdialog"]')!.textContent!,
    }));
    strictEqual(firstFocus.text, "Cancel");
    ok(firstFocus.body.includes("Chapter") && firstFocus.body.includes("Delete all 2"));
    await screen.key("Enter");
    await until(() => document.querySelector('[role="alertdialog"]') === null);
    strictEqual(await screen.run((key: TaskKey) => detail.get(key)?.title, book!), "Book");

    await press("All actions");
    await press("Delete");
    await until(() => document.querySelector('[role="alertdialog"]') !== null);
    await screen.run((chapter: TaskKey) => detail.change(chapter, { title: "Chapter revised" }), chapter!);
    await until(() => document.querySelector('[role="alertdialog"]')!.textContent!.includes("Chapter revised"));
    strictEqual(await screen.run(() => {
      const buttons = [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] .orbit-confirm-foot button')];
      return buttons[1]?.getAttribute("aria-disabled");
    }), "true");
    await press("I have seen it");
    await until(() => {
      const buttons = [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] .orbit-confirm-foot button')];
      return buttons[1]?.getAttribute("aria-disabled") === null;
    });
    await press("Delete all 2");
    await until(() => document.querySelector('[role="alertdialog"]') === null);
    await until((book: TaskKey, chapter: TaskKey) => detail.get(book) === undefined && detail.get(chapter) === undefined, book!, chapter!);
  }));

  test("W1: estimate draft survives reopen, Escape reverts and clears without closing dialog, foreign edit offers Keep mine / Take theirs, and click outside commits valid or preserves invalid", t => use(t, async ({ screen, make, open, press, until }) => {
    const [key] = await make({ title: "Estimate draft", estimate: 17 });
    await open(key!);
    const outsideSlip = async () => {
      const spot = await screen.run(() => { const { left, bottom } = document.querySelector(".orbit-dialog")!.getBoundingClientRect(); return { x: left + 10, y: bottom - 10 }; });
      await screen.click(spot);
    };

    await press("17 working days");
    await until(() => document.querySelector<HTMLInputElement>('.orbit-popover .orbit-plain-field[data-kind="number"] input') !== null);
    await screen.run(() => { const input = document.querySelector<HTMLInputElement>('.orbit-popover .orbit-plain-field[data-kind="number"] input')!; input.focus(); input.select(); });
    await screen.type("42");
    await outsideSlip();
    await until(() => document.querySelector(".orbit-popover") === null);
    await until((key: TaskKey) => detail.get(key)?.estimate === 42, key!);
    strictEqual(await screen.run(() => document.querySelector(".orbit-dialog")!.textContent!.includes("Not saved yet")), false);

    await press("42 working days");
    await until(() => document.querySelector<HTMLInputElement>('.orbit-popover .orbit-plain-field[data-kind="number"] input') !== null);
    await screen.run(() => { const input = document.querySelector<HTMLInputElement>('.orbit-popover .orbit-plain-field[data-kind="number"] input')!; input.focus(); input.select(); });
    await screen.type("99999");
    await outsideSlip();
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
    await outsideSlip();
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
    const outsideSlip = async () => {
      const spot = await screen.run(() => { const { left, bottom } = document.querySelector(".orbit-dialog")!.getBoundingClientRect(); return { x: left + 10, y: bottom - 10 }; });
      await screen.click(spot);
    };

    await press("Add");
    await press("Subtasks", -1);
    await until(() => document.activeElement?.matches("input[role=combobox]") === true);
    await screen.type("Cleared child");
    await screen.key("Escape");
    await screen.key("Escape");
    await until(() => document.querySelector(".orbit-popover") === null);
    strictEqual(await screen.run(() => document.querySelector(".orbit-dialog")!.textContent!.includes("Cleared child")), false);

    await press("Add");
    await press("Subtasks", -1);
    await until(() => document.activeElement?.matches("input[role=combobox]") === true);
    await screen.type("Draft child");
    await outsideSlip();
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
    await outsideSlip();
    await until(() => document.querySelector(".orbit-dialog")!.textContent!.includes("Discard child"));
    await press("Throw it away");
    await until(() => !document.querySelector(".orbit-dialog")!.textContent!.includes("Discard child"));
  }));

  test("W1: J5 typed project on an empty new page can be resumed",t=>use(t,async({screen,press,until})=>{
    await screen.run(async()=>{await detail.openNew()});
    await until(()=>!!document.querySelector(".orbit-dialog"));
    await press("Add");await press("Project");
    await until(()=>!!document.querySelector("input[role=combobox]"));
    await screen.run(()=>document.querySelector<HTMLInputElement>("input[role=combobox]")!.focus());
    await screen.type("Polar Atlas");
    const spot=await screen.run(()=>{const {left,bottom}=document.querySelector(".orbit-dialog")!.getBoundingClientRect();return {x:left+10,y:bottom-10}});
    await screen.click(spot);await until(()=>!document.querySelector(".orbit-popover"));
    await until(()=>!!document.querySelector(".orbit-dialog")?.textContent?.includes("Polar Atlas"));
    await press("Close");await until(none);
    await screen.run(async()=>{await detail.openNew()});
    await until(()=>!!document.querySelector(".orbit-dialog"));
    await press("Go on with it");
    await until(() => !!document.querySelector(".orbit-dialog")?.textContent?.includes("Polar Atlas"));
  },{width:390,height:844,touch:true}));

  test("W1: date draft typed into calendar slip survives click outside and reopen, respects foreign edits, and clears on Save or Throw it away", t => use(t, async ({ screen, make, open, press, until }) => {
    const [key] = await make({ title: "Dated task", due: "2027-01-06" });
    await open(key!);
    const outsideSlip = async () => {
      const spot = await screen.run(() => { const { left, bottom } = document.querySelector(".orbit-dialog")!.getBoundingClientRect(); return { x: left + 10, y: bottom - 10 }; });
      await screen.click(spot);
    };

    await press("Wed, Jan 6, 2027");
    await until(() => document.querySelector<HTMLInputElement>('.orbit-popover input[type="text"]') !== null);
    await screen.run(() => { document.querySelector<HTMLInputElement>('.orbit-popover input[type="text"]')!.focus(); });
    await screen.type("2027-02-15");
    await outsideSlip();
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

  test("the question before Delete says nothing about what may no longer be read: a hidden subtask goes unnamed, and of a hidden task neither title nor number stays", t => use(t, async ({ screen, make, open, press, until }) => {
    const says = () => screen.run(() => document.querySelector<HTMLElement>("[role=alertdialog]")!.innerText);
    const answer = (label: string, blocked: boolean) => until((label: string, blocked: boolean) => { const one = document.querySelector<HTMLElement>(".orbit-confirm-foot button:last-child"); return one?.innerText.trim() === label && (one.getAttribute("aria-disabled") === "true") === blocked; }, label, blocked);
    const [report, secret] = await make({ title: "Report on tides", subtasks: [{ title: "Secret line" }, { title: "Open line" }] });
    await open(report!);
    await press("All actions");
    await press("Delete");
    await answer("Delete all 3", false);
    ok((await says()).includes("Secret line"));
    await screen.run((key: TaskKey) => detail.hide(key), secret!);
    await answer("Delete all 2", true);
    const anew = await says();
    ok(!anew.includes("Secret line") && anew.includes("Open line") && anew.includes("Something changed after the question was asked"), anew);
    await press("I have seen it");
    await answer("Delete all 2", false);
    await screen.run((key: TaskKey) => detail.hide(key), report!);
    await answer("Delete", true);
    const left = await says();
    ok(!/Report|line|\d/.test(left) && left.includes("you may not be able to see it"), left);
    await screen.key("Escape");
    await until(() => !document.querySelector("[role=alertdialog]"));
  }, { query: "&rights" }));
});
