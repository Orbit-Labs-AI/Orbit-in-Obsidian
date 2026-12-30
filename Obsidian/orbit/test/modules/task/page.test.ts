import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { cameOf, act, items, listChanges, type Act, type ItemCode, type ItemNow, type Row, type Seen, type Step } from "../../../src/contracts/detail.ts";
import { meantKey, noWish, TRIGGER } from "../../../src/contracts/mention.ts";
import { createProject } from "../../../src/contracts/project.ts";
import { archiveTask, assignTask, cancelTask, createTask, deletedPlaces, deleteTask, finishTask, getTask, listDeleted, reopenTask, submitTask, taskItem, taskRights, tasks, updateTask, type TaskKey } from "../../../src/contracts/task.ts";
import { Page, type Note } from "../../../src/modules/detail/page.ts";
import { contract, implement, type Module, type Orbit, type Refusal, type Stay } from "../../../src/kernel/index.ts";
import { dataset, encode } from "../../kernel/store/adapter.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device as Alone, World } from "../../kit/world/world.ts";
import { Device as Member, taskModules } from "./fixture.ts";
import { proofStandIn } from "../../../src/shared/record-proof.ts";
import { proofSeat } from "./fixture.ts";

type Here = Extract<ItemNow, { readonly fate: "here" }>;
async function desk(person = "ada", Kind: typeof Alone = Alone, world = new World(11), more: readonly Module[] = []) {
  const device = new Kind(world, [...taskModules, ...more], person), orbit: Orbit = await device.open(), { me } = orbit;
  await world.finish(orbit.part("task").start());
  let code: ItemCode | undefined;
  me.items(items, all => { code = all.find(one => one.id === "task.item")?.code; });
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

test("opening the acceptance page reads the one report, not the history of 50, 10,000 or 50,000 other acts", { tags: ["task.history"] }, async t => {
  const { files } = await dataset(50_000, 500);
  const small = await dataset(50, 50);
  for (const size of [50, 10_000, 50_000]) {
    const { world, device, me, make, orbit, code } = await desk("ada", Member);
    for (const [name, body] of size === 50 ? small.files : files.slice(0, size / 500)) device.disk.put(name, body);
    await world.finish(orbit.store.look());
    const key = (await make({ title: "Table of contents" }))[0]!;
    await world.finish(me.call(submitTask, { tasks: [key], report: "The links work." }));
    const read = device.disk.read.bind(device.disk);
    let bytes = 0, reads = 0;
    device.disk.read = async path => {
      const body = await read(path);
      if (path.startsWith("log/")) { reads++; bytes += Buffer.byteLength(body ?? ""); }
      return body;
    };
    const start = performance.now();
    const page = new Page({ stay: me, during: signal => orbit.stay(me, signal), pressed: () => orbit.press(), report: error => { throw error; }, tell() {}, wait: () => () => {} }, key, taskItem, code, []);
    await world.run();
    t.diagnostic(JSON.stringify({ size, ms: performance.now() - start, bytes, reads }));
    strictEqual(page.report.peek()?.with?.["words"], "The links work.");
    strictEqual(reads, 1);
    ok(bytes < 2_000);
    await page.leave();
    await device.close();
  }
});

test("a saved task remembers a chosen spelling with its target, but pasted text adds no identity", { tags: ["mention.names"] }, async t => {
  const { me, world, orbit, make, code, device } = await desk("ada", Member);
  t.after(() => device.close());
  const key = (await make({ title: "Pier" }))[0]!;
  const page = new Page({ stay: me, during: signal => orbit.stay(me, signal), pressed: () => orbit.press(), report: error => { throw error; }, tell() {}, wait: () => () => {} }, key, taskItem, code, []);
  await world.run();
  const target = { to: "person", person: "bob" } as const;
  const text = "@Bob and @Eve";
  const saved = await world.finish(page.save("title", text, page.text("title")!, [{ trigger: TRIGGER, value: JSON.stringify({ target, wish: noWish, ask: false }), text: "@Bob ", from: 0, to: 5 }]));
  ok("done" in saved);
  deepStrictEqual(Object.entries(me.get(tasks, key)!.names), [[meantKey("@Bob", target), target]]);
  await page.leave();
});

test("the open page pairs Accept with a 280-character report and replaces it with the reason on return", { tags: ["task.history"] }, async () => {
  const { me, world, orbit, make, code } = await desk("ada", Member);
  const key = (await make({ title: "Proofs" }))[0]!;
  const page = new Page({ stay: me, during: signal => orbit.stay(me, signal), pressed: () => orbit.press(), report: error => { throw error; }, tell() {}, wait: () => () => {} }, key, taskItem, code, []);
  const report = "读".repeat(279) + "🌿" + "Final note";
  const { act } = await world.finish(me.call(submitTask, { tasks: [key], report }));
  await world.run();
  strictEqual((page.now.peek() as Here).next, "accept");
  deepStrictEqual([page.report.peek()?.read, page.report.peek()?.with?.["words"]], [act, "读".repeat(279) + "🌿…"]);
  await world.finish(me.call(updateTask, { tasks: [key], status: "todo", reason: "Check the spine" }));
  await world.run();
  strictEqual(page.report.peek()?.with?.["words"], "Check the spine");
  await page.leave();
});

test("one entry covers the whole edit; the before value can be taken as a fresh change and an old press is refused", { tags: ["task.history"] }, async () => {
  const { make, me, world, orbit, code } = await desk("ada", Member, undefined, [proofSeat("ada")]);
  const key = (await make({ title: "First", description: "Long ".repeat(5000), tags: ["initial"] }))[0]!;
  const change = await world.finish(me.call(updateTask, { tasks: [key], set: { title: "Second", priority: "high", tags: { add: ["added"], remove: ["initial"] } }, reason: "The schedule changed." }));
  const read = (after?: string) => world.finish(me.call(listChanges, { item: key, limit: 1, ...(after && { after }) }));
  const { changes, more } = (await read()).out;
  strictEqual(changes.length, 1);
  const latest = changes[0]!;
  deepStrictEqual([latest.act, latest.did, latest.by?.person, latest.reason], [change.act, "task.update", "ada", "The schedule changed."]);
  const title = latest.fields.find(one => one.field === "title")!;
  deepStrictEqual([title.from, title.to], ["First", "Second"]);
  const tags = latest.fields.find(one => one.field === "tags")!;
  deepStrictEqual([tags.from, tags.to], [["initial"], ["added"]]);
  const older = (await read(more!)).out;
  strictEqual(older.more, null);
  strictEqual(older.changes[0]!.fields.find(one => one.field === "description")!.to, "Long ".repeat(5000));
  const page = new Page({ stay: me, during: signal => orbit.stay(me, signal), pressed: () => orbit.press(), report: error => { throw error; }, tell() {}, wait: () => () => {} }, key, taskItem, code, []);
  await world.run();
  const seen = page.item!;
  ok(await world.finish(page.change("title", title.from, undefined, seen)));
  strictEqual(me.get(tasks, key)?.title, "First");
  strictEqual((await read()).out.changes[0]!.did, "task.update");
  await world.finish(me.call(updateTask, { tasks: [key], set: { title: "Written elsewhere" } }));
  strictEqual(await world.finish(page.change("title", title.from, undefined, seen)), false);
  strictEqual(me.get(tasks, key)?.title, "Written elsewhere");
  await page.leave();
});

test("every field of a task that is set on its page is stored by its operation, and clearing it leaves nothing behind", { tags: ["task.estimate"] }, async () => {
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

test("Repeat on a task page uses its own operation; only a repeating task offers Skip", { tags: ["task.repeat"] }, async () => {
  const { on, open, make, me } = await desk();
  const [task] = await make({ title: "File accounts", due: "2027-01-31" });
  const page = await open(task!);
  strictEqual(page.step("skip"), undefined);
  const repeat = { from: "due", rule: { frequency: "monthly", monthDay: -1 } };
  const save = field("repeat")(page.here.item, repeat);
  strictEqual(save.by.id, "task.set-repeat");
  await on(save);
  deepStrictEqual(page.here.values["repeat"], repeat);
  await on(answer(page.step("skip")));
  deepStrictEqual([...me.all(tasks)].map(row => [row.status, row.due]).sort(), [["canceled", "2027-01-31"], ["todo", "2027-02-28"]]);
});

test("A saved working-day rule warns on the page when a year is missing, and a Monday–Friday rule does not", async () => {
  const { on, open, make } = await desk();
  const [task] = await make({ title: "File accounts", due: "2028-01-07", repeat: { from: "due", rule: { frequency: "daily", onNonWorking: "skip" } } });
  const page = await open(task!);
  ok(page.here.lines.some(line => line.words.en.includes("2028") && line.words.zh.includes("2028")));
  await on(field("repeat")(page.here.item, { from: "due", rule: { frequency: "weekly", weekdays: [1, 2, 3, 4, 5] } }));
  strictEqual(page.here.lines.length, 0);
});

test("in a team who accepts and who may change it are set and taken back through their own operations", async () => {
  const { on, open, make, me } = await desk("ada", Member), [key] = await make({ title: "One" }), page = await open(key!), stored = (name: string) => (me.get(tasks, key!) as unknown as Record<string, unknown>)[name];
  const values: readonly [name: string, set: unknown, stored: unknown, clear: unknown, empty: unknown][] = [
    ["editing", "asker", "asker", null, null], ["editors", { add: ["bob", "cy"] }, ["bob", "cy"], { remove: ["cy", "bob"] }, []], ["acceptor", "bob", "bob", null, null],
  ];
  for (const [name, set, wanted, clear, empty] of values) {
    await on(field(name)(page.here.item, set));
    deepStrictEqual(stored(name), wanted, name);
    await on(field(name)(page.here.item, clear));
    deepStrictEqual(stored(name), empty, name);
  }
});

test("a change of what one saw changed since is refused, and one of another field isn't", { tags: ["task.safe-write"] }, async () => {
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
  deepStrictEqual(shown.along!.items.map(one => one.title), ["Chapter", "Picture", "Cover"]);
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
  deepStrictEqual(his.here.steps.map(step => step.id), ["start", "submit", "give-back"]);
  deepStrictEqual([...his.here.mayNot].sort(), ["acceptor", "assignees", "description", "due", "editing", "editors", "estimate", "files", "parent", "prerequisites", "priority", "project", "related", "repeat", "start", "subtasks", "tags", "title"]);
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
  const choices = code.choices("assignees", key!, page.stay);
  deepStrictEqual(choices.map(one => (one.value as { to: string; agent: string }).agent).toSorted(), ["critic", "translator", "writer"]);
  deepStrictEqual(choices.map(one => one.title), ["Agent", "Agent", "Agent"]);
  deepStrictEqual((page.here.values["assignees"] as { agent: string }[]).map(one => code.nameOf("assignees", one, page.stay)), ["Agent", "Agent", "Agent"]);
  strictEqual(code.nameOf("assignees", { to: "agent", person: "ada", agent: "alphaino" }, page.stay), "AlphainO");
  ok(!page.here.steps.some(step => step.id === "submit") && page.here.next === undefined);
  const [own] = await make({ title: "Mine", status: "in-progress" });
  strictEqual((await open(own!)).here.next, "finish");
});

test("alone no word of the page speaks of a team, in any state and in both languages", { tags: ["runtime.solo-workspace-mode"] }, async () => {
  const { on, open, make } = await desk(), [key] = await make({ title: "One" }), page = await open(key!), said = new Set<string>();
  const hear = (...names: readonly ({ readonly zh: string; readonly en: string } | undefined)[]) => { for (const one of names) if (one) said.add(`${one.en} ${one.zh}`.replace(/\{[a-z]+\}/g, "")); };
  for (const data of [...Object.values(taskItem.fields), ...taskItem.sentences.map(({ words, for: whose }) => ({ name: words, for: whose })), ...Object.values(taskItem.parts)]) if (data.for !== "team") hear("alone" in data && data.alone || data.name, "empty" in data ? data.empty : undefined);
  for (const step of ["start", "finish", "reopen", "cancel", "reopen"]) {
    const { steps, lines, state } = page.here;
    hear(state.words, ...steps.flatMap(one => [one.name, one.words?.name, one.along?.name]), ...lines.map(line => line.words));
    await on(answer(page.step(step), "because"));
  }
  deepStrictEqual([...said].filter(one => /team|member|colleague|reviewer|assignee|acceptor|editor|团队|成员|同事|负责|评审|编辑者/i.test(one)), []);
  ok(said.size > 25);
});

test("a record of which this device can't read a field shows what it has and says which, and nothing on it can be changed", async () => {
  const { device, make, me, open, world } = await desk();
  const [prior] = await make({ title: "Proof" }), [linked] = await make({ title: "Peer" });
  const [key] = await make({ title: "Tide map", due: "2027-01-05", description: "Six creeks", prerequisites: [prior!], related: [linked!], subtasks: [{ title: "Cover" }] });
  await make({ title: "After", prerequisites: [key!] });
  const page = await open(key!);
  strictEqual(page.here.fate, "here");
  await world.finish(me.call(updateTask, { tasks: [key!], set: { due: "2027-01-06" } }));
  const acts = device.disk.names("log").flatMap(name => device.disk.peek(name)!.trim().split("\n").map(line => JSON.parse(line))).filter(one => one.do?.some((each: { set?: object }) => each.set && "due" in each.set)), last = acts.at(-1);
  const [path, text] = encode([{ ...last, act: "stranger0001.1", n: last.n + 1, do: [{ ...last.do[0], seen: [last.act], set: { due: 7 } }] }], "log/import/stranger0001-1-1");
  device.disk.put(path, text);
  await world.run();
  const { now, parts } = page.seen;
  ok(now.fate === "damaged", now.fate);
  deepStrictEqual([now.item.title, now.lines.map(line => line.with!["fields"]), "steps" in now], ["Tide map", ["截止日期"], false]);
  deepStrictEqual(Object.fromEntries(Object.entries(parts).map(([name, list]) => [name, list.length])), { subtasks: 1, prerequisites: 1, dependents: 1, related: 1, files: 0 });
  ok(Object.values(parts).every(rows => rows.every(row => !row.remove && !row.tick)));
});

test("tasks that wait for each other in a circle, made on two devices apart, open and say so, and one change ends it", async () => {
  const world = new World(12), hub = new Hub(world), phone = new Alone(world, [...taskModules], "ada"), { on, open, make, me, orbit, device } = await desk("ada", Alone, world);
  const [one, two] = [(await make({ title: "One" }))[0]!, (await make({ title: "Two" }))[0]!], other = await phone.open(), meet = async () => { for (const each of [device, phone, device]) await world.finish(hub.meet(each, "sync")); await world.run(); };
  await world.finish(other.part("task").start());
  await meet();
  await world.finish(me.call(updateTask, { tasks: [one], set: { prerequisites: { add: [two] } } }));
  await world.finish(other.me.call(updateTask, { tasks: [two], set: { prerequisites: { add: [one] } } }));
  await meet();
  const page = await open(one);
  deepStrictEqual([page.here.lines.map(line => line.words.en), page.here.state.mark, page.here.next], [["These tasks wait for each other, or each was placed under the other. Change one to continue.", "It waits until {name} is finished."], "waiting", undefined]);
  await on(page.seen.parts["prerequisites"]![0]!.remove!.act);
  deepStrictEqual([page.here.lines, page.here.next, orbit.me.get(tasks, two)!.prerequisites], [[], "start", [one]]);
});

test("a subtask that waits only because its parent does isn’t marked for it on the page of that parent, and is elsewhere", { tags: ["task.prerequisites"] }, async () => {
  const { open, make } = await desk(), [first] = await make({ title: "Sketch" }), [book, plain, held] = await make({ title: "Book", prerequisites: [first], subtasks: [{ title: "Plain" }, { title: "Held", prerequisites: [first] }] });
  await make({ title: "Shelf", prerequisites: [plain, held] });
  const marks = async (key: TaskKey, part: string) => (await open(key)).seen.parts[part]!.map(row => [row.title, row.mark]);
  deepStrictEqual(await marks(book!, "subtasks"), [["Plain", "todo"], ["Held", "waiting"]]);
  const [shelf] = await make({ title: "Second shelf", prerequisites: [plain] });
  deepStrictEqual(await marks(shelf!, "prerequisites"), [["Plain", "waiting"]]);
});

test("what it waits for is said, leads there, and takes the filled button away; what isn’t on this device breaks nothing", { tags: ["task.prerequisites", "task.followers"] }, async () => {
  const { on, open, make, orbit, world } = await desk(), [first] = await make({ title: "Sketch" }), [key] = await make({ title: "Print", prerequisites: [first] }), page = await open(key!);
  deepStrictEqual(page.here.lines.map(line => line.words.en), ["It waits until {name} is finished."]);
  deepStrictEqual(page.here.lines[0]!.with!["name"], { item: first, title: "Sketch" });
  strictEqual(page.here.next, undefined);
  strictEqual(page.here.state.mark, "waiting");
  deepStrictEqual([page.seen.parts["prerequisites"]!.map(row => row.title), (await open(first!)).seen.parts["dependents"]!.map(row => row.title)], [["Sketch"], ["Print"]]);
  await on(page.seen.parts["prerequisites"]![0]!.remove!.act);
  deepStrictEqual([page.here.next, page.here.lines, page.seen.parts["prerequisites"]], ["start", [], []]);
  await world.finish(orbit.store.commit({ by: { person: "ada" }, via: "window", op: updateTask.id, do: [orbit.store.table(tasks).change(key!, { "prerequisites/task:nowhere": true })] }));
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

test("deleting takes along what is open below and says what stays; Restore brings all of it back", async () => {
  const { on, open, make, me } = await desk(), [book, cover, index] = await make({ title: "Book", description: "All of it", subtasks: [{ title: "Cover" }, { title: "Index", status: "done" }] }) as [TaskKey, TaskKey, TaskKey];
  const [send] = await make({ title: "Send", prerequisites: [cover] }) as [TaskKey], page = await open(book), below = await open(index), step = page.step("delete");
  deepStrictEqual([step.rare, step.destroys, step.along!.items.map(one => one.title), cameOf(step).en], [true, true, ["Cover"], "Moved to the trash, with 1 subtask; the subtask “Index” stays, one level up"]);
  await on(answer(step));
  deepStrictEqual([book, cover, index].map(key => me.fate(tasks, key)), ["deleted", "deleted", "here"]);
  const { now } = page.seen;
  if (now.fate !== "deleted") throw new Error(now.fate);
  deepStrictEqual([now.item.title, now.texts["description"]!.text, now.lines[0]!.words.en], ["Book", "All of it", "Deleted: {day}. This is what it said last."]);
  deepStrictEqual([below.here.lines[0]!.words.en, below.here.lines[0]!.with!["name"]], ["Its parent “{name}” was deleted, so it now stands at the top level.", { item: book, title: "Book" }]);
  strictEqual((await open(send)).here.lines.length, 0);
  await on(answer(now.steps[0]!));
  deepStrictEqual([page.here.fate, me.get(tasks, cover)!.parent, below.here.lines], ["here", book, []]);
});

test("in a team only who asked for it or made it may delete, others' open subtasks stay, and the page names who deleted", async () => {
  const world = new World(23), hub = new Hub(world), ada = await desk("ada", Member, world, [proofSeat("ada")]), bob = await desk("bob", Member, world, [proofSeat("bob")]), meet = async () => { for (let turn = 0; turn < 2; turn++) for (const { device } of [ada, bob]) { await world.finish(hub.meet(device, "git")); await world.run(); } };
  const [book] = await ada.make({ title: "Book" }) as [TaskKey];
  await meet();
  const [page] = await bob.make({ title: "Page", parent: book }) as [TaskKey];
  await meet();
  const here = await ada.open(book), there = await bob.open(book);
  strictEqual(there.step("delete"), undefined);
  deepStrictEqual([here.step("delete").along, here.step("delete").says![0]!.with!["name"]], [undefined, "Page"]);
  await ada.on(answer(here.step("delete")));
  await meet();
  const { now } = there.seen;
  if (now.fate !== "deleted") throw new Error(now.fate);
  deepStrictEqual([now.steps, now.lines[0]!.with!["person"]], [[], "Ada"]);
  strictEqual(bob.me.get(tasks, page)!.parent, book);
});

test("whoever may not see a task finds it neither on its page nor in the trash nor in a count, and is offered no Restore", async () => {
  const hidden = new Set<string>(), eyes = contract({ id: "eyes", name: { zh: "可见", en: "Eyes" }, guards: true });
  const guard: Module = { of: eyes, load: async () => ({ default: implement(eyes, () => ({ guard: { may: () => ({ yes: true }), sees: (by, _of, key) => by.person !== "bob" || !hidden.has(key) } })) }) };
  const world = new World(29), device = new Member(world, [guard, ...taskModules], "ada"), orbit = await device.open(), { me } = orbit, bob = orbit.stay(orbit.as({ person: "bob" }, "window"), new AbortController().signal);
  for (const name of ["eyes", "task"]) await world.finish(orbit.part(name).start());
  let code: ItemCode | undefined;
  me.items(items, all => { code = all.find(one => one.id === "task.item")?.code; });
  const make = async (title: string) => (await world.finish(me.call(createTask, { title }))).out.tasks[0] as TaskKey, gone = await make("Secret and deleted"), here = await make("Secret"), shown = await make("For all"), all = await make("Deleted for all");
  for (const key of [gone, all]) await world.finish(me.call(deleteTask, { tasks: [key] }, { expect: [me.get(tasks, key)!.$.revision] }));
  await world.finish(me.call(updateTask, { tasks: [shown], set: { related: { add: [here] } } }));
  for (const key of [gone, here]) hidden.add(key);
  const look = async (key: TaskKey, stay: Stay) => { let now: ItemNow | undefined; const stop = code!.watch(key, stay, next => { now = next; }); await world.run(); stop(); return now!; };
  deepStrictEqual([await look(gone, bob), await look(here, bob)], [{ fate: "unknown" }, { fate: "unknown" }]);
  const kept = code!.watch(all, bob, () => {}), late = await make("Hidden while a page is open");
  hidden.add(late);
  deepStrictEqual(await look(late, bob), { fate: "unknown" });
  kept();
  const theirs = await look(all, bob), mine = await look(gone, me);
  deepStrictEqual([theirs.fate, "steps" in theirs && theirs.steps, mine.fate, "steps" in mine && mine.steps.map(one => one.id)], ["deleted", [], "deleted", ["restore"]]);
  deepStrictEqual([(await world.finish(bob.call(listDeleted, {}))).out.tasks.map(one => one.title), (await world.finish(bob.call(deletedPlaces, {}))).out.all], [["Deleted for all"], 1]);
  deepStrictEqual(code!.choices("related", shown, bob).map(one => one.title), []);
  await device.close();
});

test("what goes along hangs together: below a subtask that stays nothing goes, and Restore brings back exactly what the question named", async () => {
  const { on, open, make, me, world } = await desk(), [root, shelf, page] = await make({ title: "Root", subtasks: [{ title: "Shelf" }, { title: "Page" }] }) as [TaskKey, TaskKey, TaskKey];
  const [below] = await make({ title: "Below the shelf", parent: shelf }) as [TaskKey], [line] = await make({ title: "Line", parent: page }) as [TaskKey];
  await on(act(archiveTask, { tasks: [shelf] }, [me.get(tasks, shelf)!.$.revision]));
  const shown = await open(root), step = shown.step("delete");
  deepStrictEqual(step.along!.items.map(one => one.title), ["Page", "Line"]);
  strictEqual(step.says![0]!.with!["name"], "Shelf");
  await on(answer(step));
  deepStrictEqual([root, page, line, shelf, below].map(key => me.fate(tasks, key)), ["deleted", "deleted", "deleted", "here", "here"]);
  const rows = (await world.finish(me.call(listDeleted, {}))).out.tasks;
  deepStrictEqual(rows.find(one => one.key === root)!.along.map(one => one.key), [page, line]);
  await on(answer((shown.seen.now as unknown as Here).steps[0]!));
  deepStrictEqual([root, page, line].map(key => me.fate(tasks, key)), ["here", "here", "here"]);
});

test("a subtask whose own parent was deleted earlier goes along and comes back with the task it stands below now", async () => {
  const { on, open, make, me } = await desk(), [root, middle] = await make({ title: "Root", subtasks: [{ title: "Middle" }] }) as [TaskKey, TaskKey], [leaf] = await make({ title: "Leaf", parent: middle }) as [TaskKey];
  await on(act(deleteTask, { tasks: [middle] }, [me.get(tasks, middle)!.$.revision]));
  const shown = await open(root);
  deepStrictEqual(shown.step("delete").along!.items.map(one => one.title), ["Leaf"]);
  await on(answer(shown.step("delete")));
  await on(answer((shown.seen.now as unknown as Here).steps[0]!));
  deepStrictEqual([root, middle, leaf].map(key => me.fate(tasks, key)), ["here", "deleted", "here"]);
});

test("open work below a finished task stays when that is deleted, because Restore could not put it back there", async () => {
  const { on, open, make, me, orbit, world } = await desk(), [root] = await make({ title: "Root" }) as [TaskKey], [late] = await make({ title: "Late", parent: root }) as [TaskKey];
  await world.finish(orbit.store.commit({ by: { person: "ada" }, via: "window", op: updateTask.id, do: [orbit.store.table(tasks).change(root, { status: "done" })] }));
  await world.run();
  const step = (await open(root)).step("delete");
  deepStrictEqual([step.along, step.says![0]!.with!["name"]], [undefined, "Late"]);
  await on(answer(step));
  deepStrictEqual([me.fate(tasks, root), me.fate(tasks, late)], ["deleted", "here"]);
});

test("a page that is open names people as soon as it is known who is who, and one that was closed before hears nothing of it", async () => {
  let starts = 0;
  const seat = proofSeat("ada", proofStandIn("proven"), new Map([["gh-bob", "Bob Chen"]]), () => ++starts > 1 ? Promise.resolve() : new Promise(() => {}));
  const { open, orbit, world, me } = await desk("ada", Member, undefined, [seat]), end = new AbortController();
  const [key] = (await world.finish(orbit.as({ person: "gh-bob" }, "window").call(createTask, { title: "Report" }))).out.tasks, { act } = me.get(tasks, key!)!.$.last;
  await world.finish(orbit.store.commit({
    by: { person: "gh-bob", agent: { id: "alphaino" } }, via: "agent", op: "task.delete",
    do: [{ in: tasks.id, id: key!, seen: [act], set: { $gone: true }, for: { $gone: { "*": [act] } } }],
  }));
  const who = (now: ItemNow) => (now as unknown as { lines: readonly { with?: Record<string, unknown> }[] }).lines[0]!.with!["person"];
  const closed = (await open(key!, orbit.stay(me, end.signal))).seen, heard = closed.all.length;
  end.abort();
  orbit.retry("identity");
  const { seen } = await open(key!);
  deepStrictEqual(seen.all.map(who), [undefined, "Bob Chen的 AlphainO"]);
  deepStrictEqual([closed.all.length, who(closed.now)], [heard, undefined]);
});

test("an imported deleted task without writer or time says unknown in a team and stays quiet alone", async () => {
  for (const mode of ["solo", "team"] as const) {
    const { open, orbit, world } = await desk("ada", mode === "team" ? Member : Alone);
    const key = "task:old-gone" as TaskKey;
    const set = { title: "Old gone", status: "todo", priority: "none", rank: "m", archived: false };
    const sum1 = await orbit.store.hash(["old.md", null, null, null, set]);
    const first = await world.finish(orbit.store.commit({
      by: { person: "gh-bob" }, via: "window", op: "task.import",
      do: [{ in: tasks.id, id: key, made: true, seen: [], set, old: { from: "dev23", place: "old.md", sum: sum1 } }],
    }));
    const imported = (await world.finish(orbit.me.call(listChanges, { item: key }))).out.changes[0]!;
    deepStrictEqual([imported.by, imported.at, imported.reason, imported.source], [null, null, "", "import"]);
    const sum2 = await orbit.store.hash(["old.md", null, null, null, null]);
    await world.finish(orbit.store.commit({
      by: { person: "gh-bob" }, via: "window", op: "task.import",
      do: [{ in: tasks.id, id: key, seen: [first.act], set: { $gone: true }, for: { $gone: { "*": [first.act] } }, old: { from: "dev23", place: "old.md", sum: sum2 } }],
    }));
    await world.run();
    const shown = (await open(key)).seen.now as unknown as { fate: string; lines: readonly { words: { en: string; zh: string } }[] };
    strictEqual(shown.fate, "deleted");
    strictEqual(shown.lines[0]!.words.en, mode === "team" ? "Deleted by unknown. This is what it said last." : "Deleted. This is what it said last.");
    ok(!shown.lines[0]!.words.en.includes("gh-bob"));
    const listed = (await world.finish(orbit.me.call(listDeleted, {}))).out.tasks.find(one => one.key === key)!;
    deepStrictEqual([listed.at, listed.by], [null, null]);
  }
});

test("#4356: an assignee on an asker-edited task gets a give-back step across todo, done and archived while assignees stays disabled", async () => {
  let denyAssign = false;
  const of = contract({ id: "access", name: { en: "Access", zh: "权限" }, guards: true });
  const guard: Module = { of, load: async () => ({ default: implement(of, () => ({ guard: {
    sees: () => true,
    may: ({ operation }) => denyAssign && operation === assignTask ? { yes: false, code: "forbidden", says: { en: "Denied", zh: "禁止" } } : { yes: true },
  } })) }) };
  const world = new World(29), device = new Member(world, [...taskModules.filter(m => m.of.id !== "access"), guard], "gh-alice"), orbit = await device.open();
  await world.finish(orbit.part("task").start());
  const bob = orbit.stay(orbit.as({ person: "gh-bob" }, "window"), new AbortController().signal);
  const alice = orbit.stay(orbit.me, new AbortController().signal);
  const bobAs = { to: "person" as const, person: "gh-bob" }, chenAs = { to: "person" as const, person: "gh-chen" };
  const key = (await world.finish(orbit.me.call(createTask, { title: "Locked", editing: "asker", assignees: [bobAs, chenAs] }))).out.tasks[0]!;
  let code: ItemCode | undefined;
  orbit.me.items(items, all => { code = all.find(one => one.id === "task.item")?.code; });
  await world.run();
  const watch = async (who: Stay) => {
    let now: Here | undefined;
    const stop = code!.watch(key, who, next => { if (next.fate === "here") now = next; });
    await world.run();
    stop();
    return now!;
  };
  const aliceTodo = await watch(alice);
  strictEqual(aliceTodo.steps.some(one => one.id === "give-back"), false);
  const bobTodo = await watch(bob);
  ok(bobTodo.mayNot.includes("assignees"));
  ok(bobTodo.steps.some(one => one.id === "give-back"));
  denyAssign = true;
  orbit.rightsChanged();
  await world.run();
  strictEqual((await watch(bob)).steps.some(one => one.id === "give-back"), false);
  denyAssign = false;
  orbit.rightsChanged();
  await world.run();
  await world.finish(orbit.me.call(finishTask, { tasks: [key] }, { expect: orbit.me.get(tasks, key)!.$.revision, press: orbit.press() }));
  const bobDone = await watch(bob);
  deepStrictEqual([bobDone.mayNot.includes("assignees"), bobDone.steps.map(one => one.id)], [true, ["give-back"]]);
  await world.finish(orbit.me.call(archiveTask, { tasks: [key] }, { expect: orbit.me.get(tasks, key)!.$.revision, press: orbit.press() }));
  const bobArchived = await watch(bob);
  const step = bobArchived.steps.find(one => one.id === "give-back")!;
  ok(step);
  const spec = step.act({ words: "", along: [] });
  await world.finish(bob.call(spec.by, spec.input, { expect: spec.expect }));
  deepStrictEqual(orbit.me.get(tasks, key)!.assignees, [chenAs]);
  strictEqual((await watch(bob)).steps.some(one => one.id === "give-back"), false);
  await device.close();
});

test("#4429: an agent page omits Start while waiting and keeps Submit in solo while a human alone still hides Submit", async () => {
  const { orbit, world, make, me } = await desk("ada", Alone);
  const [blocker] = await make({ title: "First" }) as [TaskKey], [waiting] = await make({ title: "Second", prerequisites: [blocker] }) as [TaskKey];
  const [active] = await make({ title: "Active", status: "in-progress" }) as [TaskKey];
  const ctrl = new AbortController(), agent = orbit.stay(orbit.as({ person: "ada", agent: { id: "alphaino" } }, "agent"), ctrl.signal), human = orbit.stay(me, ctrl.signal);
  let code: ItemCode | undefined;
  me.items(items, all => { code = all.find(one => one.id === "task.item")?.code; });
  await world.run();
  const stepsFor = (key: TaskKey, stay: Stay) => { const now = code!.now!(key, stay); return now.fate === "here" ? now.steps.map(s => s.id) : []; };
  strictEqual(stepsFor(waiting, agent).includes("start"), false);
  strictEqual(stepsFor(waiting, human).includes("start"), true);
  strictEqual(stepsFor(active, agent).includes("submit"), true);
  strictEqual(stepsFor(active, human).includes("submit"), false);
  ctrl.abort();
});

test("in the dialog, Restore brings back a grandchild below a live edited middle, and asks with its name when the live middle blocks it", async () => {
  const world = new World(19), hub = new Hub(world), devices = [new Member(world, [...taskModules], "ada"), new Member(world, [...taskModules], "bob")];
  const [adaOrbit, bobOrbit] = await Promise.all(devices.map(one => one.open())) as [Orbit, Orbit];
  for (const orbit of [adaOrbit, bobOrbit]) await world.finish(orbit.part("task").start());
  const meet = async () => { for (let i = 0; i < 2; i++) for (const device of devices) { await world.finish(hub.meet(device, "sync")); await world.run(); } };
  const make = async (orbit: Orbit, input: object) => (await world.finish(orbit.me.call(createTask, input as never))).out.tasks[0] as TaskKey;
  const root = await make(adaOrbit, { title: "Book" }), middle = await make(adaOrbit, { title: "Part", parent: root }), leaf = await make(adaOrbit, { title: "Page", parent: middle }), other = await make(adaOrbit, { title: "Cover", parent: root });
  await meet();
  let code: ItemCode | undefined;
  adaOrbit.me.items(items, all => { code = all.find(one => one.id === "task.item")?.code; });
  await world.run();
  const told: Note[] = [], click = { isTrusted: true, type: "click" };
  const page = new Page({
    stay: adaOrbit.me, during: signal => adaOrbit.stay(adaOrbit.me, signal), pressed: ev => (ev as { isTrusted?: boolean })?.isTrusted ? adaOrbit.press() : undefined,
    wait: (ms, run) => world.later(ms, run), report: error => { throw error; }, tell: note => { told.push(note); },
  }, root, taskItem, code!, []);
  await world.finish(page.ready());
  const del = (page.now.peek() as Here).steps.find(one => one.id === "delete")!;
  await world.finish(page.take(del, click));
  await world.finish(bobOrbit.me.call(updateTask, { tasks: [middle], set: { title: "Canceled part" } }));
  await world.finish(bobOrbit.me.call(cancelTask, { tasks: [middle] }, { expect: [bobOrbit.me.get(tasks, middle)!.$.revision] }));
  await meet();
  const deleted = page.now.peek();
  if (deleted?.fate !== "deleted") throw new Error(String(deleted?.fate));
  ok(/Page.* stayed in the trash$/.test(cameOf(deleted.steps[0]!).en), cameOf(deleted.steps[0]!).en);
  await world.finish(bobOrbit.me.call(reopenTask, { tasks: [middle] }, { expect: [bobOrbit.me.get(tasks, middle)!.$.revision] }));
  await meet();
  const restore = (page.now.peek() as typeof deleted).steps[0]!;
  strictEqual(cameOf(restore).en, "Restored, with 2 subtasks");
  strictEqual(await world.finish(page.take(restore, click)), true);
  await meet();
  deepStrictEqual([root, middle, leaf, other].map(key => adaOrbit.me.fate(tasks, key)), ["here", "here", "here", "here"]);
  strictEqual(adaOrbit.me.get(tasks, middle)!.title, "Canceled part");
  await world.finish(page.leave());
  for (const device of devices) await device.close();
});

test("work-18: getTask output schema describes estimate as working days", () => {
  const fields = (getTask.output.json["properties"] as Record<string, Record<string, unknown>>)["fields"]!;
  const oneOf = fields["anyOf"] as Record<string, unknown>[];
  const props = oneOf.find(one => "properties" in one)!["properties"] as Record<string, Record<string, unknown>>;
  const estimateDesc = JSON.stringify(props["estimate"]);
  ok(/working days/i.test(estimateDesc), estimateDesc);
});

test("work-15: choices on an unwatched Stay reflect tasks and tags created afterwards", async () => {
  const { orbit, me, make, code } = await desk();
  const ctrl = new AbortController(), stay = orbit.stay(me, ctrl.signal);
  deepStrictEqual(code.choices("tags", null, stay), []);
  deepStrictEqual(code.choices("parent", null, stay), []);
  await make({ title: "Later task", tags: ["later-tag"] });
  ok(code.choices("tags", null, stay).some(one => one.title === "later-tag"));
  ok(code.choices("parent", null, stay).some(one => one.title === "Later task"));
  ctrl.abort();
});

test("a deleted task from dev.23 says who deleted it; a forged import says unknown", async () => {
  let why: "old" | "mismatch" = "old";
  const seat = proofSeat("ada", proofStandIn(wrote => wrote.old ? { state: "unproven", why } : undefined), new Map([["bob", "Bob Chen"]]));
  const { open, orbit, world } = await desk("ada", Member, undefined, [seat]), key = "task:old-deleted" as TaskKey, at = "2026-09-01T10:00:00.000Z", by = { person: "bob" };
  const old = { from: "dev23", place: "gone.md", at, by };
  const set = { title: "Old and gone", status: "todo", priority: "none", rank: "m", archived: false };
  const first = await world.finish(orbit.store.commit({ by: { person: "ada" }, via: "window", op: "task.import", do: [{ in: tasks.id, id: key, made: true, seen: [], set, old: { ...old, sum: await orbit.store.hash(["gone.md", at, by, null, set]) } }] }));
  await world.finish(orbit.store.commit({ by: { person: "ada" }, via: "window", op: "task.import", do: [{ in: tasks.id, id: key, seen: [first.act], set: { $gone: true }, for: { $gone: { "*": [first.act] } }, old: { ...old, sum: await orbit.store.hash(["gone.md", at, by, null, null]) } }] }));
  const line = async () => { const now = (await open(key)).seen.now as Extract<ItemNow, { readonly fate: "deleted" }>; return [now.fate, now.lines[0]!.words.en, now.lines[0]!.with!["person"]]; };
  deepStrictEqual(await line(), ["deleted", "Deleted by {person}: {day}. This is what it said last.", "Bob Chen"]);
  why = "mismatch";
  deepStrictEqual(await line(), ["deleted", "Deleted by unknown: {day}. This is what it said last.", undefined]);
});
