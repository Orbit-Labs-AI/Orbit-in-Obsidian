import assert from "node:assert/strict";
import test from "node:test";
import { cancelTask, nameOfAssignee, oldTaskWriter, repeatTask, tasks as collection, type FileKey, type TaskKey } from "../../../../src/contracts/task.ts";
import type { ProjectKey } from "../../../../src/contracts/project.ts";
import { Tx } from "../../../../src/kernel/store/tx.ts";
import { readJournalTask, readNote, readTaskLogs, repeatOf, settle, toRecords, type Known, type OldPage, type TakenTask } from "../../../../src/modules/task/old/index.ts";
import { eligible } from "../../../../src/modules/task/rights.ts";
import { heldOf } from "../../../../src/shared/held.ts";
import { open, type Device } from "../../../kernel/store/adapter.ts";
import type { Remark } from "../../../../src/shared/old.ts";
import { seeded, Device as WorldDevice, World } from "../../../kit/world/world.ts";
import { taskModules } from "../fixture.ts";
import { nextRepeat } from "../../../../src/shared/days/repeat.ts";
import { checkRepeat } from "../../../../src/modules/task/repeat.ts";
import { anyPage, assertOldValues, old, pageOf, path, uuid } from "./old-build.ts";

const known: Known = { person: login => login === "stranger" ? null : `gh-${login}`, file: where => where.startsWith("Lost/") ? null : `file:${where}`, project: text => `project:${text.trim().toLowerCase()}` };
const page = (tasks: readonly Record<string, unknown>[], where = path, edition: "team" | "personal" = "team") => readNote(where, pageOf(tasks.map(data => ({ data }))), edition, one => one === path);
const taken = (...pages: OldPage[]) => toRecords(settle(pages), known);
const values = (all: readonly TakenTask[], n: number) => all.find(one => one.key === `task:${uuid(n)}`)!.record.values;

test("every field of an old task has its place in the new one", () => {
  const { tasks: [one], remarks } = taken(page([old(1, {
    title: "Print", status: "in-review", assignees: ["maya", "linwei"], editors: ["chen"], permission: "owner", priority: "high", due: "2026-09-25", labels: ["a"], project: "Guide", cycle: "weekly", archived: true, rank: 3, links: ["Docs/A.md"],
    decisionId: uuid(50), sourceId: uuid(60), note: "Docs/Source.md", sourceHeading: "Plan", sourceBlock: "abc", mentions: [uuid(61)], updatedBy: "maya",
  })]));
  const { names, rank, ...rest } = one!.record.values;
  assert.deepEqual(rest, {
    title: "Print", description: "", status: "in-review", accepted: null, priority: "high", tags: ["a"], parent: null, project: "project:guide", beforeMove: null, prerequisites: [], related: [`decision:${uuid(50)}`], files: ["file:Docs/A.md", "file:Docs/Source.md"], home: null,
    start: null, due: "2026-09-25", estimate: null, repeat: { rule: { frequency: "weekly" }, from: "due" }, assignees: [{ to: "person", person: "gh-maya" }, { to: "person", person: "gh-linwei" }], askedBy: "gh-linwei", acceptor: null, editing: "asker", editors: ["gh-chen"], archived: true,
  });
  assert.deepEqual([one!.record.by, one!.record.at, one!.record.made], [{ person: "gh-maya" }, "2026-09-10T11:00:00.000Z", { by: { person: "gh-linwei" }, at: "2026-08-20T09:00:00.000Z" }]);
  assert.deepEqual(one!.later, { passages: [{ id: uuid(60), path: "Docs/Source.md", heading: "Plan", block: "abc" }, { id: uuid(61), path: "", heading: "", block: "" }] });
  assert.deepEqual(remarks.map(one => one.is), ["later"]);
});

test("every record that comes out is one that the collection takes", () => {
  for (let seed = 1; seed <= 200; seed++) for (const { record } of taken(readNote(path, anyPage(seed).raw, "team")).tasks) assertOldValues(collection.fields, record.values);
});

test("a cycle that is no rule becomes a tag, whatever it says", () => {
  assert.deepEqual(["daily", "Every 2 weeks", "every 0 days", "constructor", "Sprint 4", ""].map(text => repeatOf(text, false)?.rule ?? null), [{ frequency: "daily" }, { frequency: "weekly", interval: 2 }, null, null, null, null]);
  assert.deepEqual(values(taken(page([old(1, { cycle: "Sprint 4", labels: ["a"] })])).tasks, 1).tags, ["a", "Sprint 4"]);
});

