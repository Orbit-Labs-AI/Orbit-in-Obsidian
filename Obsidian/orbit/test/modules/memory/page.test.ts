import assert from "node:assert/strict";
import test from "node:test";
import { requests } from "../../../src/contracts/agent.ts";
import { chats, NEW, nextOf, nexts, turns } from "../../../src/contracts/alphaino.ts";
import { checkForget, createEntry, entries } from "../../../src/contracts/memory.ts";
import { createProject } from "../../../src/contracts/project.ts";
import { createTask, tasks, updateTask } from "../../../src/contracts/task.ts";
import { fields, type FieldsService } from "../../../src/contracts/editor.ts";
import { offer, type Module, type Orbit, type Setup } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { memoryActions, reviewForget, type Actions } from "../../../src/modules/memory/page/actions.ts";
import { batches, fromSelection, inItem, recentlyRemembered, sumUp, timeline } from "../../../src/modules/memory/page/presentation.ts";
import { belowComment, inDetails } from "../../../src/modules/memory/ways/beside.ts";
import { screens, state, type Screens } from "../../../src/ui/index.ts";
import { standIn } from "../detail/page/fields.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";
import { asking, around, desk, memory } from "./fixture.ts";
import { memoryView } from "../../../src/modules/memory/page/index.ts";

test("Remember this keeps the exact quote and a long selection without splitting the last character", () => {
  const words = "京".repeat(299) + "🌊" + "岸".repeat(101);
  const selected = fromSelection("task:some", "Tide", words);
  assert.equal(selected.text, "京".repeat(299));
  assert.equal(selected.details, words);
  assert.equal(selected.sources?.[0]?.words, words.slice(0, 400));
  assert.equal(fromSelection("comment:one", "Question", "Short").details, undefined);
});

test("a comment can be remembered from its own quiet acts, and nothing is drawn below it for that", async () => {
  const called: unknown[] = [], shown: ReadonlyMap<string, readonly { readonly id: string; readonly quiet?: true; run(press: undefined): Promise<void> }[]>[] = [];
  belowComment.acts!({ call: async (_: unknown, input: unknown) => { called.push(input); } } as never, ["comment:one", "comment:two"] as never, acts => { shown.push(acts); })();
  assert.equal(belowComment.draw, undefined);
  assert.deepEqual([...shown[0]!].map(([on, acts]) => [on, acts.map(one => [one.id, one.quiet])]), [["comment:one", [["remember", true]]], ["comment:two", [["remember", true]]]]);
  await shown[0]!.get("comment:two")![0]!.run(undefined);
  assert.deepEqual(called, [{ item: "comment:two" }]);
});

test("Task sources and project subjects lead back to the same entry; a summary draft names its basis", async t => {
  const here = await desk();
  t.after(() => here.close());
  const entry = await here.write({ text: "Approve the proof", sources: [{ at: "task:proof", title: "Printer" }] });
  const row = here.row(entry)!;
  assert.ok(inItem(row, "task:proof"));
  assert.ok(inItem({ ...row, about: ["project:atlas"] }, "project:atlas"));
  assert.ok(!inItem(row, "project:atlas"));
  const draft = sumUp("Atlas", [entry], "en");
  assert.equal(draft.about?.[0]?.on.to, "item");
  assert.match(draft.words!, /open/);
  assert.match(draft.words!, /sources/);
});

test("A timeline includes both ends; the agent line belongs only to its author, run and private copy", async t => {
  const here = await desk();
  t.after(() => here.close());
  const entry = await here.write("On leave");
  const row = here.row(entry)!, shown = await here.read(entry);
  const months = timeline([{ ...shown, since: "2026-12-01", until: "2027-01-08" }]);
  assert.deepEqual(months.map(one => one.month), ["2027-01", "2026-12"]);
  const made = { ...row.$.made, by: { person: "ada", agent: { id: "alphaino", session: "run:one" } } };
  const own = { ...row, $: { ...row.$, made } };
  assert.ok(recentlyRemembered(own, "ada", "run:one"));
  assert.ok(!recentlyRemembered(own, "ada", "run:two"));
  assert.ok(!recentlyRemembered(own, "lin", "run:one"));
  assert.ok(!recentlyRemembered({ ...own, $: { ...own.$, private: false } }, "ada", "run:one"));
});

