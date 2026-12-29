import assert from "node:assert/strict";
import { test } from "node:test";
import { old, pageOf, path as taskPath, uuid } from "../../task/old/old-build.ts";
import { oldKinds, type OldKind } from "../../../../src/contracts/old-records.ts";
import { deleteTask, setPermission, tasks, updateTask, type TaskKey } from "../../../../src/contracts/task.ts";
import { contract, implement, operation, shape, type Setup } from "../../../../src/kernel/index.ts";
import { recordMigrator } from "../../../../src/modules/transfer/records/index.ts";
import { Device, World } from "../../../kit/world/world.ts";
import { Hub } from "../../../kit/world/carriers.ts";
import { taskModules } from "../../task/fixture.ts";
import { listAvailableStores, oldStore } from "./source.ts";

const name = { en: "Bring tasks over", zh: "接管任务" };
const read = operation({ id: "transfer.run", feature: "transfer.import-task-list", name, what: name, does: "reach", imports: true, agent: "never", input: shape({}), says: () => "run" });
const of = contract({ id: "transfer", name, points: [oldKinds], operations: { read } });
const keyOf = (id: string): TaskKey => `task:${id}`;

async function setup(store: string, world = new World(), person = "keeper") {
  const state = oldStore(store), { host, expected } = state;
  const request = { edition: expected.edition as "team" | "personal" | "mixed", missingFields: [], dryRun: false };
  let result: Awaited<ReturnType<ReturnType<typeof recordMigrator>>>;
  const device = new Device(world, [...taskModules, { of, load: async () => ({ default: implement(of, context => {
    const readers = Promise.withResolvers<readonly OldKind[]>();
    context.items(oldKinds, items => readers.resolve(Promise.all(items.map(item => item.load()))));
    return { operations: { read: { async run(_, turn) {
      const kinds = await readers.promise;
      assert.ok(kinds.some(kind => kind.writer.of === tasks), "the task owner must contribute its reader");
      result = await recordMigrator(host, turn, kinds)(request);
    } } } };
  }) }) }], person);
  device.setup = (): Setup => ({ person, workspace: { kind: host.workspace, name: "" }, environment: { role: "maintainer" } });
  const orbit = await device.open();
  async function run() {
    await world.finish(orbit.me.call(read, {}, { press: orbit.press() }));
    return result;
  }
  return { ...state, device, world, orbit, run, request };
}

test("task records from every historical store reach the real collection with names, titles, dates and rights intact", { tags: ["task.legacy-records", "transfer.import-task-list", "transfer.legacy-task-fields", "transfer.quarterly-task-archive"] }, async () => {
  for (const store of listAvailableStores()) {
    const { device, orbit, world, expected, run, reads } = await setup(store);
    await run();
    const live = new Set([...orbit.me.all(tasks)].map(row => row.key));
    for (const wanted of expected.collections.tasks) {
      if (wanted.origin === "note-checkbox") continue;
      const key = keyOf(wanted.oldId), row = orbit.me.get(tasks, key);
      assert.ok(row, store + " " + key);
      live.delete(key);
      assert.equal(row.title, wanted.title, store + " " + key);
      assert.equal(row.priority, wanted.priority, store + " " + key);
      assert.equal(row.due, wanted.due || null, store + " " + key);
      assert.equal(row.archived, wanted.archived);
      assert.equal(row.status === "canceled" ? "cancelled" : ["todo", "backlog"].includes(row.status) ? "open" : row.status, wanted.state);
      assert.equal(row.parent, wanted.parent ? keyOf(wanted.parent) : null);
      assert.deepEqual([...row.prerequisites].sort(), wanted.blockedBy.map(keyOf).sort());
      assert.deepEqual([...row.related].sort(), [...wanted.related.map(keyOf), ...(wanted.relatedDecisions ?? []).map((id: string) => "decision:" + id)].sort());
      assert.equal((await world.finish(orbit.me.text(tasks, key, "description"))).text, wanted.text);
      assert.equal(row.$.made.at ?? "", wanted.when);
      assert.equal(row.$.last.at ?? "", wanted.updatedAt);
      assert.ok(row.$.made.old && row.$.made.by?.person !== "keeper");
      assert.equal(row.askedBy, wanted.who || null);
      assert.equal(row.editing, wanted.permission === "owner" ? "asker" : wanted.permission === "participants" ? "participants" : null);
      assert.deepEqual([...row.editors].sort(), [...wanted.editors ?? []].sort());
      assert.deepEqual(row.assignees.map(one => one.person).sort(), [...wanted.assignees ?? []].sort());
    }
    assert.deepEqual([...live], [], store);
    assert.ok(!reads.includes("Orbit/store.json"));
    assert.deepEqual((await run()).added, [], store);
    await device.close();
  }
});