test("people and files that nobody knows are named, and nobody takes their place", () => {
  const { tasks, remarks } = taken(page([old(1, { owner: "stranger", createdBy: "stranger", updatedBy: "stranger", assignees: ["stranger", "maya"], links: ["Lost/A.md"] })]));
  assert.deepEqual([values(tasks, 1).askedBy, values(tasks, 1).assignees?.length, values(tasks, 1).files, tasks[0]!.record.by, tasks[0]!.record.made], [null, 1, [], undefined, { at: "2026-08-20T09:00:00.000Z" }]);
  assert.deepEqual(remarks.map(one => [one.is, one.field, one.words]), [["link", "owner", "stranger"], ["link", "assignees", "stranger"], ["link", "links", "Lost/A.md"]]);
});

test("a subtask inherits the project it stands in, another keeps its own, and circles lose none", () => {
  const { tasks, remarks } = taken(page([
    old(1, { project: "Guide" }), old(2, { project: "guide", parentId: uuid(1) }), old(3, { project: "Maps", parentId: uuid(1) }), old(4, { parentId: uuid(3) }), old(5, { project: "Guide", parentId: uuid(4) }),
    old(12, { project: "coast", parentId: uuid(12) }), old(13, { project: "lab", parentId: uuid(15) }), old(14, { project: "lab", parentId: uuid(13) }), old(15, { project: "lab", parentId: uuid(14) }), old(16, { project: "lab", parentId: uuid(15) }),
  ]));
  assert.deepEqual([1, 2, 3, 4, 5, 12, 13, 14, 15, 16].map(n => values(tasks, n).project), ["project:guide", null, "project:maps", null, "project:guide", "project:coast", "project:lab", "project:lab", "project:lab", null]);
  assert.deepEqual([values(tasks, 12).parent, values(tasks, 13).parent], [null, `task:${uuid(15)}`]);
  assert.deepEqual(remarks.map(one => [one.is, one.field, one.id]).sort(), [["decided", "parentId", uuid(12)], ["decided", "parentId", uuid(13)], ["decided", "project", uuid(4)]]);
});

test("two versions of one task: the later counts, the other is offered, and the order of the pages never matters", () => {
  const live = page([old(1, { title: "New", updatedAt: "2026-09-12T00:00:00.000Z" }), old(2)]), rolled = page([old(1, { title: "Old", priority: "high" })], path.replace("任务与待办", "已完成任务 2026 Q3")), copy = page([old(1, { title: "New", updatedAt: "2026-09-12T00:00:00.000Z" }), old(3)], path.replace(".md", " (Conflict 2026-09-12).md"));
  const first = settle([live, rolled, copy]);
  assert.deepEqual(first.tasks.map(one => one.title), ["New", "Print map 2", "Print map 3"]);
  assert.deepEqual(first.remarks.map(one => [one.is, one.field, one.id]), [["version", "title, priority", uuid(1)], ["guess", undefined, uuid(3)]]);
  assert.deepEqual(JSON.parse(first.remarks[0]!.words!), { title: "Old", priority: "high" });
  assert.deepEqual(settle([copy, rolled, live]), first);
});

test("one mention made into two tasks gives two, with the ID that dev.23 would give", () => {
  const both = { sourceId: uuid(60), note: "Docs/A.md" }, a = page([old(1, { ...both, title: "Of Lin" })]), b = page([old(1, { ...both, title: "Of Maya", owner: "maya", createdBy: "maya", createdAt: "2026-08-21T00:00:00.000Z" }), old(2, { parentId: uuid(1) })], "团队/Maya (@maya)/任务与待办.md");
  const { tasks } = settle([b, a]), maya = tasks.find(one => one.title === "Of Maya")!;
  assert.equal(tasks.find(one => one.title === "Of Lin")!.id, uuid(1));
  assert.notEqual(maya.id, uuid(1));
  assert.equal(tasks.find(one => one.id === uuid(2))!.parentId, maya.id);
  assert.deepEqual(settle([a, b]).tasks, tasks);
});

