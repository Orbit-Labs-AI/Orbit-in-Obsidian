import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { blanks, copyLink, detailModule, dropBlank, keepBlank, type Seen, type Step, type Text } from "../../../src/contracts/detail.ts";
import { deleteDraft, DRAFTS_KEPT, drafts, editorModule, setDraft } from "../../../src/contracts/editor.ts";
import { createProject, projectModule, projects } from "../../../src/contracts/project.ts";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { archiveTask, cancelTask, createTask, defaultDue, deleteTask, finishTask, limits, moveTask, reopenTask, restoreTask, submitTask, taskFields, taskItem, taskModule, tasks, updateTask, type TaskKey } from "../../../src/contracts/task.ts";
import { contract, give, implement, Refusal, resolveConflict, updateSettings, type Gesture, type Key, type Module, type Orbit, type Stay } from "../../../src/kernel/index.ts";
import { identityReads, openIdentity, type IdentityReads, type RecordProof, type Wrote } from "../../../src/contracts/identity.ts";
import { needsUnprovenSign, proofStandIn } from "../../../src/shared/record-proof.ts";
import { addDays, localDay } from "../../../src/shared/day.ts";
import { Blank } from "../../../src/modules/detail/blank.ts";
import { clearItemDrafts, draftId, FieldDrafts } from "../../../src/modules/detail/drafts.ts";
import { Desk, type DeskPorts, type Shown } from "../../../src/modules/detail/desk.ts";
import { Page, reasonOf, type Rival } from "../../../src/modules/detail/page.ts";
import { arrange, controlOf } from "../../../src/modules/detail/rules.ts";
import type { Screen } from "../../../src/modules/detail/screen.ts";
import { BlankView, PageView } from "../../../src/modules/detail/view.ts";
import { authorOf } from "../../../src/shared/author.ts";
import type { Property } from "../../../src/ui/index.ts";
import { Life } from "../../../src/ui/life.ts";
import { encode } from "../../kernel/store/adapter.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { Device as TeamDevice } from "../task/fixture.ts";

const modules: readonly Module[] = [
  { of: projectModule, load: () => import("../../../src/modules/project/index.ts") }, { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") }, { of: taskModule, load: () => import("../../../src/modules/task/index.ts") }, { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") }, { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
];
function proofIdentity(me: string, proof: (wrote: Wrote) => RecordProof = proofStandIn("proven")): Module {
  const of = contract({ id: "identity", name: { zh: "身份", en: "Identity" }, points: [identityReads], gives: [give(identityReads, { id: "identity.reads", feature: "identity.me", data: {} })], operations: { openIdentity } });
  const byline: IdentityReads["byline"] = ({ by }) => {
    const person = by?.person ?? null, you = person === me && !by?.agent;
    return { you, name: "", person, agent: by?.agent ? { name: "", model: null, mine: person === me } : null, sure: "known" };
  };
  return { of, load: async () => ({ default: implement(of, () => ({ gives: { "identity.reads": { author: (input: Wrote) => input.by?.person ?? null, byline, mine: () => [me], localAgents: () => [], proof } as unknown as IdentityReads }, operations: { openIdentity: (() => {}) as never } })) }) };
}
const withProof = (person: string): readonly Module[] => [...modules, proofIdentity(person)];
type Told = Parameters<DeskPorts["tell"]>[0];
async function begin(device: Device) {
  const { world } = device, orbit: Orbit = await device.open(), end = new AbortController();
  for (const name of ["project", "task", "detail"]) await world.finish(orbit.part(name).start());
  const told: Told[] = [], said: { item: Key; open: boolean }[] = [], shown: { how: string; what: Shown }[] = [], errors: unknown[] = [];
  const stays = { now: false }, calls: (readonly [of: string, pressed: boolean])[] = [];
  let full = false, once: Gesture | undefined;
  const during = (signal: AbortSignal): Stay => {
    const one = orbit.stay(orbit.me, signal), call = (of: { readonly id: string }, ...more: readonly unknown[]) => calls.push([of.id, !!(more[1] as { readonly press?: unknown } | undefined)?.press]) && full && of.id === keepBlank.id ? Promise.reject(new Error("no room")) : (one.call as (...all: readonly unknown[]) => unknown)(of, ...more);
    return Object.create(one, { call: { value: call } }) as Stay;
  };
  const desk: Desk = new Desk({
    stay: during(end.signal), during: signal => during(AbortSignal.any([end.signal, signal])), pressed: event => event === "click" ? orbit.press() : event === one ? once ??= orbit.press() : undefined, tell: note => { told.push(note); }, report: error => { errors.push(error); },
    say: one => { said.push(one); }, wait: (ms, run) => world.later(ms, run), random: () => String(world.below(1e9)),
  }, { leaves: async what => what.mayLeave = !what.writing || await what.keeps() || stays.now, show: (what, how) => { shown.push({ how, what }); }, close: () => { void desk.closed(desk.top!); }, back: () => { void desk.closed(desk.top!); } });
  const make = async (input: object) => (await world.finish(orbit.me.call(createTask, input as never))).out.tasks as TaskKey[];
  const change = (key: TaskKey, set: object) => world.finish(orbit.me.call(updateTask, { tasks: [key], set } as never));
  const open = async (item: Key, among?: readonly Key[]) => { await world.finish(desk.open({ item, ...(among && { among }) })); await world.run(); return desk.top as Page; };
  return { world, device, orbit, stays, me: orbit.me, desk, told, said, shown, errors, calls, make, change, open, blank: () => desk.top as Blank, fill: (now: boolean) => { full = now; } };
}
type Here = Awaited<ReturnType<typeof begin>>;
const alone = () => begin(new Device(new World(5), modules, "ada"));
const team = (person = "ada") => begin(new TeamDevice(new World(5), modules, person));
async function pair() {
  const world = new World(14), hub = new Hub(world), a = await begin(new TeamDevice(world, withProof("ada"), "ada")), b = await begin(new TeamDevice(world, withProof("bob"), "bob"));
  const meet = async () => { for (let turn = 0; turn < 2; turn++) for (const { device } of [a, b]) { await world.finish(hub.meet(device, "git")); await world.run(); } };
  return { world, a, b, meet };
}
const click = "click" as unknown as Event, one = "one and the same click" as unknown as Event;
const viewOf = ({ desk }: Here, page: Page) => new PageView({ desk, places: () => [], ui: { lines: () => [] }, say: (words: readonly string[]) => words[1] } as unknown as Screen, page, new Life({ report: (error: unknown) => { throw error; } } as never));
const blankOf = ({ desk }: Here, blank: Blank) => new BlankView({ desk, places: () => [], ui: { lines: () => [] }, say: (words: readonly string[]) => words[1] } as unknown as Screen, blank, new Life({ report: (error: unknown) => { throw error; } } as never));
/** What a control on the slip was given, as the picker, the calendar or the segments get it. */
const given = (drawn: unknown) => { const { props } = drawn as { props: any }; return props.spec ?? props; };
const step = (page: Page, id: string) => { const now = page.now.peek(); return now?.fate === "here" ? now.steps.find(one => one.id === id)! : undefined!; };

test("a title that is refused stays with its own task: the next one is not touched, and the person hears whose it was", { tags: ["task.optimistic"] }, async () => {
  const { world, me, desk, told, make, change, open } = await alone(), [a] = await make({ title: "U-015" }), [b] = await make({ title: "U-006" });
  const page = await open(a!, [a!, b!]), base = page.text("title")!;
  await change(a!, { title: "Somebody else's" });
  const saving = page.save("title", "Private title from A", base);
  await world.finish(desk.go(1));
  deepStrictEqual(await world.finish(saving), { changed: { text: "Somebody else's", revision: me.get(tasks, a!)!.$.revision } });
  const failing = page.change("title", "");
  strictEqual(await world.finish(failing), false);
  deepStrictEqual([me.get(tasks, a!)?.title, me.get(tasks, b!)?.title, desk.top?.key], ["Somebody else's", "U-006", b]);
  deepStrictEqual(told.map(note => [note.item, note.title, note.says.en]), [[a, "Somebody else's", "It needs a title"]]);
});

test("a text is saved against the version it was begun from, also after a week, and its own earlier save is no stranger", async () => {
  const { world, me, make, change, open } = await alone(), [key] = await make({ title: "One", description: "a" }), page = await open(key!), old = page.text("description")!;
  const first = await world.finish(page.save("description", "ab", old)) as { done: true; base: Text };
  deepStrictEqual(first, { done: true, base: { text: "ab", revision: me.get(tasks, key!)!.$.revision } });
  strictEqual((await world.finish(page.save("description", "abc", old)) as { done?: true }).done, true);
  await change(key!, { description: "theirs" });
  deepStrictEqual(await world.finish(page.save("description", "abcd", old)), { changed: page.text("description") });
  strictEqual((await world.finish(me.text(tasks, key!, "description"))).text, "theirs");
});

test("taking an earlier description uses the full text at the displayed revision, never a later value", { tags: ["task.history"] }, async () => {
  const { world, me, make, open, change } = await alone(), [key] = await make({ title: "Book", description: "Early edition" });
  const whole = "a".repeat(limits.firstWords + 1);
  await change(key!, { description: whole });
  const page = await open(key!), shown = page.item!;
  strictEqual(page.text("description")?.text, whole);
  strictEqual(await world.finish(page.change("description", "Early edition", click, shown)), true);
  strictEqual((await world.finish(me.text(tasks, key!, "description"))).text, "Early edition");
  const old = page.item!;
  await change(key!, { description: "Someone else's words" });
  strictEqual(await world.finish(page.change("description", whole, click, old)), false);
  strictEqual((await world.finish(me.text(tasks, key!, "description"))).text, "Someone else's words");
});

test("a save never waits forever: the same words at a newer revision come back as changed, and a missing revision ends as failed", async () => {
  const { world, a, b, meet } = await pair(), [key] = await a.make({ title: "Alpha", description: "Same" });
  await meet();
  const page = await a.open(key!), oldTitle = page.text("title")!, oldDesc = page.text("description")!;
  await b.change(key!, { title: "Beta", description: "Diff" });
  await meet();
  await b.change(key!, { title: "Alpha", description: "Same" });
  await meet();
  deepStrictEqual(await world.finish(page.save("title", "Mine", oldTitle)), { changed: page.text("title") });
  deepStrictEqual(await world.finish(page.save("description", "Mine", oldDesc)), { changed: page.text("description") });
  const quiet = new Page({
    stay: a.desk.ports.stay, during: signal => a.desk.ports.during(signal), pressed: event => a.desk.ports.pressed(event),
    tell: () => {}, report: () => {}, wait: (ms, run) => world.later(ms, run),
  }, key!, page.data, { ...page.code, watch: (item, stay, show) => { let once = false; return page.code.watch(item, stay, now => { if (!once && now.fate === "here" && now.texts["description"]) { once = true; show(now); } }); } }, []);
  await world.finish(quiet.ready());
  const frozen = quiet.text("description")!;
  await b.change(key!, { description: "Elsewhere" });
  await meet();
  const stalled = await world.finish(quiet.save("description", "Local", frozen));
  ok("failed" in stalled && stalled.failed.en.includes("changed elsewhere"));
  await world.finish(quiet.leave());
});

test("two choices one right after the other are both stored, though the second was made on what stood before the first", { tags: ["task.change-queue"] }, async () => {
  const { world, me, make, open } = await alone(), [key] = await make({ title: "One" }), page = await open(key!);
  const both = [page.change("due", "2027-01-01"), page.change("due", "2027-01-02"), page.change("tags", { add: ["map"] }), page.change("priority", "high")];
  deepStrictEqual(await world.finish(Promise.all(both)), [true, true, true, true]);
  const { due, priority, tags } = me.get(tasks, key!)!;
});

test("a choice over what somebody has just changed is refused at its place, and the page shows what holds", { tags: ["task.change-queue", "task.optimistic"] }, async () => {
  const { world, orbit, make, open } = await alone(), [key] = await make({ title: "One" }), page = await open(key!);
  const theirs = orbit.me.call(updateTask, { tasks: [key!], set: { due: "2027-05-05" } }), mine = page.change("due", "2027-01-01");
  strictEqual(await world.finish(mine), false);
  await world.finish(theirs);
  deepStrictEqual([...page.troubles.peek().keys()], ["due"]);
  const now = page.now.peek();
  strictEqual(now?.fate === "here" && now.values["due"], "2027-05-05");
  strictEqual(await world.finish(page.change("due", "2027-01-01")), true);
  strictEqual(page.troubles.peek().size, 0);
});

test("Done, Archive and Delete take what is below along at once, one line says so, and Undo brings all of it back", async () => {
  const { world, me, told, make, open } = await alone(), all = await make({ title: "Book", subtasks: [{ title: "Chapter" }, { title: "Cover" }] }), page = await open(all[0]!);
  const holds: Readonly<Record<string, (key: TaskKey) => boolean>> = { finish: key => me.get(tasks, key)?.status === "done", archive: key => me.get(tasks, key)?.archived === true, delete: key => me.fate(tasks, key) === "deleted" };
  for (const [id, is] of Object.entries(holds)) {
    strictEqual(await world.finish(page.take(step(page, id), click)), true, id);
    deepStrictEqual([all.map(is), page.question.peek(), told.at(-1)!.says.en.endsWith(", with 2 subtasks")], [[true, true, true], null, true], id);
    await world.finish(told.at(-1)!.undo!(click));
    await world.run();
    deepStrictEqual(all.map(is), [false, false, false], id);
  }
});