test("two maintainers on separate devices take the same task once, in opposite file order", { tags: ["transfer.import-task-list"] }, async () => {
  const world = new World(), hub = new Hub(world);
  const a = await setup("team-dev23", world, "first"), b = await setup("team-dev23", world, "other");
  b.host.paths = () => [...b.files.keys()].reverse();
  const first = await a.run(), second = await b.run();
  assert.deepEqual(second.added, first.added);
  assert.ok(first.added.length > 1);
  for (const device of [a.device, b.device, a.device, b.device]) {
    await world.finish(hub.meet(device, "sync"));
    await world.finish(device.orbit.still());
  }
  for (const { device, orbit, run } of [a, b]) {
    assert.deepEqual((await run()).added, []);
    assert.equal([...orbit.me.all(tasks)].length, first.keys.length);
    assert.equal([...orbit.me.all(tasks)].flatMap(row => row.$.open).length, 0);
    await device.close();
  }
});

test("a week on two devices: both sides edit and delete, then another maintainer imports in reverse order", { tags: ["task.legacy-records", "transfer.import-task-list"] }, async () => {
  const world = new World(), hub = new Hub(world);
  const a = await setup("accident-cut-file", world, "linwei"), b = await setup("accident-cut-file", world, "maya");
  for (const side of [a, b]) {
    side.request.edition = "mixed";
    side.files.clear();
  }
  const keep = keyOf(uuid(1)), here = keyOf(uuid(2)), there = keyOf(uuid(3)), shared = keyOf(uuid(4));
  const pages = (changed: boolean) => Buffer.from(pageOf([
    { data: old(1, changed ? { priority: "high", owner: "eve", editors: ["eve"] } : {}) },
    { data: old(2) }, { data: old(4, changed ? { title: "Changed there" } : {}) },
  ]));
  const log = "Orbit/data/tasks/2026-09/local--one.jsonl";
  const record = (op: string, rev: number, title?: string) => JSON.stringify({
    schema: 1, op, id: uuid(3), rev, at: `2026-09-0${rev}T00:00:00Z`, ...(title && { values: { title } }),
  }) + "\n";
  const first = record("create", 1, "Original");
  a.files.set(taskPath, pages(false));
  a.files.set(log, Buffer.from(first));
  assert.equal((await a.run()).added.length, 4);
  const me = a.orbit.me;
  await world.finish(me.call(updateTask, { tasks: [keep], set: { title: "My title", due: "2027-01-05" } }));
  await world.finish(me.call(setPermission, { tasks: [keep], editing: "asker" }));
  await world.finish(me.call(updateTask, { tasks: [shared], set: { title: "Changed here" } }));
  a.files.set(taskPath, pages(true));
  await a.run();
  assert.ok(a.reports.at(-1)!.remarks.some(one => one.id === keep && one.is === "review"));
  await world.finish(me.call(deleteTask, { tasks: [here] }, { expect: me.get(tasks, here)!.$.revision }));
  a.files.set(log, Buffer.from(first + record("update", 2, "Last words") + record("delete", 3)));
  for (const [path, bytes] of [...a.files].reverse()) b.files.set(path, bytes);
  await world.run(world.now + 7 * 24 * 60 * 60 * 1000);
  const meet = async () => {
    for (const { device } of [a, b, a, b]) {
      await world.finish(hub.meet(device, "sync"));
      await world.finish(device.orbit.still());
    }
  };
  await meet();
  assert.deepEqual((await b.run()).added, [there]);
  await meet();
  for (const side of [a, b]) {
    assert.deepEqual((await side.run()).added, []);
    const live = side.orbit.me, task = live.get(tasks, keep)!;
    assert.deepEqual([task.title, task.due, task.priority, task.askedBy, task.editing], ["My title", "2027-01-05", "high", "linwei", "asker"]);
    assert.equal(task.$.open.length, 0);
    assert.equal(live.get(tasks, shared)!.title, "Changed here");
    assert.equal(side.orbit.store.table(tasks).rivals(shared).find(one => one.field === "title")?.value, "Changed there");
    assert.equal(live.fate(tasks, here), "deleted");
    assert.equal(live.fate(tasks, there), "deleted");
    assert.equal(side.orbit.store.lookUp.deleted(tasks, there)?.title, "Last words");
    await side.device.close();
  }
});