test("a checkbox that a task needs becomes a task at its line, others stay in their note", () => {
  const note = readNote("Docs/Plan.md", "# Plan\n\n- [ ] Buy paper\n- [x] Call\n", "team"), [box] = note.boxes;
  const { tasks, remarks } = taken(note, page([old(1, { blockedBy: [box!.former, uuid(99)] })])), line = tasks.find(one => one.key === `task:${box!.former}`)!;
  assert.equal(tasks.length, 2);
  assert.deepEqual([line.record.values.title, line.record.values.home], ["Buy paper", { file: "file:Docs/Plan.md" as FileKey, as: "line", at: box!.at, words: "Buy paper" }]);
  assert.deepEqual(remarks.map(one => [one.is, one.words]), [["link", uuid(99)]]);
});

const log = (id: number, op: string, day: number, more: Record<string, unknown> = {}) => JSON.stringify({ schema: 1, op, id: uuid(id), at: `2026-09-0${day}T00:00:00.000Z`, rev: day, ...(op !== "delete" && { values: { title: "Print", status: "todo", note: "Docs/A.md", createdAt: "2026-09-01T00:00:00.000Z", updatedAt: `2026-09-0${day}T00:00:00.000Z`, ...more } }) });
test("what Personal deleted stays deleted though a page still shows it, and is nobody's but unknown", () => {
  const logs = readTaskLogs([{ path: "Orbit/data/tasks/2026-09/local--a.jsonl", text: [log(1, "create", 1), log(1, "delete", 5), log(2, "create", 1)].join("\n") }]);
  const shown = pageOf([{ data: old(1, { updatedAt: "2026-09-04T00:00:00.000Z" }) }]).replace('"owner":"linwei",', "");
  const { tasks, remarks } = toRecords(settle([readNote("Orbit/任务.md", shown, "personal")], logs), known);
  assert.deepEqual(tasks.map(one => [one.deletedAt, one.record.values.askedBy, one.record.by]), [["2026-09-05T00:00:00.000Z", null, undefined], [undefined, null, undefined]]);
  assert.deepEqual(remarks.map(one => [one.is, JSON.parse(one.words!).title]), [["version", "Print map 1"]]);
});

test("a task that only the journal of an early build holds is taken, and a page that has it goes first", () => {
  const remarks: Remark[] = [], early = (n: number, title: string) => readJournalTask({ id: uuid(n), path: "Collaboration/log/events", values: { title, status: "todo", assignee: "maya", note: "Docs/A.md" }, createdAt: "2026-07-01T00:00:00.000Z", createdBy: "linwei" }, remarks);
  const { tasks } = settle([page([old(1)])], { tasks: [early(1, "Older"), early(7, "Only here")], remarks });
  assert.deepEqual([tasks.map(one => [one.title, one.assignees]), remarks], [[["Print map 1", ["linwei"]], ["Only here", ["maya"]]], []]);
});

async function take(device: Device, all: readonly TakenTask[], previous = new Map<string, string>()) {
  await device.store.load(collection);
  const sets: Record<string, unknown>[] = [];
  for (const { key, record } of all) {
    const by = { person: device.person }, tx = new Tx(device.store, by, device.clock.now(), undefined, () => "fixed", one => one === collection, () => assert.fail("no nested decision"));
    const prior = previous.get(key);
    const answer = tx.takeOver(collection, key, { ...record, ...(prior && { previous: prior }) }), changes = await tx.end();
    assert.equal(changes.length === 0, answer !== "taken");
    if (!changes.length) continue;
    const act = await device.store.commit({ by, via: "window", op: "task.create", do: changes });
    previous.set(key, act.do[0]!.old!.sum);
    sets.push(act.do[0]!.set);
  }
  return sets;
}
test("a task with an unknown maker does not belong to the person who imports it", async t => {
  const device = await open(1);
  t.after(() => device.close());
  const note = readNote("Plan.md", "---\norbit_kind: document-task\norbit_permission: owner\n---\nDraft", "team");
  await take(device, taken(note).tasks);
  const [row] = device.store.lookUp.all(collection);
  assert.ok(row);
  const held = heldOf(row, id => id, (field, member) => device.store.lookUp.wrote(collection, row.key, field, member), nameOfAssignee);
  assert.deepEqual([held.editing, held.askedBy, held.madeBy], ["asker", null, null]);
  assert.equal(eligible("update", { person: device.person }, held), false);
});

