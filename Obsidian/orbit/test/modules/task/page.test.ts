import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { items, type Act, type ItemCode, type ItemNow, type Row, type Seen, type Step } from "../../../src/contracts/detail.ts";
import { createProject } from "../../../src/contracts/project.ts";
import { createTask, taskItem, taskRights, tasks, updateTask, type TaskKey } from "../../../src/contracts/task.ts";
import type { Orbit, Refusal, Stay } from "../../../src/kernel/index.ts";
import { Device as Alone, World } from "../../kit/world/world.ts";
import { Device as Member, module, project } from "./fixture.ts";

type Here = Extract<ItemNow, { readonly fate: "here" }>;
async function desk(person = "ada", Kind: typeof Alone = Alone) {
  const world = new World(11), device = new Kind(world, [project, module], person), orbit: Orbit = await device.open(), { me } = orbit;
  await world.finish(orbit.part("task").start());
  let code: ItemCode | undefined;
  me.items(items, all => { code = all[0]?.code; });
  await world.run();
  const on = (act: Act, options: object = {}) => world.finish(me.call(act.by, act.input, { expect: act.expect, ...(act.by.agent === "never" && { press: orbit.press() }), ...options }));
  const open = async (key: TaskKey, stay: Stay = orbit.stay(me, new AbortController().signal)) => {
    const seen: { now: ItemNow; all: ItemNow[]; parts: Record<string, readonly Row[]> } = { now: undefined!, all: [], parts: {} };
    code!.watch(key, stay, now => { seen.now = now; seen.all.push(now); });
    for (const [name, part] of Object.entries(code!.parts)) part.rows!(key, stay, rows => { seen.parts[name] = rows; });
    await world.run();
    return { seen, stay, get here() { return seen.now as Here; }, step: (id: string) => (seen.now as Here).steps.find(step => step.id === id)! };
  };
  const make = async (input: object) => (await world.finish(me.call(createTask, input as never))).out.tasks as TaskKey[];
  return { world, device, orbit, me, on, open, make, code: code! };
}
const answer = (step: Step, words = "", along: readonly Seen[] = step.along?.items ?? []) => step.act({ words, along });
const refused = (code: string) => (error: Refusal) => { strictEqual(error.code, code); return true; };
const field = (name: string) => taskItem.fields[name]!.write as (item: Seen, change: unknown) => Act;

test("every field of a task that is set on its page is stored by its operation, and clearing it leaves nothing behind", async () => {
  const { on, open, make, me, world } = await desk(), [key, other] = [(await make({ title: "One" }))[0]!, (await make({ title: "Other" }))[0]!];
  const guide = (await world.finish(me.call(createProject, { name: "Guide" }))).out.project, page = await open(key);
  const values: readonly [name: string, set: unknown, stored: unknown, clear: unknown, empty: unknown][] = [
    ["title", "Two", "Two", "Three", "Three"], ["project", guide, guide, null, null], ["parent", other, other, null, null], ["due", "2027-01-09", "2027-01-09", null, null], ["start", "2027-01-02", "2027-01-02", null, null],
    ["priority", "high", "high", null, "none"], ["estimate", 3, 3, null, null], ["tags", { add: ["bird", "map"] }, ["bird", "map"], { remove: ["map", "bird"] }, []],
    ["assignees", { add: ["critic", "translator", "writer"].map(agent => ({ to: "agent", person: "ada", agent })) }, ["critic", "translator", "writer"], { remove: ["writer", "critic", "translator"].map(agent => ({ to: "agent", person: "ada", agent })) }, []],
  ];
  const stored = (name: string) => { const value = (me.get(tasks, key) as unknown as Record<string, unknown>)[name]; return name === "assignees" ? (value as { agent: string }[]).map(one => one.agent) : value; };
  for (const [name, set, wanted, clear, empty] of values) {
    await on(field(name)(page.here.item, set));
    deepStrictEqual(stored(name), wanted, name);
    if (name !== "priority" && name !== "project") deepStrictEqual(name === "assignees" ? (page.here.values[name] as { agent: string }[]).map(one => one.agent) : page.here.values[name], wanted, name);
    await on(field(name)(page.here.item, clear));
    deepStrictEqual(stored(name), empty, name);
  }
  await on(field("description")(page.here.item, "# Why\n- [ ] draw it"));
  deepStrictEqual(page.here.texts["description"], { text: "# Why\n- [ ] draw it", revision: page.here.item.revision });
});