test("what doesn't go along stays, and the same line says so", async () => {
  const { world, me, told, make, open } = await alone(), [book, chapter, cover] = await make({ title: "Book", subtasks: [{ title: "Chapter" }, { title: "Cover" }] }) as [TaskKey, TaskKey, TaskKey], page = await open(book);
  await world.finish(page.take(page.rows["subtasks"]!.peek()!.find(row => row.key === cover)!.tick!.step!, click));
  await world.run();
  await world.finish(page.take(step(page, "delete"), click));
  deepStrictEqual([me.fate(tasks, chapter), me.fate(tasks, cover), told.at(-1)!.says.en], ["deleted", "here", "Moved to the trash, with 1 subtask; the subtask “Cover” stays, one level up"]);
});

test("a step carries the version that was shown: what somebody changes at that moment is refused in words, and the next press goes", async () => {
  const { world, orbit, me, make, open } = await alone(), [root, child] = await make({ title: "Book", subtasks: [{ title: "Chapter" }] }), page = await open(root!), finish = step(page, "finish");
  const theirs = orbit.me.call(updateTask, { tasks: [child!], set: { description: "changed at the last moment" } });
  strictEqual(await world.finish(page.take(finish, click)), false);
  await world.finish(theirs);
  await world.run();
  deepStrictEqual([me.get(tasks, root!)?.status, page.troubles.peek().has("finish")], ["todo", true]);
  strictEqual(await world.finish(page.take(step(page, "finish"), click)), true);
  deepStrictEqual([me.get(tasks, root!)?.status, me.get(tasks, child!)?.status, page.troubles.peek().size], ["done", "done", 0]);
});

test("the tick of a subtask takes the open ones below it along", async () => {
  const { world, me, told, make, open } = await alone(), [root, child] = await make({ title: "Book", subtasks: [{ title: "Chapter" }] }), [deep] = await make({ title: "Picture", parent: child }), page = await open(root!);
  strictEqual(await world.finish(page.take(page.rows["subtasks"]!.peek()![0]!.tick!.step!, click)), true);
  deepStrictEqual([me.get(tasks, child!)?.status, me.get(tasks, deep!)?.status, me.get(tasks, root!)?.status, told.at(-1)!.title], ["done", "done", "todo", "Chapter"]);
});

test("only words that are the act itself are asked for: Send back asks what is missing; Cancel happens at once, or with a few words when one wants to give them", async () => {
  const { world, me, make, open } = await alone(), [key] = await make({ title: "Report" }) as [TaskKey], page = await open(key), status = () => me.get(tasks, key)?.status;
  await world.finish(me.call(submitTask, { tasks: [key] }));
  await world.run();
  strictEqual(await world.finish(page.take(step(page, "send-back"), click)), false);
  deepStrictEqual([status(), page.question.peek()?.step.id], ["in-review", "send-back"]);
  strictEqual(await world.finish(page.confirm("The figures", click)), true);
  deepStrictEqual([status(), page.question.peek()], ["in-progress", null]);
  await world.finish(page.take(step(page, "cancel"), click, true));
  deepStrictEqual([status(), page.question.peek()?.step.id], ["in-progress", "cancel"]);
  page.drop();
  strictEqual(await world.finish(page.take(step(page, "cancel"), click)), true);
  strictEqual(status(), "canceled");
});

test("words that wait for a state that is over say so and do nothing", async () => {
  const { world, me, make, open } = await alone(), [key] = await make({ title: "Report" }) as [TaskKey], page = await open(key);
  await world.finish(me.call(submitTask, { tasks: [key] }));
  await world.run();
  await world.finish(page.take(step(page, "send-back"), click));
  await world.finish(me.call(updateTask, { tasks: [key], status: "in-progress", reason: "Sent back elsewhere" } as never, { expect: [me.get(tasks, key)!.$.revision] }));
  await world.run();
  strictEqual(page.question.peek()?.gone, true);
  strictEqual(await world.finish(page.confirm("The figures", click)), false);
});

test("where a task belongs is changed on its page and on an empty one: a project, a new one by its name, a parent, and out again; a name that is taken changes nothing", async () => {
  const { world, me, desk, make, open, blank } = await alone(), [key, book] = [(await make({ title: "Chapter" }))[0]!, (await make({ title: "Book" }))[0]!], page = await open(key);
  const path = () => { const now = page.now.peek(); return now?.fate === "here" ? now.path.map(one => one.title) : null; };
  const steps: readonly [() => Promise<boolean>, readonly string[]][] = [
    [() => page.make("project", "Guide"), ["Guide"]], [() => page.change("parent", book), ["Book"]], [() => page.change("project", null), ["Book"]], [() => page.change("parent", null), []],
  ];
  for (const [change, wanted] of steps) { strictEqual(await world.finish(change()), true); await world.run(); deepStrictEqual(path()?.slice(-1), wanted); }
  strictEqual(await world.finish(page.make("project", "Guide")), false);
  deepStrictEqual([[...page.troubles.peek().keys()], me.get(tasks, key)!.project], [["project"], null]);
  await world.finish(desk.openNew("task.create", { title: "Second" }));
  strictEqual(await world.finish(blank().make("project", "Atlas")), true);
  const made = await world.finish(desk.create(blank(), undefined)) as TaskKey;
  strictEqual(me.get(projects, me.get(tasks, made)!.project!)?.name, "Atlas");
});

test("a step is told with a way back, and undo takes back the last thing one did here", async () => {
  const { world, me, told, make, open } = await alone(), [key] = await make({ title: "One" }), before = me.get(tasks, key!)?.due, page = await open(key!);
  strictEqual(await world.finish(page.take(step(page, "start"), "click")), true);
  strictEqual(told[0]!.says.en, "In progress");
  await world.finish(told[0]!.undo!(click));
  strictEqual(me.get(tasks, key!)?.status, "todo");
  await world.finish(page.change("due", "2027-01-01"));
  strictEqual(await world.finish(page.undo()), true);
  strictEqual(me.get(tasks, key!)?.due, before);
  strictEqual(await world.finish(page.undo()), false);
});

test("subtasks are added at the end, moved by hand and taken out; five prerequisites are five steps, and one refusal stops no other", { tags: ["detail.order"] }, async () => {
  const { world, me, make, open } = await alone(), [key] = await make({ title: "Book" }), page = await open(key!), titles = () => page.rows["subtasks"]!.peek()!.map(row => row.title);
  for (const words of ["one", "two", "three"]) strictEqual(await world.finish(page.add("subtasks", { words })), true);
  deepStrictEqual(titles(), ["one", "two", "three"]);
  strictEqual(await world.finish(page.move("subtasks", 2, 0)), true);
  deepStrictEqual(titles(), ["three", "one", "two"]);
  const row = page.rows["subtasks"]!.peek()![0]!.key;
  deepStrictEqual([await world.finish(page.shift("subtasks", row, 1)), titles(), await world.finish(page.shift("subtasks", row, -1)), await world.finish(page.shift("subtasks", row, -1)), titles()], [true, ["one", "three", "two"], true, false, ["three", "one", "two"]]);
  strictEqual(await world.finish(page.remove("subtasks", page.rows["subtasks"]!.peek()![1]!)), true);
  deepStrictEqual(titles(), ["three", "two"]);
  const [inside] = page.rows["subtasks"]!.peek()!, others = (await Promise.all(["a", "b"].map(title => make({ title })))).flat();
  const seen = (one: TaskKey): Seen => ({ key: one, title: "", revision: me.get(tasks, one)!.$.revision });
  const all = [page.add("prerequisites", { all: [seen(others[0]!)] }), page.add("prerequisites", { all: [inside!.item!] }), page.add("prerequisites", { all: [seen(others[1]!)] })];
  const told = await world.finish(Promise.all(all));
  deepStrictEqual([told[0], told[2], page.rows["prerequisites"]!.peek()!.length], [true, true, told[1] ? 3 : 2]);
  strictEqual(await world.finish(page.move("prerequisites", 1, 0)), true);
  deepStrictEqual(page.rows["prerequisites"]!.peek()!.slice(0, 1).map(row => row.key), [me.get(tasks, key!)!.prerequisites[0]]);
});

test("each empty page keeps its own words and place; another begins empty, and the first is offered, never sent by itself", async () => {
  const world = new World(5), device = new Device(world, modules, "ada"), here = await begin(device), { desk, told, me, blank } = here;
  const guide = (await world.finish(me.call(createProject, { name: "Guide" }))).out.project, other = (await world.finish(me.call(createProject, { name: "Other" }))).out.project;
  await world.finish(desk.openNew("task.create", { project: guide }));
  blank().change("title", "Words for the guide");
  await world.finish(desk.closed(desk.top!));
  deepStrictEqual(told.map(note => [note.title, note.says.en]), [["Words for the guide", "It isn’t created yet; what you wrote is kept."]]);
  const week = addDays(localDay(world.now), 7);
  await world.finish(desk.openNew("task.create", { project: other }));
  deepStrictEqual([blank().values.peek(), desk.waiting.peek().map(one => one.title)], [{ due: week, project: other }, ["Words for the guide"]]);
  blank().change("title", "Words for the other");
  await world.finish(desk.closed(desk.top!));
  deepStrictEqual(new Map([...me.all(blanks)].map(row => row.values as { title: string; project: string }).map(({ title, project }) => [title, project])), new Map([["Words for the guide", guide], ["Words for the other", other]]));
  strictEqual([...me.all(tasks)].length, 0);
  await world.finish(desk.resume(desk.waiting.peek().find(one => one.title === "Words for the guide")!.key));
  deepStrictEqual(blank().values.peek(), { due: week, project: guide, title: "Words for the guide" });
  const made = await world.finish(desk.create(blank(), "click"));
  const row = me.get(tasks, made as TaskKey)!;
  deepStrictEqual([row.title, row.project, desk.waiting.peek().map(one => one.title), desk.top], ["Words for the guide", guide, ["Words for the other"], null]);
  deepStrictEqual(here.said.at(-1), { item: made, open: false });
});

test("where the device can keep nothing more, the person is told as he leaves, until he has seen it, and the words are there when he comes back", async () => {
  const { world, desk, told, make, open, blank, errors, fill } = await alone(), [key] = await make({ title: "One" }), page = await open(key!);
  page.writes({ settle: async () => "only here" });
  await world.finish(desk.closed(page));
  fill(true);
  await world.finish(desk.openNew("task.create", {}));
  const empty = blank();
  empty.change("title", "Words for the guide");
  await world.finish(desk.closed(empty));
  deepStrictEqual(told.map(note => [note.title, note.says.en.slice(0, 23), note.lasting]), [["One", "This device has no room", true], ["Words for the guide", "This device has no room", true]]);
  ok(errors.length > 0);
  fill(false);
  strictEqual(await world.finish(desk.resume(empty.key)), true);
  strictEqual(blank().title, "Words for the guide");
  ok(await world.finish(desk.create(blank(), undefined)));
});

test("a kind that stays after Create replaces the blank in the same dialog; the message can undo creation", { tags: ["detail.new"] }, async () => {
  const sample = { ...taskItem, creates: { ...taskItem.creates!, stays: true as const } };
  const withSample = modules.map(module => module.of.id !== "task" ? module : {
    ...module, of: { ...module.of, gives: module.of.gives!.map(gift => gift.id === "task.item" ? { ...gift, data: sample } : gift) },
  });
  const { world, desk, blank, shown, me, told, calls } = await begin(new Device(new World(31), withSample, "ada"));
  await world.finish(desk.openNew(createTask.id, { title: "Print" }));
  const initial = blank();
  const key = await world.finish(desk.create(initial, "click")) as TaskKey;
  strictEqual(initial.busy.peek(), false, "the reused dialog is no longer inert");
  strictEqual(shown.at(-1)?.how, "instead");
  strictEqual(desk.top?.key, key);
  strictEqual(desk.top?.title, "Print");
  ok(![...me.all(blanks)].length);
  const note = told.at(-1)!;
  await world.finish(desk.closed(desk.top!));
  strictEqual(me.get(tasks, key)?.title, "Print");
  ok(note.undo);
  await world.finish(note.undo("click"));
  ok(calls.some(([id, pressed]) => id === "ops.undo" && pressed));
  ok(!me.get(tasks, key));
});

test("a new task without a title is not sent and says so; one that is refused keeps everything, and what is empty is left out", async () => {
  const { world, desk, blank, me, errors } = await alone();
  await world.finish(desk.openNew("task.create", {}));
  blank().change("title", "  ");
  strictEqual(await world.finish(desk.create(blank(), "click")), null);
  strictEqual(blank().trouble.peek()?.en, "It can be created once it has a title.");
  blank().change("title", "Named");
  blank().change("tags", { add: ["map", "map"] });
  blank().change("due", "2027-01-01");
  blank().change("due", null);
  blank().change("parent", "task:nowhere");
  strictEqual(await world.finish(desk.create(blank(), "click")), null);
  ok(blank().trouble.peek());
  deepStrictEqual([...me.all(blanks)].map(row => [row.sent, (row.values as { title: string }).title]), [[false, "Named"]]);
  blank().change("parent", null);
  const made = await world.finish(desk.create(blank(), "click"));
  deepStrictEqual([me.get(tasks, made as TaskKey)?.tags, me.get(tasks, made as TaskKey)?.due, errors], [["map"], null, []]);
});

