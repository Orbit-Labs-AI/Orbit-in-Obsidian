import assert from "node:assert/strict";
import { test } from "node:test";
import { announce, dated, listDated, listReminders, markRead, openReminders, readReminders, remind, reminded, reminderStatus, type Reminded, type Listed } from "../../../src/contracts/calendar.ts";
import { conclude, createDecision, decisionModule, decisions, getDecision } from "../../../src/contracts/decision.ts";
import { sends } from "../../../src/contracts/detail.ts";
import { inboxModule, listWaiting } from "../../../src/contracts/inbox.ts";
import { createProject } from "../../../src/contracts/project.ts";
import { archiveTask, cancelTask, createTask, tasks, updateTask, type NewTask } from "../../../src/contracts/task.ts";
import { contract, give, implement, statusItems, switchModule, undo, updateSettings, ways, type Day, type Key, type Of, type Operation, type Options } from "../../../src/kernel/index.ts";
import { calendarModule, openCalendar } from "../../../src/contracts/calendar.ts";
import { calendarLook, holidayGuide, moveOf } from "../../../src/modules/calendar/page.ts";
import { createWorkCalendar } from "../../../src/shared/days/index.ts";
import { datedTasks } from "../../../src/modules/task/dated.ts";
import { Work } from "../../../src/modules/task/work.ts";
import { addDays, localDay } from "../../../src/shared/day.ts";
import { beginningOf } from "../../../src/shared/due.ts";
import { message } from "../../../src/modules/calendar/reminders.ts";
import { statusSign } from "../../../src/contracts/layout.ts";
import { screens, state } from "../../../src/ui/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { ActiveWorld as World, Device } from "../../kit/world/world.ts";
import { proofStandIn } from "../../../src/shared/record-proof.ts";
import { Device as Member, taskModules, only, proofSeat } from "../task/fixture.ts";