test("a change of what one saw changed since is refused, and one of another field isn't", async () => {
  const { on, open, make, me, world } = await desk(), [key] = await make({ title: "One" }), { here: { item } } = await open(key!);
  await world.finish(me.call(updateTask, { tasks: [key!], set: { due: "2027-02-02" } }));
  await on(field("title")(item, "Mine"));
  await world.finish(me.call(updateTask, { tasks: [key!], set: { title: "Theirs" } }));
  await on(field("title")(item, "Mine again")).then(() => ok(false), refused("changed"));
  strictEqual(me.get(tasks, key!)?.title, "Theirs");
});

test("finishing names all that is open below, however deep, and what is confirmed is exactly what was shown", async () => {
  const { on, open, make, me, world } = await desk(), [root, child] = await make({ title: "Book", subtasks: [{ title: "Chapter" }, { title: "Cover" }] });
  const [deep] = await make({ title: "Picture", parent: child }), page = await open(root!), shown = page.step("finish");
  deepStrictEqual(shown.along!.items.map(one => one.title).toSorted(), ["Chapter", "Cover", "Picture"]);
  strictEqual(shown.along!.whole, true);
  await on(answer(shown, "", [])).then(() => ok(false), refused("open-below"));
  await world.finish(me.call(updateTask, { tasks: [deep!], set: { description: "Quite another picture" } }));
  await on(answer(shown)).then(() => ok(false), refused("changed"));
  strictEqual(me.get(tasks, root!)?.status, "todo");
  await on(answer(page.step("finish")));
  deepStrictEqual([root, child, deep].map(key => me.get(tasks, key!)?.status), ["done", "done", "done"]);
  deepStrictEqual(page.here.steps.filter(step => !step.rare).map(step => step.id), ["reopen"]);
});

test("the tick of a subtask is the same step as Done on its own page, with everything below it", async () => {
  const { on, open, make, me } = await desk(), [root, child] = await make({ title: "Book", subtasks: [{ title: "Chapter" }] });
  await make({ title: "Picture", parent: child });
  const book = await open(root!), chapter = await open(child!), tick = book.seen.parts["subtasks"]![0]!.tick!;
  deepStrictEqual({ ...tick.step, act: 0 }, { ...chapter.step("finish"), act: 0 });
  await on(answer(tick.step!));
  strictEqual(me.get(tasks, child!)?.status, "done");
  const [row] = book.seen.parts["subtasks"]!;
  ok(row!.over && row!.tick!.done && row!.tick!.step!.id === "reopen");
});

test("only what the rights of the owner allow is offered, in every state, and what a person alone never has to read is not there", async () => {
  const { on, open, make, world, orbit } = await desk("ada", Member);
  const [key] = await make({ title: "One", editing: "asker", assignees: [{ to: "person", person: "bob" }] }), mine = await open(key!);
  const others = orbit.stay(orbit.as({ person: "bob" }, "window"), new AbortController().signal);
  await world.run();
  const his = await open(key!, others);
  strictEqual(mine.here.next, undefined);
  strictEqual(his.here.next, "start");
  deepStrictEqual(his.here.steps.map(step => step.id), ["start", "submit"]);
  deepStrictEqual(his.here.mayNot.toSorted(), ["acceptor", "assignees", "description", "due", "editing", "editors", "estimate", "parent", "prerequisites", "priority", "project", "related", "start", "subtasks", "tags", "title"]);
  deepStrictEqual(mine.here.mayNot, []);
  for (const step of ["start", "submit", "send-back", "finish", "reopen", "cancel"]) {
    for (const one of mine.here.steps) ok((taskRights[one.id as "finish"].from as readonly string[]).includes(orbit.me.get(tasks, key!)!.status), one.id);
    if (step === "submit") { await on(answer(mine.step("submit"), "Drawn")); strictEqual(his.here.next, undefined); strictEqual(mine.here.next, "accept"); }
    else await on(answer(mine.step(step), "because"));
  }
  strictEqual(orbit.me.get(tasks, key!)?.status, "canceled");
});