test("a second reading, here or on another device, makes nothing twice and adds only what was missing", async () => {
  const a = await open(1), b = await open(2, { person: "ben" }), raw = pageOf([{ data: old(1, { links: ["Docs/Late.md"] }), text: "First" }, { data: old(2) }]), random = seeded(3);
  const early = toRecords(settle([readNote(path, raw, "team")]), { ...known, file: () => null }), sums = new Map<string, string>();
  assert.equal((await take(a, early.tasks, sums)).length, 2);
  assert.equal((await take(a, toRecords(settle([readNote(path, raw, "team")]), { ...known, file: () => null }).tasks, sums)).length, 0);
  await b.receive(a.files());
  assert.equal((await take(b, [...early.tasks].sort(() => random() - 0.5), new Map(sums))).length, 0);
  const added = await take(a, taken(readNote(path, raw, "team"), page([old(3)], "团队/Maya (@maya)/任务与待办.md")).tasks, sums);
  assert.deepEqual(added.map(set => Object.keys(set).length > 5 ? "a new task" : set), [{ "files/file:Docs/Late.md": true, "$order/files": ["file:Docs/Late.md"] }, "a new task"]);
  await b.receive(a.files());
  assert.deepEqual([...b.store.lookUp.all(collection)].map(one => [one.key, one.files, one.$.open]).sort(), [[`task:${uuid(1)}`, ["file:Docs/Late.md"], []], [`task:${uuid(2)}`, [], []], [`task:${uuid(3)}`, [], []]]);
});

const personalPage = (title: string, description: string, day: number, where = "Orbit/任务.md") => readNote(where, pageOf([{ data: old(1, { title, createdAt: "2026-09-01T00:00:00.000Z", updatedAt: `2026-09-0${day}T00:00:00.000Z` }), text: description }]).replace('"owner":"linwei",', ""), "personal", one => one === "Orbit/任务.md");
const logOf = (...rows: string[]) => readTaskLogs([{ path: "Orbit/data/tasks/2026-09/local--a.jsonl", text: rows.join("\n") }]);
const offered = (remarks: readonly Remark[]) => remarks.filter(one => one.is === "version" || one.is === "decided").map(one => one.words).join("\n");

test("a deletion that arrives before its task is kept until the task comes", () => {
  const alone = settle([], logOf(log(1, "delete", 4)));
  assert.deepEqual([alone.tasks, alone.remarks.map(one => [one.is, one.id])], [[], [["link", uuid(1)]]]);
  for (const rows of [[log(1, "delete", 4)], [log(1, "create", 1), log(1, "delete", 4)]]) assert.deepEqual(settle([personalPage("Print", "first", 1)], logOf(...rows)).tasks.map(one => one.deletedAt), ["2026-09-04T00:00:00.000Z"]);
  assert.equal(settle([personalPage("Rewritten", "new", 6)], logOf(log(1, "create", 1), log(1, "delete", 4))).tasks[0]!.deletedAt, undefined);
});

test("words that only a page or a copy of it has are offered, also when the page is older, as old or deleted", () => {
  const pages = [personalPage("Print", "first", 1), personalPage("Print", "offline words", 1, "Orbit/任务 2.md")];
  for (const rows of [[log(1, "create", 1), log(1, "update", 3, { title: "Later" })], [log(1, "create", 1)], [log(1, "create", 1), log(1, "delete", 4)]]) {
    const { tasks, remarks } = settle(pages, logOf(...rows));
    assert.ok(offered(remarks).includes("offline words"), rows.at(-1));
    assert.deepEqual(settle([...pages].reverse(), logOf(...rows)), { tasks, remarks });
  }
});

test("a move by hand that loses is offered, and tasks of one rank keep the order of dev.23", () => {
  const { remarks } = settle([page([old(1, { rank: 9 })]), page([old(1, { rank: 2, updatedAt: "2026-09-12T00:00:00.000Z" })], path.replace(".md", " 2.md"))]);
  assert.deepEqual(remarks.map(one => [one.is, one.words]), [["version", '{\n  "rank": 9\n}']]);
  const { tasks } = taken(page([old(1, { rank: 0, createdAt: "2026-09-01T00:00:00.000Z" }), old(2, { rank: 0, createdAt: "2026-09-02T00:00:00.000Z" }), old(3, { rank: -2 }), old(4, { rank: 3 })]));
  assert.deepEqual([...tasks].sort((a, b) => a.record.values.rank! < b.record.values.rank! ? -1 : 1).map(one => Number(one.key.slice(-1))), [3, 2, 1, 4]);
});