test("a person can edit an imported task with no known maker", { tags: ["task.legacy-records"] }, async () => {
  const { files, run, orbit, world, device } = await setup("accident-cut-file");
  files.clear();
  files.set("Docs/whole.md", Buffer.from("---\norbit_kind: document-task\n---\nBody\n"));
  const key = (await run()).added[0] as TaskKey;
  assert.equal(orbit.me.get(tasks, key)!.$.made.by, undefined);
  await world.finish(orbit.me.call(updateTask, { tasks: [key], set: { due: "2027-01-05" } }));
  assert.equal(orbit.me.get(tasks, key)!.due, "2027-01-05");
  await device.close();
});

test("one damaged block leaves its sibling, the original words and the affected line", { tags: ["transfer.quarantine-unreadable-note"] }, async () => {
  const { run, expected, files, device, reports } = await setup("accident-mangled-task-page");
  const result = await run(), report = reports[0]!;
  assert.equal(result.added.length, 1);
  const broken = report.remarks.find(one => one.is === "damaged" && one.path === expected.expectedWarnings[0]!.path);
  assert.ok(broken?.words && broken.line !== undefined);
  assert.ok(files.get(broken.path!)!.toString().includes(broken.words));
  assert.equal(report.counts.find(row => row.kind === tasks.id)?.unread, 1);
  await device.close();
});

test("Team policy recorded only in tasks-db joins a whole-note task without borrowing the importer's name", { tags: ["transfer.legacy-task-fields"] }, async () => {
  const { run, files, device, orbit } = await setup("team-dev23");
  const path = "Docs/季度方案.md", key = keyOf("75000000-0000-4000-8000-000000000001");
  const text = files.get(path)!.toString().replace("Owner: linwei", "Owner: linwei\norbit_kind: document-task");
  files.set(path, Buffer.from(text));
  await run();
  const row = orbit.me.get(tasks, key)!;
  assert.deepEqual(row.assignees.map(one => one.person), ["linwei"]);
  assert.deepEqual([...row.editors].sort(), ["linwei", "mayabrooks"]);
  assert.equal(row.priority, "high");
  assert.equal(row.askedBy, "linwei");
  assert.equal(row.$.made.by, undefined);
  await device.close();
});

test("a journal-only task follows parent events, not arrival order or the wall clock", { tags: ["transfer.import-task-list"] }, async () => {
  const { run, files, orbit, device, reports } = await setup("accident-cut-file");
  const id = "30000000-0000-4000-8000-000000000099", key = keyOf(id);
  const add = (n: number, parents: readonly string[], patch: object) => {
    const event = "30000000-0000-4000-8000-" + String(n).padStart(12, "0");
    const path = "Collaboration/log/events/2026-09/" + event + ".json";
    files.set(path, Buffer.from(JSON.stringify({ schema: 1, id: event, entity: "task", entityId: id, actor: "linwei",
      at: "2026-09-0" + n + "T00:00:00Z", parents, patch })));
    return event;
  };
  const root = "30000000-0000-4000-8000-000000000002";
  add(1, [root], { title: "Changed" });
  await run();
  assert.ok(!orbit.me.get(tasks, key));
  assert.ok(reports[0]!.remarks.some(r => r.id === id && r.words?.includes("Changed")));
  add(2, [], { title: "Original", owner: "linwei", assignee: "chenmo" });
  await run();
  const row = orbit.me.get(tasks, key)!;
  assert.equal(row.title, "Changed");
  assert.equal(row.$.made.by?.person, "linwei");
  assert.equal(row.$.made.at, "2026-09-02T00:00:00.000Z");
  assert.equal(row.assignees[0]?.person, "chenmo");
  await device.close();
});