test("Forget keeps the exact revisions and separates the private summaries from shared entries", async t => {
  const here = await desk();
  t.after(() => here.close());
  const a = await here.write("A"), b = await here.write({ text: "B", sources: [{ at: a, title: "A" }] });
  const { out } = await here.call(checkForget, { entries: [a] });
  const groups = batches(out.goes.map(one => ({ ...one, shared: one.entry === a })));
  assert.deepEqual(groups.map(group => group.entries), [[b], [a]]);
  assert.deepEqual(groups.map(group => group.expect), [here.revision(b), here.revision(a)]);
});

test("Private forget previews dependent summaries first, rejects a stale approval and prompts for hidden details", async t => {
  const here = await desk();
  t.after(() => here.close());
  const original = await here.write("Invoice");
  const summary = await here.write({ text: "Total", sources: [{ at: original, title: "Invoice" }] });
  const review = (entry: typeof original) => here.world.finish(reviewForget(here.me, [{ entry, revision: here.row(entry)!.$.revision }], () => {}));
  const dialog = await review(original);
  assert.ok(dialog);
  assert.deepEqual(dialog.items, ["Total", "Invoice"]);
  assert.ok(here.row(original) && here.row(summary));
  await here.correct(summary, { text: "Revised total" });
  await assert.rejects(here.world.finish(dialog.act.onPress()), { code: "changed" });
  assert.ok(here.row(original) && here.row(summary));
  const next = await review(original);
  assert.ok(next);
  await here.world.finish(next.act.onPress());
  assert.ok(!here.row(original) && !here.row(summary));
  const detailed = await here.write({ text: "Terms", details: "Do not erase without reviewing." });
  assert.ok(await review(detailed));
  assert.ok(here.row(detailed));
});

test("An explicitly chosen private sentence without dependencies still has one-press Undo and no Git warning", async t => {
  const here = await desk();
  t.after(() => here.close());
  const entry = await here.write("Single entry");
  const undo: string[] = [];
  const result = await here.world.finish(reviewForget(here.me, [{ entry, revision: here.row(entry)!.$.revision }], (_text, act, detail) => {
    assert.equal(detail, undefined);
    if (act) undo.push(act);
  }));
  assert.equal(result, undefined);
  assert.ok(!here.row(entry));
  assert.equal(undo.length, 1);
  await here.undo(undo[0]!);
  assert.equal(here.row(entry)?.text, "Single entry");
});

test("the memory page comes back with the words and the view of its tab and keeps what is typed in it", async t => {
  const here = await desk();
  t.after(() => here.close());
  await here.write("Map the coast before the tide turns.");
  await here.write("The hills are mapped in June.");
  const dom = domHost();
  const el = dom.win.document.createElement("div");
  dom.win.document.body.appendChild(el);
  const end = new AbortController(), stay = here.orbit.stay(here.me, end.signal), kept: unknown[] = [];
  const ui = { host: dom.host, here: dom.ground, note: state(null), stay: (signal: AbortSignal) => here.orbit.stay(here.me, signal), pressed: () => undefined, open: async () => {}, lines: () => [], notes: { text: async () => null, show: async () => {} } };
  const actions = { open() {}, tools: () => [], forget() {}, still() {}, replace() {}, merge() {}, rename() {}, reverse() {}, done() {} } as unknown as Actions;
  const screen = { el, host: dom.host, signal: end.signal, input: undefined, look: { search: "Map", view: "time" }, keep: (look: unknown) => { kept.push(look); }, title() {}, close() {}, pressed: () => undefined };
  memoryView({ use: () => ui } as never, () => actions)(screen as never, stay);
  const settle = async () => { for (let i = 0; i < 8; i += 1) { await here.world.run(); dom.flushFrames(); await new Promise(done => setImmediate(done)); } };
  await settle();
  assert.deepEqual(dom.errors, []);
  const field = el.querySelector<HTMLInputElement>(".orbit-page-find input");
  assert.equal(field?.value, "Map", "the words of the tab stand in the search field");
  assert.equal(el.querySelector("[role=radio][aria-checked=true]")?.textContent?.trim(), "Timeline", "the kept view is the one drawn");
  assert.deepEqual(kept.at(-1), { search: "Map", view: "time", about: "", scope: null, ended: false, look: false, agents: false });
  field!.value = "hills";
  field!.dispatchEvent(new dom.win.Event("input", { bubbles: true }));
  await settle();
  assert.deepEqual(kept.at(-1), { search: "hills", view: "time", about: "", scope: null, ended: false, look: false, agents: false });
  end.abort();
  dom.dispose();
});