const box = (state: string, words: string) => `- [${state}] ${words} ^orbit-${uuid(9)}\n`;
test("one ID at two different checkboxes leaves the task that names it open, and both places are named", () => {
  for (const other of ["Docs/A.md", "Docs/Plan 2.md", "Docs/Plan (Conflict 2026-09-02).md"]) {
    const pages = [readNote("Docs/Plan.md", box(" ", "Original"), "team"), readNote(other, box("x", "Replaced"), "team", one => one === "Docs/Plan.md"), page([old(1, { blockedBy: [uuid(9)] })])], { tasks, remarks } = taken(...pages);
    assert.deepEqual([tasks.length, values(tasks, 1).prerequisites], [1, [`task:${uuid(9)}`]]);
    assert.deepEqual([remarks[0]!.is, remarks[0]!.words!.split("\n").sort()], ["link", ["Docs/Plan.md:1 [ ] Original", `${other}:1 [x] Replaced`].sort()]);
  }
  assert.equal(taken(readNote("Docs/Plan.md", box("x", "Same"), "team"), readNote("Docs/Plan 2.md", box("x", "Same"), "team", one => one === "Docs/Plan.md"), page([old(1, { blockedBy: [uuid(9)] })])).tasks.length, 2);
});

const mention = { sourceId: uuid(60), note: "Docs/A.md" };
const ofLin = page([old(1, { ...mention, title: "Of Lin", createdAt: "2026-09-01T00:00:00.000Z" })]), ofMaya = page([old(1, { ...mention, title: "Of Maya", owner: "maya", createdBy: "maya", createdAt: "2026-09-02T00:00:00.000Z" })], "团队/Maya (@maya)/任务与待办.md");
test("a task from elsewhere that names an ID of two tasks waits for both", () => {
  const { tasks, remarks } = settle([ofLin, ofMaya, page([old(2, { blockedBy: [uuid(1)] })], "团队/Bea (@bea)/任务与待办.md")]), maya = tasks.find(one => one.title === "Of Maya")!;
  assert.deepEqual([[...tasks.find(one => one.id === uuid(2))!.blockedBy].sort(), remarks.some(one => one.is === "link" && one.field === "blockedBy")], [[uuid(1), maya.id].sort(), true]);
});

test("an ID that was taken over stays with its first maker, whoever arrives later", async () => {
  const device = await open(21), sums = new Map<string, string>(), person = (login: string) => `gh-${login}`;
  const earlier = { person, made: (id: string) => [...device.store.lookUp.all(collection)].some(one => one.key === `task:${id}`) ? { by: { person: "gh-maya" }, at: "2026-09-02T00:00:00.000Z" } : undefined };
  await device.store.load(collection);
  await take(device, toRecords(settle([ofMaya], undefined, earlier), known).tasks, sums);
  for (const pages of [[ofMaya, ofLin], [ofLin, ofMaya], [ofLin]]) {
    const { tasks } = settle(pages, undefined, earlier), lin = tasks.find(one => one.title === "Of Lin")!;
    assert.notEqual(lin.id, uuid(1));
    assert.ok(!tasks.some(one => one.id === uuid(1) && one.title !== "Of Maya"));
  }
  assert.equal((await take(device, toRecords(settle([ofLin, ofMaya], undefined, earlier), known).tasks, sums)).length, 1);
  assert.deepEqual([...device.store.lookUp.all(collection)].map(one => [one.title, one.askedBy]).sort(), [["Of Lin", "gh-linwei"], ["Of Maya", "gh-maya"]]);
  await device.close();
});

test("an edit in Personal to a note that is a task keeps the note as its place, and a lost note is named", () => {
  const document = readNote("Docs/Plan.md", `---\norbit_kind: document-task\norbit_id: ${uuid(1)}\n---\nBody\n`, "personal"), done = settle([document], logOf(log(1, "update", 3, { title: "Plan", status: "done", note: "Docs/Plan.md" })));
  assert.deepEqual([values(toRecords(done, known).tasks, 1).status, values(toRecords(done, known).tasks, 1).home], ["done", { file: "file:Docs/Plan.md", as: "note", at: "", words: "Plan" }]);
  assert.ok(toRecords(settle([document]), { ...known, file: () => null }).remarks.some(one => one.field === "home" && one.words === "Docs/Plan.md"));
});