test("the scan passes 5,000 notes, keeps cloud-copy words once and never writes checkboxes as standalone tasks", { tags: ["transfer.import-task-list"] }, async () => {
  const { run, files, host, device, reports } = await setup("accident-cloud-conflict-copies");
  const path = "Docs/late.md";
  for (let i = 0; i < 5_001; i++) files.set("Docs/empty-" + i + ".md", Buffer.from("# Plain"));
  files.set(path, Buffer.from("---\norbit_kind: document-task\n---\nLate."));
  let turns = 0;
  host.pause = async () => { turns++; };
  const result = await run();
  assert.equal(result.added.length, 1);
  assert.ok(turns >= 5_000 / 64);
  assert.equal(reports[0]!.remarks.filter(one => one.words?.includes("冲突副本独有补充")).length, 1);
  await device.close();
});

test("a lone Personal deletion waits for its predecessor or uses the one already imported", { tags: ["task.legacy-records"] }, async () => {
  const { files, run, device, orbit, reports } = await setup("personal-0.0.12");
  files.clear();
  const key = keyOf(uuid(1)), path = "Orbit/data/tasks/2026-09/local--one.jsonl";
  const create = { schema: 1, id: uuid(1), op: "create", at: "2026-09-01T00:00:00Z", rev: 1, values: { title: "First words" } };
  const remove = { schema: 1, id: uuid(1), op: "delete", at: "2026-09-03T00:00:00Z", rev: 2 };
  files.set(path, Buffer.from(JSON.stringify(create)));
  await run();
  assert.equal(orbit.me.get(tasks, key)?.title, "First words");
  files.set(path, Buffer.from([remove, { ...remove, id: uuid(2) }].map(row => JSON.stringify(row)).join("\n")));
  await run();
  assert.equal(orbit.me.fate(tasks, key), "deleted");
  assert.ok(reports.at(-1)!.remarks.some(row => row.is === "no-predecessor" && row.id === keyOf(uuid(2))));
  assert.deepEqual((await run()).added, []);
  await device.close();
});

test("a Personal edit after an imported deletion is shown with its new words but never restores the task", { tags: ["task.legacy-records"] }, async () => {
  const { run, files, reports, device, orbit } = await setup("personal-0.0.12");
  await run();
  const [path, bytes] = [...files].find(([path]) => path.startsWith("Orbit/data/tasks/") && path.endsWith("000002.jsonl"))!;
  const events = bytes.toString().trim().split("\n").map(text => JSON.parse(text));
  const deletion = events.find(row => row.op === "delete"), key = keyOf(deletion.id);
  assert.equal(orbit.me.fate(tasks, key), "deleted");
  const at = "2026-09-15T09:00:00.000Z", edit = { ...events.find(row => row.id === deletion.id && row.op === "update"), at, rev: deletion.rev + 1,
    changed: ["title"], values: { title: "An intentional change", updatedAt: at } };
  files.set(path, Buffer.from(bytes.toString().trimEnd() + "\n" + JSON.stringify(edit) + "\n"));
  assert.deepEqual((await run()).added, []);
  const offered = reports.at(-1)!.remarks.find(row => row.id === key && row.is === "deleted-here");
  assert.match(offered!.words!, /An intentional change/);
  assert.equal(orbit.me.fate(tasks, key), "deleted");
  await device.close();
});

test("a task from a private page waits even if its log file is shared", { tags: ["task.legacy-records"] }, async () => {
  const { run, host, reports, expected, device, orbit } = await setup("personal-0.0.12");
  const task = expected.collections.tasks.find(one => one.origin === "task-db" && one.relatedPages.length)!;
  const page = task.relatedPages[0];
  host.private = path => path === page;
  const result = await run();
  assert.equal(result.status, "partial");
  assert.ok(!result.keys.includes(keyOf(task.oldId)));
  assert.ok(reports[0]!.counts.some(c => c.kind === tasks.id && c.waiting > 0));
  assert.ok(!orbit.me.get(tasks, keyOf(task.oldId)));
  host.private = () => false;
  assert.ok((await run()).added.includes(keyOf(task.oldId)));
  await device.close();
});

