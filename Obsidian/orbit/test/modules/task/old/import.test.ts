import assert from "node:assert/strict";
import { test } from "node:test";
import { old, oldDbVault, oldTaskDb, pageOf, uuid } from "./old-build.ts";
import { places } from "../../../../src/contracts/access.ts";
import { tasks, type TaskKey } from "../../../../src/contracts/task.ts";
import { setup } from "../../transfer/records/work.ts";

test("a real takeover takes Board tasks-db copies only when no page or log describes the task and names only truly damaged lines", async () => {
  const db = oldTaskDb(), state = await setup("team-dev23");
  try {
    state.files.clear();
    const page1 = "团队/林微 (@linwei)/任务与待办.md", page2 = "团队/陈默 (@chenmo)/任务与待办.md", page3 = "团队/林微 (@linwei)/已完成任务 2026 Q4.md";
    const original1 = pageOf([{ data: old(101, { title: "Page 101 title", status: "todo" }) }]);
    const original2 = pageOf([{ data: old(102, { title: "Copy 102 title", status: "in-progress" }) }, { data: old(105, { title: "Copy 105 title" }) }], "---\nOwner: chenmo\norbit_kind: personal-tasks\n---\n\n# Tasks\n");
    const original3 = pageOf([{ data: old(103, { title: "Orphan 103" }) }, { data: old(104, { title: "Orphan 104" }) }]);
    const pages = new Map([[page1, original1], [page2, original2], [page3, original3]]);
    const vault = oldDbVault(pages);
    const migrated = await db.migratePersonalTasks(vault.app, {}, { dryRun: false, rewriteSources: true, actor: "linwei", device: "board" });
    const shardText = vault.disk.get(migrated.storePath)!, shardAt = JSON.parse(shardText.split("\n")[0]!).at as string;
    assert.ok(!pages.get(page2)!.includes("<!-- orbit-task:{"));
    const folder = migrated.storePath.slice(0, migrated.storePath.lastIndexOf("/") + 1);
    const linweiShard = folder + "linwei--board.jsonl", mayaShard = folder + "maya--board.jsonl";
    const baseLines = shardText.trimEnd().split("\n").map(raw => JSON.parse(raw) as { record: Record<string, unknown>; at: string });
    const byTask = new Map(baseLines.map(row => [row.record.id as string, row]));
    const row101 = byTask.get(uuid(101))!;
    row101.record.title = "Stale copy 101";
    const row102 = byTask.get(uuid(102))!;
    row102.record.status = "doing";
    delete row102.record.boardStatus;
    const row103 = byTask.get(uuid(103))!;
    row103.record.status = "cancelled";
    delete row103.record.boardStatus;
    const rec104 = JSON.stringify(byTask.get(uuid(104))!);
    const later = new Date(Date.parse(shardAt) + 120_000).toISOString();
    const copy106 = JSON.stringify({ schema: 1, op: "migrate", actor: "linwei", device: "board", at: shardAt, record: db.toDbTask({ data: old(106, { title: "Copy 106 title" }) }, "Old/106.md") });
    const docMeta = JSON.stringify({ schema: 1, kind: "doc-meta", op: "update", path: "Notes/Rules.md", at: shardAt, seq: 1, actor: "linwei", device: "board", patch: { permission: "owner" } });
    const damagedRaw = JSON.stringify({ schema: 1, op: "migrate", actor: "linwei", device: "board", at: shardAt, record: { title: "Missing id" } });
    const logLines = [
      JSON.stringify({ schema: 1, op: "delete", id: uuid(105), at: later, rev: 2 }),
      JSON.stringify({ schema: 1, op: "update", id: uuid(106), at: later, rev: 2, changed: ["title"], values: { title: "Later log title", status: "todo", updatedAt: later } }),
    ];
    const linweiLines = [docMeta, JSON.stringify(row101), JSON.stringify(row102), JSON.stringify(row103), rec104, copy106, ...logLines, damagedRaw];
    const mayaLines = [JSON.stringify({ schema: 1, op: "migrate", actor: "maya", device: "board", at: new Date(Date.parse(shardAt) - 60_000).toISOString(), record: JSON.parse(rec104).record })];
    state.files.set(linweiShard, Buffer.from(linweiLines.join("\n") + "\n"));
    state.files.set(mayaShard, Buffer.from(mayaLines.join("\n") + "\n"));
    state.files.set(page1, Buffer.from(original1));
    state.files.set(page2, Buffer.from(pages.get(page2)!));
    state.files.set("Notes/Rules.md", Buffer.from("# Rules\n"));

    const shardMap = new Map([[linweiShard, linweiLines.join("\n")], [mayaShard, mayaLines.join("\n")]]);
    const oldStore = oldDbVault(new Map(), shardMap);
    const expected = new Map((await db.readDbRecords(oldStore.app, {})).records.map(record => [record.id as string, db.fromDbTask(record)]));

    await state.run();
    const keyOf = (n: number): TaskKey => `task:${uuid(n)}`, row = (n: number) => state.orbit.me.get(tasks, keyOf(n));
    assert.equal(row(101)?.title, "Page 101 title");
    for (const n of [102, 103, 104]) {
      const got = row(n), view = expected.get(uuid(n))!;
      assert.ok(got, "missing task " + n);
      assert.equal(got.title, view.values.title, "title " + n);
      assert.equal(got.status, view.values.status, "status " + n);
      assert.equal(got.priority, view.values.priority);
      assert.deepEqual([...got.tags], [...view.values.labels as string[]]);
      assert.equal(got.archived, view.values.archived);
      assert.deepEqual(got.assignees.map(one => one.person), [...view.assignees]);
      assert.equal((await state.world.finish(state.orbit.me.text(tasks, got.key, "description"))).text, view.values.description);
    }
    assert.equal(row(102)?.status, "in-progress");
    assert.equal(row(103)?.status, "canceled");
    assert.equal(row(105), undefined);
    assert.equal(row(106)?.title, "Later log title");

    const last = state.reports.at(-1)!, shards = new Set([linweiShard, mayaShard]);
    const shardRemarks = last.remarks.filter(remark => remark.path && shards.has(remark.path));
    const damagedIndex = linweiLines.length - 1;
    assert.deepEqual(shardRemarks.filter(remark => remark.is !== "no-predecessor" && remark.words !== undefined).map(remark => [remark.is, remark.line, remark.words]), [["damaged", damagedIndex, damagedRaw]]);
    assert.deepEqual(shardRemarks.filter(remark => remark.is !== "no-predecessor" && remark.is !== "damaged"), []);
    assert.ok(shardRemarks.every(remark => remark.line === undefined || remark.line === damagedIndex));
    assert.deepEqual(last.remarks.filter(remark => remark.is === "no-predecessor").map(remark => remark.id), ["task:" + uuid(105)]);
    assert.deepEqual(last.remarks.filter(remark => remark.is === "version"), []);
    assert.ok([...state.orbit.me.all(places)].some(rule => rule.path === "Notes/Rules.md"));
  } finally {
    await state.device.close();
  }
});

