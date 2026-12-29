import assert from "node:assert/strict";
import { test } from "node:test";
import { old, pageOf, path as taskPath, uuid } from "../../task/old/old-build.ts";
import { deleteTask, oldTaskWriter, setPermission, tasks, updateTask, type TaskKey } from "../../../../src/contracts/task.ts";
import { World } from "../../../kit/world/world.ts";
import { Hub } from "../../../kit/world/carriers.ts";
import { listAvailableStores } from "./source.ts";
import { setup } from "./work.ts";
import { trackMoves } from "../../../../src/modules/transfer/records/moves.ts";

const keyOf = (id: string): TaskKey => `task:${id}`;

test("an old task still links to the note after two moves that both predate its last edit", { tags: ["document.move-tracking", "task.legacy-records"] }, async t => {
  const { host, device, orbit, run, reports } = await setup("team-dev23-aged");
  t.after(() => device.close());
  Object.assign(host, trackMoves({ ...host }));
  await run();
  const id = "a1000000-0000-4000-8000-000000000003";
  const row = orbit.me.get(tasks, keyOf(id));
  assert.deepEqual(row?.files, ["file:Docs/最终命名页.md"]);
  assert.equal(reports.at(-1)?.remarks.some(one => one.id === id && one.is === "link" && one.words === "Drafts/旧草案.md"), false);
});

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
    assert.deepEqual([...orbit.me.all(tasks)].map(row => row.key).sort(), first.keys.filter(key => key.startsWith("task:")).sort());
    assert.equal([...orbit.me.all(tasks)].flatMap(row => row.$.open).length, 0);
    await device.close();
  }
});

