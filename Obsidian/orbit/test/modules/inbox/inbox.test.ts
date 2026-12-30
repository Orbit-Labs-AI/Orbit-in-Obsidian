import assert from "node:assert/strict";
import { test } from "node:test";
import { announced, calendarModule, listReminders } from "../../../src/contracts/calendar.ts";
import { commentModule, comments, createComment, replyTo, resolveThread, threads } from "../../../src/contracts/comment.ts";
import { identityChanged, identityReads, type IdentityReads, type RecordProof, type Wrote } from "../../../src/contracts/identity.ts";
import { createMessage, messageModule } from "../../../src/contracts/message.ts";
import { boardPanels, clock, countForBoard, countPanels, countWaiting, inboxModule, kinds, limits, listWaiting, marks, saveSnapshot, SNAPSHOT_VERSION, snapshotOf, snapshots, updateEntries, waiting, type Found, type Listed } from "../../../src/contracts/inbox.ts";
import { MentionProblems, mentionView, readOnOpen } from "../../../src/modules/inbox/mentions.ts";
import { createLeavingFlush, markShownRead, readCachedSnapshot, theClock } from "../../../src/modules/inbox/entries.ts";
import { createTask, finishSeen, finishTask, moveTask, setPermission, submitTask, tasks, updateTask, type TaskKey } from "../../../src/contracts/task.ts";
import { contract, give, implement, Refusal, type Key, type Module, type Operation, type Options } from "../../../src/kernel/index.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { assertSteps, countSteps } from "../../kit/count-steps.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { SigningWorld } from "../../kit/world/signing-world.ts";
import { ActiveWorld, Device as Alone, World } from "../../kit/world/world.ts";
import { proofStandIn } from "../../../src/shared/record-proof.ts";
import { Device as InTeam, only, taskModules } from "../task/fixture.ts";