class ScreenDevice extends Device {
  language: "en" | "zh" = "en";
  ui!: Screens;
  override setup(): Setup {
    const base = super.setup();
    return { ...base, language: this.language, services: [...(base.services ?? []), offer(screens, this.ui)] };
  }
}

async function screenDesk(extra: readonly Module[]) {
  const world = new World(24), dom = domHost();
  let orbit!: Orbit;
  const opened: { readonly id: string; readonly input?: unknown }[] = [];
  const ui = {
    host: dom.host, here: dom.ground, note: state(null),
    stay: (signal: AbortSignal) => orbit.stay(orbit.me, signal),
    pressed: () => undefined,
    open: async (what: { id: string }, input?: unknown) => { opened.push({ id: what.id, input }); },
    lines: () => [],
    notes: { picked: () => null, cursor: () => null, text: async () => null, show: async () => "shown" },
  };
  const device = new ScreenDevice(world, [...around, ...extra], "ada");
  device.ui = ui as unknown as Screens;
  const base = device.setup.bind(device);
  device.setup = () => {
    const one = base();
    return { ...one, services: [...(one.services ?? []), offer(fields, ((life: Parameters<typeof standIn>[0]) => standIn(life, dom.ground)) as unknown as FieldsService)] };
  };
  const here = await desk({ world, device });
  orbit = here.orbit;
  return { ...here, dom, ui, opened };
}

const clean = (node: Element | null) => (node?.textContent ?? "").replace(/\s+/g, " ").trim();

function drawMemoryPage(here: Awaited<ReturnType<typeof screenDesk>>) {
  const el = here.dom.win.document.createElement("div");
  here.dom.win.document.body.appendChild(el);
  const end = new AbortController(), one = here.orbit.stay(here.me, end.signal);
  const calls: { readonly id: string; readonly input: unknown }[] = [];
  const stay = Object.create(one, { call: { value: (operation: { readonly id: string }, input: unknown, ...rest: unknown[]) => { calls.push({ id: operation.id, input }); return (one.call as unknown as (...all: unknown[]) => Promise<unknown>)(operation, input, ...rest); } } }) as typeof one;
  const actions = memoryActions(stay, here.ui as unknown as Screens, () => assert.fail("no sharing in a private view"), () => here.world.now);
  const screen = { el, host: here.dom.host, signal: end.signal, input: {}, look: {}, keep: () => undefined, title() {}, close() {}, pressed: () => undefined };
  memoryView({ use: () => here.ui } as never, () => actions)(screen as never, stay);
  const settle = async () => { for (let i = 0; i < 8; i += 1) { await here.world.run(); here.dom.flushFrames(); await new Promise(done => setImmediate(done)); } };
  const rows = () => [...el.querySelectorAll<HTMLElement>("[role=row][data-id], [role=listitem][data-id]")].map(clean);
  const controls = (name: string) => [...here.dom.win.document.querySelectorAll<HTMLElement>("button, [role=button], [role=option], [role=radio]")].filter(one => clean(one).startsWith(name) || one.getAttribute("aria-label") === name);
  const press = async (name: string) => { const found = controls(name).at(-1); assert.ok(found, "no control " + name); found.click(); await settle(); };
  return { el, stay, actions, calls, settle, rows, controls, press, end, done: () => { end.abort(); here.dom.dispose(); } };
}