const calendar = { of: calendarModule, load: () => import("../../../src/modules/calendar/index.ts") };
const decision = { of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") };
const broken = contract({ id: "broken", gives: [give(dated, { id: "broken.dated", feature: "calendar.agent-list", data: {} })] });
const breaks = { of: broken, load: async () => ({ default: implement(broken, () => ({ gives: { "broken.dated": { read() { throw new Error("no records here"); } } } })) }) };

async function desk(device: Device) {
  const world = device.world, orbit = await device.open(), today = localDay(world.now) as Day, on = (days: number) => addDays(today, days) as Day;
  const call = <I, O>(operation: Operation<I, O>, input: NoInfer<I>, options: Options = {}) => world.finish(orbit.me.call(operation, input, { press: orbit.press(), ...options })).then(done => done.out);
  const task = async (title: string, set: Omit<NewTask, "title"> = {}) => (await call(createTask, { title, ...set })).tasks[0]!;
  const week = async (input: Partial<Of<typeof listDated.input>> = {}) => call(listDated, { from: on(-1), to: on(5), ...input });
  return { world, orbit, call, task, week, on };
}
const said = (entries: readonly Listed[], on: (days: number) => Day) => entries.map(({ sort, title, day, over }) => [title, sort, day && [-9, -1, 0, 1, 2, 3, 5].find(days => on(days) === day), ...(over ? ["over"] : [])]);

test("a week holds what has a date in it, what is late while today is one of its days, and what has no date when somebody asks", { tags: ["calendar.agent-list", "calendar.choice-revisit"] }, async () => {
  const { call, task, week, on } = await desk(new Device(new World(5), [...taskModules, decision, calendar]));
  const { project } = await call(createProject, { name: "Harbour guide" });
  await task("Order the maps", { due: on(-9), project });
  await task("Call the printer", { due: on(0) });
  await task("Walk the quay", { start: on(2), due: null });
  await task("Read the proofs", { due: on(5), start: on(1) });
  await task("Far away", { due: on(40) });
  await task("Some day", { due: null });
  const canceled = await task("Give it up", { due: on(1) }), archived = await task("Put away", { due: on(1) });
  await call(cancelTask, { tasks: [canceled], reason: "" });
  await call(archiveTask, { tasks: [archived] });
  await call(createDecision, { question: "Which paper?", options: [{ words: "Matte" }, { words: "Gloss" }], closes: on(1) });
  const { decisions: [kept] } = await call(createDecision, { question: "Which harbour?", options: [{ words: "North" }, { words: "South" }] });
  const { wording, options } = await call(getDecision, { decision: kept! });
  await call(conclude, { decision: kept!, wording, outcome: [options[0]!.id], reason: "Close by", again: on(3) });

  const due = await call(listReminders, {});
  assert.deepEqual(due.counts, { overdue: 1, today: 1, soon: 1, again: 1 });
  assert.deepEqual(message(due.reminders), ["逾期 1 项 · 今天截止 1 项 · 三天内截止 1 项 · 1 项决策该再看一次", "1 overdue · 1 due today · 1 due within three days · 1 to look at again"]);
  assert.deepEqual(message(due.reminders.slice(-1)), ["该再看一次“Which harbour?”了", "It is time to look at “Which harbour?” again"]);
  const seen = await week({ undated: true });
  assert.deepEqual(said(seen.entries, on), [
    ["Order the maps", "due", -9], ["Call the printer", "due", 0], ["Which paper?", "closes", 1], ["Walk the quay", "start", 2], ["Which harbour?", "again", 3], ["Read the proofs", "due", 5], ["Some day", "due", null],
  ]);
  assert.deepEqual([seen.entries[0]!.under, seen.entries[2]!.time, seen.all, seen.missing], ["Harbour guide", null, 7, []]);
  assert.deepEqual(said((await week({ from: on(1), to: on(5) })).entries, on).map(([title]) => title), ["Which paper?", "Walk the quay", "Which harbour?", "Read the proofs"]);
  assert.deepEqual((await week({ project })).entries.map(one => one.title), ["Order the maps"]);
  await assert.rejects(week({ from: on(5), to: on(1) }), only("span"));
});

test("a source that can't be read is named, and the others stay", { tags: ["calendar.agent-list"] }, async () => {
  const { task, week, on } = await desk(new Device(new World(6), [...taskModules, calendar, breaks]));
  await task("Call the printer", { due: on(0) });
  const { entries, missing } = await week();
  assert.deepEqual([entries.map(one => one.title), missing.map(one => one.source)], [["Call the printer"], ["broken.dated"]]);
});

test("the owner of a task moves it, its start only goes along where it would stand behind the new day, and nothing moves that changed meanwhile", { tags: ["calendar.move"] }, async () => {
  const { world, orbit, call, task, week, on } = await desk(new Device(new World(7), [...taskModules, calendar]));
  const key = await task("Read the proofs", { due: on(5), start: on(2) }), source = datedTasks(new Work({ ...orbit.me, defer: () => {} } as never));
  const [before] = (await week()).entries, send = sends(orbit.me, () => orbit.press());
  const change = (one: Listed, to: Day) => {
    const move = moveOf(source, one, to, orbit.me);
    assert.ok("by" in move);
    return move;
  };
  const { act } = await world.finish(send(change(before!, on(1)), {}));
  assert.deepEqual([orbit.me.get(tasks, key)!.due, orbit.me.get(tasks, key)!.start], [on(1), on(1)]);
  assert.ok(act);
  await call(undo, { act });
  assert.deepEqual([orbit.me.get(tasks, key)!.due, orbit.me.get(tasks, key)!.start], [on(5), on(2)]);
  const [after] = (await week()).entries, again = change(after!, on(3));
  await call(updateTask, { tasks: [key], set: { due: on(4) } });
  await assert.rejects(call(again.by, again.input, { expect: again.expect }), only("changed"));
  assert.equal(orbit.me.get(tasks, key)!.due, on(4));
});

test("whoever may not see a project or a parent learns neither its name nor its key", { tags: ["calendar.agent-list"] }, async () => {
  const hidden = new Set<string>(), access = contract({ id: "access", name: { zh: "权限", en: "Access" }, guards: true });
  const guard = { of: access, load: async () => ({ default: implement(access, () => ({ guard: { sees: (by, _, key) => by.person !== "bob" || !hidden.has(key), may: () => ({ yes: true }) } })) }) };
  const { world, orbit, call, task, on } = await desk(new Member(new World(9), [...taskModules.filter(m => m.of.id !== access.id), calendar, guard], "ada"));
  const { project } = await call(createProject, { name: "Secret harbour" }), parent = await task("Quiet plan", { project });
  await call(createTask, { title: "Buy rope", parent, due: on(1) });
  await task("Buy tar", { project, due: on(1) });
  hidden.add(project).add(parent);
  const bob = orbit.as({ person: "bob", agent: { id: "alpha" } }, "agent"), { out } = await world.finish(bob.call(listDated, { from: on(0), to: on(5) }));
  assert.deepEqual(out.entries.map(one => [one.title, one.under, one.project]), [["Buy rope", null, null], ["Buy tar", null, null]]);
  assert.ok([project, parent, "Secret", "Quiet"].every(words => !JSON.stringify(out).includes(words)));
});

test("in a team a task is up to whoever has it, and to who accepts it as long as nobody has it", { tags: ["calendar.agent-list"] }, async () => {
  const { task, week, on } = await desk(new Member(new World(8), [...taskModules, calendar], "gh-alice"));
  await task("Mine alone", { due: on(1) });
  await task("Given to Bob", { due: on(1), assignees: [{ to: "person", person: "gh-bob" }] });
  await task("Given to me", { due: on(1), assignees: [{ to: "person", person: "gh-alice" }] });
  assert.deepEqual((await week()).entries.map(one => [one.title, one.mine]), [["Given to Bob", false], ["Given to me", true], ["Mine alone", true]]);
  assert.deepEqual((await week({ mine: true })).entries.length, 2);
});

test("my reminder list starts three days before the due date, keeps overdue dates first, and skips starts and other people's tasks", { tags: ["calendar.due"] }, async () => {
  const { call, task, on, orbit, world } = await desk(new Member(new World(13), [...taskModules, calendar], "gh-alice"));
  await task("Finished", { status: "done", due: on(0) });
  await task("Later", { start: on(0), due: on(4) });
  await task("Soon", { due: on(3) });
  await task("Today", { due: on(0) });
  await task("Late", { due: on(-9) });
  await task("Bob", { due: on(0), assignees: [{ to: "person", person: "gh-bob" }] });
  const { reminders, counts, unread } = await call(listReminders, {});
  assert.deepEqual(reminders.map(r => [r.title, r.stage]), [["Late", "overdue"], ["Today", "today"], ["Soon", "soon"]]);
  assert.deepEqual(counts, { overdue: 1, today: 1, soon: 1, again: 0 });
  assert.equal(unread, 3);
  const bob = orbit.as({ person: "gh-bob", agent: { id: "helper" } }, "agent");
  const other = await world.finish(bob.call(listReminders, {}));
  assert.deepEqual(other.out.reminders.map(row => row.title), ["Bob"]);
});

test("reading survives a restart but does not hide a changed date today or an overdue item tomorrow", { tags: ["calendar.acknowledge", "calendar.returns"] }, async () => {
  const device = new Device(new World(14), [...taskModules, calendar]);
  const { task, call, on } = await desk(device);
  const key = await task("Deliver", { due: on(-9) });
  const first = (await call(listReminders, {})).reminders[0]!;
  await call(markRead, { reminders: [first.reminder] });
  await device.close();
  const again = await desk(device);
  assert.equal((await again.call(listReminders, {})).unread, 0);
  assert.equal((await again.call(listReminders, { day: on(1) })).unread, 1);
  await again.call(updateTask, { tasks: [key], set: { due: on(-1) } });
  const moved = (await again.call(listReminders, {})).reminders[0]!;
  assert.notEqual(moved.reminder, first.reminder);
  assert.equal(moved.read, false);
});

test("the message is off without hiding the list; a private item never even counts in a signal; one signal per device and day, including after sleep", { tags: ["calendar.exact-moment", "calendar.reminders"] }, async () => {
  const personal = contract({ id: "personal", gives: [give(dated, { id: "personal.dated", feature: "calendar.due", data: {} })] });
  let reads = 0;
  const source = { of: personal, load: async () => ({ default: implement(personal, () => ({ gives: { "personal.dated": {
    read(_look, span) {
      reads++;
      return [{ item: "task:private" as Key, sort: "due" as const, day: span.today, title: "Only me", private: true, mine: true,
        mark: null, time: null, revision: null, over: false, under: null, project: null }];
    },
  } } })) }) };
  const world = new World(15), device = new Device(world, [...taskModules, calendar, source]);
  const { call, task, on, orbit } = await desk(device);
  const heard: Reminded[] = [], settle = () => world.run(world.now + 200);
  orbit.me.on(reminded, event => { heard.push(event); });
  const helper = { person: orbit.me.me, agent: { id: "helper" } };
  const offered = orbit.offered(helper, "agent").map(op => op.id);
  assert.ok(offered.includes(openReminders.id));
  assert.ok(!offered.includes(announce.id));
  await assert.rejects(world.finish(orbit.as(helper, "agent").call(announce, {})), { code: "person-only" });
  await settle();
  assert.equal(heard.length, 0);
  assert.equal(world.waiting, 1);
  await call(updateSettings, { for: "person", set: { [remind.id]: false } });
  const key = await task("Shared", { due: on(-1) });
  await settle();
  assert.deepEqual((await call(listReminders, {})).reminders.map(r => r.title), ["Shared", "Only me"]);
  assert.equal(heard.length, 0);
  await call(updateSettings, { for: "person", set: { [remind.id]: true } });
  await settle();
  assert.deepEqual(orbit.problems.map(problem => [problem.where, String(problem.error)]), []);
  assert.deepEqual(heard, [{ day: on(0), only: key, counts: { overdue: 1, today: 0, soon: 0, again: 0 } }]);
  const before = reads;
  await task("Another", { due: on(0) });
  await settle();
  assert.equal(reads - before, 1);
  assert.equal(heard.length, 1);
  await world.run(Date.parse(beginningOf(on(1))) + 200);
  assert.deepEqual(heard.map(one => one.day), [on(0), on(1)]);
  assert.deepEqual(heard[1]!.counts, { overdue: 2, today: 0, soon: 0, again: 0 });
  device.skew += 3 * 86_400_000;
  device.wake();
  await settle();
  assert.deepEqual(heard.map(one => one.day), [on(0), on(1), on(4)]);
  assert.ok(!JSON.stringify(heard).includes("Shared"));
});

class Computer extends Device {
  override setup() { return { ...super.setup(), environment: { device: "computer" as const } }; }
}

class Desktop extends Computer {
  readonly opened: unknown[] = [];
  readonly language = state<"zh" | "en">("zh");
  override setup() {
    const setup = super.setup();
    return { ...setup, language: () => this.language.value, services: [...setup.services!, [screens, {
      host: { language: this.language },
      open: async (view: { id: string }, input: unknown) => { this.opened.push([view.id, input]); },
    }] as const] };
  }
}

test("opening the calendar supplies a day, mode and filters for one visit without replacing the tab's own choices", { tags: ["calendar.page"] }, async () => {
  const device = new Desktop(new World(81), [...taskModules, calendar]);
  const { call, on } = await desk(device);
  const { project } = await call(createProject, { name: "Tides" });
  const saved = { day: on(0), mode: "month", mine: true }, visit = { day: on(9), mode: "week" as const, mine: false, project };
  assert.equal((await call(openCalendar, visit)).shown, "here");
  assert.deepEqual(device.opened, [["calendar.main", visit]]);
  assert.deepEqual(calendarLook(saved, visit, true, on(1)), visit);
  assert.deepEqual(calendarLook(saved, {}, true, on(1)), saved);
  assert.equal(calendarLook(saved, { mine: true }, false, on(1)).mine, false);
});

test("statutory holidays and adjusted weekends follow the switch and vault exceptions, and a missing table is not a working-day promise", { tags: ["calendar.holidays"] }, () => {
  const guide = holidayGuide(true)!;
  assert.deepEqual(guide.mark("2026-02-16"), { kind: "holiday", name: ["春节", "Spring Festival"] });
  assert.equal(guide.mark("2026-02-14")?.kind, "workday");
  assert.equal(guide.mark("2026-02-08"), undefined);
  assert.equal(guide.unpublished("2026-12-28", "2027-01-03"), undefined);
  assert.match(guide.unpublished("2027-12-27", "2028-01-02")![1], /2028/);
  const vault = holidayGuide(true, createWorkCalendar({ overrides: { work: ["2026-02-16"], off: ["2026-02-14"] } }))!;
  assert.equal(vault.mark("2026-02-16")?.kind, "workday");
  assert.equal(vault.mark("2026-02-14")?.kind, "holiday");
  assert.equal(holidayGuide(false), undefined);
});

function watchCount({ orbit }: Device) {
  let words: string | undefined;
  orbit.me.items(statusItems, items => {
    const item = items.find(one => one.id === "calendar.reminders");
    if (item) void item.load().then(run => run(orbit.me, state => { words = state.words; }));
  });
  return () => words;
}

const unreadWords = (count: number, lang: "zh" | "en" = "zh") => count === 0 ? "" : lang === "zh" ? count === 1 ? "1 条未读提醒" : `${count} 条未读提醒` : count === 1 ? "1 unread reminder" : `${count} unread reminders`;

test("two offline readers merge different marks, update both desktop counts and drop older days on the next read", { tags: ["calendar.acknowledge", "calendar.dialog"] }, async () => {
  const world = new World(16), hub = new Hub(world);
  const a = new Computer(world, [...taskModules, calendar]), b = new Computer(world, [...taskModules, calendar]);
  const left = await desk(a), right = await desk(b), here = watchCount(a), there = watchCount(b);
  const meet = async () => { for (const device of [a, b, a, b]) { await world.finish(hub.meet(device, "git")); await world.run(world.now + 200); } };
  await left.task("One", { due: left.on(0) });
  await left.task("Two", { due: left.on(0) });
  await meet();
  const { reminders } = await right.call(listReminders, {});
  assert.equal(reminders.length, 2);
  assert.deepEqual([here(), there()], [unreadWords(2), unreadWords(2)]);
  await left.call(markRead, { reminders: [reminders[0]!.reminder] });
  assert.deepEqual([here(), there()], [unreadWords(1), unreadWords(2)]);
  await right.call(markRead, { reminders: [reminders[1]!.reminder] });
  assert.deepEqual([here(), there()], [unreadWords(1), unreadWords(1)]);
  await meet();
  assert.deepEqual([here(), there()], ["", ""]);
  for (const { call } of [left, right]) assert.equal((await call(listReminders, {})).unread, 0);
  await world.run(Date.parse(beginningOf(left.on(1))) + 200);
  const next = await left.call(listReminders, {});
  assert.equal(next.unread, 2);
  await left.call(markRead, { reminders: [next.reminders[0]!.reminder] });
  assert.deepEqual(Object.values([...left.orbit.me.all(readReminders)][0]!.read), [left.on(1)]);
  await meet();
  assert.equal((await right.call(listReminders, {})).unread, 1);
  assert.deepEqual([here(), there()], [unreadWords(1), unreadWords(1)]);
});

test("My reminders leads to dates first in the Inbox, or to today when the Inbox is off; its count stays independent of the message", { tags: ["calendar.dialog", "calendar.open"] }, async () => {
  const inbox = { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") };
  const device = new Desktop(new World(17), [...taskModules, calendar, inbox]);
  const { call, task, on, world } = await desk(device);
  await call(updateSettings, { for: "person", set: { [remind.id]: false } });
  const count = watchCount(device);
  await world.run();
  assert.equal(count(), "");
  await task("Later", { due: on(2) });
  await task("Earlier", { due: on(-1) });
  assert.equal(count(), unreadWords(2));
  await call(openReminders, {});
  assert.deepEqual(device.opened, [["inbox.main", undefined]]);
  assert.equal((await call(listWaiting, { limit: 1 })).entries[0]?.title, "Earlier");
  const { reminders } = await call(listReminders, {});
  await call(markRead, { reminders: [reminders[0]!.reminder] });
  assert.equal(count(), unreadWords(1));
  await call(switchModule, { module: "inbox", on: false, for: "device" });
  await call(openReminders, {});
  assert.deepEqual(device.opened[1], ["calendar.main", { day: on(0) }]);
});

test("the reminder status is a signed bell that names unread reminders in both languages and disappears at zero", { tags: ["calendar.dialog", "calendar.reminders"] }, async () => {
  const device = new Desktop(new World(19), [...taskModules, calendar]);
  const { call, task, on, world } = await desk(device);
  assert.equal(statusSign(reminderStatus.data), true);
  assert.equal(reminderStatus.data.icon, "bell");
  await call(updateSettings, { for: "person", set: { [remind.id]: false } });
  const words = watchCount(device);
  await world.run();
  assert.equal(words(), "");
  await task("Only one", { due: on(0) });
  assert.equal(words(), unreadWords(1, "zh"));
  device.language.value = "en";
  await world.run();
  assert.equal(words(), unreadWords(1, "en"));
  await task("Another", { due: on(1) });
  await world.run();
  assert.equal(words(), unreadWords(2, "en"));
  device.language.value = "zh";
  await world.run();
  assert.equal(words(), unreadWords(2, "zh"));
  const { reminders } = await call(listReminders, {});
  await call(markRead, { reminders: reminders.map(one => one.reminder) });
  await world.run();
  assert.equal(words(), "");
});

test("on a phone the two legacy commands lead to My reminders without a desktop status item", { tags: ["calendar.dialog"] }, async () => {
  const device = new Device(new World(18), [...taskModules, calendar]);
  const setup = device.setup();
  device.setup = () => ({ ...setup, environment: { device: "phone" } });
  const { orbit, world } = await desk(device);
  let statuses: string[] | undefined, commands: readonly string[] | undefined;
  orbit.me.items(statusItems, entries => { statuses = entries.map(item => item.id); });
  orbit.me.items(ways, entries => {
    commands = entries.find(item => item.id === openReminders.id)?.data.replaces;
  });
  await world.run();
  assert.ok(statuses && !statuses.includes("calendar.reminders"));
  assert.deepEqual(commands, ["team/orbit-identity/command/show-my-reminders", "personal/orbit-personal/command/show-my-reminders"]);
});

test("in a team, a watched reminder list reads again when identity arrives late and the status bar follows", { tags: ["calendar.due"] }, async () => {
  const world = new World(82), hub = new Hub(world);
  let release!: () => void;
  const gate = new Promise<void>(done => { release = done; });
  const seat = proofSeat("gh-alice", proofStandIn("proven"), new Map(), () => gate);
  const alice = new Member(world, [...taskModules, calendar, seat], "gh-alice");
  const setup = alice.setup();
  alice.setup = () => ({ ...setup, environment: { device: "computer" } });
  const bob = new Member(world, [...taskModules, calendar], "gh-bob");
  const settled = async () => { for (let i = 0; i < 150; i++) await world.run(world.now + 1); };
  await desk(alice);
  const right = await desk(bob);
  await right.task("Read the map", { due: right.on(1), assignees: [{ to: "person", person: "gh-alice" }] });
  for (const device of [bob, alice]) await world.finish(hub.meet(device, "git"));
  await settled();
  const words = watchCount(alice), shown: number[] = [];
  const stop = alice.orbit.me.answer(listReminders, {}, ({ reminders }) => shown.push(reminders.length));
  await settled();
  assert.deepEqual([shown.at(-1), words()], [0, ""]);
  release();
  await settled();
  assert.deepEqual([shown.at(-1), words()], [1, unreadWords(1)]);
  stop();
});