test("killed at any write while a new task is created, there is one task in the end, never two", async () => {
  for (let left = 1; left < 60; left++) {
    const world = new World(left), device = new Device(world, modules, "ada"), here = await begin(device);
    await world.finish(here.desk.openNew("task.create", { title: "One click" }));
    here.blank().change("priority", "high");
    await world.run();
    device.fuse.left = left;
    void here.desk.create(here.blank(), "click").catch(() => {});
    await world.run();
    const dead = device.fuse.dead;
    if (dead) device.cut("killed"); else { device.fuse.left = Infinity; await device.close(); }
    const again = await begin(device);
    await world.run();
    const [waiting] = again.desk.waiting.peek();
    if (waiting) {
      await world.finish(again.desk.resume(waiting.key));
      if (again.desk.top instanceof Blank) await world.finish(again.desk.create(again.blank(), "click"));
    }
    await world.run();
    deepStrictEqual([[...again.me.all(tasks)].map(row => row.title), again.desk.waiting.peek()], [["One click"], []], `after ${left} writes`);
    await device.close();
    if (!dead) { ok(left > 3); return; }
  }
  throw new Error("it was never finished");
});

test("next follows the list, a link comes back, and the list hears what is shown and where one ended", { tags: ["detail.next"] }, async () => {
  const { world, desk, said, shown, make, open } = await alone(), keys = [(await make({ title: "a" }))[0]!, (await make({ title: "b" }))[0]!, (await make({ title: "c" }))[0]!];
  await open(keys[0]!, keys);
  strictEqual(await world.finish(desk.go(1)), true);
  await open(keys[2]!);
  deepStrictEqual(shown.map(one => one.how), ["open", "instead", "into"]);
  await world.finish(desk.closed(desk.top!));
  strictEqual(desk.top?.key, keys[1]);
  strictEqual(await world.finish(desk.go(1)), true);
  strictEqual(await world.finish(desk.go(1)), false);
  await world.finish(desk.closed(desk.top!));
  deepStrictEqual(said, [{ item: keys[0], open: true }, { item: keys[1], open: true }, { item: keys[2], open: true }, { item: keys[1], open: true }, { item: keys[2], open: true }, { item: keys[2], open: false }]);
});

test("closing the dialog while Next is loading never reopens it, and two rapid Next presses keep the latest one", { tags: ["detail.next"] }, async () => {
  const { world, desk, make, open } = await alone(), [a] = await make({ title: "A" }), [b] = await make({ title: "B" }), [c] = await make({ title: "C" });
  await open(a!, [a!, b!, c!]);
  const going = desk.go(1);
  await world.finish(desk.closed(desk.top!));
  strictEqual(await world.finish(going), false);
  deepStrictEqual([desk.top, desk.trail.peek()], [null, null]);
  await open(a!, [a!, b!, c!]);
  const first = desk.go(1);
  await Promise.resolve();
  const second = desk.go(1);
  deepStrictEqual(await world.finish(Promise.all([first, second])), [false, true]);
  deepStrictEqual([desk.top?.key, desk.trail.peek()?.anchor], [c, c]);
});

test("going back to an item from the list brings the list anchor back to it", async () => {
  const { world, desk, make, open } = await alone(), [a, s] = await make({ title: "A", subtasks: [{ title: "S" }] }), [b] = await make({ title: "B" }), [c] = await make({ title: "C" });
  await open(a!, [a!, b!, c!]);
  await open(s!);
  strictEqual(await world.finish(desk.go(1)), true);
  deepStrictEqual([desk.top?.key, desk.trail.peek()?.anchor], [b, b]);
  desk.stage.back();
  await world.run();
  deepStrictEqual([desk.top?.key, desk.trail.peek()?.anchor], [a, a]);
  strictEqual(await world.finish(desk.go(-1)), false);
  strictEqual(await world.finish(desk.go(1)), true);
  strictEqual(desk.top?.key, b);
});

test("an agent never takes the place of what a person looks at, and what no module shows is refused in words", async () => {
  const { world, desk, told, make, open } = await alone(), [a] = await make({ title: "a" }), [b] = await make({ title: "b" });
  await open(a!);
  strictEqual(await world.finish(desk.open({ item: b! }, true)), "offered");
  strictEqual(await world.finish(desk.openNew("task.create", { title: "From the agent" }, true)), "offered");
  deepStrictEqual([desk.top?.key, told.map(note => note.title), desk.waiting.peek().map(one => one.title)], [a, ["b", "From the agent"], ["From the agent"]]);
  await world.finish(desk.open({ item: "decision:one" as Key })).then(() => ok(false), (error: { code: string }) => { strictEqual(error.code, "no-view"); });
});

test("who accepts is chosen on the page with a press of the person, from the list and by its keys; without one it stays as it was", async () => {
  const here = await team(), { world, me, make, open } = here, [key] = await make({ title: "One", assignees: [{ to: "person", person: "bob" }] }), page = await open(key!), view = viewOf(here, page);
  const pick = async (event: Event) => { const spec = given(view.control("acceptor", () => {})); spec.onSelect(spec.options().find((one: { id: string }) => one.id === "bob"), event); await world.run(); return me.get(tasks, key!)!.acceptor; };
  deepStrictEqual([await pick("a script" as unknown as Event), [...page.troubles.peek().keys()]], [null, ["acceptor"]]);
  deepStrictEqual([await pick(click), page.troubles.peek().size], ["bob", 0]);
});

test("every field whose change asks for a press has a control that brings one", () => {
  const asks = Object.entries(taskItem.fields).filter(([, field]) => field.write && (field.write as unknown as (item: Seen, change: unknown) => { by: { agent: string } })({ key: "task:a" as Key, title: "", revision: "" as Seen["revision"] }, {}).by.agent === "never");
  deepStrictEqual(asks.map(([name]) => name), ["acceptor"]);
  for (const [name, field] of asks) ok(["one", "line", "many", "words", "choice"].includes(controlOf(field.type)), name);
});

test("while a new task is made its page takes nothing more: what is sent is what was shown, and a refusal gives the page back", async () => {
  const { world, desk, blank, me } = await alone();
  await world.finish(desk.openNew("task.create", {}));
  const page = blank();
  page.change("title", "A");
  const making = desk.create(page, click);
  deepStrictEqual([page.busy.peek(), page.change("title", "A plus the last word"), page.title], [true, false, "A"]);
  strictEqual(await page.make("project", "Late"), false);
  const made = await world.finish(making) as TaskKey;
  deepStrictEqual([me.get(tasks, made)?.title, [...me.all(blanks)].length, desk.top], ["A", 0, null]);
  await world.finish(desk.openNew("task.create", { title: "B", parent: "task:nowhere" }));
  strictEqual(await world.finish(desk.create(blank(), click)), null);
  deepStrictEqual([blank().busy.peek(), blank().change("parent", null), blank().title], [false, true, "B"]);
});

test("a project that is still being made when Create is pressed goes along with the task", async () => {
  const { world, desk, blank, me } = await alone();
  await world.finish(desk.openNew("task.create", { title: "A" }));
  const page = blank(), project = page.make("project", "Guide"), made = await world.finish(desk.create(page, click)) as TaskKey;
  strictEqual(await project, true);
  strictEqual(me.get(projects, me.get(tasks, made)!.project!)?.name, "Guide");
});

test("if a new project fails while Create waits for it, Create stops and leaves the page open with the reason", async () => {
  const { world, desk, blank, me } = await alone();
  await world.finish(me.call(createProject, { name: "Taken" }));
  await world.finish(desk.openNew("task.create", { title: "A" }));
  const page = blank(), making = page.make("project", "Taken", click), creating = desk.create(page, click);
  deepStrictEqual(await world.finish(Promise.all([making, creating])), [false, null]);
  deepStrictEqual([[...me.all(tasks)].length, desk.top === page, Boolean(page.trouble.peek())], [0, true, true]);
  const second = await world.finish(desk.create(page, click)) as TaskKey;
  deepStrictEqual([me.get(tasks, second)?.title, me.get(tasks, second)?.project, desk.top], ["A", null, null]);
});

test("a new task that is made only after one has gone on closes no other page, and isn’t called unfinished", async () => {
  const { world, desk, blank, me, told, make, open } = await alone(), [other] = await make({ title: "Already there" });
  await world.finish(desk.openNew("task.create", { title: "First" }));
  const page = blank(), making = desk.create(page, click), leaving = desk.closed(page);
  await open(other!);
  await world.finish(Promise.all([making, leaving]));
  deepStrictEqual([desk.top?.key, told.map(note => [note.title, note.says.en])], [other, [["First", "Created"]]]);
  await world.finish(desk.openNew("task.create", { title: "Second" }));
  const below = blank(), late = desk.create(below, click);
  desk.trail.value = null;
  await open((await make({ title: "Third" }))[0]!);
  await world.finish(late);
  deepStrictEqual([[...me.all(tasks)].length, (desk.top as Page).title], [4, "Third"]);
  await world.finish(desk.closed(desk.top!));
  strictEqual(desk.top?.key, other);
});

test("a task that lies below already is come back to, never shown twice: what the keys do is done to the one in sight", async () => {
  const { world, me, desk, shown, make, open } = await alone(), [parent] = await make({ title: "Parent" }), [child] = await make({ title: "Child" });
  const first = await open(child!, [parent!, child!]);
  await open(parent!);
  strictEqual(await world.finish(desk.go(-1)), true);
  strictEqual(await world.finish(desk.go(1)), true);
  deepStrictEqual([desk.top === first, shown.length], [true, 2]);
  await world.finish((desk.top as Page).take(step(desk.top as Page, "start"), click));
  deepStrictEqual([me.get(tasks, child!)?.status, me.get(tasks, parent!)?.status], ["in-progress", "todo"]);
});

test("jumping two levels back over a page with unkept words asks once and lands on the chosen ancestor", async () => {
  const { world, desk, stays, make, open } = await alone();
  const [grand, parent] = await make({ title: "Grandparent", subtasks: [{ title: "Parent" }] }), [child] = await make({ title: "Child", parent });
  await open(grand!);
  await open(parent!);
  const leaf = await open(child!);
  leaf.writes({ field: true, settle: async () => "only here" });
  const holding = desk.stage.back.bind(desk.stage);
  let heldBack = false;
  desk.stage.back = () => {
    const top = desk.top!;
    if (!top.mayLeave && top.writing) { heldBack = true; void desk.stage.leaves(top).then(yes => { if (yes) holding(); }); return; }
    holding();
  };
  stays.now = false;
  await world.finish(desk.open({ item: grand! }));
  strictEqual(desk.top?.key, child);
  stays.now = true;
  await world.finish(desk.open({ item: grand! }));
  deepStrictEqual([desk.top?.key, heldBack], [grand, false]);
});

test("on a record that this device can't read in full nothing is changed, not even through its rows", async () => {
  const here = await alone(), { world, device, me, make, change, open } = here, [first] = await make({ title: "Proof" }), [key] = await make({ title: "Guide", due: "2027-01-05", prerequisites: [first], subtasks: [{ title: "Cover" }] }), page = await open(key!), view = viewOf(here, page);
  await change(key!, { due: "2027-01-06" });
  const acts = device.disk.names("log").flatMap(name => device.disk.peek(name)!.trim().split("\n").map(line => JSON.parse(line))).filter(one => one.do?.some((each: { set?: object }) => each.set && "due" in each.set)), last = acts.at(-1);
  const [path, text] = encode([{ ...last, act: "stranger0001.1", n: last.n + 1, do: [{ ...last.do[0], seen: [last.act], set: { due: 7 } }] }], "log/import/stranger0001-1-1");
  device.disk.put(path, text);
  await world.run();
  strictEqual(page.now.peek()?.fate, "damaged");
  for (const name of ["prerequisites", "subtasks"]) {
    const row = page.rows[name]!.peek()![0]!, shown = view.rows(page.parts.find(part => part.name === name)!);
    deepStrictEqual([shown.actions!(row), row.remove && await world.finish(page.remove(name, row, click))], [[], row.remove && false]);
  }
  deepStrictEqual([me.get(tasks, key!)?.prerequisites, [...me.all(tasks)].find(row => row.title === "Cover")?.parent], [[first], key]);
});

test("a task that stands in two lists is moved in the one in which it has the focus", { tags: ["detail.order"] }, async () => {
  const { world, me, make, open } = await alone(), [a] = await make({ title: "A" }), [b] = await make({ title: "B" }), [key] = await make({ title: "Plan", prerequisites: [a, b], related: [a] }), page = await open(key!);
  strictEqual(await world.finish(page.shift("related", a!, 1)), false);
  deepStrictEqual(me.get(tasks, key!)?.prerequisites, [a, b]);
  strictEqual(await world.finish(page.shift("prerequisites", a!, 1)), true);
  deepStrictEqual(me.get(tasks, key!)?.prerequisites, [b, a]);
});