test("memory edits show the exact entries or subject before committing the change", async t => {
  for (const action of ["merge", "rename", "replace"] as const) await t.test(action, async t => {
    const here = await screenDesk([memory]);
    t.after(() => here.close());
    const first = await here.write({ text: "North Press prints the labels.", about: ["Printers"] });
    const second = await here.write("Lotus Print binds the pages.");
    const page = drawMemoryPage(here);
    t.after(() => page.done());
    await page.settle();
    const selected = [first, second].map(entry => ({ entry, revision: here.row(entry)!.$.revision }));
    if (action === "merge") page.actions.merge(selected);
    if (action === "rename") page.actions.rename("Printers", () => assert.fail("no rename before confirmation"));
    if (action === "replace") page.actions.replace(selected[0]!);
    await page.settle();
    const dialog = here.dom.win.document.querySelector<HTMLElement>(".orbit-dialog");
    assert.ok(dialog, action);
    if (action === "rename") {
      assert.match(clean(dialog), /Rename subject/);
      assert.equal(dialog.querySelector("input")?.value, "Printers");
    } else {
      assert.match(clean(dialog), /North Press prints the labels/);
      if (action === "merge") assert.match(clean(dialog), /Lotus Print binds the pages/);
      else assert.match(clean(dialog), /Record change/);
    }
    assert.deepEqual(selected.map(({ entry }) => here.row(entry)!.$.revision), selected.map(one => one.revision));
    assert.deepEqual(here.dom.errors, []);
  });
});

test("browsing memories filters by changed sources, ended entries and what agents remembered, and narrows to a subject of one's own", { tags: ["memory.browse"] }, async t => {
  const here = await screenDesk([asking, memory, ...modules.filter(({ of }) => of.id === "task")]);
  t.after(() => here.close());
  const { call, write, agent, me } = here, { project } = (await call(createProject, { name: "Atlas" })).out;
  const task = (await call(createTask, { title: "Check proof" })).out.tasks[0]!;
  const source = await write("I prefer tea.");
  await agent("run:1")(createEntry, { text: "Tea suits the afternoon.", sources: [{ at: source, title: "Drinks", words: "I prefer tea." }] });
  await write({ text: "Proof is checked.", sources: [{ at: task, title: "Proof", words: "Check proof" }] });
  await write({ text: "Approve the proof", about: [project] });
  await write({ text: "Lin reviews on Mondays.", about: ["people/Lin"] });
  await write({ text: "North Press prints the labels.", about: ["Suppliers/North Press"] });
  await write({ text: "Lotus Print prints the labels.", about: ["Suppliers/Lotus Print"], since: "2026-01-01", until: "2026-06-30" });
  await call(updateTask, { tasks: [task], set: { title: "Check the final proof" } }, { expect: me.get(tasks, task)!.$.revision });
  const page = drawMemoryPage(here);
  t.after(() => page.done());
  await page.settle();
  assert.deepEqual(here.dom.errors, []);
  const has = (text: string) => page.rows().some(one => one.includes(text));
  assert.ok(has("North Press prints the labels."), "current memories are shown");
  assert.ok(!has("Lotus Print prints the labels."), "ended entries are left out of the current view");
  await page.press("Ended");
  assert.ok(has("Lotus Print prints the labels."), "the ended filter shows what has ended");
  assert.ok(!has("North Press prints the labels."));
  await page.press("Ended");
  await page.press("Needs a look");
  assert.deepEqual(page.rows().filter(one => one.includes("Proof is checked.")).length, 1);
  assert.ok(page.rows().every(one => one.includes("Proof is checked.")), "the needs-a-look filter keeps only changed sources");
  await page.press("Needs a look");
  await page.press("New from agents");
  assert.ok(page.rows().length === 1 && has("Tea suits the afternoon."), "agents filter shows what my agents remembered since I last looked");
  await page.press("From agents");
  await page.press("Subject");
  await page.press("Choose");
  assert.deepEqual(here.dom.errors, []);
  const options = [...here.dom.win.document.querySelectorAll<HTMLElement>("[role=option]")];
  const names = options.map(clean);
  for (const name of ["Atlas", "Lin", "December 2026", "North Press"]) assert.ok(names.some(one => one.includes(name)), "subject offered: " + name);
  const pick = options.find(one => clean(one).includes("North Press"));
  assert.ok(pick);
  pick.click();
  await page.settle();
  assert.ok(page.rows().length === 1 && has("North Press prints the labels."), "the chosen subject narrows the browse");
});