const HOUR = 3_600_000;
const comment: Module = { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared", nameOf: on => on.startsWith("file:") ? "Harbour guide" : null, identity: { author: wrote => wrote.by?.person ?? null, proof: proofStandIn("proven") } }) }) };
const inbox: Module = { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") };
const messaging: Module = { of: messageModule, load: () => import("../../../src/modules/message/index.ts") };
const modules = [...taskModules, comment, inbox];
const teamModules = [...modules, messaging];
const note: Key = "file:k7m2q9xd4p";

function desk(device: Alone, world: World) {
  const { orbit } = device, agent = orbit.as({ person: device.person, agent: { id: "alphaino" } }, "agent");
  const run = (who: typeof orbit.me | typeof agent) => async <I, O>(operation: Operation<I, O>, input: NoInfer<I>, options: Options = {}) =>
    (await world.finish(who.call(operation, input, operation.agent === "never" ? { press: orbit.press(), ...options } : options))).out;
  const me = run(orbit.me);
  return {
    orbit, me, agent: run(agent),
    list: async (of: "waiting" | "away" = "waiting") => (await me(listWaiting, { of })).entries,
    set: (one: Listed, set: { read: boolean } | { away: boolean } | { until: string }) => me(updateEntries, { entries: [{ entry: one.entry, round: one.round }], set: set as { read: boolean } }),
    finish: (key: TaskKey) => { const seen = finishSeen([orbit.me.get(tasks, key)!]); return me(finishTask, seen.input, seen.options); },
  };
}
async function alone(more: readonly Module[] = []) {
  const world = new World(5), device = new Alone(world, [...modules, ...more]);
  await device.open();
  return { world, device, ...desk(device, world) };
}
const titles = (entries: readonly Listed[]) => entries.map(one => one.kind + " " + one.title);

test("a task that an agent has submitted waits until the person accepts it, and nothing of his own does", async () => {
  const { me, agent, list, finish, orbit } = await alone();
  const { tasks: [task] } = await me(createTask, { title: "Order the labels", due: null });
  await me(createTask, { title: "Some day", due: null });
  assert.deepEqual(await list(), []);
  await agent(submitTask, { tasks: [task!], report: "Ordered" }, { expect: orbit.me.get(tasks, task!)!.$.revision });
  const [one, ...rest] = await list();
  assert.deepEqual([one!.kind, one!.item, one!.from?.agent, one!.read, rest.length], ["accept", task, "alphaino", false, 0]);
  assert.deepEqual(await me(countWaiting, {}), { count: 1 });
  await finish(task!);
  assert.deepEqual(await list(), []);
  assert.deepEqual(await me(countWaiting, {}), { count: 0 });
});

test("a comment of an agent waits until it is answered or resolved; one’s own words never wait for oneself", async () => {
  const { me, agent, list, orbit } = await alone();
  await me(createComment, { on: { item: note }, text: "A thought of mine" });
  const { thread } = await agent(createComment, { on: { item: note }, text: "Which  harbour\nis meant?" });
  assert.deepEqual((await list()).map(({ kind, title, where, from }) => ({ kind, title, where, agent: from?.agent })), [{ kind: "answer", title: "Which harbour is meant?", where: "Harbour guide", agent: "alphaino" }]);
  await me(replyTo, { thread, text: "The old one" });
  assert.deepEqual(await list(), []);
  await agent(replyTo, { thread, text: "Then the map is wrong" });
  assert.deepEqual(titles(await list()), ["answer Then the map is wrong"]);
  await me(resolveThread, { thread }, { expect: orbit.me.get(threads, thread)!.$.revision });
  assert.deepEqual(await list(), []);
});

test("what is put away stays away until a new round begins, and can be put back", async () => {
  const { agent, list, set } = await alone();
  const { thread } = await agent(createComment, { on: { item: note }, text: "First question" });
  const [first] = await list();
  await set(first!, { away: true });
  assert.deepEqual([titles(await list()), titles(await list("away"))], [[], ["answer First question"]]);
  await set(first!, { away: false });
  assert.deepEqual([titles(await list()), titles(await list("away"))], [["answer First question"], []]);
  await set(first!, { away: true });
  await agent(replyTo, { thread, text: "Second question" });
  const [second] = await list();
  assert.deepEqual([second!.title, second!.read, (await list("away")).length], ["Second question", false, 0]);
  await assert.rejects(set(first!, { read: true }), only("changed"));
  assert.equal((await list())[0]!.read, false, "a mark for the round before says nothing about this one");
});

test("an entry that was put off comes back by itself when its hour has come, unread, also in a list that is open", async () => {
  const { world, agent, list, set, me, orbit } = await alone();
  await agent(createComment, { on: { item: note }, text: "Not now" });
  const [one] = await list(), until = new Date(world.now + HOUR).toISOString();
  await set(one!, { read: true });
  const shown: number[] = [];
  const stop = orbit.me.answer(countWaiting, {}, ({ count }) => { shown.push(count); });
  await world.run(world.now + 1000);
  void orbit.me.call(updateEntries, { entries: [{ entry: one!.entry, round: one!.round }], set: { until } });
  await world.run(world.now + 1000);
  assert.deepEqual([shown.at(-1), Boolean(orbit.me.get(clock, "clock:inbox"))], [0, false]);
  await world.run(world.now + 2 * HOUR);
  assert.equal(shown.at(-1), 1);
  stop();
  assert.deepEqual((await list()).map(entry => [entry.until, entry.read]), [[null, false]]);
  for (const wrong of [world.now - 1, world.now + (limits.laterDays + 1) * 24 * HOUR]) await assert.rejects(set(one!, { until: new Date(wrong).toISOString() }), only("wrong-time"));
  assert.equal((await me(listWaiting, { of: "away" })).entries.length, 0);
});

test("a task that is due within three days stands in the list and counts in the one waiting number", async () => {
  const { world, me, orbit } = await alone();
  const during = async <T>(work: PromiseLike<T>) => { let out: T | undefined; work.then(value => { out = value; }); await world.run(world.now + 1000); return out!; };
  const list = async () => (await during(orbit.me.call(listWaiting, {}))).out.entries;
  const badge = async () => (await during(orbit.me.call(countWaiting, {}))).out.count;
  await me(createTask, { title: "Later", due: "2027-01-20" });
  await me(createTask, { title: "Soon", due: "2026-12-31" });
  const [one] = await list();
  assert.deepEqual([one!.title, await badge()], ["Soon", 1]);
  await during(orbit.me.call(updateEntries, { entries: [{ entry: one!.entry, round: one!.round }], set: { away: true } }));
  assert.deepEqual(titles(await list()), []);
  assert.equal(await badge(), 0);
  await world.run(new Date(2027, 0, 1, 1).getTime());
  assert.deepEqual(titles(await list()), ["due Soon"], "being overdue is a new round");
  assert.equal(await badge(), 1);
  await world.run(new Date(2027, 0, 17, 1).getTime());
  assert.deepEqual(titles(await list()), ["due Soon", "due Later"]);
  assert.equal(await badge(), 2);
});

test("what an agent has read is kept apart from what the person has read, and reading writes nothing", async () => {
  const { agent, list, set, orbit } = await alone();
  await agent(createComment, { on: { item: note }, text: "Read me" });
  const [one] = await list(), which = { entries: [{ entry: one!.entry, round: one!.round }], set: { read: true } };
  assert.equal([...orbit.me.all(marks)].length, 0);
  await agent(updateEntries, which);
  assert.deepEqual([(await list())[0]!.read, (await agent(listWaiting, {})).entries[0]!.read], [false, true]);
  await set(one!, { read: true });
  await agent(updateEntries, { ...which, set: { read: false } });
  assert.deepEqual([(await list())[0]!.read, (await agent(listWaiting, {})).entries[0]!.read], [true, false]);
  for (const mark of orbit.me.all(marks)) assert.ok(!JSON.stringify(mark).includes(one!.item), "a mark doesn’t name the item");
});

const other = contract({ id: "other", name: { zh: "其他", en: "Other" }, gives: [give(waiting, { id: "other.waiting", feature: "inbox.open", data: {} })] });
const giving = (read: () => readonly Found[]): Module => ({ of: other, load: async () => ({ default: implement(other, () => ({ gives: { "other.waiting": { read: () => ({ entries: read() }) } } })) }) });
const found = (n: number): Found => ({ entry: "review/" + n, round: "1", kind: "review", item: ("file:n" + n) as Key, title: "Page " + n, line: null, where: null, since: new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString(), due: null, from: null, revision: null, private: false });

test("opening a mention cannot count as a successful conversion and only teams see the broadcast switch", { tags: ["inbox.mention-read-when-done", "inbox.include-all"] }, () => {
  assert.equal(readOnOpen({ kind: "mention", read: false }), false);
  assert.equal(readOnOpen({ kind: "review", read: false }), true);
  const view = mentionView(false, new MentionProblems());
  view.mentions.value = true;
  assert.deepEqual(view.filter.value, { mentions: true, includeAll: true });
  assert.deepEqual(view.lines().map(row => row.id), ["inbox.mentions"]);
});

test("the failure stays with the failed round until that entry is dismissed", { tags: ["inbox.mention-dismiss"] }, () => {
  const issues = new MentionProblems(), row = found(12), text = { zh: "任务已更改", en: "Task changed" };
  issues.note(row, text);
  issues.note(found(13), text);
  assert.deepEqual(issues.for(row), [text.zh, text.en]);
  assert.equal(issues.for({ ...row, round: "2" }), undefined);
  issues.dismiss(found(13));
  assert.deepEqual(issues.for(row), [text.zh, text.en]);
  issues.dismiss(row);
  assert.equal(issues.for(row), undefined);
});

test("the mentions list groups by note before pagination and searches the entire passage, excluding broadcasts on request", { tags: ["inbox.mentions-view", "inbox.include-all"] }, async () => {
  const source = giving(() => [
    { ...found(1), kind: "mention", where: "Z.md", passage: "Costs in January" },
    { ...found(2), kind: "mention", where: "A.md", broadcast: true },
    { ...found(3), kind: "decide", where: "B.md" },
    found(4),
  ]);
  const { me, device } = await alone([source]);
  try {
    const view = await me(listWaiting, { mentions: true, limit: 2 });
    assert.deepEqual(view.entries.map(row => row.where), ["A.md", "B.md"]);
    assert.equal(view.all, 3);
    assert.deepEqual((await me(listWaiting, { mentions: true, includeAll: false })).entries.map(row => row.where), ["B.md", "Z.md"]);
    assert.deepEqual((await me(listWaiting, { mentions: true, search: "January" })).entries.map(row => row.where), ["Z.md"]);
    assert.equal((await me(listWaiting, {})).all, 4);
  } finally { await device.close(); }
});

test("a source that fails is named and hides nothing of the others", async () => {
  const { agent, me } = await alone([giving(() => { throw new Refusal("off", { zh: "审阅读不到", en: "Reviews are away" }); })]);
  await agent(createComment, { on: { item: note }, text: "Still here" });
  const { entries, missing } = await me(listWaiting, {});
  assert.deepEqual([titles(entries), missing], [["answer Still here"], [{ source: "other.waiting", why: "审阅读不到" }]]);
});

test("ten thousand entries are listed in one walk, searched and counted, and only the asked number leaves", async t => {
  const many = Array.from({ length: 10_000 }, (_, n) => found(n)), { me } = await alone([giving(() => many)]);
  await me(listWaiting, {});
  const steps = countSteps(), { entries, all } = await me(listWaiting, {});
  assertSteps(t, steps() / many.length, 90, "listing 10,000 entries, for each entry");
  assert.deepEqual([entries.length, all, entries[0]!.title], [limits.page, 10_000, "Page 0"]);
  assert.equal((await me(countWaiting, {})).count, 10_000);
  assert.deepEqual([(await me(listWaiting, { search: "page 77" })).all], [111]);
});

test("marks follow a person across two solo devices with different person IDs and name no person", { tags: ["inbox.account-marks", "store.account-state"] }, async () => {
  const world = new World(9), hub = new Hub(world), devices = [new Alone(world, modules, "person-mac"), new Alone(world, modules, "person-ipad")];
  for (const device of devices) await device.open();
  const [mac, ipad] = devices.map(device => desk(device, world)), meet = async () => { for (const device of [...devices, ...devices]) { await world.finish(hub.meet(device, "git")); await world.run(); } };
  await mac!.agent(createComment, { on: { item: note }, text: "Seen on the Mac" });
  await meet();
  const [shown] = await mac!.list();
  await mac!.set(shown!, { read: true });
  await meet();
  assert.equal((await ipad!.list())[0]!.read, true);
  await mac!.set(shown!, { away: true });
  await meet();
  assert.deepEqual([titles(await ipad!.list()), titles(await ipad!.list("away"))], [[], ["answer Seen on the Mac"]]);
  for (const mark of mac!.orbit.me.all(marks)) assert.equal(mark.person, "");
  await ipad!.set((await ipad!.list("away"))[0]!, { away: false });
  await meet();
  assert.deepEqual([titles(await mac!.list()), titles(await mac!.list("away"))], [["answer Seen on the Mac"], []]);
  const [back] = await mac!.list();
  await mac!.agent(updateEntries, { entries: [{ entry: back!.entry, round: back!.round }], set: { read: true } });
  await meet();
  assert.equal((await ipad!.agent(listWaiting, {})).entries[0]!.read, true);
});

test("reading and putting away on two solo devices at once ends the same on both", { tags: ["inbox.account-marks", "store.account-state"] }, async () => {
  const world = new World(21), hub = new Hub(world), devices = [new Alone(world, modules, "person-mac"), new Alone(world, modules, "person-ipad")];
  for (const device of devices) await device.open();
  const [mac, ipad] = devices.map(device => desk(device, world)), meet = async () => { for (const device of [...devices, ...devices]) { await world.finish(hub.meet(device, "git")); await world.run(); } };
  const { thread } = await mac!.agent(createComment, { on: { item: note }, text: "Round one" });
  await meet();
  const [a1] = await mac!.list(), [b1] = await ipad!.list();
  await mac!.set(a1!, { read: true });
  await ipad!.set(b1!, { away: true });
  await meet();
  assert.deepEqual([titles(await mac!.list()), titles(await ipad!.list())], [[], []]);
  const [macAway1] = await mac!.list("away"), [ipadAway1] = await ipad!.list("away");
  assert.deepEqual([macAway1!.read, ipadAway1!.read], [true, true]);

  await mac!.agent(replyTo, { thread, text: "Round two" });
  await meet();
  const [a2] = await mac!.list(), [b2] = await ipad!.list();
  await mac!.set(a2!, { read: true });
  await ipad!.set(b2!, { away: true });
  await meet();
  assert.deepEqual([titles(await mac!.list()), titles(await ipad!.list())], [[], []]);
  const [macAway2] = await mac!.list("away"), [ipadAway2] = await ipad!.list("away");
  assert.deepEqual([macAway2!.read, ipadAway2!.read], [true, true]);
});

test("starting the inbox with a source leaves orbit.problems empty", { tags: ["inbox.open"] }, async () => {
  const { orbit } = await alone([giving(() => [found(1)])]);
  assert.deepEqual(orbit.problems, []);
});

test("solo marks written before with the device person ID still count and are carried forward", { tags: ["inbox.account-marks"] }, async () => {
  const { world, device, agent, list, me, orbit } = await alone();
  await agent(createComment, { on: { item: note }, text: "Legacy mark" });
  const [one] = await list();
  const legacyKey = `mark:${(await import("../../../src/kernel/index.ts")).digest(JSON.stringify([device.person, null, one!.entry]))}` as Key<"mark">;
  await world.finish(orbit.store.commit({
    by: { person: device.person }, via: "automatic", op: "inbox.update",
    do: [{ in: marks.id, id: legacyKey, made: true, seen: [], set: { person: device.person, round: one!.round, read: true, away: false, until: null } }],
  }));
  assert.equal((await list())[0]!.read, true);
  await me(updateEntries, { entries: [{ entry: one!.entry, round: one!.round }], set: { away: true } });
  const [away] = await list("away");
  assert.deepEqual([away!.title, away!.read], ["Legacy mark", true]);
});

test("every waiting entry says whether it is private, defaults to true when unknown, and private marks stay in the private log", { tags: ["inbox.open", "inbox.integration", "inbox.account-marks"] }, async () => {
  const { waitingThreads } = await import("../../../src/modules/comment/waiting.ts");
  const secretEntry = (): Found => ({ ...found(1), entry: "answer/thread:secret", round: "comment:secret-1", title: "Private reply", private: true });
  const omitPrivate = () => [{ ...found(2), entry: "review/omit", title: "Unknown privacy", private: undefined as unknown as boolean }];
  const { me, agent, list, orbit, device } = await alone([giving(() => [secretEntry(), ...omitPrivate()])]);
  const { tasks: [sharedTask] } = await me(createTask, { title: "Public due", due: "2026-12-31" });
  await agent(createComment, { on: { item: note }, text: "Shared note comment" });
  const rows = await list();
  const byEntry = new Map(rows.map(r => [r.entry, r]));
  assert.equal(byEntry.get(`due/${sharedTask}`)?.private, false);
  assert.equal(rows.find(r => r.title === "Shared note comment")?.private, false);
  assert.equal(byEntry.get("answer/thread:secret")?.private, true);
  assert.equal(byEntry.get("review/omit")?.private, true);
  assert.equal((await waitingThreads(orbit.me).read(orbit.me)).entries[0]?.private, true, "without a privacy check, waitingThreads defaults to private");
  assert.deepEqual(orbit.problems, []);

  const sharedLogsBefore = device.disk.names("log/").map(p => device.disk.peek(p) ?? "").join("\n");
  await me(updateEntries, { entries: [{ entry: "answer/thread:secret", round: "comment:secret-1" }], set: { read: true }, private: true });
  const sharedLogsAfter = device.disk.names("log/").map(p => device.disk.peek(p) ?? "").join("\n");
  const privateLogsAfter = device.disk.names("private/log/").map(p => device.disk.peek(p) ?? "").join("\n");
  assert.equal(sharedLogsAfter, sharedLogsBefore, "a private mark never touches the shared log");
  assert.ok(privateLogsAfter.includes("comment:secret-1"), "a private mark lives in the private log");
  assert.equal((await list()).find(r => r.entry === "answer/thread:secret")?.read, true);
});

test("in a team each of two people sees only what waits for him", async () => {
  const world = new World(14), hub = new Hub(world), devices = [new InTeam(world, modules, "gh-alice"), new InTeam(world, modules, "gh-bob")];
  for (const device of devices) await device.open();
  const [alice, bob] = devices.map(device => desk(device, world)), meet = async () => { for (const device of [...devices, ...devices]) { await world.finish(hub.meet(device, "git")); await world.run(); } };
  const { tasks: [task] } = await alice!.me(createTask, { title: "Print the book", due: null, assignees: [{ to: "person", person: "gh-bob" }] });
  const { thread } = await alice!.me(createComment, { on: { item: note }, text: "@bob look", names: [{ from: 0, to: 4, target: { to: "person", person: "gh-bob" } }] });
  await meet();
  assert.deepEqual([titles(await alice!.list()), titles(await bob!.list())], [[], ["assigned Print the book", "mention @bob look"]]);
  assert.equal((await bob!.list())[0]!.from?.person, "gh-alice");
  await bob!.me(replyTo, { thread, text: "Done" });
  await bob!.me(submitTask, { tasks: [task!] });
  await meet();
  assert.deepEqual([titles(await alice!.list()), titles(await bob!.list())], [["answer Done", "accept Print the book"], []]);
  await alice!.set((await alice!.list())[0]!, { away: true });
  await meet();
  assert.equal([...bob!.orbit.me.all(comments)].length, 2);
  await bob!.me(replyTo, { thread, text: "One more thing" });
  await meet();
  assert.deepEqual(titles(await alice!.list()), ["accept Print the book", "answer One more thing"]);
  await alice!.me(updateTask, { tasks: [task!], status: "in-progress" }, { expect: alice!.orbit.me.get(tasks, task!)!.$.revision });
  assert.deepEqual(titles(await alice!.list()), ["answer One more thing"]);
});

test("countForBoard and inbox.count-panels align task, decision, review (including revise), mentions, discussions and notices, and inboxModule exposes inbox.link", { tags: ["inbox.board-counts", "inbox.open"] }, async () => {
  assert.equal(kinds.revise.zh, "等你修改");
  assert.deepEqual(boardPanels, {
    task: ["accept", "assigned", "due"],
    decision: ["decide"],
    review: ["review", "revise"],
    mentions: ["mention"],
    discussions: ["answer"],
    notices: ["message"],
  });
  const linkWay = inboxModule.gives?.find(one => one.id === "inbox.link");
  assert.ok(linkWay && linkWay.kind === "link", "inboxModule.gives contains way(link, openInbox, { id: inbox.link })");

  const sample: readonly Found[] = [
    { ...found(1), entry: "accept/t1", kind: "accept" },
    { ...found(2), entry: "assigned/t2", kind: "assigned" },
    { ...found(3), entry: "due/t3", kind: "due" },
    { ...found(4), entry: "decide/d1", kind: "decide" },
    { ...found(5), entry: "review/r1", kind: "review" },
    { ...found(6), entry: "revise/r2", kind: "revise" },
    { ...found(7), entry: "mention/m1", kind: "mention" },
    { ...found(8), entry: "answer/a1", kind: "answer" },
    { ...found(9), entry: "message/n1", kind: "message" },
    { ...found(10), entry: "settle/s1", kind: "settle" },
    { ...found(11), entry: "update/u1", kind: "update" },
  ];
  const { me, list, set } = await alone([giving(() => sample)]);
  const entries = await list();
  const expected = {
    task: { waiting: 3, unread: 3 },
    decision: { waiting: 1, unread: 1 },
    review: { waiting: 2, unread: 2 },
    mentions: { waiting: 1, unread: 1 },
    discussions: { waiting: 1, unread: 1 },
    notices: { waiting: 1, unread: 1 },
  };
  assert.deepEqual(countForBoard(entries), expected);
  assert.deepEqual(await me(countPanels, {}), expected);

  await set(entries.find(one => one.entry === "accept/t1")!, { read: true });
  await set(entries.find(one => one.entry === "revise/r2")!, { away: true });
  assert.deepEqual(await me(countPanels, {}), {
    ...expected,
    task: { waiting: 3, unread: 2 },
    review: { waiting: 1, unread: 1 },
  });
});

test("inbox.task-deadline lets authorized callers set, move and clear task due dates and hides itself without update rights", { tags: ["inbox.task-deadline"] }, async () => {
  const world = new World(31), hub = new Hub(world), devices = [new InTeam(world, modules, "gh-alice"), new InTeam(world, modules, "gh-bob")];
  for (const device of devices) await device.open();
  const [alice, bob] = devices.map(device => desk(device, world)), meet = async () => { for (const device of [...devices, ...devices]) { await world.finish(hub.meet(device, "git")); await world.run(); } };
  const { tasks: [editable] } = await alice!.me(createTask, { title: "Needs a date", due: null, assignees: [{ to: "person", person: "gh-bob" }] });
  const { tasks: [locked] } = await alice!.me(createTask, { title: "Locked date", assignees: [{ to: "person", person: "gh-bob" }] });
  await alice!.me(setPermission, { tasks: [locked!], editing: "asker" }, { expect: alice!.orbit.me.get(tasks, locked!)!.$.revision });
  await meet();

  const bobList = await bob!.list();
  let taskSource: import("../../../src/contracts/inbox.ts").WaitingSource | undefined;
  const stop = bob!.orbit.me.items(waiting, items => { taskSource = items.find(one => one.id === "task.waiting")?.code; });
  stop();
  assert.ok(taskSource?.deadline, "task.waiting implements deadline");

  const editableRow = bobList.find(one => one.item === editable)!;
  const lockedRow = bobList.find(one => one.item === locked)!;
  const dlEditable = taskSource.deadline!(editableRow, bob!.orbit.me as never);
  const dlLocked = taskSource.deadline!(lockedRow, bob!.orbit.me as never);
  assert.ok(dlEditable, "authorized caller gets a deadline editor");
  assert.equal(dlLocked, null, "caller without update right cannot change due date");
  assert.equal(dlEditable.value, "");

  await world.finish(dlEditable.set("2026-12-31"));
  assert.equal(bob!.orbit.me.get(tasks, editable!)?.due, "2026-12-31");
  const movedRow = (await bob!.list()).find(one => one.item === editable)!;
  const dlMove = taskSource.deadline!(movedRow, bob!.orbit.me as never)!;
  assert.equal(dlMove.value, "2026-12-31");
  await world.finish(dlMove.set("2027-02-01"));
  assert.equal(bob!.orbit.me.get(tasks, editable!)?.due, "2027-02-01");
  await world.finish(taskSource.deadline!((await bob!.list()).find(one => one.item === editable)!, bob!.orbit.me as never)!.set(""));
  assert.equal(bob!.orbit.me.get(tasks, editable!)?.due, null);

  const solo = await alone();
  const { tasks: [dueSoon] } = await solo.me(createTask, { title: "Move out of inbox", due: "2026-12-31" });
  let soloSource: import("../../../src/contracts/inbox.ts").WaitingSource | undefined;
  const stopSolo = solo.orbit.me.items(waiting, items => { soloSource = items.find(one => one.id === "task.waiting")?.code; });
  stopSolo();
  const [dueRow] = await solo.list();
  await solo.world.finish(soloSource!.deadline!(dueRow!, solo.orbit.me as never)!.set("2027-03-01"));
  assert.deepEqual(await solo.list(), [], "moving a due task far ahead settles it from the inbox");
  assert.equal(solo.orbit.me.get(tasks, dueSoon!)?.due, "2027-03-01");
});

test("inbox.read-versions keeps accept and assigned rounds sensitive to title, description and due edits while ignoring rank", { tags: ["inbox.read-versions"] }, async () => {
  const { me, agent, list, set, orbit } = await alone();
  const { tasks: [task] } = await me(createTask, { title: "Ship charts" });
  await agent(submitTask, { tasks: [task!], report: "Ready" }, { expect: orbit.me.get(tasks, task!)!.$.revision });

  const [first] = await list();
  await set(first!, { read: true });
  assert.equal((await list())[0]!.read, true);

  await me(moveTask, { tasks: [task!], rank: "m0" }, { expect: orbit.me.get(tasks, task!)!.$.revision });
  const afterRank = (await list())[0]!;
  assert.equal(afterRank.round, first!.round, "rank change does not start a new round");
  assert.equal(afterRank.read, true, "rank change keeps read state");

  await me(updateTask, { tasks: [task!], set: { title: "Ship harbour charts" } }, { expect: orbit.me.get(tasks, task!)!.$.revision });
  const afterTitle = (await list())[0]!;
  assert.notEqual(afterTitle.round, first!.round, "title edit starts a new round");
  assert.equal(afterTitle.read, false, "title edit leaves entry unread");
  await set(afterTitle, { read: true });

  await me(updateTask, { tasks: [task!], set: { description: "Add March tide numbers" } }, { expect: orbit.me.get(tasks, task!)!.$.revision });
  const afterDesc = (await list())[0]!;
  assert.notEqual(afterDesc.round, afterTitle.round, "description edit starts a new round");
  assert.equal(afterDesc.read, false, "description edit leaves entry unread");
  await set(afterDesc, { read: true });

  await me(updateTask, { tasks: [task!], set: { due: "2027-01-15" } }, { expect: orbit.me.get(tasks, task!)!.$.revision });
  const afterDue = (await list())[0]!;
  assert.notEqual(afterDue.round, afterDesc.round, "due edit starts a new round");
  assert.equal(afterDue.read, false, "due edit leaves entry unread");
});

test("one list orders due entries first (earliest due) and undated entries by longest waiting first", { tags: ["inbox.open"] }, async () => {
  const sample: readonly Found[] = [
    { ...found(1), entry: "answer/new", kind: "answer", title: "Newer comment", since: "2026-12-29T10:00:00.000Z", due: null },
    { ...found(2), entry: "accept/old", kind: "accept", title: "Oldest accept", since: "2026-12-28T08:00:00.000Z", due: null },
    { ...found(3), entry: "due/soon", kind: "due", title: "Due tomorrow", since: null, due: "2026-12-30" },
    { ...found(4), entry: "due/late", kind: "due", title: "Overdue task", since: null, due: "2026-12-27" },
    { ...found(5), entry: "review/older", kind: "review", title: "Older review", since: "2026-12-28T06:00:00.000Z", due: null },
  ];
  const { list } = await alone([giving(() => sample)]);
  assert.deepEqual((await list()).map(one => one.title), [
    "Overdue task",
    "Due tomorrow",
    "Older review",
    "Oldest accept",
    "Newer comment",
  ]);
});

test("readAll marks only shown entries and their shown rounds so newer rounds and new arrivals stay unread", { tags: ["inbox.read-versions"] }, async () => {
  const { world, agent, list, orbit } = await alone();
  const { thread: firstThread } = await agent(createComment, { on: { item: note }, text: "First thread" });
  await agent(createComment, { on: { item: note }, text: "Second thread" });
  const shown = await list();
  assert.equal(shown.length, 2);

  await agent(replyTo, { thread: firstThread, text: "Follow-up arrived while reading" });
  await agent(createComment, { on: { item: note }, text: "Third thread arrived while reading" });

  await world.finish(markShownRead(orbit.me, shown));
  const after = await list();
  const byTitle = new Map(after.map(one => [one.title, one]));
  assert.equal(byTitle.get("Second thread")?.read, true, "unchanged shown entry is marked read");
  assert.equal(byTitle.get("Follow-up arrived while reading")?.read, false, "entry that moved to a new round stays unread");
  assert.equal(byTitle.get("Third thread arrived while reading")?.read, false, "entry that arrived after render stays unread");
});

test("inbox.cached-view keeps a device-local snapshot matching version, workspace and person, and flushes pending marks and snapshots on leaving", { tags: ["inbox.cached-view"] }, async () => {
  const { world, device, agent, me, orbit } = await alone();
  await agent(createComment, { on: { item: note }, text: "Cached question" });
  const fresh = await me(listWaiting, {});
  const sharedBefore = device.disk.names("log/").map(p => device.disk.peek(p) ?? "").join("\n");

  const end = new AbortController(), stay = orbit.stay(orbit.me, end.signal);
  const flush = createLeavingFlush(stay);
  flush.saveSnapshot("waiting", fresh);
  await world.finish(flush.flush());

  const sharedAfter = device.disk.names("log/").map(p => device.disk.peek(p) ?? "").join("\n");
  assert.equal(sharedAfter, sharedBefore, "cached snapshots stay device-local and never touch the shared log");

  const cached = readCachedSnapshot(stay, "waiting");
  assert.ok(cached, "snapshot is read synchronously on reopen");
  assert.deepEqual(cached.entries.map(one => one.title), ["Cached question"]);
  assert.deepEqual(cached.counts, fresh.counts);
  assert.equal(readCachedSnapshot(stay, "away"), null);

  const wrongVersionKey = snapshotOf("solo", stay.me, "waiting");
  await world.finish(orbit.store.commit({
    by: { person: device.person }, via: "automatic", op: saveSnapshot.id,
    do: [{ in: snapshots.id, id: wrongVersionKey, seen: [], set: { version: SNAPSHOT_VERSION + 1 } }],
  }));
  assert.equal(readCachedSnapshot(stay, "waiting"), null, "mismatched snapshot version is ignored");

  const [one] = fresh.entries;
  let markSettled = false;
  flush.track(stay.call(updateEntries, { entries: [{ entry: one!.entry, round: one!.round }], set: { read: true } }).then(() => { markSettled = true; }));
  await world.finish(orbit.leaving());
  assert.equal(markSettled, true, "pending mark settles during orbit.leaving()");
  assert.equal((await me(listWaiting, {})).entries[0]?.read, true);

  let secondSettled = false;
  flush.track(stay.call(updateEntries, { entries: [{ entry: one!.entry, round: one!.round }], set: { away: true } }).then(() => { secondSettled = true; }));
  end.abort();
  await world.finish(orbit.close());
  assert.equal(secondSettled, true, "pending mark settles during stay.leaving on close");
});

test("WaitingSource.resolve marks off-inbox entries without polluting list/counts, defaults omitted privacy to private, and refuses mixed or mismatched rounds", { tags: ["inbox.account-marks"] }, async t => {
  const resolved = contract({
    id: "resolved",
    name: { zh: "可扩展来源", en: "Resolvable source" },
    gives: [give(waiting, { id: "resolved.waiting", feature: "inbox.open", data: {} })],
  });
  const source: Module = {
    of: resolved,
    load: async () => ({
      default: implement(resolved, () => ({
        gives: {
          "resolved.waiting": {
            read: () => ({ entries: [{ ...found(1), entry: "board/shared-waiting", round: "r1", private: false }] }),
            resolve: (_look, wanted) => wanted.flatMap(one => {
              if (one.entry === "board/shared-done" && one.round === "r1") return [{ entry: one.entry, round: one.round, private: false }];
              if (one.entry === "board/private-done" && one.round === "r1") return [{ entry: one.entry, round: one.round, private: true }];
              if (one.entry === "board/unknown-privacy" && one.round === "r1") return [{ entry: one.entry, round: one.round, private: undefined as unknown as boolean }];
              if (one.entry === "board/mismatched") return [{ entry: one.entry, round: "different", private: false }];
              return [];
            }),
          },
        },
      })),
    }),
  };
  const { me, list, orbit, device } = await alone([source]);
  t.after(() => device.close());

  assert.deepEqual((await list()).map(one => one.entry), ["board/shared-waiting"]);
  assert.equal((await me(countWaiting, {})).count, 1);

  await me(updateEntries, { entries: [{ entry: "board/shared-done", round: "r1" }], set: { away: true } });
  assert.deepEqual((await list()).map(one => one.entry), ["board/shared-waiting"]);
  assert.deepEqual(await list("away"), []);

  const sharedBefore = device.disk.names("log/").map(p => device.disk.peek(p) ?? "").join("\n");
  await me(updateEntries, { entries: [{ entry: "board/private-done", round: "r1" }], set: { away: true } });
  await me(updateEntries, { entries: [{ entry: "board/unknown-privacy", round: "r1" }], set: { away: true }, private: false });
  const sharedAfter = device.disk.names("log/").map(p => device.disk.peek(p) ?? "").join("\n");
  assert.equal(sharedAfter, sharedBefore, "private and omitted-privacy resolved marks never touch the shared log");
  assert.equal([...orbit.me.all(marks)].filter(m => m.$.private).length, 2);

  await assert.rejects(
    () => me(updateEntries, { entries: [{ entry: "board/shared-waiting", round: "r1" }, { entry: "board/private-done", round: "r1" }], set: { away: true } }),
    only("private"),
  );
  await assert.rejects(
    () => me(updateEntries, { entries: [{ entry: "board/shared-done", round: "r1" }, { entry: "board/private-done", round: "r1" }], set: { away: true } }),
    only("private"),
  );
  await assert.rejects(
    () => me(updateEntries, { entries: [{ entry: "board/mismatched", round: "r1" }], set: { away: true } }),
    only("changed"),
  );
  await assert.rejects(
    () => me(updateEntries, { entries: [{ entry: "board/never-existed", round: "r1" }], set: { away: true } }),
    only("changed"),
  );
});

function changingSeat(me: string, proof: (wrote: Wrote) => RecordProof, when: () => Promise<unknown> = async () => {}) {
  const of = contract({ id: "identity", name: { zh: "身份", en: "Identity" }, points: [identityReads], signals: [identityChanged], gives: [give(identityReads, { id: "identity.reads", feature: "identity.me", data: {} })] });
  let changed: (() => void) | undefined;
  const byline: IdentityReads["byline"] = ({ by }) => {
    const person = by?.person ?? null, you = person === me && !by?.agent;
    return { you, name: "", person, agent: by?.agent ? { name: "", model: null, mine: person === me } : null, sure: "known" };
  };
  const module: Module = {
    of,
    load: async () => {
      await when();
      return { default: implement(of, context => {
        changed = () => context.emit(identityChanged, null);
        return { gives: { "identity.reads": { author: (input: Wrote) => input.by?.person ?? null, byline, mine: () => [me], localAgents: () => [], who: (id: string) => id, places: () => [], proof } as unknown as IdentityReads } };
      }) };
    },
  };
  return { module, changed: () => changed?.() };
}

const settled = async (world: World) => { for (let i = 0; i < 150; i++) await world.run(world.now + 1); };

test("in a team, identity that arrives late makes watched inbox answers ask again and brings the task, thread and message", { tags: ["inbox.open"] }, async () => {
  const world = new ActiveWorld(51), hub = new Hub(world);
  let release!: () => void;
  const gate = new Promise<void>(done => { release = done; });
  const seat = changingSeat("gh-alice", proofStandIn("proven"), () => gate);
  const devices = [new InTeam(world, [...teamModules, seat.module], "gh-alice"), new InTeam(world, teamModules, "gh-bob")];
  for (const device of devices) await device.open();
  const [alice, bob] = devices.map(device => desk(device, world));
  const { thread } = await bob!.me(createComment, { on: { item: note }, text: "@alice look", names: [{ from: 0, to: 6, target: { to: "person", person: "gh-alice" } }] });
  await bob!.me(replyTo, { thread, text: "Done" });
  await bob!.me(createTask, { title: "Check the proofs", due: null, assignees: [{ to: "person", person: "gh-alice" }] });
  await bob!.me(createMessage, { to: [{ to: "person", person: "gh-alice" }], title: "A note", text: "Please look" });
  for (const device of [devices[1]!, devices[0]!]) await world.finish(hub.meet(device, "git"));
  await settled(world);
  const listed: string[][] = [], counted: number[] = [];
  const stopList = alice!.orbit.me.answer(listWaiting, {}, ({ entries }) => listed.push(titles(entries).sort()));
  const stopCount = alice!.orbit.me.answer(countWaiting, {}, ({ count }) => counted.push(count));
  await settled(world);
  assert.deepEqual(listed.at(-1), ["answer Done", "message A note"].sort());
  assert.equal(counted.at(-1), 2);
  release();
  await settled(world);
  assert.deepEqual(listed.at(-1), ["assigned Check the proofs", "answer Done", "message A note"].sort());
  assert.equal(counted.at(-1), 3);
  stopList();
  stopCount();
});

test("the first inbox read waits for identity on a team’s comments and messages and never rings for my last reply", { tags: ["inbox.open", "comment.reply"] }, async t => {
  const world = await SigningWorld.withPeople(54, ["gh-alice", "gh-bob"]), hub = new Hub(world);
  const gate = Promise.withResolvers<void>();
  const seat = changingSeat("gh-alice", proofStandIn("proven"), () => gate.promise);
  const comments: Module = { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared" }) }) };
  const aliceDevice = new InTeam(world, [...taskModules, comments, inbox, messaging, seat.module], "gh-alice", { keys: world.keys("gh-alice") });
  const bobDevice = new InTeam(world, teamModules, "gh-bob", { keys: world.keys("gh-bob") });
  await aliceDevice.open();
  await bobDevice.open();
  t.after(async () => { gate.resolve(); await aliceDevice.close(); await bobDevice.close(); });
  const alice = desk(aliceDevice, world), bob = desk(bobDevice, world);
  const ask = (text: string) => bob.me(createComment, {
    on: { item: note }, text: "@alice " + text, names: [{ from: 0, to: 6, target: { to: "person", person: "gh-alice" } }],
  });
  const open = await ask("Which harbour?"), answered = await ask("Which ferry?");
  await bob.me(replyTo, { thread: open.thread, text: "Please check" });
  await bob.me(createMessage, { to: [{ to: "person", person: "gh-alice" }], title: "Tide table", text: "Read this" });
  for (const device of [bobDevice, aliceDevice]) await world.finish(hub.meet(device, "git"));
  await world.finish(alice.orbit.store.look());
  await alice.me(replyTo, { thread: answered.thread, text: "I already answered" });
  const seen: string[][] = [];
  let read = Promise.withResolvers<void>();
  const stop = alice.orbit.me.answer(listWaiting, {}, ({ entries }) => {
    seen.push(titles(entries).sort());
    read.resolve();
  });
  t.after(stop);
  await world.finish(read.promise);
  assert.deepEqual(seen.at(-1), []);
  read = Promise.withResolvers<void>();
  gate.resolve();
  await world.finish(read.promise);
  assert.deepEqual(seen.at(-1), ["answer Please check", "message Tide table"]);
  assert.ok(seen.every(list => !list.includes("answer I already answered")));
});

test("in a team, an identityChanged signal makes a watched inbox read again once a proof turns proven", { tags: ["inbox.open"] }, async () => {
  const world = new ActiveWorld(52), hub = new Hub(world);
  let trusted = false;
  const seat = changingSeat("gh-alice", wrote => proofStandIn(trusted ? "proven" : "unknown")(wrote));
  const devices = [new InTeam(world, [...teamModules, seat.module], "gh-alice"), new InTeam(world, teamModules, "gh-bob")];
  for (const device of devices) await device.open();
  const [alice, bob] = devices.map(device => desk(device, world));
  await bob!.me(createTask, { title: "Print the map", due: null, assignees: [{ to: "person", person: "gh-alice" }] });
  for (const device of [devices[1]!, devices[0]!]) await world.finish(hub.meet(device, "git"));
  await settled(world);
  const listed: string[][] = [];
  const stop = alice!.orbit.me.answer(listWaiting, {}, ({ entries }) => listed.push(titles(entries)));
  await settled(world);
  assert.deepEqual(listed.at(-1), []);
  trusted = true;
  seat.changed();
  await settled(world);
  assert.deepEqual(listed.at(-1), ["assigned Print the map"]);
  stop();
});

test("alone, no inbox or calendar record is written when identity arrives or changes", { tags: ["inbox.open"] }, async () => {
  const calendar: Module = { of: calendarModule, load: () => import("../../../src/modules/calendar/index.ts") };
  const world = new ActiveWorld(53);
  let trusted = false, release!: () => void;
  const gate = new Promise<void>(done => { release = done; });
  const seat = changingSeat("me", wrote => proofStandIn(trusted ? "proven" : "unknown")(wrote), () => gate);
  const device = new Alone(world, [...modules, calendar, seat.module]);
  await device.open();
  const { me, orbit } = desk(device, world);
  await me(listWaiting, {});
  await me(listReminders, {});
  release();
  await settled(world);
  trusted = true;
  seat.changed();
  await settled(world);
  assert.equal(orbit.me.get(clock, theClock), undefined);
  assert.equal([...orbit.me.all(announced)].length, 0);
  assert.deepEqual(orbit.problems, []);
});