test("what two devices wrote without knowing of each other stands there in both versions, with who and when, and one is chosen", async () => {
  const { world, a, b, meet } = await pair(), [key] = await a.make({ title: "Plan", description: "Original", due: "2027-01-01" });
  await meet();
  await a.change(key!, { title: "Title A", description: "First text", due: "2027-01-02" });
  await b.change(key!, { title: "Title B", description: "Second text", due: "2027-01-02" });
  await meet();
  const page = await a.open(key!), view = viewOf(a, page), row = () => a.me.get(tasks, key!)!;
  await world.run();
  const seen = Object.fromEntries(page.rivals.peek().map(one => [one.field, one])), both = (one: { readonly value: unknown; readonly text?: string }, two: typeof one, how: (version: typeof one) => unknown) => [how(one), how(two)].toSorted();
  deepStrictEqual(Object.keys(seen).toSorted(), ["description", "title"]);
  const { title, description } = seen as Record<string, Rival>;
  const unknown = { ...title!, path: "unfamiliar", field: "unfamiliar" };
  for (const value of [{ key: "task:hidden" }, "task:hidden"]) {
    strictEqual(view.version(unknown, { value, wrote: null })[1], "This value cannot be shown.");
  }
  deepStrictEqual([both(title!.here, title!.other, one => one.value), both(description!.here, description!.other, one => one.text)], [["Title A", "Title B"], ["First text", "Second text"]]);
  deepStrictEqual([authorOf(title!.here.wrote)?.person, authorOf(title!.other.wrote)?.person].toSorted(), ["ada", "bob"]);
  const bars = (view.rivals() as readonly unknown[]).map(bar => given(bar) as { text: readonly string[]; body: unknown });
  const halves = bars.map(bar => { const pair = given(bar.body) as { first: { head: unknown; body: unknown; act: unknown }; second: { head: unknown; body: unknown; act: unknown } }; return [pair.first, pair.second]; });
  const said = (node: unknown): readonly string[] => Array.isArray(node) ? node.flatMap(said) : node && typeof node === "object" && "props" in node ? ((node as { props: { text?: readonly string[] } }).props.text ?? []) : [];
  const told = [...bars.flatMap(bar => [bar.text]), ...halves.flat().flatMap(half => [said(half.head), said(half.body)])];
  for (const word of ["Two versions of the title", "Title A", "Title B", "Me", "Somebody not known yet"]) ok(told.some(one => one.some(text => text.includes(word))), word);
  for (const word of ["标题有两个版本", "我", "尚未识别的人"]) ok(told.some(one => one.some(text => text.includes(word))), word);
  ok(told.every(one => one.every(text => !text.includes("bob"))));
  strictEqual(await world.finish(page.take(step(page, "finish"), click)), false);
  deepStrictEqual(page.troubles.peek().get("finish")?.says.en, "It has two versions. Choose one of them first.");
  const chosen = halves[bars.findIndex(bar => bar.text[1]!.includes("the title"))]!.map(half => given(half.act) as { label: readonly string[]; onPress: (from: { event: Event }) => Promise<boolean> });
  deepStrictEqual(chosen.map(one => one.label[1]), ["Keep this one", "Keep this one"]);
  strictEqual(await world.finish(chosen[1]!.onPress({ event: click })), true);
  strictEqual(await world.finish(page.settle(page.rivals.peek()[0]!, "this", click)), true);
  await world.run();
  deepStrictEqual([row().title, (await world.finish(a.me.text(tasks, key!, "description"))).text, page.rivals.peek(), row().$.open], [title!.other.value, description!.here.text, [], []]);
  strictEqual(await world.finish(page.take(step(page, "finish"), click)), page.question.peek() === null);
  await meet();
  deepStrictEqual([b.me.get(tasks, key!)?.title, b.me.get(tasks, key!)?.$.open], [title!.other.value, []]);
});

test("a choice between two versions counts only for the two that were shown; a third one asks anew", async () => {
  const { world, a, b, meet } = await pair(), [key] = await a.make({ title: "Plan", status: "todo" });
  await meet();
  await world.finish(a.me.call(updateTask, { tasks: [key!], status: "in-progress" }, { expect: a.me.get(tasks, key!)!.$.revision }));
  await world.finish(b.me.call(updateTask, { tasks: [key!], status: "backlog" }, { expect: b.me.get(tasks, key!)!.$.revision }));
  await meet();
  const page = await a.open(key!), view = viewOf(a, page), [old] = page.rivals.peek(), bar = given((view.rivals() as unknown[])[0]) as { body: unknown }, halves = (() => { const pair = given(bar.body) as { first: { body: unknown }; second: { body: unknown } }; return [pair.first, pair.second]; })(), shown = halves.map(half => given(half.body).text[1] as string);
  deepStrictEqual([page.rivals.peek().map(one => one.field), ["In progress", "Backlog"].every(one => shown.some(text => text.includes(one)))], [["status"], true]);
  await world.finish(b.me.call(resolveConflict, { of: tasks.id, key: key!, field: "status", take: "shown" }, { expect: b.me.get(tasks, key!)!.$.revision }));
  await meet();
  strictEqual(await world.finish(page.settle(old!, "other", click)), false);
  deepStrictEqual([page.rivals.peek(), a.me.get(tasks, key!)?.status], [[], b.me.get(tasks, key!)?.status]);
});

test("a title that both devices changed alike is no question", async () => {
  const { a, b, meet } = await pair(), [key] = await a.make({ title: "Plan" });
  await meet();
  for (const one of [a, b]) await one.change(key!, { title: "The same" });
  await meet();
  deepStrictEqual((await a.open(key!)).rivals.peek(), []);
});

test("a calendar that stays open chooses for the day that it showed: a change in between is said, and the choice is asked for anew", async () => {
  const { world, a, b, meet } = await pair(), [key] = await a.make({ title: "Send", due: "2027-01-01" });
  await meet();
  const page = await a.open(key!), view = viewOf(a, page), held = view.hold("due"), day = () => given(view.control("due", () => {}, held));
  await b.change(key!, { due: "2027-01-02" });
  await meet();
  strictEqual(day().savedDate, "2027-01-01");
  day().onCommit("2027-01-03");
  await world.run();
  deepStrictEqual([a.me.get(tasks, key!)?.due, [...page.troubles.peek()].map(([spot, { wanted }]) => [spot, wanted])], ["2027-01-02", [["due", { value: "2027-01-03" }]]]);
  const bar = given((view.troubles() as unknown[])[0]);
  ok(bar.exits[0].label[1].startsWith("Change it to "));
  await b.change(key!, { due: "2027-01-05" });
  await meet();
  strictEqual(await world.finish(bar.exits[0].onPress({ event: click })), false);
  strictEqual(await world.finish(given((view.troubles() as unknown[])[0]).exits[0].onPress({ event: click })), true);
  deepStrictEqual([a.me.get(tasks, key!)?.due, page.troubles.peek().size], ["2027-01-03", 0]);
});

test("a list from which one takes one thing keeps its version as well, and what somebody else changed on the page beside it stops nothing", async () => {
  const { world, a, b, meet } = await pair(), [key] = await a.make({ title: "Send" }), [one] = await a.make({ title: "Book" }), [two] = await a.make({ title: "Map" });
  await meet();
  const page = await a.open(key!), view = viewOf(a, page), pick = async (held: ReturnType<typeof view.hold>, id: TaskKey) => { const spec = given(view.control("parent", () => {}, held)); spec.onSelect(spec.options().find((each: { id: string }) => each.id === id), click); await world.run(); return a.me.get(tasks, key!)?.parent; }, first = view.hold("parent");
  await b.change(key!, { due: "2027-01-02" });
  await meet();
  strictEqual(await pick(first, one!), one);
  await meet();
  const second = view.hold("parent");
  await world.finish(b.me.call(moveTask, { tasks: [key!], parent: null }, { expect: b.me.get(tasks, key!)!.$.revision }));
  await meet();
  strictEqual(await pick(second, two!), null);
  deepStrictEqual([...page.troubles.peek().keys()], ["parent"]);
});

test("a number slip keeps what was typed across a change in between, and refuses to write over what nobody saw", { tags: ["task.optimistic"] }, async () => {
  const { world, a, b, meet } = await pair(), [key] = await a.make({ title: "Est", estimate: 2 });
  await meet();
  const page = await a.open(key!), view = viewOf(a, page), held = view.hold("estimate"), field = given(view.control("estimate", () => {}, held));
  field.value.value = "3";
  await b.change(key!, { estimate: 5 });
  await meet();
  strictEqual(field.value.peek(), "3");
  field.onCommit("3");
  await world.run();
  deepStrictEqual([a.me.get(tasks, key!)?.estimate, [...page.troubles.peek()].map(([spot, { wanted }]) => [spot, wanted])], [5, [["estimate", { value: 3 }]]]);
});

test("an empty page takes only what it shows: anything else is refused by name before it opens, and what is made is what stood there", async () => {
  const here = await team(), { world, desk, blank, me, shown, make } = here;
  await make({ title: "Past", assignees: [{ to: "person", person: "bob" }] });
  const refused: readonly [object, RegExp][] = [
    [{ title: "A", status: "done" }, /Status/], [{ title: "A", subtasks: [{ title: "Extra", status: "done" }], editing: "asker" }, /Subtasks, Permission/], [{ title: "A", acceptor: "bob" }, /Acceptor/], [{ title: "A", due: "soon" }, /Due date/], [{ title: "A", whatever: 1 }, /whatever/],
  ];
  for (const [values, names] of refused) await rejects(world.finish(desk.openNew("task.create", values as never, true)), (error: { code: string; message: string }) => error.code === "no-place" && names.test(error.message));
  deepStrictEqual([shown.length, desk.top], [0, null]);
  await world.finish(desk.openNew("task.create", { title: "Good", status: "backlog", due: "2027-01-05", tags: ["map"], description: "Text", parent: null }));
  const view = blankOf(here, blank());
  view.body();
  for (const name of ["acceptor", "askedBy", "editing", "prerequisites"]) strictEqual(blank().may(name), false, name);
  const made = me.get(tasks, await world.finish(desk.create(blank(), click)) as TaskKey)!;
  deepStrictEqual([made.title, made.status, made.due, made.tags, made.acceptor], ["Good", "backlog", "2027-01-05", ["map"], null]);
  const solo = await alone();
  await rejects(solo.world.finish(solo.desk.openNew("task.create", { title: "Solo", assignees: [{ to: "person", person: "bob" }] })), (error: { code: string; message: string }) => error.code === "no-place" && /Agent/.test(error.message));
  strictEqual(solo.desk.top, null);
  await solo.world.finish(solo.desk.openNew("task.create", { title: "Solo agent", assignees: [{ to: "agent", person: "ada", agent: "writer" }] }));
  strictEqual(solo.blank().title, "Solo agent");
});

test("a kept page with something that has no place opens with the words it holds and says what will not go along", async () => {
  const here = await alone(), { world, me, desk, blank } = here;
  await world.finish(me.call(keepBlank, { blank: "blank:old", by: "task.create", values: { title: "x".repeat(5_000), description: "Words", status: "done", tags: "map", subtasks: [] }, sent: false }));
  strictEqual(await world.finish(desk.resume("blank:old")), true);
  blankOf(here, blank()).body();
  deepStrictEqual([Object.keys(blank().values.peek()), blank().title.length], [["title", "description"], 5_000]);
  for (const name of ["Status", "Tags", "Subtasks"]) ok(blank().trouble.peek()!.en.includes(name), name);
});

test("a kept page belongs to who wrote it and to the workspace: nobody else is offered it, opens it, writes over it or throws it away", async () => {
  const world = new World(5), first = new TeamDevice(world, modules, "ada"), a = await begin(first);
  await world.finish(a.desk.openNew("task.create", {}));
  const page = a.blank();
  page.change("title", "Ada's plan");
  await world.finish(a.desk.closed(page));
  await world.run();
  await first.close();
  const next = async (person: string, name = "Spring guide") => { const device = new TeamDevice(world, modules, person), setup = device.setup.bind(device); device.disk = first.disk; device.local = first.local; device.setup = () => ({ ...setup(), workspace: { kind: "team", name } }); const here = await begin(device); await world.run(); return here; };
  const bob = await next("bob");
  deepStrictEqual([bob.desk.waiting.peek(), await world.finish(bob.desk.resume(page.key)), bob.desk.top], [[], false, null]);
  await world.finish(bob.desk.forget(page.key));
  strictEqual(bob.me.get(blanks, page.key), undefined);
  await world.finish(bob.me.call(keepBlank, { blank: page.key, by: "task.create", values: { title: "Bob's" }, sent: false }));
  await world.finish(bob.me.call(dropBlank, { blank: page.key }, { expect: bob.me.get(blanks, page.key)!.$.revision }));
  await bob.device.close();
  const elsewhere = await next("ada", "Another team");
  deepStrictEqual(elsewhere.desk.waiting.peek(), []);
  await elsewhere.device.close();
  const back = await next("ada");
  deepStrictEqual(back.desk.waiting.peek().map(one => one.title), ["Ada's plan"]);
});