test("the timeline places each entry under the months it begins and ends in", { tags: ["memory.browse"] }, async t => {
  const here = await screenDesk([memory]);
  t.after(() => here.close());
  await here.write({ text: "Map the coast before the tide turns.", since: "2026-02-03" });
  await here.write({ text: "Lotus Print prints the labels.", since: "2026-01-01", until: "2026-06-30" });
  const page = drawMemoryPage(here);
  t.after(() => page.done());
  await page.settle();
  const timelineTab = page.controls("Timeline").find(one => one.getAttribute("role") === "radio");
  assert.ok(timelineTab);
  timelineTab.click();
  await page.settle();
  const rows = page.rows();
  assert.ok(rows.some(one => one.includes("Lotus Print prints the labels.") && one.includes("Ended 2026-06-30")), "ended row shows its last day");
  assert.ok(rows.some(one => one.includes("Map the coast before the tide turns.") && one.includes("Began 2026-02-03")), "start row shows its first day");
  assert.ok(clean(page.el).includes("June 2026") && clean(page.el).includes("February 2026"), "months are named");
});

function drawPart(here: Awaited<ReturnType<typeof screenDesk>>, item: string) {
  const el = here.dom.win.document.createElement("div");
  here.dom.win.document.body.appendChild(el);
  const end = new AbortController(), stay = here.orbit.stay(here.me, end.signal);
  const screen = { el, host: here.dom.host, signal: end.signal, input: { item }, title() {}, close() {}, pressed: () => undefined };
  inDetails.draw!(screen as never, stay);
  const settle = async () => { for (let i = 0; i < 8; i += 1) { await here.world.run(); here.dom.flushFrames(); await new Promise(done => setImmediate(done)); } };
  const button = (name: string) => [...el.querySelectorAll<HTMLElement>("button, [role=button]")].find(one => clean(one).startsWith(name) || one.getAttribute("aria-label") === name);
  return { el, screen, settle, button, end, done: () => end.abort() };
}

test("a blank memory keeps both optional dates behind Add details even without a project", { tags: ["memory.write"] }, async t => {
  const here = await screenDesk([memory]);
  t.after(() => here.close());
  const page = drawMemoryPage(here);
  t.after(() => page.done());
  await page.settle();
  await page.press("Add memory");
  const blank = here.dom.win.document.querySelector<HTMLElement>(".orbit-dialog");
  assert.ok(blank);
  assert.doesNotMatch(clean(blank), /an unknown day|no last day/);
  assert.ok(blank.querySelector('[placeholder="Details (optional)"]'));
  const addDetails = [...blank.querySelectorAll("button")].find(one => clean(one) === "Add details");
  assert.ok(addDetails);
  addDetails.click();
  await page.settle();
  const menu = here.dom.win.document.querySelector(".orbit-menu")!;
  assert.match(clean(menu), /Since/);
  assert.match(clean(menu), /Until/);
  here.dom.pressKey("Escape");
  await page.settle();
  assert.deepEqual(here.dom.errors, []);
});