test("the real task reader pauses inside a large page, reconciliation and writing", { tags: ["task.legacy-records"] }, async () => {
  const { files, run, host, device } = await setup("accident-cut-file");
  files.clear();
  const size = 480;
  const sample = pageOf([{ data: old(1, { rank: 1 }) }]);
  const begin = sample.lastIndexOf("\n", sample.indexOf(uuid(1))) + 1;
  const end = sample.indexOf("\n", sample.indexOf("<!-- orbit-task:end")) + 1;
  const block = sample.slice(begin, end);
  const many = Array.from({ length: size }, (_, n) => block.replaceAll(uuid(1), uuid(n + 1)));
  files.set(taskPath, Buffer.from(sample.slice(0, begin) + many.join("\n") + sample.slice(end)));
  let before = 0, writing = 0, done = 0;
  host.progress = row => { done = row.seen; };
  host.pause = async () => { if (!done) before++; else if (done < size) writing++; };
  assert.equal((await run()).added.length, size);
  assert.ok(before >= 3, "pauses before the first write: " + before);
  assert.ok(writing > 0);
  await device.close();
});

test("a mixed vault reads a shared note once by its marks, Team if unclear", { tags: ["transfer.import-task-list"] }, async () => {
  const { files, reads, request, run, device, orbit } = await setup("team-dev23");
  files.clear();
  request.edition = "mixed";
  const note = (properties: string) => Buffer.from("---\norbit_kind: document-task\n" + properties + "---\nBody");
  files.set("Docs/Both.md", note(`orbit_document_id: ${uuid(1)}\norbit_id: ${uuid(2)}\nOwner: maya\n`));
  files.set("Docs/Personal.md", note(`orbit_id: ${uuid(3)}\n`));
  files.set("Docs/Plain.md", note(""));
  assert.equal((await run()).added.length, 3);
  assert.equal(reads.length, files.size);
  assert.equal(orbit.me.get(tasks, keyOf(uuid(1)))?.askedBy, "maya");
  assert.equal(orbit.me.get(tasks, keyOf(uuid(2))), undefined);
  assert.equal(orbit.me.get(tasks, keyOf(uuid(3)))?.status, "todo");
  assert.equal([...orbit.me.all(tasks)].find(task => task.title === "Plain")?.status, "backlog");
  await device.close();
});

test("new line numbers and late file and person lookups do not rewrite an old task", { tags: ["task.legacy-records"] }, async () => {
  const { files, host, run, orbit, device } = await setup("accident-cut-file");
  files.clear();
  const key = keyOf(uuid(1)), data = old(1, { links: ["Docs/source.md"], project: "Guide" });
  const emit = (first: boolean, priority = "none") => files.set(taskPath, Buffer.from(pageOf([
    ...first ? [{ data: old(2) }] : [], { data: { ...data, priority } },
  ])));
  host.person = () => null;
  emit(false);
  await run();
  const original = orbit.me.get(tasks, key)!;
  files.set("Docs/source.md", Buffer.from("Source"));
  host.person = login => login;
  emit(true);
  assert.deepEqual((await run()).added, [keyOf(uuid(2))]);
  assert.equal(orbit.me.get(tasks, key)!.$.revision, original.$.revision);
  emit(true, "high");
  assert.deepEqual((await run()).added, [key]);
  const after = orbit.me.get(tasks, key)!;
  assert.equal(after.priority, "high");
  assert.equal(after.rank, original.rank);
  assert.equal(after.askedBy, null);
  assert.deepEqual(after.assignees, []);
  assert.deepEqual(after.files, []);
  await device.close();
});