test("who made or changed a task and isn't known any more is named, and so is a project that isn't there yet", () => {
  const { tasks, remarks } = toRecords(settle([page([old(1, { createdBy: "retired", updatedBy: "left", project: "Guide" })])]), { ...known, project: () => null, person: login => login === "linwei" ? "gh-linwei" : null });
  assert.deepEqual([tasks[0]!.record.values.project, tasks[0]!.later.project], [null, "Guide"]);
  assert.deepEqual(remarks.map(one => [one.is, one.field, one.words]), [["later", "project", "Guide"], ["link", "createdBy", "retired"], ["link", "updatedBy", "left"]]);
});

test("whatever an old page holds, the store takes the record, and what doesn't fit is named", async () => {
  const device = await open(71), long = "a".repeat(420), line = readNote("Docs/Plan.md", `- [ ] Morning ^${long}\n`, "team");
  const labels = ["\ud800", "\ufffd", "l".repeat(101), ...Array.from({ length: 101 }, (_, n) => `tag ${n}`)], raw = pageOf([{ data: old(1, { blockedBy: [line.boxes[0]!.former], labels: ["here"] }) }]).replace('["here"]', JSON.stringify(labels));
  const { tasks, remarks } = taken(line, readNote(path, raw, "team"));
  assert.equal((await take(device, tasks)).length, 2);
  assert.deepEqual([values(tasks, 1).tags!.length, tasks.find(one => one.key !== `task:${uuid(1)}`)!.record.values.home!.at], [100, ""]);
  assert.ok(remarks.some(one => one.field === "home" && one.words!.includes(long)) && remarks.some(one => one.field === "tags" && one.words!.includes("tag 100") && one.words!.includes("l".repeat(101))));
  await device.close();
});

test("passage remark speaks plainly to people and repeatOf maps words straight to stored rules without YEARLY", () => {
  const { remarks } = taken(page([old(1, { sourceId: uuid(60), note: "Docs/Source.md", sourceHeading: "Plan", sourceBlock: "abc" })]));
  assert.deepEqual(remarks.find(one => one.field === "sourceId")!.says, {
    zh: "这项任务由笔记中的一段原文转来，Orbit 无法自动找回这段原文。原来的位置附在这里，需要时可重新选中并补充到任务。",
    en: "This task was made from a passage that Orbit can’t attach by itself. Its old location is kept here; select the passage again to add it to the task.",
  });
  assert.deepEqual(repeatOf("daily", true), { rule: { frequency: "daily" }, from: "due" });
  assert.deepEqual(repeatOf("Every 2 weeks", false), { rule: { frequency: "weekly", interval: 2 }, from: "done" });
  assert.equal(repeatOf("every year", false), null);
  assert.equal(repeatOf("every 2 years", false), null);
});

test("every migrated cycle produces a repeat rule accepted by checkRepeat and nextRepeat", () => {
  const valid = [
    { cycle: "weekdays", due: "2026-09-25", rule: { frequency: "weekly", weekdays: [1, 2, 3, 4, 5] }, from: "due" },
    { cycle: "every 3 weeks", due: "2026-09-25", rule: { frequency: "weekly", interval: 3 }, from: "due" },
    { cycle: "Every 2 Months", due: "", rule: { frequency: "monthly", interval: 2 }, from: "done" },
  ] as const;
  const { tasks } = taken(page(valid.map((one, i) => old(i + 1, { cycle: one.cycle, due: one.due }))));
  for (const [i, one] of valid.entries()) {
    const value = values(tasks, i + 1), repeat = value.repeat!;
    assert.deepEqual(repeat, { rule: one.rule, from: one.from });
    assert.equal(collection.fields.repeat.check(repeat).ok, true);
    checkRepeat(repeat);
    assert.ok(nextRepeat(repeat, one.due || null, "2026-09-25").following?.position?.due);
  }
  const bad = taken(page(["every 1000 days", "every 2 years"].map((cycle, i) => old(50 + i, { cycle }))));
  for (const [i, cycle] of ["every 1000 days", "every 2 years"].entries()) {
    const value = values(bad.tasks, 50 + i);
    assert.equal(value.repeat, null);
    assert.ok((value.tags ?? []).includes(cycle));
  }
});