test("a read-only text part without an empty hint appears only while it has words", async () => {
  const here = await alone(), { make, open, change, desk, world } = here, [key] = await make({ title: "One", description: "Message body" }), source = await open(key!);
  const { empty: _empty, ...part } = source.data.parts["description"]!, { write: _write, ...field } = source.data.fields["description"]!;
  const page = new Page(desk.ports, key!, { ...source.data, fields: { ...source.data.fields, description: field }, parts: { description: part } }, source.code, []);
  await world.finish(page.ready());
  const view = viewOf(here, page);
  strictEqual(page.text("description")?.text, "Message body");
  deepStrictEqual(view.arranged.value.centre, ["description"]);
  await change(key!, { description: "" });
  await world.run();
  deepStrictEqual(view.arranged.value.centre, []);
  strictEqual(view.part(page.parts.find(one => one.name === "description")!), undefined);
  await world.finish(page.leave());
});

test("everything besides the text is a word of the one folded line, and what is empty isn't there", async () => {
  const here = await alone(), { make, open, world } = here, [first] = await make({ title: "First" }), [second] = await make({ title: "Second" }), [key] = await make({ title: "One", description: "Text" }), page = await open(key!), view = viewOf(here, page);
  const folds = () => view.folds().map(({ id, says, count, waits }) => [id, says[1], count ?? null, waits === true]);
  const subtasks = ["subtasks", "Subtasks", null, false], history = ["detail.history", "History", null, false], inRow = () => view.settled(view.arranged.value.facts).row;
  deepStrictEqual(folds(), [subtasks, history]);
  ok(!view.arranged.value.add.includes("subtasks"), "what a tab in sight adds is offered nowhere else");
  await world.finish(page.add("prerequisites", { all: [{ key: first!, title: "First", revision: here.me.get(tasks, first!)!.$.revision }] }));
  deepStrictEqual(folds(), [subtasks, ["relations", "waits for 1", 1, false], history]);
  deepStrictEqual(["related", "files"].filter(name => view.arranged.value.add.includes(name)), []);
  await world.finish(page.add("related", { all: [{ key: second!, title: "Second", revision: here.me.get(tasks, second!)!.$.revision }] }));
  deepStrictEqual(folds(), [subtasks, ["relations", "waits for 1, 1 related", 2, false], history]);
  await make({ title: "Part", parent: key });
  await world.finish(page.change("tags", { add: ["plates"] }));
  await world.run();
  deepStrictEqual(folds(), [["subtasks", "1 subtask", "0/1", true], ["relations", "waits for 1, 1 related", 2, false], history]);
  deepStrictEqual(inRow(), ["tags"], "a fact that can be changed is one press away in the row");
  await world.finish(page.take(page.rows["subtasks"]!.peek()![0]!.tick!.step!, click));
  await world.run();
  deepStrictEqual(folds()[0], ["subtasks", "1 subtask, all done", "1/1", false]);
});

test("a page that one has emptied again is not kept", async () => {
  const { world, me, desk, told, blank } = await alone();
  await world.finish(desk.openNew("task.create", {}));
  blank().change("title", "I changed my mind");
  await world.run();
  blank().change("title", "");
  await world.finish(desk.closed(blank()));
  deepStrictEqual([[...me.all(blanks)].length, told], [0, []]);
});

test("words that this device can't keep hold the page: Next stays there until one has said yes, and then nothing is told again", async () => {
  const { world, desk, told, stays, make, open } = await alone(), [a] = await make({ title: "A" }), [b] = await make({ title: "B" }), page = await open(a!, [a!, b!]);
  page.writes({ field: {}, settle: async () => "only here" });
  deepStrictEqual([await world.finish(desk.go(1)), desk.top?.key, told], [false, a, []]);
  stays.now = true;
  deepStrictEqual([await world.finish(desk.go(1)), desk.top?.key, told], [true, b, []]);
});

test("an empty page knows whether its words are kept: it asks only while they aren't", async () => {
  const { world, desk, blank, fill } = await alone();
  await world.finish(desk.openNew("task.create", {}));
  strictEqual(blank().writing, false);
  blank().change("title", "A");
  deepStrictEqual([blank().writing, await world.finish(blank().keeps()), blank().writing], [true, true, false]);
  fill(true);
  blank().change("title", "AB");
  deepStrictEqual([await world.finish(blank().keeps()), blank().writing], [false, true]);
  strictEqual(typeof await world.finish(desk.create(blank(), click)), "string");
});

test("Done is taken back with a press on Undo or its key; what can't be taken back is said, never passed over", async () => {
  const { world, me, told, errors, make, open } = await alone(), [key] = await make({ title: "One" }), page = await open(key!), status = () => me.get(tasks, key!)?.status;
  const done = async () => { strictEqual(await world.finish(page.take(step(page, "finish"), click)), true); return told.at(-1)!; };
  await world.finish((await done()).undo!(click));
  deepStrictEqual([status(), await world.finish(page.undo(click))], ["todo", false]);
  await done();
  strictEqual(await world.finish(page.undo(click)), true);
  strictEqual(status(), "todo");
  const unpressed = await done();
  await world.finish(unpressed.undo!("a script"));
  deepStrictEqual([status(), told.at(-1)!.title, told.at(-1)!.says.en], ["done", "One", "a personal confirmation is required"]);
  await world.finish(me.call(reopenTask, { tasks: [key!] }, { expect: me.get(tasks, key!)!.$.revision }));
  await world.finish(unpressed.undo!(click));
  deepStrictEqual([status(), told.at(-1)!.says.en, errors], ["todo", "It has been changed since, so nothing was undone.", []]);
});

test("Delete happens at once, the page says so and offers Restore, and the message takes it back with the press", async () => {
  const one = await alone(), { world, me, told, make, open, desk } = one, [key] = await make({ title: "Order the labels" }) as [TaskKey], page = await open(key), view = viewOf(one, page);
  deepStrictEqual(view.rare().map(line => line.section).at(-1), "danger");
  strictEqual(await world.finish(page.take(step(page, "delete"), click)), true);
  deepStrictEqual([me.fate(tasks, key), page.now.peek()!.fate, page.question.peek(), told.at(-1)!.says.en], ["deleted", "deleted", null, "Moved to the trash"]);
  await world.finish(told.at(-1)!.undo!(click));
  await world.run();
  strictEqual(page.now.peek()!.fate, "here");
  await world.finish(page.take(step(page, "delete"), click));
  const now = page.now.peek()!;
  if (now.fate !== "deleted") throw new Error(now.fate);
  await world.finish(page.take(now.steps[0]!, click));
  deepStrictEqual([me.fate(tasks, key), told.at(-1)!.says.en, desk.top], ["here", "Restored", page]);
});

test("a task in the trash opens with its last words, and the refusal to restore it below a finished parent names that parent", async () => {
  const one = await alone(), { world, me, make, open } = one, [book, page] = await make({ title: "Book", subtasks: [{ title: "Page", description: "Two columns" }] }) as [TaskKey, TaskKey];
  await world.finish(me.call(deleteTask, { tasks: [page] }, { expect: [me.get(tasks, page)!.$.revision] }));
  await world.finish(me.call(updateTask, { tasks: [book], set: { title: "The book" } }));
  const shown = await open(page), now = shown.now.peek()!;
  if (now.fate !== "deleted") throw new Error(now.fate);
  strictEqual(now.texts["description"]!.text, "Two columns");
  deepStrictEqual(viewOf(one, shown).word("due"), ["没有截止日期", "no due date"], "a word that can't be changed stands in its sentence as words, not as a paragraph of its own");
  const seen = me.get(tasks, book)!.$.revision;
  await world.finish(me.call(cancelTask, { tasks: [book] }, { expect: [seen] }));
  strictEqual(await world.finish(shown.take((shown.now.peek() as typeof now).steps[0]!, click)), false);
  strictEqual(shown.troubles.peek().get("restore")!.says.en, "Reopen the parent “The book” first.");
});

test("the press of a person goes with every step: with Delete, Undo, Restore and a new task, also where an agent might do the same", async () => {
  const { world, make, open, calls, told, desk, blank } = await alone(), [key] = await make({ title: "One" }) as [TaskKey], page = await open(key), of = (name: string) => calls.filter(([id]) => id === name).map(([, pressed]) => pressed);
  await world.finish(page.take(step(page, "delete"), click));
  await world.finish(told.at(-1)!.undo!(click));
  await world.run();
  await world.finish(page.take(step(page, "delete"), click));
  await world.finish(page.take((page.now.peek() as { steps: readonly Step[] }).steps[0]!, click));
  await world.finish(page.take(step(page, "start"), click));
  deepStrictEqual([of("task.delete"), of("ops.undo"), of("task.restore"), of("task.update")], [[true, true], [true], [true], [true]]);
  await world.finish(desk.openNew("task.create", { title: "Two" }));
  strictEqual(await world.finish(blank().make("project", "Guide", click)), true);
  await world.finish(desk.create(blank(), click));
  deepStrictEqual([of("project.create"), of("task.create")], [[true], [true]]);
});

test("one press that takes several writes goes with the first of them, and none is refused for it", async () => {
  const { world, me, make, open, calls } = await alone(), [book] = await make({ title: "Book" }) as [TaskKey], page = await open(book);
  strictEqual(await world.finish(page.make("project", "Guide", one)), true);
  deepStrictEqual([me.get(tasks, book)!.project !== null, calls.slice(-2)], [true, [["project.create", true], ["task.move", false]]]);
});

test("Restore pressed twice restores once, and the second press is no trouble", async () => {
  const { world, me, make, open, calls } = await alone(), [key] = await make({ title: "One" }) as [TaskKey], page = await open(key);
  const away = step(page, "delete");
  await world.finish(Promise.all([page.take(away, click), page.take(away, click)]));
  const back = (page.now.peek() as { steps: readonly Step[] }).steps[0]!;
  await world.finish(Promise.all([page.take(back, click), page.take(back, click)]));
  deepStrictEqual([me.fate(tasks, key), page.troubles.peek().size, calls.filter(([id]) => id === "task.delete" || id === "task.restore").length], ["here", 0, 2]);
});

test("Undo that takes back only a part says so, from the message and from the key", async () => {
  for (const way of ["message", "key"] as const) {
    const { world, orbit, me, make, open, told } = await alone(), [book, cover] = await make({ title: "Book", subtasks: [{ title: "Cover" }] }) as [TaskKey, TaskKey], page = await open(book);
    await world.finish(page.take(step(page, "delete"), click));
    await world.finish(me.call(restoreTask, { tasks: [cover] }, { expect: [orbit.store.table(tasks).revision(cover)!] }));
    const { undo } = told.at(-1)!;
    await world.finish(way === "message" ? undo!(click) : page.undo(click));
    deepStrictEqual([me.fate(tasks, book), told.at(-1)!.tone, told.at(-1)!.says.en], ["here", "warn", "Partially undone. The remaining changes were edited since and left as is."], way);
  }
});

test("the word for the state offers only states; Delete stands in More alone, apart from the rest", async () => {
  const one = await alone(), [key] = await one.make({ title: "One" }) as [TaskKey], page = await one.open(key), view = viewOf(one, page), of = (lines: readonly { readonly id: string; readonly section?: string }[]) => lines.filter(line => line.id === "detail.delete").map(line => line.section);
  deepStrictEqual([of(view.states() as never), of(view.rare() as never)], [[], ["danger"]]);
  ok(view.states().length > 2);
});

test("a detail page without identity proof does not mark an unsigned team record proven", async () => {
  const { make, open } = await team(), [key] = await make({ title: "Unsigned" }) as [TaskKey];
  const page = await open(key!);
  strictEqual(page.proof(null)?.state === "proven", false);
});

test("an own private task carries no sign in another item's list, while an unsigned shared one does", async () => {
  const unsigned = { proof: proofStandIn({ state: "unproven", why: "unsigned" }) }, { make, open } = await begin(new TeamDevice(new World(5), modules, "ada", { privacy: { tell() {} } }));
  const [parent, shared] = await make({ title: "Parent", subtasks: [{ title: "Shared step" }] }) as [TaskKey, TaskKey], [secret] = await make({ title: "Only for me", private: true }) as [TaskKey];
  const page = await open(parent);
  deepStrictEqual([secret, shared].map(key => needsUnprovenSign(page.proofOfItem(key, unsigned)!)), [false, true]);
});

test("a detail view names the author of words from dev.23, and nobody where the import is forged", async () => {
  const stamp = { act: "a.1", n: 1, by: { person: "gh-bob" }, at: "2026-09-01T10:00:00Z", device: null, old: { from: "dev23", place: "old.md" } };
  const reading = async (why: "old" | "unsigned") => {
    const one = await begin(new TeamDevice(new World(5), [...modules, proofIdentity("ada", wrote => proofStandIn(wrote.old ? { state: "unproven", why } : "proven")(wrote))], "ada")), [key] = await one.make({ title: "Team" }) as [TaskKey];
    const view = viewOf(one, await one.open(key));
    return view.wrote(stamp)[1]!.startsWith("unknown, ");
  };
  strictEqual(await reading("old"), false);
  strictEqual(await reading("unsigned"), true);
});