test("a week on three devices: both sides edit and delete, another maintainer imports in reverse order and Monday wakes last", { tags: ["task.legacy-records", "transfer.import-task-list"] }, async () => {
  const world = new World(), hub = new Hub(world);
  const a = await setup("accident-cut-file", world, "linwei"), b = await setup("accident-cut-file", world, "maya");
  const monday = await setup("accident-cut-file", world, "monday");
  for (const side of [a, b, monday]) {
    side.request.edition = "mixed";
    side.files.clear();
  }
  const keep = keyOf(uuid(1)), here = keyOf(uuid(2)), there = keyOf(uuid(3)), shared = keyOf(uuid(4));
  const pages = (changed: boolean) => Buffer.from(pageOf([
    { data: old(1, changed ? { priority: "high", owner: "eve", editors: ["eve"], updatedAt: "2026-09-11T11:00:00Z" } : {}) },
    { data: old(2) }, { data: old(4, changed ? { title: "Changed there", updatedAt: "2026-09-11T11:00:00Z" } : {}) },
  ]));
  const log = "Orbit/data/tasks/2026-09/local--one.jsonl";
  const record = (op: string, rev: number, title?: string) => JSON.stringify({
    schema: 1, op, id: uuid(3), rev, at: `2026-09-0${rev}T00:00:00Z`, ...(title && { values: { title } }),
  }) + "\n";
  const first = record("create", 1, "Original");
  a.files.set(taskPath, pages(false));
  a.files.set(log, Buffer.from(first));
  for (const [path, bytes] of a.files) monday.files.set(path, bytes);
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
  await world.finish(hub.meet(monday.device, "sync"));
  await world.finish(monday.orbit.still());
  const stale = await monday.run();
  assert.deepEqual(stale.added, []);
  assert.ok(!stale.warnings.includes("deleted-here"));
  await world.finish(hub.meet(monday.device, "sync"));
  await meet();
  for (const side of [a, b, monday]) {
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

test("one later import replaces both concurrent versions without questioning a local date", { tags: ["task.legacy-records"] }, async () => {
  const world = new World(), hub = new Hub(world), key = keyOf(uuid(1));
  const a = await setup("accident-cut-file", world, "linwei"), b = await setup("accident-cut-file", world, "maya");
  const page = (title: string, status: string) => Buffer.from(pageOf([{ data: old(1, { title, status }) }]));
  for (const side of [a, b]) side.files.clear();
  a.files.set(taskPath, page("First", "todo"));
  b.files.set(taskPath, page("Second", "in-progress"));
  await a.run();
  await world.finish(a.orbit.me.call(updateTask, { tasks: [key], set: { due: "2027-02-01" } }));
  await b.run();
  const meet = async () => {
    for (const side of [a, b, a, b]) {
      await world.finish(hub.meet(side.device, "sync"));
      await world.finish(side.device.orbit.still());
    }
  };
  await meet();
  assert.ok(a.orbit.me.get(tasks, key)!.$.open.some(one => one.is === "other-value" && one.field === "title"));
  a.files.set(taskPath, page("Third", "done"));
  await a.run();
  await meet();
  for (const side of [a, b]) {
    const row = side.orbit.me.get(tasks, key)!;
    assert.deepEqual([row.title, row.status, row.due], ["Third", "done", "2027-02-01"]);
    assert.deepEqual(row.$.open.map(one => one.is === "other-value" ? one.field : one.is), []);
    await side.device.close();
  }
});

test("a remote undated return to older words waits for review, the same device can change them back", { tags: ["task.legacy-records"] }, async () => {
  const world = new World(), hub = new Hub(world), a = await setup("accident-cut-file", world, "linwei"), b = await setup("accident-cut-file", world, "maya");
  const set = (side: typeof a, status: string) => side.files.set("Notes/Plan.md", Buffer.from("---\norbit_kind: document-task\norbit_status: " + status + "\n---"));
  for (const side of [a, b]) { side.files.clear(); set(side, "todo"); }
  const key = (await a.run()).added[0] as TaskKey;
  set(a, "done");
  await a.run();
  for (const side of [a, b]) {
    await world.finish(hub.meet(side.device, "sync"));
    await world.finish(side.device.orbit.still());
  }
  const answer = await b.run();
  assert.deepEqual(answer.added, []);
  assert.equal(b.orbit.me.get(tasks, key)!.status, "done");
  assert.match(b.reports.at(-1)!.remarks.find(one => one.id === key && one.is === "earlier")!.words!, /todo/);
  set(a, "todo");
  await a.run();
  assert.equal(a.orbit.me.get(tasks, key)!.status, "todo");
  await a.device.close();
  await b.device.close();
});

test("an older Personal revision cannot delete or replace a task even on a later clock", { tags: ["task.legacy-records"] }, async () => {
  const { device, files, run, orbit } = await setup("personal-0.0.12");
  files.clear();
  const key = keyOf(uuid(1)), path = "Orbit/data/tasks/2026-09/local--one.jsonl";
  const send = (rev: number, title?: string) => files.set(path, Buffer.from(JSON.stringify({
    schema: 1, id: uuid(1), rev, at: rev === 3 ? "2026-09-01T00:00:00Z" : "2026-09-02T00:00:00Z",
    op: title ? "create" : "delete", ...(title && { values: { title } }),
  })));
  send(3, "Latest");
  await run();
  for (const title of ["Earlier", undefined]) {
    send(2, title);
    assert.deepEqual((await run()).added, []);
    assert.equal(orbit.me.get(tasks, key)?.title, "Latest");
  }
  await device.close();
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

test("the earlier monthly JSON page of tasks-db keeps the same writers and permissions as the log", { tags: ["transfer.legacy-task-fields"] }, async t => {
  const { run, files, device, orbit } = await setup("team-dev23");
  t.after(() => device.close());
  const note = "Docs/季度方案.md", key = keyOf("75000000-0000-4000-8000-000000000001");
  files.set(note, Buffer.from(files.get(note)!.toString().replace("Owner: linwei", "Owner: linwei\norbit_kind: document-task")));
  const log = [...files.keys()].find(p => p.includes("/tasks-db/") && p.endsWith(".jsonl"))!;
  const rows = files.get(log)!.toString().split("\n").filter(line => line.trim()).map(line => JSON.parse(line));
  files.set(log.slice(0, -1), Buffer.from(JSON.stringify(rows, null, 2)));
  files.delete(log);
  await run();
  const row = orbit.me.get(tasks, key);
  assert.ok(row);
  assert.deepEqual([...row.editors].sort(), ["linwei", "mayabrooks"]);
  assert.equal(row.priority, "high");
  assert.equal(row.$.made.by, undefined);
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

test("the Agent/collaboration layout keeps every Team task and accepts a later old journal file", { tags: ["task.legacy-records"] }, async () => {
  const { files, run, orbit, device, expected } = await setup("team-dev23");
  let moved = 0;
  for (const [path, bytes] of [...files]) if (path.startsWith("Collaboration/")) {
    files.delete(path);
    files.set("Agent/collaboration/" + path.slice("Collaboration/".length), bytes);
    moved++;
  }
  assert.ok(moved > 0);
  await run();
  for (const row of expected.collections.tasks) if (row.origin !== "note-checkbox") assert.equal(orbit.me.get(tasks, keyOf(row.oldId))?.title, row.title);
  const id = uuid(911), event = uuid(912);
  files.set("Agent/collaboration/log/events/2026-09/" + event + ".json", Buffer.from(JSON.stringify({
    schema: 1, id: event, entity: "task", entityId: id, actor: "maya", at: "2026-09-12T00:00:00Z", parents: [], patch: { title: "Added later", owner: "maya" },
  })));
  assert.deepEqual((await run()).added, [keyOf(id)]);
  assert.equal(orbit.me.get(tasks, keyOf(id))?.title, "Added later");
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

test("a task from a private page goes only into the private log even if its old log was shared", { tags: ["task.legacy-records"] }, async () => {
  const { run, host, reports, expected, device, orbit } = await setup("personal-0.0.12");
  const task = expected.collections.tasks.find(one => one.origin === "task-db" && one.relatedPages.length)!;
  const page = task.relatedPages[0];
  host.private = path => path === page;
  const result = await run();
  const key = keyOf(task.oldId);
  assert.ok(!result.keys.includes(key));
  assert.ok(reports[0]!.private?.added.includes(key));
  assert.ok(orbit.me.get(tasks, key)?.$.private);
  assert.ok(device.disk.names("private/log").length);
  assert.ok(![...orbit.me.all(tasks, "shared")].some(row => row.key === key));
  assert.deepEqual((await run()).added, []);
  assert.deepEqual(reports.at(-1)!.private?.added, []);
  await device.close();
});

test("a private Team page is in the person's log and report only, including its unread words", { tags: ["transfer.import-records", "task.legacy-records"] }, async () => {
  const { files, host, run, reports, device, orbit, notices } = await setup("team-dev23");
  files.clear();
  const visible = keyOf(uuid(1)), secret = keyOf(uuid(2));
  files.set("Docs/Plan.md", Buffer.from(`---\norbit_kind: document-task\norbit_document_id: ${uuid(1)}\n---\n`));
  host.private = path => path.startsWith("Secret/");
  const expected = await run();
  files.set("Secret/NeverShare.md", Buffer.from(`---\norbit_kind: document-task\norbit_document_id: ${uuid(2)}\norbit_cycle: weekly\norbit_mystery: NeverShare\n---\n`));
  assert.deepEqual(await run(), { ...expected, added: [] });
  assert.equal(orbit.me.get(tasks, secret)?.$.private, true);
  assert.deepEqual([...orbit.me.all(tasks, "shared")].map(row => row.key), [visible]);
  const { private: own, ...shared } = reports.at(-1)!;
  assert.deepEqual(own?.added, [secret]);
  assert.ok(own?.remarks.some(row => row.words?.includes("NeverShare")));
  assert.deepEqual(shared.counts.find(c => c.kind === tasks.id)?.seen, 1);
  assert.ok(!JSON.stringify(shared).includes("NeverShare"));
  assert.ok(!device.disk.names("log").some(path => device.disk.peek(path)?.includes("NeverShare")));
  assert.equal(notices.length, 1);
  await device.close();
});

test("a private copy cannot choose the words or maker of the shared copy with the same ID", { tags: ["task.legacy-records"] }, async () => {
  const { files, host, run, reports, orbit, device } = await setup("team-dev23");
  files.clear();
  host.private = path => path.startsWith("Secret/");
  files.set(taskPath, Buffer.from(pageOf([{ data: old(1, { title: "Public" }) }])));
  files.set("Secret/" + taskPath, Buffer.from(pageOf([{ data: old(1, { title: "Secret words", owner: "maya", createdBy: "maya",
    createdAt: "2026-06-10T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" }) }])));
  const result = await run();
  assert.deepEqual(result.keys, [keyOf(uuid(1))]);
  assert.equal(orbit.me.get(tasks, keyOf(uuid(1)))?.title, "Public");
  const other = reports.at(-1)!.private?.keys[0] as TaskKey;
  assert.ok(other && other !== keyOf(uuid(1)));
  assert.equal(orbit.me.get(tasks, other)?.title, "Secret words");
  assert.deepEqual((await run()).added, []);
  assert.ok(!device.disk.names("log").some(path => device.disk.peek(path)?.includes("Secret words")));
  await device.close();
});

test("a private collision or a refused shared reference holds back only that record", { tags: ["task.legacy-records"] }, async () => {
  const { files, run, device, orbit, world, reports } = await setup("team-dev23", undefined, "linwei");
  files.clear();
  await world.finish(orbit.part("task").start());
  const key = keyOf(uuid(8)), change = orbit.store.table(tasks).change(key, { title: "Mine", rank: "a", status: "todo", priority: "none", archived: false }, true);
  await world.finish(orbit.store.commit({ by: { person: "linwei" }, via: "window", op: "task.create", do: [change] }, undefined, undefined, true));
  files.set(taskPath, Buffer.from(pageOf([
    { data: old(8, { title: "Shared", owner: "maya", createdBy: "maya" }) },
    { data: old(9, { title: "See Orbit/private/files/secret.md" }) },
    { data: old(10) },
  ])));
  const result = await run();
  assert.deepEqual(result.keys, [keyOf(uuid(10))]);
  assert.equal(orbit.me.get(tasks, key)?.title, "Mine");
  assert.ok(!JSON.stringify(result).includes(key));
  assert.ok(reports[0]!.private?.remarks.some(row => row.id === key && row.is === "private-collision"));
  assert.ok(reports[0]!.remarks.some(row => row.id === keyOf(uuid(9)) && row.is === "private"));
  assert.deepEqual([...orbit.me.all(tasks, "shared")].map(row => row.key), [keyOf(uuid(10))]);
  await device.close();
});

test("an old task sharing a local key gets its own stable key, never injects list members", { tags: ["transfer.keep-both-tasks"] }, async () => {
  const { files, run, device, orbit, world } = await setup("accident-cut-file", undefined, "linwei");
  files.clear();
  await world.finish(orbit.part("task").start());
  const key = keyOf(uuid(1));
  const change = orbit.store.table(tasks).change(key, { title: "Here", rank: "a", status: "todo", priority: "none", archived: false }, true);
  await world.finish(orbit.store.commit({ by: { person: "linwei" }, via: "window", op: "task.create", do: [change] }));
  files.set(taskPath, Buffer.from(pageOf([{ data: old(1, { title: "There", labels: ["red"], blockedBy: [uuid(55)] }) }])));
  const result = await run(), imported = result.added[0] as TaskKey;
  assert.notEqual(imported, key);
  assert.equal(orbit.me.get(tasks, imported)?.title, "There");
  const local = orbit.me.get(tasks, key)!;
  assert.deepEqual([local.title, local.tags, local.prerequisites, local.$.open], ["Here", [], [], []]);
  assert.deepEqual((await run()).added, []);
  assert.deepEqual((await run()).keys, [imported]);
  files.set(taskPath, Buffer.from(pageOf([{ data: old(1, { title: "There" }) }, { data: old(2, { parentId: uuid(1) }) }])));
  await run();
  assert.equal(orbit.me.get(tasks, keyOf(uuid(2)))?.parent, imported);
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

test("Team marks decide mixed pages regardless of case and Personal links can promote an ordinary checkbox", { tags: ["transfer.import-task-list"] }, async () => {
  const { request, run, device, orbit, files, reads } = await setup("team-dev23");
  files.clear();
  request.edition = "mixed";
  const note = (n: number, props: string, body = "") => Buffer.from(`---\norbit_kind: document-task\norbit_id: ${uuid(n)}\n${props}---\n${body}`);
  files.set("Docs/LowerOwner.md", note(1, "owner: linwei\n"));
  files.set("Docs/Signs.md", note(2, "PaRTicipants: [maya]\n", "@linwei\n\nText"));
  files.set("Docs/FirstLine.md", note(3, "", "@linwei\n\nText"));
  files.set("Docs/Blocks.md", note(4, "", pageOf([{ data: old(5) }])));
  files.set("Docs/Check.md", Buffer.from(`# Plan\n- [ ] Step <!-- orbit-id:${uuid(6)} -->\n`));
  files.set("Orbit/data/tasks/2026-09/local--one.jsonl", Buffer.from(JSON.stringify({
    schema: 1, op: "create", id: uuid(7), rev: 1, at: "2026-09-01T00:00:00Z", values: { title: "Personal parent", parentId: uuid(6) },
  })));
  await run();
  const all = [...orbit.me.all(tasks)];
  assert.equal(all.find(row => row.title === "LowerOwner")?.askedBy, "linwei");
  for (const title of ["Signs", "FirstLine"]) assert.equal(all.find(row => row.title === title)?.assignees[0]?.person, "linwei");
  assert.equal(orbit.me.get(tasks, keyOf(uuid(5)))?.$.made.old?.edition, "team");
  assert.equal(orbit.me.get(tasks, keyOf(uuid(7)))?.parent, keyOf(uuid(6)));
  assert.equal(orbit.me.get(tasks, keyOf(uuid(6)))?.title, "Step");
  assert.equal(reads.filter(path => path.endsWith(".md")).length, 5);
  assert.deepEqual((await run()).added, []);
  await device.close();
});

test("late file and person lookups fill open fields once, line order and later remaps are not old edits", { tags: ["task.legacy-records"] }, async () => {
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
  assert.deepEqual((await run()).added.sort(), [key, keyOf(uuid(2))]);
  host.person = login => "another-" + login;
  host.file = () => "file:other";
  emit(true, "high");
  assert.deepEqual((await run()).added, [key]);
  const after = orbit.me.get(tasks, key)!;
  assert.equal(after.priority, "high");
  assert.equal(after.rank, original.rank);
  assert.equal(after.askedBy, "linwei");
  assert.deepEqual(after.assignees.map(one => one.person), ["linwei"]);
  assert.deepEqual(after.files, ["file:Docs/source.md"]);
  await device.close();
});

test("a local file choice and a structurally matching assignee survive a newly resolved old login", { tags: ["task.legacy-records"] }, async () => {
  const { files, host, run, orbit, world, device } = await setup("accident-cut-file");
  files.clear();
  const key = keyOf(uuid(1));
  const set = (people: string[]) => files.set(taskPath, Buffer.from(pageOf([{ data: old(1, { links: ["Docs/old.md"], assignees: people }) }])));
  set([]);
  await run();
  const change = orbit.store.table(tasks).change(key, { "files/file:chosen": true, "assignees/linwei": { to: "person", person: "linwei" } });
  await world.finish(orbit.store.commit({ by: { person: "keeper" }, via: "window", op: "task.update", do: [change] }));
  host.file = () => "file:found";
  set(["linwei"]);
  const result = await run();
  assert.ok(!result.warnings.includes("review"));
  const after = orbit.me.get(tasks, key)!;
  assert.deepEqual(after.files, ["file:chosen"]);
  assert.deepEqual(after.assignees.map(one => one.person), ["linwei"]);
  await device.close();
});

test("an imported acceptance and another acceptor never take effect on the next import", { tags: ["task.legacy-records"] }, async () => {
  const { files, run, orbit, world, device } = await setup("accident-cut-file");
  files.clear();
  const key = keyOf(uuid(9));
  files.set(taskPath, Buffer.from(pageOf([{ data: old(9) }])));
  await run();
  const { key: _key, $: _about, ...before } = orbit.me.get(tasks, key)!;
  const answer = await world.finish(orbit.me.call(oldTaskWriter.team, {
    key, record: { from: "orbit-collab", place: taskPath, values: { ...before, description: "", status: "done", accepted: true, acceptor: "eve" } },
  }, { press: orbit.press() }));
  assert.equal(answer.out, "taken-review");
  const row = orbit.me.get(tasks, key)!;
  assert.deepEqual([row.status, row.acceptor, row.accepted], ["done", null, null]);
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
