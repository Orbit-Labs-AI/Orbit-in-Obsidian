import assert from "node:assert/strict";
import test from "node:test";
import { tasks as collection, type FileKey } from "../../../../src/contracts/task.ts";
import { Tx } from "../../../../src/kernel/store/tx.ts";
import { readJournalTask, readNote, readTaskLogs, repeatOf, settle, toRecords, type Known, type OldPage, type TakenTask } from "../../../../src/modules/task/old/index.ts";
import { open, type Device } from "../../../kernel/store/adapter.ts";
import type { Remark } from "../../../../src/shared/old.ts";
import { seeded } from "../../../kit/world/world.ts";
import { anyPage, old, pageOf, path, uuid } from "./old-build.ts";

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
    start: null, due: "2026-09-25", estimate: null, assignees: [{ to: "person", person: "gh-maya" }, { to: "person", person: "gh-linwei" }], askedBy: "gh-linwei", acceptor: null, editing: "asker", editors: ["gh-chen"], archived: true,
  });
  assert.deepEqual([one!.record.by, one!.record.at, one!.record.made], [{ person: "gh-maya" }, "2026-09-10T11:00:00.000Z", { by: { person: "gh-linwei" }, at: "2026-08-20T09:00:00.000Z" }]);
  assert.deepEqual(one!.later, { repeat: { rule: "FREQ=WEEKLY", from: "due" }, passages: [{ id: uuid(60), path: "Docs/Source.md", heading: "Plan", block: "abc" }, { id: uuid(61), path: "", heading: "", block: "" }] });
  assert.deepEqual(remarks.map(one => one.is), ["later", "later"]);
});

test("every record that comes out is one that the collection takes", () => {
  for (let seed = 1; seed <= 200; seed++) for (const { record } of taken(readNote(path, anyPage(seed).raw, "team")).tasks) for (const [field, type] of Object.entries(collection.fields)) {
    const value = (record.values as Record<string, unknown>)[field];
    if (value !== null || !type.maybe) type.check(value, field);
  }
});

test("a cycle that is no rule becomes a tag, whatever it says", () => {
  assert.deepEqual(["daily", "Every 2 weeks", "every 0 days", "constructor", "Sprint 4", ""].map(text => repeatOf(text, false)?.rule ?? null), ["FREQ=DAILY", "FREQ=WEEKLY;INTERVAL=2", null, null, null, null]);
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