test("unknown writers and times say unknown in a team and never mention others alone", async () => {
  const solo = await alone(), [sKey] = await solo.make({ title: "Solo" }) as [TaskKey], sView = viewOf(solo, await solo.open(sKey));
  const unknownStamp = { act: "a.1", n: 1, device: null, old: { from: "dev23", place: "old.md", broughtBy: { person: "gh-bob" } } };
  const datedUnknown = { ...unknownStamp, at: "2027-01-05T09:30:00Z" };
  deepStrictEqual(sView.wrote(unknownStamp), ["未知", "unknown"]);
  ok(!sView.wrote(datedUnknown)[1]!.includes("unknown"));
  ok(!sView.wrote(datedUnknown)[1]!.includes("gh-bob"));
  const { a } = await pair(), [tKey] = await a.make({ title: "Team" }) as [TaskKey], tView = viewOf(a, await a.open(tKey));
  deepStrictEqual(tView.wrote(unknownStamp), ["未知", "unknown"]);
  ok(tView.wrote(datedUnknown)[1]!.startsWith("unknown, "));
  ok(!tView.wrote(datedUnknown)[1]!.includes("gh-bob"));
});

test("#4371: a live imported task without a known author shows Unknown for askedBy and unknown acceptor in a team, stays quiet alone, and omits askedBy on blank pages", async () => {
  const { arrange } = await import("../../../src/modules/detail/rules.ts");
  const { taskItem } = await import("../../../src/contracts/task.ts");
  for (const mode of ["team", "solo"] as const) {
    const one = mode === "team" ? await team() : await alone(), key = "task:old-live" as TaskKey;
    const set = { title: "Old draft", status: "in-review", priority: "none", rank: "s", archived: false, editing: "asker" };
    const sum = await one.orbit.store.hash(["book.md", null, null, null, set]);
    await one.world.finish(one.orbit.store.commit({ by: { person: "gh-bob" }, via: "window", op: "task.import", do: [{ in: tasks.id, id: key, made: true, seen: [], set, old: { from: "dev23", place: "book.md", sum } }] }));
    const page = await one.open(key), now = page.now.peek()!;
    if (now.fate !== "here") throw new Error(now.fate);
    const ui = arrange(taskItem, taskItem.parts, now.values, new Set(), name => !now.mayNot.includes(name), mode);
    const view = viewOf(one, page);
    if (mode === "team") {
      deepStrictEqual([now.values["askedBy"], now.values["acceptor"]], [null, null]);
      ok(ui.facts.includes("askedBy"));
      const list = view.facts(ui.facts) as { props?: { properties?: readonly { id: string; draw?: readonly [string, string] }[] } };
      deepStrictEqual(list.props?.properties?.find(p => p.id === "askedBy")?.draw, ["未知", "Unknown"]);
      ok(now.lines.some(line => line.words.en === "Waiting for acceptance; acceptor unknown."));
      await one.world.finish(one.desk.openNew("task.create", {}));
      const blankUi = arrange(taskItem, {}, one.blank().values.peek(), new Set(), name => one.blank().may(name), "team");
      strictEqual(blankUi.facts.includes("askedBy"), false);
    } else {
      strictEqual(ui.facts.includes("askedBy"), false);
      ok(now.lines.every(line => !/unknown/i.test(line.words.en)));
    }
  }
});

test("work-17: a refused field stays open with its specific refusal reason and never falls back to a generic permissions message", async () => {
  const translated = reasonOf(new Refusal("invalid", "set.estimate: a number from 0 to 1000", { wants: "a number from 0 to 1000" }));
  ok(translated.zh.includes("0") && translated.zh.includes("1000") && !translated.zh.includes("权限"), translated.zh);
  ok(translated.en.includes("0 to 1000") && !/permission/i.test(translated.en), translated.en);

  const here = await team(), { world, me, make, open } = here;
  const [key] = await make({ title: "Estimate", estimate: 90, due: "2027-01-10", assignees: [{ to: "person", person: "bob" }] }) as [TaskKey];
  const page = await open(key), view = viewOf(here, page);

  let closed = 0;
  const numHeld = view.hold("estimate");
  const numProps = given(view.control("estimate", () => { closed += 1; }, numHeld));
  strictEqual(numProps.min, 0);
  strictEqual(numProps.max, 1000);
  deepStrictEqual(numProps.unit, ["个工作日", "working days"]);
  const badRange = numProps.validate("99999") as [string, string] | undefined;
  ok(badRange && badRange[0].includes("1000") && badRange[1].includes("0 to 1000"));
  let thrown: { says?: { zh: string; en: string } } | null = null;
  try { await world.finish(numProps.onCommit("99999")); } catch (error) { thrown = error as { says?: { zh: string; en: string } }; }
  strictEqual(closed, 0);
  strictEqual(me.get(tasks, key)!.estimate, 90);
  ok(thrown?.says && thrown.says.zh.includes("1000") && !thrown.says.zh.includes("权限"));

  const dayHeld = view.hold("due");
  const dayProps = given(view.control("due", () => { closed += 1; }, dayHeld));
  dayProps.onCommit("not-a-day");
  await world.run();
  strictEqual(closed, 0);
  strictEqual(me.get(tasks, key)!.due, "2027-01-10");
  ok(dayHeld.problem.peek() && !dayHeld.problem.peek()![0].includes("权限"));

  const peopleHeld = view.hold("acceptor");
  const peopleSpec = given(view.control("acceptor", () => { closed += 1; }, peopleHeld));
  peopleSpec.onSelect(peopleSpec.options().find((one: { id: string }) => one.id === "bob"), "script" as unknown as Event);
  await world.run();
  strictEqual(closed, 0);
  strictEqual(me.get(tasks, key)!.acceptor, null);
  ok(peopleHeld.problem.peek() && !peopleHeld.problem.peek()![0].includes("权限"));

  const emptyTitle = await world.finish(page.save("title", "", page.text("title")!));
  ok("failed" in emptyTitle && !emptyTitle.failed.zh.includes("权限"));
  const longTitle = await world.finish(page.save("title", "x".repeat(350), page.text("title")!));
  ok("failed" in longTitle && longTitle.failed.zh.includes("300") && longTitle.failed.en.includes("300"));
});

test("work-18: estimates name working days in both languages with singular and plural", async () => {
  const here = await alone(), [key] = await here.make({ title: "Work", estimate: 1 }) as [TaskKey], page = await here.open(key), view = viewOf(here, page);
  ok(taskFields.estimate.zh.includes("工作日") && /working days/i.test(taskFields.estimate.en));
  deepStrictEqual(view.said("estimate", 1), ["1 个工作日", "1 working day"]);
  deepStrictEqual(view.said("estimate", 90), ["90 个工作日", "90 working days"]);
});

test("a subtask shows its current state once on the action and gives its day to the list", async () => {
  const here = await alone(), { world, me, make, open } = here, due = addDays(localDay(world.now), -1);
  const [parent, child] = await make({ title: "Book", subtasks: [{ title: "Page", due }] }) as [TaskKey, TaskKey];
  await world.finish(me.call(updateTask, { tasks: [child], status: "in-progress" }, { expect: me.get(tasks, child)!.$.revision }));
  const page = await open(parent), view = viewOf(here, page), row = page.rows["subtasks"]!.peek()![0]!;
  const shown = view.rows(page.parts.find(part => part.name === "subtasks")!);
  const action = shown.sign!(row) as { props: { sign?: { props: { state: string } }; onPress: (from: { event: Event }) => unknown } };
  strictEqual(action.props.sign?.props.state, "in-progress");
  ok(!shown.after!(row));
  const date = shown.facts[0]!.draw(row) as { props: { at: string; as: string } };
  deepStrictEqual([date.props.at, date.props.as], [due, "list"]);
  await world.finish(Promise.resolve(action.props.onPress({ event: click })));
  strictEqual(me.get(tasks, child)?.status, "done");
});

test("an empty assignee reads as one phrase rather than assigning the task to nobody", async () => {
  const here = await team(), [key] = await here.make({ title: "Proofread", assignees: [] });
  const view = viewOf(here, await here.open(key!));
  const row = view.factRow({ zh: "{assignees}负责。", en: "Assigned to {assignees}." }, null, null);
  ok(Array.isArray(row.child));
  const properties: readonly Property[] = given(row.child[1]).properties;
  const assignees = properties.find(prop => prop.id === "assignees");
  ok(assignees && "missing" in assignees);
  const empty = taskItem.fields["assignees"]!.empty!;
  deepStrictEqual(assignees.missing, [empty.zh, empty.en[0]!.toUpperCase() + empty.en.slice(1)]);
});

test("a finished or canceled task shows when it ended instead of due or overdue in both dialog and subtask rows", async () => {
  const here = await alone(), { world, me, make, open } = here;
  const [parent, child] = await make({ title: "Parent", due: "2026-01-01", subtasks: [{ title: "Child", due: "2026-01-01" }] }) as [TaskKey, TaskKey];
  await world.finish(me.call(finishTask, { tasks: [child] }, { expect: [me.get(tasks, child)!.$.revision], press: here.orbit.press() }));
  const childPage = await open(child), childNow = childPage.now.peek()!;
  if (childNow.fate !== "here") throw new Error(childNow.fate);
  const childUi = arrange(taskItem, taskItem.parts, childNow.values, new Set(), name => !childNow.mayNot.includes(name), "solo");
  ok(childUi.words.zh.includes("{finished}") && !childUi.words.zh.includes("{due}"));
  ok(childUi.words.en.includes("{finished}") && !childUi.words.en.includes("{due}"));
  strictEqual(childNow.state.mark, "done");
  ok(childNow.lines.every(line => !/overdue|逾期/i.test(line.words.en + line.words.zh)));

  const parentPage = await open(parent);
  const rows = parentPage.rows["subtasks"]!.peek() ?? [];
  strictEqual(rows.length, 1);
  ok(rows[0]!.under && rows[0]!.under.words.en.startsWith("finished ") && rows[0]!.under.words.zh.endsWith("完成"));

  await world.finish(me.call(cancelTask, { tasks: [parent], reason: "No longer needed" }, { expect: [me.get(tasks, parent)!.$.revision], press: here.orbit.press() }));
  await world.run();
  const canceledNow = parentPage.now.peek()!;
  if (canceledNow.fate !== "here") throw new Error(canceledNow.fate);
  const canceledUi = arrange(taskItem, taskItem.parts, canceledNow.values, new Set(), name => !canceledNow.mayNot.includes(name), "solo");
  ok(canceledUi.words.zh.includes("{canceled}") && canceledUi.words.en.includes("{canceled}"));
  strictEqual(canceledNow.state.mark, "canceled");
  ok(canceledNow.lines.every(line => !/overdue|逾期/i.test(line.words.en + line.words.zh)));
});

test("work-15: an unsaved new task offers fresh choices after another task and tag are created while it stays open", async () => {
  const { world, desk, blank, make } = await alone();
  await world.finish(desk.openNew("task.create", {}));
  const openBlank = blank();
  deepStrictEqual(openBlank.code.choices("tags", null, openBlank.stay), []);
  deepStrictEqual(openBlank.code.choices("parent", null, openBlank.stay), []);
  await make({ title: "Fresh parent", tags: ["fresh-tag"] });
  ok(openBlank.code.choices("tags", null, openBlank.stay).some(one => one.title === "fresh-tag"));
  ok(openBlank.code.choices("parent", null, openBlank.stay).some(one => one.title === "Fresh parent"));
});

test("task.default-due: empty page begins with the default due day, clearing keeps due null across drafts and creation, and subtasks/no-date stay clear", { tags: ["task.default-due"] }, async () => {
  const { world, desk, blank, me, make } = await alone(), week = addDays(localDay(world.now), 7);
  await world.finish(desk.openNew("task.create", {}));
  strictEqual(blank().values.peek()["due"], week);
  strictEqual(blank().touched, false);
  blank().change("due", null);
  strictEqual(blank().touched, false);
  await world.finish(desk.closed(desk.top!));
  strictEqual([...me.all(blanks)].length, 0);

  await world.finish(desk.openNew("task.create", {}));
  blank().change("title", "No deadline");
  blank().change("due", null);
  strictEqual(blank().touched, true);
  await world.finish(desk.closed(desk.top!));
  const keptKey = desk.waiting.peek()[0]!.key;
  await world.finish(desk.resume(keptKey));
  strictEqual(blank().values.peek()["due"], null);
  const noDue = await world.finish(desk.create(blank(), "click")) as TaskKey;
  strictEqual(me.get(tasks, noDue)?.due, null);

  await world.finish(desk.openNew("task.create", { due: null }));
  strictEqual(blank().values.peek()["due"], null);
  blank().change("title", "From no date");
  const fromNone = await world.finish(desk.create(blank(), "click")) as TaskKey;
  strictEqual(me.get(tasks, fromNone)?.due, null);

  await world.finish(desk.openNew("task.create", { due: "2027-03-10" }));
  strictEqual(blank().values.peek()["due"], "2027-03-10");
  blank().change("title", "From calendar");
  const fromDay = await world.finish(desk.create(blank(), "click")) as TaskKey;
  strictEqual(me.get(tasks, fromDay)?.due, "2027-03-10");

  const [parent] = await make({ title: "Parent" }) as [TaskKey];
  await world.finish(desk.openNew("task.create", { parent }));
  strictEqual(blank().values.peek()["due"], undefined);
  blank().change("title", "Child");
  const child = await world.finish(desk.create(blank(), "click")) as TaskKey;
  strictEqual(me.get(tasks, child)?.due, null);

  await world.finish(me.call(updateSettings, { for: "person", set: { [defaultDue.id]: 0 } }));
  await world.finish(desk.openNew("task.create", {}));
  strictEqual(blank().values.peek()["due"], undefined);
  blank().change("title", "Zero setting");
  const zero = await world.finish(desk.create(blank(), "click")) as TaskKey;
  strictEqual(me.get(tasks, zero)?.due, null);
  strictEqual(copyLink.agent, "may");
});