test("a project shows the memories about it and a task those that came from it, and a new entry can be written there", { tags: ["memory.in-item"] }, async t => {
  const here = await screenDesk([memory, ...modules.filter(({ of }) => of.id === "task")]);
  t.after(() => here.close());
  const { call, write, me } = here;
  const atlas = (await call(createProject, { name: "Atlas" })).out.project, other = (await call(createProject, { name: "Other" })).out.project;
  const task = (await call(createTask, { title: "Print the proof", description: "Send it to the harbour." })).out.tasks[0]!;
  await write({ text: "Approve the proof", about: [atlas] });
  await write({ text: "Label the crates", about: [other] });
  await write({ text: "Proof needs a signature", sources: [{ at: task, title: "Print", words: "Print the proof" }] });
  const project = drawPart(here, atlas);
  t.after(() => project.done());
  await project.settle();
  assert.deepEqual(here.dom.errors, []);
  assert.ok(clean(project.el).includes("Approve the proof"));
  assert.ok(!clean(project.el).includes("Label the crates"), "a memory of another project does not appear");
  assert.ok(!clean(project.el).includes("Proof needs a signature"), "a task's memory does not appear on the project");
  const count = [...me.all(entries)].length;
  project.button("Add memory")!.click();
  await project.settle();
  const blank = here.dom.win.document.querySelector<HTMLElement>(".orbit-dialog");
  assert.ok(blank, "the page for a new memory opens");
  const field = blank.querySelector<HTMLTextAreaElement>("textarea.standin-field");
  assert.ok(field, "the words of the new entry can be typed");
  assert.match(field.getAttribute("placeholder") ?? "", /What should be remembered\?/);
  field.value = "The proof is ready";
  field.dispatchEvent(new here.dom.win.Event("input", { bubbles: true }));
  await project.settle();
  const create = [...blank.querySelectorAll<HTMLElement>("button, [role=button]")].find(one => clean(one) === "Create");
  assert.ok(create, "the new entry can be written");
  create.click();
  await project.settle();
  assert.equal([...me.all(entries)].length, count + 1);
  assert.ok([...me.all(entries)].some(row => row.text === "The proof is ready" && row.about.includes(atlas)), "the new entry belongs to the project");
  const fromTask = drawPart(here, task);
  t.after(() => fromTask.done());
  await fromTask.settle();
  assert.ok(clean(fromTask.el).includes("Proof needs a signature"));
  assert.ok(!clean(fromTask.el).includes("Approve the proof"));
  assert.ok(!clean(fromTask.el).includes("Label the crates"));
  fromTask.button("Add memory")!.click();
  await fromTask.settle();
  assert.deepEqual(here.dom.errors, []);
  const remember = [...here.dom.win.document.querySelectorAll<HTMLElement>(".orbit-dialog button, .orbit-dialog [role=button]")].find(one => clean(one) === "Remember");
  assert.ok(remember, "the words of the task become a new memory");
  remember.click();
  await fromTask.settle();
  assert.ok([...me.all(entries)].some(row => row.text.includes("Print the proof") && row.sources.some(one => one.at === task)), "an entry written from the task keeps its source");
});

test("Sum up opens a draft question in chat about the chosen memories or the current page and sends nothing", { tags: ["memory.sum-up"] }, async t => {
  const here = await screenDesk([memory, ...modules.filter(({ of }) => of.id === "alphaino")]);
  t.after(() => here.close());
  const first = await here.write("Map the coast before the tide turns.");
  const second = await here.write("The hills are mapped in June.");
  const page = drawMemoryPage(here);
  t.after(() => page.done());
  await page.settle();
  assert.deepEqual(here.dom.errors, []);
  assert.equal(page.rows().length, 2);
  await page.press("Sum up");
  const sent = page.calls.filter(one => one.id === "alphaino.open-new");
  assert.equal(sent.length, 1);
  const input = sent[0]!.input as { words?: string; about?: readonly { on: { to: string; item: string } }[] };
  assert.match(input.words ?? "", /Summarize “Memory”/);
  assert.match(input.words ?? "", /settled/);
  assert.deepEqual(input.about?.map(one => one.on.to === "item" ? one.on.item : "").sort(), [first, second].sort());
  assert.ok(here.opened.some(one => one.id === "alphaino.chat"), "the chat opens");
  const draft = here.me.get(nexts, nextOf(NEW))!;
  assert.deepEqual(draft.about.map(one => one.on.to === "item" ? one.on.item : "").sort(), [first, second].sort());
  assert.deepEqual([[...here.me.all(chats)].length, [...here.me.all(turns)].length, [...here.me.all(requests)].length], [0, 0, 0], "nothing was sent");
  const pick = page.el.querySelector<HTMLElement>("[role=row][data-id] [data-pick]");
  assert.ok(pick);
  const chosen = pick.closest<HTMLElement>("[data-id]")!.dataset["id"]!;
  pick.click();
  await page.settle();
  await page.press("Sum up");
  const again = page.calls.filter(one => one.id === "alphaino.open-new").at(-1)!.input as { about?: readonly { on: { to: string; item?: string } }[] };
  assert.deepEqual(again.about?.map(one => one.on.to === "item" ? one.on.item : ""), [chosen], "only the chosen memory goes into the draft");
  assert.deepEqual(here.me.get(nexts, nextOf(NEW))!.about.map(one => one.on.to === "item" ? one.on.item : ""), [chosen]);
  assert.deepEqual([[...here.me.all(chats)].length, [...here.me.all(turns)].length, [...here.me.all(requests)].length], [0, 0, 0], "still nothing was sent");
});
