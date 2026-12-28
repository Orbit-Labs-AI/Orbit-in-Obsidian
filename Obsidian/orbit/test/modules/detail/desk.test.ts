import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { blanks, detailModule, keepBlank, type Seen, type Text } from "../../../src/contracts/detail.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { createProject, projectModule, projects } from "../../../src/contracts/project.ts";
import { archiveTask, createTask, taskModule, tasks, updateTask, type TaskKey } from "../../../src/contracts/task.ts";
import type { Key, Module, Orbit, Stay } from "../../../src/kernel/index.ts";
import { Blank } from "../../../src/modules/detail/blank.ts";
import { Desk, type DeskPorts, type Shown } from "../../../src/modules/detail/desk.ts";
import { Page } from "../../../src/modules/detail/page.ts";
import { Device, World } from "../../kit/world/world.ts";

const modules: readonly Module[] = [
  { of: projectModule, load: () => import("../../../src/modules/project/index.ts") }, { of: taskModule, load: () => import("../../../src/modules/task/index.ts") }, { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") }, { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
];
type Told = Parameters<DeskPorts["tell"]>[0];
async function begin(device: Device) {
  const { world } = device, orbit: Orbit = await device.open(), end = new AbortController();
  for (const name of ["project", "task", "detail"]) await world.finish(orbit.part(name).start());
  const told: Told[] = [], said: { item: Key; open: boolean }[] = [], shown: { how: string; what: Shown }[] = [], errors: unknown[] = [];
  let full = false;
  const during = (signal: AbortSignal): Stay => {
    const one = orbit.stay(orbit.me, signal), call = (of: { readonly id: string }, ...more: readonly unknown[]) => full && of.id === keepBlank.id ? Promise.reject(new Error("no room")) : (one.call as (...all: readonly unknown[]) => unknown)(of, ...more);
    return Object.create(one, { call: { value: call } }) as Stay;
  };
  const desk: Desk = new Desk({
    stay: during(end.signal), during: signal => during(AbortSignal.any([end.signal, signal])), pressed: event => event === "click" ? orbit.press() : undefined, tell: note => { told.push(note); }, report: error => { errors.push(error); },
    say: one => { said.push(one); }, wait: (ms, run) => world.later(ms, run), random: () => String(world.below(1e9)),
  }, { show: (what, how) => { shown.push({ how, what }); }, close: () => { void desk.closed(desk.top!); }, back: () => { void desk.closed(desk.top!); } });
  const make = async (input: object) => (await world.finish(orbit.me.call(createTask, input as never))).out.tasks as TaskKey[];
  const change = (key: TaskKey, set: object) => world.finish(orbit.me.call(updateTask, { tasks: [key], set } as never));
  const open = async (item: Key, among?: readonly Key[]) => { await world.finish(desk.open({ item, ...(among && { among }) })); await world.run(); return desk.top as Page; };
  return { world, device, orbit, me: orbit.me, desk, told, said, shown, errors, make, change, open, blank: () => desk.top as Blank, fill: (now: boolean) => { full = now; } };
}
const alone = () => begin(new Device(new World(5), modules, "ada"));
const step = (page: Page, id: string) => { const now = page.now.peek(); return now?.fate === "here" ? now.steps.find(one => one.id === id)! : undefined!; };

test("a title that is refused stays with its own task: the next one is not touched, and the person hears whose it was", async () => {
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

test("two choices one right after the other are both stored, though the second was made on what stood before the first", async () => {
  const { world, me, make, open } = await alone(), [key] = await make({ title: "One" }), page = await open(key!);
  const both = [page.change("due", "2027-01-01"), page.change("due", "2027-01-02"), page.change("tags", { add: ["map"] }), page.change("priority", "high")];
  deepStrictEqual(await world.finish(Promise.all(both)), [true, true, true, true]);
  const { due, priority, tags } = me.get(tasks, key!)!;
  deepStrictEqual([due, priority, tags, page.troubles.peek().size, page.news.peek()], ["2027-01-02", "high", ["map"], 0, []]);
});

test("a choice over what somebody has just changed is refused at its place, and the page shows what holds", async () => {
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

test("a question asks anew when anything that it names has changed, says what, and until one has looked it takes no yes", async () => {
  const { world, me, make, change, open } = await alone(), [root, child] = await make({ title: "Book", subtasks: [{ title: "Chapter" }, { title: "Cover" }] }), page = await open(root!);
  await world.finish(page.take(step(page, "finish"), "click"));
  deepStrictEqual(page.question.peek()!.step.along!.items.map(one => one.title).toSorted(), ["Chapter", "Cover"]);
  await change(child!, { description: "Quite another chapter" });
  const [extra] = await make({ title: "Map", parent: root });
  const asked = page.question.peek()!;
  deepStrictEqual([asked.again, asked.differs.map(one => [one.title, one.is])], [true, [["Chapter", "changed"], ["Map", "came"]]]);
  strictEqual(await world.finish(page.confirm("", new Set(), "click")), false);
  strictEqual(me.get(tasks, root!)?.status, "todo");
  page.look();
  strictEqual(await world.finish(page.confirm("", new Set(), "click")), true);
  deepStrictEqual([root, child, extra].map(key => me.get(tasks, key!)?.status), ["done", "done", "done"]);
  strictEqual(page.question.peek(), null);
});

test("a yes that meets a change on its way does nothing, and the question stays and asks anew", async () => {
  const { world, orbit, me, make, open } = await alone(), [root, child] = await make({ title: "Book", subtasks: [{ title: "Chapter" }] }), page = await open(root!);
  await world.finish(page.take(step(page, "finish"), "click"));
  const theirs = orbit.me.call(updateTask, { tasks: [child!], set: { description: "changed at the last moment" } }), yes = page.confirm("", new Set(), "click");
  strictEqual(await world.finish(yes), false);
  await world.finish(theirs);
  deepStrictEqual([me.get(tasks, root!)?.status, page.question.peek()?.again, page.question.peek()?.differs.map(one => one.title)], ["todo", true, ["Chapter"]]);
});

test("Done on a page that somebody else has changed since one opened it asks first and names what changed", async () => {
  const { world, me, make, change, open } = await alone(), [key] = await make({ title: "One", description: "a" }), page = await open(key!);
  await world.finish(page.change("priority", "high"));
  await change(key!, { description: "b" });
  deepStrictEqual(page.news.peek(), ["description"]);
  strictEqual(await world.finish(page.take(step(page, "finish"), "click")), false);
  deepStrictEqual([page.question.peek()?.fields, me.get(tasks, key!)?.status], [["description"], "todo"]);
  strictEqual(await world.finish(page.confirm("", new Set(), "click")), true);
  strictEqual(me.get(tasks, key!)?.status, "done");
});

test("the tick of a subtask with open ones below asks the same question, and what is over since then is said", async () => {
  const { world, me, make, open } = await alone(), [root, child] = await make({ title: "Book", subtasks: [{ title: "Chapter" }] }), [deep] = await make({ title: "Picture", parent: child }), page = await open(root!);
  const tick = page.rows["subtasks"]!.peek()![0]!.tick!.step!;
  await world.finish(page.take(tick, "click"));
  deepStrictEqual(page.question.peek()!.step.along!.items.map(one => one.key), [deep]);
  await world.finish(me.call(archiveTask, { tasks: [child!] }, { expect: me.get(tasks, child!)!.$.revision }));
  strictEqual(page.question.peek()?.gone, true);
  strictEqual(await world.finish(page.confirm("", new Set(), "click")), false);
  strictEqual(me.get(tasks, child!)?.status, "todo");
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
  const { world, me, told, make, open } = await alone(), [key] = await make({ title: "One" }), page = await open(key!);
  strictEqual(await world.finish(page.take(step(page, "start"), "click")), true);
  strictEqual(told[0]!.says.en, "In progress");
  await world.finish(told[0]!.undo!());
  strictEqual(me.get(tasks, key!)?.status, "todo");
  await world.finish(page.change("due", "2027-01-01"));
  strictEqual(await world.finish(page.undo()), true);
  strictEqual(me.get(tasks, key!)?.due, null);
  strictEqual(await world.finish(page.undo()), false);
});

test("subtasks are added at the end, moved by hand and taken out; five prerequisites are five steps, and one refusal stops no other", async () => {
  const { world, me, make, open } = await alone(), [key] = await make({ title: "Book" }), page = await open(key!), titles = () => page.rows["subtasks"]!.peek()!.map(row => row.title);
  for (const words of ["one", "two", "three"]) strictEqual(await world.finish(page.add("subtasks", { words })), true);
  deepStrictEqual(titles(), ["one", "two", "three"]);
  strictEqual(await world.finish(page.move("subtasks", 2, 0)), true);
  deepStrictEqual(titles(), ["three", "one", "two"]);
  const row = page.rows["subtasks"]!.peek()![0]!.key;
  deepStrictEqual([await world.finish(page.shift(row, 1)), titles(), await world.finish(page.shift(row, -1)), await world.finish(page.shift(row, -1)), titles()], [true, ["one", "three", "two"], true, false, ["three", "one", "two"]]);
  strictEqual(await world.finish(page.remove("subtasks", page.rows["subtasks"]!.peek()![1]!)), true);
  deepStrictEqual(titles(), ["three", "two"]);
  const [inside] = page.rows["subtasks"]!.peek()!, others = (await Promise.all(["a", "b"].map(title => make({ title })))).flat();
  const seen = (one: TaskKey): Seen => ({ key: one, title: "", revision: me.get(tasks, one)!.$.revision });
  const all = [page.add("prerequisites", { one: seen(others[0]!) }), page.add("prerequisites", { one: inside!.item! }), page.add("prerequisites", { one: seen(others[1]!) })];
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
  await world.finish(desk.openNew("task.create", { project: other }));
  deepStrictEqual([blank().values.peek(), desk.waiting.peek().map(one => one.title)], [{ project: other }, ["Words for the guide"]]);
  blank().change("title", "Words for the other");
  await world.finish(desk.closed(desk.top!));
  deepStrictEqual(new Map([...me.all(blanks)].map(row => row.values as { title: string; project: string }).map(({ title, project }) => [title, project])), new Map([["Words for the guide", guide], ["Words for the other", other]]));
  strictEqual([...me.all(tasks)].length, 0);
  await world.finish(desk.resume(desk.waiting.peek().find(one => one.title === "Words for the guide")!.key));
  deepStrictEqual(blank().values.peek(), { project: guide, title: "Words for the guide" });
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
    if (dead) device.cut("killed"); else await device.close();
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

test("next follows the list, a link comes back, and the list hears what is shown and where one ended", async () => {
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

test("an agent never takes the place of what a person looks at, and what no module shows is refused in words", async () => {
  const { world, desk, told, make, open } = await alone(), [a] = await make({ title: "a" }), [b] = await make({ title: "b" });
  await open(a!);
  strictEqual(await world.finish(desk.open({ item: b! }, true)), "offered");
  strictEqual(await world.finish(desk.openNew("task.create", { title: "From the agent" }, true)), "offered");
  deepStrictEqual([desk.top?.key, told.map(note => note.title), desk.waiting.peek().map(one => one.title)], [a, ["b", "From the agent"], ["From the agent"]]);
  await world.finish(desk.open({ item: "decision:one" as Key })).then(() => ok(false), (error: { code: string }) => { strictEqual(error.code, "no-view"); });
});