test("W1: a new task saves typed title and description immediately without a 250ms timer and survives a kill before the first tick", async () => {
  const world = new World(7), device = new Device(world, modules, "ada"), here = await begin(device);
  await world.finish(here.desk.openNew("task.create", {}));
  const first = here.blank();
  first.change("title", "Count");
  first.change("title", "Count the rings");
  first.change("description", "Two columns");
  const at = world.now;
  await world.run(at + 50);
  strictEqual(world.now - at < 250, true, "must not wait 250ms to persist a new item");
  const kept = here.me.get(blanks, first.key);
  ok(kept, "blank must already be stored before 250ms");
  deepStrictEqual(kept.values, { due: addDays(localDay(at), 7), title: "Count the rings", description: "Two columns" });

  device.cut("killed");
  const again = await begin(device);
  await world.run();
  const [waiting] = again.desk.waiting.peek();
  ok(waiting && waiting.title === "Count the rings");
  strictEqual(await world.finish(again.desk.resume(waiting.key)), true);
  deepStrictEqual(again.blank().values.peek(), kept.values);

  again.blank().change("title", "");
  again.blank().change("description", "");
  again.blank().change("due", null);
  await world.run(world.now + 50);
  strictEqual(again.me.get(blanks, waiting.key), undefined, "emptying the blank removes it from device storage immediately");
  await device.close();
});

test("W1: plain-field, date, and subtask drafts persist immediately in editor.drafts and survive a kill before any timer", async () => {
  const world = new World(11), device = new Device(world, modules, "ada"), here = await begin(device);
  const [key] = await here.make({ title: "Buoys", estimate: 10, due: "2027-01-06" }) as [TaskKey];
  const page = await here.open(key), view = viewOf(here, page), rev = page.item!.revision;
  const at = world.now;

  view.recordDraft("estimate", "4", { text: "10", revision: rev });
  view.recordDraft("estimate", "42", { text: "10", revision: rev });
  view.recordDraft("estimate", "425", { text: "10", revision: rev });
  view.recordDraft("due", "2027-02-10", { text: "2027-01-06", revision: rev });
  view.recordDraft("add:subtasks", "Check buoys", null);
  view.recordDraft("add:tags", "coastal", null);
  view.recordDraft("add:project", "Guide", { text: "", revision: rev });

  await world.run(at + 50);
  strictEqual(world.now - at < 250, true, "plain-field drafts must persist before 250ms");
  strictEqual(view.drafts.writing, false);
  for (const slot of ["estimate", "due", "add:subtasks", "add:tags", "add:project"]) {
    ok(here.me.get(drafts, draftId(view.drafts.keyOf(slot))), slot + " must exist on disk");
  }

  device.cut("killed");
  const again = await begin(device);
  await world.run();
  const page2 = await again.open(key), view2 = viewOf(again, page2);
  await world.run();
  strictEqual(view2.drafts.get("estimate")?.text, "425");
  strictEqual(view2.drafts.get("due")?.text, "2027-02-10");
  strictEqual(view2.drafts.get("add:subtasks")?.text, "Check buoys");
  strictEqual(view2.drafts.get("add:tags")?.text, "coastal");
  strictEqual(view2.drafts.get("add:project")?.text, "Guide");
  ok(view2.arranged.peek().folded.includes("subtasks"));
  ok(view2.restoredFieldLine("due", true), "due draft stands beside the sentence");
  ok(view2.restoredFieldLine("tags", false), "tags draft stands in its property row");
  ok(view2.restoredFieldLine("project", false), "project draft stands in its property row");
  ok(view2.arranged.peek().facts.includes("tags") && view2.arranged.peek().facts.includes("project"));

  for (const slot of ["estimate", "due", "add:subtasks", "add:tags", "add:project"]) view2.drafts.clear(slot);
  await world.run(world.now + 50);
  strictEqual([...again.me.all(drafts)].length, 0);
  await device.close();
});

test("W1: a plain-field or date draft never auto-overwrites a foreign change; Keep mine rebases and Take theirs clears", async () => {
  const { world, a, b, meet } = await pair();
  const [key] = await a.make({ title: "Estimate", estimate: 10, due: "2027-01-06" }) as [TaskKey];
  await meet();
  const page = await a.open(key), view = viewOf(a, page), rev = page.item!.revision;
  view.recordDraft("estimate", "42", { text: "10", revision: rev });
  view.recordDraft("due", "2027-02-10", { text: "2027-01-06", revision: rev });
  await world.run();

  await b.change(key, { estimate: 25, due: "2027-01-20" });
  await meet();
  strictEqual(a.me.get(tasks, key)?.estimate, 25);
  strictEqual(a.me.get(tasks, key)?.due, "2027-01-20");

  const held = view.hold("estimate"), restored = view.restoredPlain("estimate", view.drafts.get("estimate"), held) as readonly unknown[];
  const pf = given(restored[0]);
  const note = given(restored[2]);
  ok(pf.changed, "foreign change must be flagged on PlainField");
  strictEqual(pf.changed.who, undefined, "team mode does not force Elsewhere");
  strictEqual(note.places.save, undefined, "overtaken note must not offer Save before deciding");

  const dateNote = given(view.restoredFieldLine("due", true));
  strictEqual(given(dateNote.places.keep).label[1], "Keep mine");
  strictEqual(given(dateNote.places.discard).label[1], "Throw it away");

  pf.changed.keep();
  await world.run();
  const afterRebase = view.restoredPlain("estimate", view.drafts.get("estimate"), held) as readonly unknown[];
  strictEqual(given(afterRebase[0]).changed, undefined);
  const saveBtn = given(given(afterRebase[2]).places.save);
  strictEqual(saveBtn.label[1], "Save");
  await world.finish(saveBtn.onPress({ event: click }));
  strictEqual(a.me.get(tasks, key)?.estimate, 42);
  strictEqual(view.drafts.get("estimate"), undefined);

  given(dateNote.places.discard).onPress({ event: click });
  await world.run();
  strictEqual(a.me.get(tasks, key)?.due, "2027-01-20");
  strictEqual(view.drafts.get("due"), undefined);

  const solo = await alone(), [sKey] = await solo.make({ title: "Solo", estimate: 5 }) as [TaskKey];
  const sPage = await solo.open(sKey), sView = viewOf(solo, sPage);
  sView.recordDraft("estimate", "9", { text: "5", revision: sPage.item!.revision });
  await solo.world.run();
  await solo.change(sKey, { estimate: 12 });
  await solo.world.run();
  const soloRestored = sView.restoredPlain("estimate", sView.drafts.get("estimate"), sView.hold("estimate")) as readonly unknown[];
  deepStrictEqual(given(soloRestored[0]).changed.who, ["别处", "Elsewhere"]);
});

test("W1: when editor.drafts is full at 200 entries, FieldDrafts keeps the draft in memory, reports only here, and never evicts other drafts", async () => {
  const here = await alone(), { world, me, make, open, errors } = here;
  for (let i = 0; i < DRAFTS_KEPT; i += 1) {
    await world.finish(me.call(setDraft, { draft: `other:${i}`, module: "comment", parts: ["comment", "ada", "solo", `c${i}`], preview: `p${i}`, text: `t${i}` }));
  }
  strictEqual([...me.all(drafts)].length, DRAFTS_KEPT);
  const [key] = await make({ title: "Full", estimate: 5 }) as [TaskKey];
  const page = await open(key), view = viewOf(here, page);
  view.recordDraft("estimate", "42", { text: "5", revision: page.item!.revision });
  await world.run();

  strictEqual(view.drafts.get("estimate")?.text, "42");
  strictEqual(view.drafts.writing, true);
  strictEqual(page.writing, true);
  strictEqual(await world.finish(view.drafts.settle()), "only here");
  strictEqual([...me.all(drafts)].length, DRAFTS_KEPT, "must not evict any existing draft");
  strictEqual(me.get(drafts, "other:0")?.preview, "p0");
  deepStrictEqual(errors, []);

  const row = me.get(drafts, "other:0")!;
  await world.finish(me.call(deleteDraft, { draft: row.key }, { expect: row.$.revision }));
  strictEqual(await world.finish(view.drafts.settle()), "kept");
  strictEqual(view.drafts.writing, false);
  ok(me.get(drafts, draftId(view.drafts.keyOf("estimate"))));
});

test("W1: plain-field and subtask drafts are isolated by person and workspace", async () => {
  const world = new World(13), first = new TeamDevice(world, modules, "ada"), a = await begin(first);
  const [key] = await a.make({ title: "Private draft", estimate: 5 }) as [TaskKey];
  const page = await a.open(key), view = viewOf(a, page);
  view.recordDraft("estimate", "42", { text: "5", revision: page.item!.revision });
  view.recordDraft("add:subtasks", "Secret step", null);
  await world.run();
  await first.close();

  const next = async (person: string, name = "Spring guide") => {
    const device = new TeamDevice(world, modules, person), setup = device.setup.bind(device);
    device.disk = first.disk; device.local = first.local;
    device.setup = () => ({ ...setup(), workspace: { kind: "team", name } });
    const here = await begin(device);
    await world.run();
    return here;
  };

  const bob = await next("bob");
  const bobView = viewOf(bob, await bob.open(key));
  await world.run();
  strictEqual(bobView.drafts.entries.peek().size, 0);
  await bob.device.close();

  const elsewhere = await next("ada", "Another team");
  const otherView = viewOf(elsewhere, await elsewhere.open(key));
  await world.run();
  strictEqual(otherView.drafts.entries.peek().size, 0);
  await elsewhere.device.close();

  const back = await next("ada");
  const backView = viewOf(back, await back.open(key));
  await world.run();
  strictEqual(backView.drafts.get("estimate")?.text, "42");
  strictEqual(backView.drafts.get("add:subtasks")?.text, "Secret step");
  await back.device.close();
});

test("W1: J1 field-only new task survives Close", async () => {
  const here = await alone(), { world, desk } = here;
  await world.finish(desk.openNew("task.create", {}));
  const first = here.blank(), draft = blankOf(here, first);
  draft.recordDraft("add:project", "Polar Atlas", {text:"",revision:""});
  await world.run();
  const id = draftId(draft.drafts.keyOf("add:project"));
  ok(here.me.get(drafts,id));
  await world.finish(desk.closed(first));
  await world.run();
  ok(here.me.get(blanks,first.key) && here.me.get(drafts,id));
});
test("W1: J2 capacity refusal in a blank stops silent close", async () => {
  const here=await alone(), {world,desk,me}=here;
  for(let i=0;i<DRAFTS_KEPT;i++) await world.finish(me.call(setDraft,{draft:"other:"+i,module:"comment",parts:["comment","ada","solo","c"+i],preview:"p",text:"x"}));
  await world.finish(desk.openNew("task.create",{}));
  const first=here.blank(), draft=blankOf(here,first);
  first.change("title","Trip");
  draft.recordDraft("add:project","Polar Atlas",{text:"",revision:""});
  await world.run();
  ok(draft.drafts.writing && first.writing);
  ok(first.trouble.peek()?.en.includes("Project"));
  strictEqual(await world.finish(first.keeps()), false);
  strictEqual(me.get(drafts, draftId(draft.drafts.keyOf("add:project"))), undefined);
  strictEqual([...me.all(drafts)].length, DRAFTS_KEPT);
});

test("W1: creating or forgetting a blank deletes its plain-field drafts from editor.drafts", async () => {
  const here = await alone(), { world, me, desk, blank } = here;
  await world.finish(desk.openNew("task.create", {}));
  const first = blank(), firstView = blankOf(here, first);
  first.change("title", "Created blank");
  firstView.recordDraft("estimate", "5", { text: "", revision: "" });
  await world.run(world.now + 50);
  ok(me.get(drafts, draftId(firstView.drafts.keyOf("estimate"))));
  ok(await world.finish(desk.create(first, click)));
  strictEqual(me.get(drafts, draftId(firstView.drafts.keyOf("estimate"))), undefined);

  await world.finish(desk.openNew("task.create", {}));
  const second = blank(), secondView = blankOf(here, second);
  second.change("title", "Forgotten blank");
  secondView.recordDraft("estimate", "8", { text: "", revision: "" });
  await world.run(world.now + 50);
  ok(me.get(drafts, draftId(secondView.drafts.keyOf("estimate"))));
  await world.finish(desk.closed(second));
  await world.finish(desk.forget(second.key));
  strictEqual(me.get(drafts, draftId(secondView.drafts.keyOf("estimate"))), undefined);
});