test("an old page can offer another asker or editor but cannot extend their rights", { tags: ["task.legacy-records"] }, async () => {
  const { files, run, orbit, device, reports } = await setup("accident-cut-file");
  files.clear();
  const key = keyOf(uuid(1));
  const emit = (more: Record<string, unknown>) => files.set(taskPath, Buffer.from(pageOf([{ data: old(1, more) }])));
  emit({ permission: "participants", editors: ["maya"] });
  await run();
  emit({ owner: "mallory", editors: ["maya", "mallory"], assignees: ["linwei", "mallory"], status: "done" });
  await run();
  const after = orbit.me.get(tasks, key)!;
  assert.equal(after.status, "done");
  assert.equal(after.askedBy, "linwei");
  assert.equal(after.editing, "participants");
  assert.deepEqual(after.editors, ["maya"]);
  assert.deepEqual(after.assignees.map(one => one.person), ["linwei"]);
  assert.match(reports.at(-1)!.remarks.find(row => row.is === "review" && row.id === key)!.words!, /mallory/);
  assert.deepEqual((await run()).added, []);
  emit({ permission: "owner", editors: [] });
  await run();
  assert.equal(orbit.me.get(tasks, key)!.editing, "asker");
  assert.deepEqual(orbit.me.get(tasks, key)!.editors, []);
  await device.close();
});

test("concurrent first imports use the narrower old policy and only people named in both", { tags: ["task.legacy-records"] }, async () => {
  const world = new World(), hub = new Hub(world), key = keyOf(uuid(1));
  const a = await setup("accident-cut-file", world, "first"), b = await setup("accident-cut-file", world, "second");
  for (const side of [a, b]) {
    side.files.clear();
    const policy = side === a ? { permission: "owner", editors: [] } : { permission: "team", editors: ["maya"], assignees: ["linwei", "maya"] };
    side.files.set(taskPath, Buffer.from(pageOf([{ data: old(1, policy) }])));
    await side.run();
  }
  for (const { device } of [b, a, b, a]) {
    await world.finish(hub.meet(device, "sync"));
    await world.finish(device.orbit.still());
  }
  for (const { orbit, device } of [a, b]) {
    const task = orbit.me.get(tasks, key)!;
    assert.equal(task.editing, "asker");
    assert.deepEqual(task.editors, []);
    assert.deepEqual(task.assignees.map(one => one.person), ["linwei"]);
    assert.ok(task.$.open.some(one => one.is === "other-value" && one.field === "editing"));
    await device.close();
  }
});

test("a late second maker cannot take the first maker's ID, and a roster label stays one person", { tags: ["task.legacy-records", "transfer.keep-both-tasks"] }, async () => {
  const { run, files, device, orbit, host } = await setup("accident-cut-file");
  const key = keyOf(uuid(1)), sourceId = uuid(60);
  Object.assign(host, { roster: [{ login: "linwei", label: "Lin Wei" }] });
  files.set("团队/Maya (@maya)/任务与待办.md", Buffer.from(pageOf([{ data: old(1, { title: "First", sourceId, createdBy: "maya", owner: "maya", createdAt: "2026-09-02T00:00:00.000Z" }) }])));
  files.set("Docs/whole.md", Buffer.from("---\norbit_kind: document-task\norbit_assignees: Lin Wei\n---\nBody\n"));
  await run();
  assert.equal(orbit.me.get(tasks, key)?.$.made.by?.person, "maya");
  assert.deepEqual([...orbit.me.all(tasks)].find(t => t.title === "whole")?.assignees.map(a => a.person), ["linwei"]);
  files.set(taskPath, Buffer.from(pageOf([{ data: old(1, { title: "Second", sourceId, createdAt: "2026-09-01T00:00:00.000Z" }) }])));
  const result = await run();
  assert.equal(result.added.length, 1);
  assert.equal(orbit.me.get(tasks, key)?.title, "First");
  assert.equal(orbit.me.get(tasks, result.added[0] as TaskKey)?.title, "Second");
  assert.deepEqual((await run()).added, []);
  await device.close();
});

test("damage to a closing mark does not count a recovered record twice", { tags: ["transfer.quarantine-unreadable-note"] }, async () => {
  const { run, files, reports, device } = await setup("accident-cut-file");
  const damaged = pageOf([{ data: old(4) }]).replace(/<!-- orbit-task:end [^\n]+/, "");
  files.set(taskPath, Buffer.from(damaged));
  await run();
  const report = reports[0]!, count = report.counts.find(row => row.kind === tasks.id)!;
  assert.ok(report.remarks.some(row => row.path === taskPath && row.is === "damaged"));
  assert.deepEqual([count.seen, count.here, count.unread], [1, 1, 0]);
  await device.close();
});