test("alone nobody is asked to accept, three agents are three, and nobody else is offered", async () => {
  const { open, make, code } = await desk(), agents = ["writer", "critic", "translator"].map(agent => ({ to: "agent" as const, person: "ada", agent }));
  const [key] = await make({ title: "One", status: "in-progress", assignees: agents }), page = await open(key!);
  deepStrictEqual(code.choices("assignees", key!, page.stay).map(one => one.title).toSorted(), ["critic", "translator", "writer"]);
  deepStrictEqual((page.here.values["assignees"] as { agent: string }[]).map(one => code.nameOf("assignees", one, page.stay)), ["writer", "critic", "translator"]);
  ok(!page.here.steps.some(step => step.id === "submit") && page.here.next === undefined);
  const [own] = await make({ title: "Mine", status: "in-progress" });
  strictEqual((await open(own!)).here.next, "finish");
});

test("what it waits for is said, leads there, and takes the filled button away; a circle and a missing one break nothing", async () => {
  const { on, open, make, me, world } = await desk(), [first] = await make({ title: "Sketch" }), [key] = await make({ title: "Print", prerequisites: [first] }), page = await open(key!);
  deepStrictEqual(page.here.lines.map(line => line.words.en), ["It waits until {name} is finished."]);
  deepStrictEqual(page.here.lines[0]!.with!["name"], { item: first, title: "Sketch" });
  strictEqual(page.here.next, undefined);
  strictEqual(page.here.state.mark, "waiting");
  deepStrictEqual([page.seen.parts["prerequisites"]!.map(row => row.title), (await open(first!)).seen.parts["dependents"]!.map(row => row.title)], [["Sketch"], ["Print"]]);
  await on(page.seen.parts["prerequisites"]![0]!.remove!.act);
  deepStrictEqual([page.here.next, page.here.lines, page.seen.parts["prerequisites"]], ["start", [], []]);
  await world.finish(me.call(updateTask, { tasks: [key!], set: { prerequisites: { add: ["task:nowhere"] } } }));
  deepStrictEqual([page.here.lines[0]!.words.en, page.seen.parts["prerequisites"]![0]!.item], ["What it waits for isn’t on this device yet.", undefined]);
  strictEqual((await open("task:unknown")).seen.now.fate, "unknown");
});

test("a change elsewhere that touches nothing on the page says nothing, and nobody hears anything after the page is closed", async () => {
  const { open, make, me, world, orbit } = await desk(), [key] = await make({ title: "One", description: "words" }), [far] = await make({ title: "Far" });
  const end = new AbortController(), page = await open(key!, orbit.stay(me, end.signal)), before = page.seen.all.length;
  await world.finish(me.call(updateTask, { tasks: [far!], set: { title: "Farther" } }));
  strictEqual(page.seen.all.length, before);
  await world.finish(me.call(updateTask, { tasks: [key!], set: { title: "Two" } }));
  strictEqual(page.here.item.title, "Two");
  end.abort();
  await world.run();
  const after = page.seen.all.length;
  await world.finish(me.call(updateTask, { tasks: [key!], set: { title: "Three" } }));
  strictEqual(page.seen.all.length, after);
});