test("re-takeover backfills repeat on untouched open tasks but never on canceled or user-edited ones", async () => {
  const world = new World(410), dev = new WorldDevice(world, taskModules, "gh-linwei");
  const baseSetup = dev.setup.bind(dev);
  dev.setup = () => ({ ...baseSetup(), workspace: { kind: "team", name: "Team" } });
  const orbit = await dev.open();
  try {
    orbit.setRole("maintainer");
    const { tasks } = taken(page([
      old(1, { cycle: "weekly", due: "2026-09-25" }),
      old(2, { cycle: "weekly", due: "2026-09-25" }),
      old(3, { cycle: "weekly", due: "2026-09-25" }),
    ]));
    const byN = (n: number) => tasks.find(one => one.key === `task:${uuid(n)}`)!;
    const takeItem = async (item: TakenTask, values?: Record<string, unknown>) =>
      (await world.finish(orbit.me.call(oldTaskWriter.team, { key: item.key, record: { ...item.record, values: values ?? item.record.values } }, { press: orbit.press() }))).out;
    const stripRepeat = (item: TakenTask) => {
      const { repeat: _repeat, ...rest } = item.record.values as Record<string, unknown>;
      return rest;
    };
    for (const n of [1, 2, 3]) await takeItem(byN(n), stripRepeat(byN(n)));

    await world.finish(orbit.me.call(repeatTask, { tasks: [byN(2).key as TaskKey], repeat: { rule: { frequency: "monthly" }, from: "due" } }));
    await world.finish(orbit.me.call(cancelTask, { tasks: [byN(3).key as TaskKey], reason: "done" }));

    const r1 = await takeItem(byN(1)), r2 = await takeItem(byN(2)), r3 = await takeItem(byN(3));
    const row1 = orbit.me.get(collection, byN(1).key)!, row2 = orbit.me.get(collection, byN(2).key)!, row3 = orbit.me.get(collection, byN(3).key)!;
    assert.equal(r1, "taken");
    assert.deepEqual(row1.repeat, { rule: { frequency: "weekly" }, from: "due" });
    assert.deepEqual(row1.$.open, []);
    assert.deepEqual(row2.repeat, { rule: { frequency: "monthly" }, from: "due" });
    assert.deepEqual(row2.$.open, []);
    assert.equal(row3.repeat, null);
  } finally {
    await dev.close();
  }
});

test("legacy repeat cycles become active stored rules in values that survive takeover without later remarks", async () => {
  const cases = [
    { cycle: "daily", due: "2026-09-25", rule: { frequency: "daily" }, from: "due" },
    { cycle: "weekdays", due: "", rule: { frequency: "weekly", weekdays: [1, 2, 3, 4, 5] }, from: "done" },
    { cycle: "biweekly", due: "2026-09-25", rule: { frequency: "weekly", interval: 2 }, from: "due" },
    { cycle: "Every 3 Months", due: "2026-09-25", rule: { frequency: "monthly", interval: 3 }, from: "due" },
  ] as const;
  const { tasks, remarks } = taken(page(cases.map((one, i) => old(i + 1, { title: "Repeat " + i, cycle: one.cycle, due: one.due }))));
  for (const [i, one] of cases.entries()) {
    const value = values(tasks, i + 1);
    assert.deepEqual(value.repeat, { rule: one.rule, from: one.from });
    assert.equal(collection.fields.repeat.check(value.repeat).ok, true);
    assert.ok(!(value.tags ?? []).includes(one.cycle));
  }
  assert.equal(tasks.some(one => "repeat" in one.later), false);
  assert.equal(remarks.some(one => one.is === "later" && one.field === "cycle"), false);

  const invalid = taken(page([old(9, { cycle: "Sprint 4" })]));
  assert.equal(values(invalid.tasks, 9).repeat, null);
  assert.ok((values(invalid.tasks, 9).tags ?? []).includes("Sprint 4"));

  const device = await open(31);
  await take(device, tasks);
  const stored = [...device.store.lookUp.all(collection)];
  for (const [i, one] of cases.entries()) {
    const row = stored.find(item => item.title === "Repeat " + i)!;
    assert.deepEqual(row.repeat, { rule: one.rule, from: one.from });
  }
  await device.close();
});