test("rights rows with missing or misspelled kind in .jsonl and .json are named damaged beside valid rows that still come over", async () => {
  const db = oldTaskDb(), state = await setup("team-dev23");
  try {
    state.files.clear();
    const at = "2026-12-03T00:00:00.000Z";
    const rule = (path: string, permission: string, extra: Record<string, unknown> = {}) => ({
      schema: 1, kind: "doc-meta", actor: "linwei", device: "board", at, seq: 1, op: "update", path, patch: { permission }, ...extra,
    });
    const missingJsonl: Record<string, unknown> = { ...rule("Rules/MissingJsonl.md", "team", { note: "MISSING-KIND-JSONL" }) };
    delete missingJsonl.kind;
    const wrongJsonl = rule("Rules/WrongKindJsonl.md", "team", { kind: "doc-mta", op: "delete", note: "WRONG-KIND-JSONL" });
    const copy = { schema: 1, op: "migrate", actor: "linwei", device: "board", at, record: db.toDbTask({ data: old(301, { title: "Task beside rules" }) }, "Old.md") };
    const jsonlRows = [rule("Rules/ValidJsonl.md", "owner"), copy, missingJsonl, wrongJsonl];
    const jsonlPath = "Collaboration/records/tasks-db/2026-12/linwei--one.jsonl";

    const missingJson: Record<string, unknown> = { ...rule("Rules/MissingJson.md", "team", { note: "MISSING-KIND-JSON" }) };
    delete missingJson.kind;
    const wrongJson = rule("Rules/WrongKindJson.md", "team", { kind: "docmeta", note: "WRONG-KIND-JSON" });
    const jsonRows = [rule("Rules/ValidJson.md", "participants", { patch: { permission: "participants", editors: ["maya"] } }), missingJson, wrongJson];
    const jsonPath = "Collaboration/records/tasks-db/2026-12/linwei--two.json";

    state.files.set(jsonlPath, Buffer.from(jsonlRows.map(row => JSON.stringify(row)).join("\n") + "\n"));
    state.files.set(jsonPath, Buffer.from(JSON.stringify(jsonRows, null, 2)));
    for (const p of ["Rules/ValidJsonl.md", "Rules/ValidJson.md", "Rules/MissingJsonl.md", "Rules/WrongKindJsonl.md", "Rules/MissingJson.md", "Rules/WrongKindJson.md"]) {
      state.files.set(p, Buffer.from("note\n"));
    }

    await state.run();
    const last = state.reports.at(-1)!;
    const unreadEn = "This task record is incomplete or unreadable. Its original words remain here.";
    const named = (path: string) => last.remarks.filter(r => r.path === path && r.words !== undefined).map(r => [r.is, r.line, r.says.en, (JSON.parse(r.words!) as Record<string, unknown>).note]);
    assert.deepEqual(named(jsonlPath), [["damaged", 2, unreadEn, "MISSING-KIND-JSONL"], ["damaged", 3, unreadEn, "WRONG-KIND-JSONL"]]);
    assert.deepEqual(named(jsonPath), [["damaged", 1, unreadEn, "MISSING-KIND-JSON"], ["damaged", 2, unreadEn, "WRONG-KIND-JSON"]]);
    const ruleRows = [...state.orbit.me.all(places)];
    assert.equal(ruleRows.find(r => r.path === "Rules/ValidJsonl.md")?.edits, "owners");
    assert.equal(ruleRows.find(r => r.path === "Rules/ValidJson.md")?.edits, "chosen");
    assert.equal(state.orbit.me.get(tasks, `task:${uuid(301)}`)?.title, "Task beside rules");
  } finally {
    await state.device.close();
  }
});