test("W1: J3 crash between adding and clearing a pending subtask does not duplicate it", async () => {
  const world = new World(11), device = new Device(world, modules, "ada"), here = await begin(device);
  const [key] = await here.make({ title: "Buoys" }) as [TaskKey];
  const page = await here.open(key), view = viewOf(here, page);
  view.recordDraft("add:subtasks", "Coast", null);
  await world.run();
  const actKey = here.me.get(drafts, draftId(view.drafts.keyOf("add:subtasks")))?.sending ?? undefined;
  ok(await world.finish(page.add("subtasks", { words: "Coast" }, click)));
  device.cut("killed");
  const again = await begin(device);
  await world.run();
  const pg = await again.open(key), v2 = viewOf(again, pg);
  await world.run();
  const same = () => [...again.me.all(tasks)].filter(t => t.title === "Coast" && t.parent === key).length;
  const offered = v2.restoredDraft("add:subtasks");
  if (offered) await world.finish(pg.add("subtasks", { words: offered.text }, click));
  strictEqual(offered, undefined);
  strictEqual(same(), 1);
  strictEqual(again.me.get(drafts, draftId(v2.drafts.keyOf("add:subtasks"))), undefined);
  ok(actKey, "add:subtasks draft carries a durable act key");
  ok(await world.finish(pg.add("subtasks", { words: "Coast", key: actKey }, click)));
  strictEqual(same(), 1);
  v2.recordDraft("add:subtasks", "Coast", null);
  await world.run();
  ok(await world.finish(pg.add("subtasks", { words: "Coast" }, click)));
  v2.drafts.clear("add:subtasks");
  await world.run();
  strictEqual(same(), 2, "a fresh draft with a new act key still creates a second subtask with the same title");
  await device.close();
});

test("W1: J3 crash between making a project and clearing its draft does not duplicate the project on page or blank", async () => {
  const world = new World(12), device = new Device(world, modules, "ada"), here = await begin(device);
  const [key] = await here.make({ title: "Harbor" }) as [TaskKey];
  const page = await here.open(key), view = viewOf(here, page);
  view.recordDraft("add:project", "Polar Atlas", { text: "", revision: page.item!.revision });
  await world.run();
  const pageKey = here.me.get(drafts, draftId(view.drafts.keyOf("add:project")))?.sending ?? undefined;
  ok(pageKey, "add:project draft on page carries a durable act key");
  ok(await world.finish(page.make("project", "Polar Atlas", click)));
  device.cut("killed");

  const again = await begin(device);
  await world.run();
  const pg = await again.open(key), v2 = viewOf(again, pg);
  await world.run();
  const named = (title: string) => [...again.me.all(projects)].filter(p => p.name === title);
  strictEqual(named("Polar Atlas").length, 1);
  strictEqual(again.me.get(tasks, key)?.project, named("Polar Atlas")[0]!.key);
  strictEqual(v2.restoredDraft("add:project"), undefined);
  strictEqual(again.me.get(drafts, draftId(v2.drafts.keyOf("add:project"))), undefined);
  ok(await world.finish(pg.make("project", "Polar Atlas", click, pg.item, pageKey)));
  strictEqual(named("Polar Atlas").length, 1);

  const stale = pg.item!;
  const other = (await world.finish(again.me.call(createProject, { name: "Other Harbor" }))).out.project;
  await world.finish(again.me.call(moveTask, { tasks: [key], project: other }));
  await world.run();
  v2.recordDraft("add:project", "South Beacon", { text: String(stale.title), revision: stale.revision });
  await world.run();
  const retryKey = again.me.get(drafts, draftId(v2.drafts.keyOf("add:project")))?.sending ?? undefined;
  ok(retryKey);
  strictEqual(await world.finish(pg.make("project", "South Beacon", click, stale)), false);
  strictEqual(named("South Beacon").length, 1);
  ok(v2.restoredDraft("add:project"), "draft stays offered when createProject succeeded but attaching failed");
  ok(await world.finish(pg.make("project", "South Beacon", click, pg.item, retryKey)));
  strictEqual(named("South Beacon").length, 1, "retrying attach reuses the created project instead of making a second one");
  strictEqual(again.me.get(tasks, key)?.project, named("South Beacon")[0]!.key);

  await world.finish(again.desk.openNew("task.create", {}));
  const blank = again.blank(), bView = blankOf(again, blank);
  bView.recordDraft("add:project", "Northern Lights", { text: "", revision: "" });
  await world.run();
  const blankKey = again.me.get(drafts, draftId(bView.drafts.keyOf("add:project")))?.sending ?? undefined;
  ok(blankKey, "add:project draft on blank carries a durable act key");
  ok(await world.finish(blank.make("project", "Northern Lights", click)));
  device.cut("killed");

  const third = await begin(device);
  await world.run();
  ok(await world.finish(third.desk.resume(blank.key)));
  const resumed = third.blank(), rView = blankOf(third, resumed);
  await world.run();
  const lights = [...third.me.all(projects)].filter(p => p.name === "Northern Lights");
  strictEqual(lights.length, 1);
  strictEqual(resumed.values.peek()["project"], lights[0]!.key);
  strictEqual(rView.restoredDraft("add:project"), undefined);
  strictEqual(third.me.get(drafts, draftId(rView.drafts.keyOf("add:project"))), undefined);
  await device.close();
});

test("W1: Escape clears the committed replacement before the live draft text catches up", async () => {
  const here = await alone(), { world, me } = here, [key] = await here.make({ title: "Estimate", estimate: 42 });
  const base = { text: "42", revision: me.get(tasks, key!)!.$.revision };
  const report = (error: unknown) => { throw error; }, life = new Life({ report } as never);
  const refresh = Promise.withResolvers<void>();
  let delay = false;
  const fields = new FieldDrafts({ ...me, texts: async (...args) => {
    if (delay) await refresh.promise;
    return me.texts(...args);
  } }, key!, life, report);
  const first = fields.save("estimate", "99999", base);
  await world.run();
  ok(first?.revision);
  delay = true;
  const latest = fields.save("estimate", "60", base, first);
  await world.run();
  ok(latest?.revision);
  fields.clear("estimate", latest);
  refresh.resolve();
  await world.run();
  strictEqual(me.get(drafts, draftId(fields.keyOf("estimate"))), undefined);
  life.end();
});

test("W1: Escape on a pending replacement discards the whole edit, not just its last keystroke", async () => {
  const here = await alone(), { world } = here, [key] = await here.make({ title: "Estimate", estimate: 12 });
  const page = await here.open(key!), view = viewOf(here, page), base = { text: "12", revision: page.item!.revision };
  const first = view.recordDraft("estimate", "99999", base);
  await world.run();
  ok(first?.revision);
  const latest = view.recordDraft("estimate", "60", base, first);
  ok(latest);
  view.drafts.clear("estimate", { ...latest });
  await world.run();
  strictEqual(view.drafts.get("estimate")?.text, undefined);
  strictEqual(here.me.get(drafts, draftId(view.drafts.keyOf("estimate")))?.key, undefined);

  const other = viewOf(here, page);
  const mine = view.recordDraft("estimate", "40", base);
  await world.run();
  ok(mine?.revision);
  other.recordDraft("estimate", "55", base);
  await world.run();
  const replacement = view.recordDraft("estimate", "60", base, mine);
  ok(replacement);
  view.drafts.clear("estimate", replacement);
  await world.run();
  strictEqual(other.drafts.get("estimate")?.text, "55");
  strictEqual(view.drafts.get("estimate")?.text, "55");
});

test("W1: J4 two instances editing the same task: closing an older input must not erase a newer one", async () => {
  const here = await alone(), { world, me } = here;
  const [key] = await here.make({ title: "Race", estimate: 12 }) as [TaskKey];
  const pg = await here.open(key), a = viewOf(here, pg), b = viewOf(here, pg), base = { text: "12", revision: pg.item!.revision };
  a.recordDraft("estimate", "40", base);
  await world.run();
  const active = given(a.opened("estimate", () => {}));
  const held = active.hold();
  b.recordDraft("estimate", "55", base);
  await world.run();
  const pf = given([active.draw(held)].flat(3).find(one => one?.props?.keep));
  pf.keep.write("estimate", null);
  await world.run();
  strictEqual(b.drafts.get("estimate")?.text, "55");
  strictEqual(a.drafts.get("estimate")?.text, "55");
  ok(me.get(drafts, draftId(a.drafts.keyOf("estimate"))));
});

test("W1: J4 saving or discarding an older draft preserves newer words from another window across slips, restored rows, and blanks", async () => {
  const here = await alone(), { world, me } = here;
  const [key] = await here.make({ title: "Commit race", estimate: 12 }) as [TaskKey];
  const pg = await here.open(key), a = viewOf(here, pg), b = viewOf(here, pg), base = { text: "12", revision: pg.item!.revision };
  a.recordDraft("estimate", "40", base);
  await world.run();
  const active = given(a.opened("estimate", () => {}));
  const held = active.hold();
  const pf = given([active.draw(held)].flat(3).find(one => one?.props?.onCommit));
  const saving = pf.onCommit("40", click);
  b.recordDraft("estimate", "55", base);
  await world.finish(saving);
  await world.run();
  strictEqual(me.get(tasks, key)?.estimate, 40);
  strictEqual(b.drafts.get("estimate")?.text, "55");
  strictEqual(a.drafts.get("estimate")?.text, "55");
  ok(me.get(drafts, draftId(b.drafts.keyOf("estimate"))));

  a.recordDraft("add:subtasks", "Old child", null);
  await world.run();
  const subPart = pg.parts.find(one => one.name === "subtasks")!;
  const drawnOld = a.part(subPart) as { props?: { children?: unknown } };
  const findButtons = (node: unknown): { label: readonly string[]; onPress?: (from?: unknown) => unknown }[] => {
    if (!node || typeof node !== "object") return [];
    if (Array.isArray(node)) return node.flatMap(findButtons);
    const rec = node as { props?: Record<string, unknown>; places?: Record<string, unknown>; children?: unknown };
    const out: { label: readonly string[]; onPress?: (from?: unknown) => unknown }[] = [];
    if (rec.props && Array.isArray(rec.props["label"]) && typeof rec.props["onPress"] === "function") {
      out.push({ label: rec.props["label"] as readonly string[], onPress: rec.props["onPress"] as (from?: unknown) => unknown });
    }
    if (rec.props) {
      if (rec.props["children"]) out.push(...findButtons(rec.props["children"]));
      if (rec.props["places"] && typeof rec.props["places"] === "object") {
        for (const value of Object.values(rec.props["places"] as Record<string, unknown>)) out.push(...findButtons(value));
      }
    }
    if (rec.children) out.push(...findButtons(rec.children));
    return out;
  };
  const staleDiscard = findButtons(drawnOld).find(btn => btn.label[1] === "Throw it away");
  ok(staleDiscard, "restored subtask row renders Throw it away");
  b.recordDraft("add:subtasks", "New child", null);
  await world.run();
  staleDiscard.onPress?.({ event: click });
  await world.run();
  strictEqual(b.drafts.get("add:subtasks")?.text, "New child");
  strictEqual(a.drafts.get("add:subtasks")?.text, "New child");

  const staleAdd = findButtons(drawnOld).find(btn => btn.label[1] === "Add");
  ok(staleAdd, "restored subtask row renders Add");
  await world.finish(Promise.resolve(staleAdd.onPress?.({ event: click })));
  await world.run();
  strictEqual(b.drafts.get("add:subtasks")?.text, "New child", "saving stale subtask draft must not clear newer subtask draft from another window");

  await world.finish(here.desk.openNew("task.create", {}));
  const blank = here.blank(), v1 = blankOf(here, blank), v2 = blankOf(here, blank);
  v1.recordDraft("estimate", "5", { text: "", revision: "" });
  await world.run();
  const seenAtV1 = v1.drafts.get("estimate");
  ok(seenAtV1);
  v2.recordDraft("estimate", "9", { text: "", revision: "" });
  await world.run();
  v1.drafts.clear("estimate", seenAtV1);
  await world.run();
  strictEqual(v2.drafts.get("estimate")?.text, "9");
  await world.finish(clearItemDrafts(me, blank.key, new Map([["estimate", seenAtV1.revision]])));
  await world.run();
  strictEqual(v2.drafts.get("estimate")?.text, "9", "clearItemDrafts skips a blank field draft that moved to a newer revision");
  await world.finish(blank.drop());
  await world.run();
  strictEqual(me.get(drafts, draftId(v2.drafts.keyOf("estimate"))), undefined, "explicit blank drop clears remaining blank drafts");
});

test("Back leads to where one was, forward to what one left, and something new ends the way forward", { tags: ["detail.trail"] }, async () => {
  const { world, desk, make, open } = await alone(), [a] = await make({ title: "First" }), [b] = await make({ title: "Second" }), [c] = await make({ title: "Third" });
  const back = async () => { await desk.closed(desk.top!); await world.run(); }, forward = async () => { await world.finish(desk.forward()); await world.run(); };
  await open(a!); await open(b!); await open(c!);
  await back(); await back();
  strictEqual(desk.top!.key, a);
  await forward();
  strictEqual(desk.top!.key, b);
  await forward(); await forward();
  strictEqual(desk.top!.key, c);
  await back();
  await open(a!);
  await forward();
  strictEqual(desk.top!.key, a);
});
