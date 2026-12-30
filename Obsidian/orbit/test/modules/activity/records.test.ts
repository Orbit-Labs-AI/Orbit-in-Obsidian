import assert from "node:assert/strict";
import { test } from "node:test";
import { activityModule, listActivity } from "../../../src/contracts/activity.ts";
import { createTask } from "../../../src/contracts/task.ts";
import { runs } from "../../../src/contracts/transfer.ts";
import { collection, contract, event, implement, json, key, maybe, moment, operation, shape, text, writes, type Module } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { SigningWorld } from "../../kit/world/signing-world.ts";
import { World } from "../../kit/world/world.ts";
import { forged, SignedSeat } from "../identity/signed-seats.ts";
import { activity, comment, DAY, desk, told } from "./fixture.ts";

const name = { zh: "旧", en: "Old" }, feature = "transfer.import-records";
const plans = collection({ id: "transfer.plans", feature, oldRights: {}, key: { key: key("plan") }, shownAs: "title", fields: { title: text(100) } });
const written = event({ id: "transfer.written", feature, name: { zh: "新计划", en: "New plan" }, of: plans, is: "created" });
const changed = event({ id: "transfer.changed", feature, name: { zh: "计划已修改", en: "Plan changed" }, of: plans, is: "changed" });
const base = { name, what: name, feature, agent: "never", does: "write", says: () => "import" } as const;
const take = operation({ ...base, id: "transfer.take", imports: true, input: shape({ key: key("plan"), old: json(10_000) }), writes: [writes(plans, {})] });
const note = operation({ ...base, id: "transfer.note", input: shape({ began: maybe(moment()) }), writes: [writes(runs, { create: true })] });
const of = contract({ id: "transfer", name, collections: [plans, runs], operations: { take, note }, events: [written, changed] });
const transfer: Module = { of, load: async () => ({ default: implement(of, () => ({ operations: {
  take(tx, { key, old }) { tx.takeOver(plans, key, { from: `plans/${key}`, place: "Plans.md", ...old as object } as never); },
  note(tx, { began }) { tx.create(runs, { store: "team", began, late: false, from: [], counts: [] } as never); },
} })) }) };

test("whatever takes old records over is open to Activity, also before its module has begun", { tags: ["activity.partial-history"] }, () => {
  const reads = new Set(activityModule.reads.map(one => one.id));
  const told = new Set(modules.flatMap(({ of }) => (of.events ?? []).flatMap(({ of }) => of.oldRights && (of.shownAs || of.id.startsWith("comment.")) ? [of.id] : [])));
  assert.deepEqual([...told].filter(id => !reads.has(id)), []);
  assert.ok(reads.has(runs.id) && told.has("task.tasks"));
});

test("what the old version knew stands at its own time, and the page can say from when on everything is here", { timeout: 45_000, tags: ["activity.partial-history"] }, async () => {
  const world = new World(14), { me, agent, list } = await desk(world, { more: [transfer] }), moved = new Date(world.now).toISOString();
  const old = (title: string, made: string, last: string, person: string) => ({ values: { title }, by: { person }, at: last, made: { by: { person }, at: made } });
  await me(take, { key: "plan:harbour", old: old("Harbour", "2025-03-01T08:00:00+08:00", "2025-05-02T00:00:00.000Z", "ada") });
  await me(take, { key: "plan:once", old: old("Only made", "2025-04-01T00:00:00.000Z", "2025-04-01T00:00:00.000Z", "gh-somebody") });
  assert.deepEqual((await list({ each: true })).lines, [], "without a run of the import nothing old is looked for");
  await me(note, { began: moved });
  world.now += DAY;
  await me(createTask, { title: "Made here" });
  const { lines, since, partial } = await list({ each: true });
  assert.deepEqual(lines.map(one => [one.says.en, one.title, one.at.slice(0, 10), one.by?.person ?? null, one.fresh]), [
    ["New task", "Made here", "2026-12-30", "ada", false], ["Plan changed", "Harbour", "2025-05-02", "ada", false], ["New plan", "Only made", "2025-04-01", null, false], ["New plan", "Harbour", "2025-03-01", "ada", false],
  ], "alone nobody else is named, and the import itself is no news");
  assert.deepEqual([since, partial], [moved, false]);
  const first = await list({ each: true, limit: 2 }), rest = await list({ each: true, limit: 2, before: first.next! });
  assert.deepEqual([first.lines, rest.lines, rest.next].flat().map(one => one && one.line), [...lines.map(one => one.line), null]);
  assert.deepEqual(told((await agent(listActivity, { search: "only made" })).lines), ["- | New plan | Only made"]);
});

test("in a team a record from the old version keeps its author under a signed import, and names nobody without one", { timeout: 45_000, tags: ["activity.partial-history"] }, async t => {
  const world = new SigningWorld(4134), ann = await SignedSeat.at(world, "Ann", [comment, activity, transfer]);
  t.after(() => ann.close());
  const at = "2025-04-01T00:00:00.000Z", by = { person: "gh-dan" }, old = { by, at, made: { by, at } };
  await ann.call(take, { key: "plan:true", old: { values: { title: "Brought over" }, ...old } });
  await ann.call(note, { began: new Date(world.now).toISOString() });
  await ann.receive(forged(ann, "forgedimport", take.id, {
    in: plans.id, id: "plan:forged", made: true, seen: [], set: { title: "Never brought over" }, old: { from: "plans/forged", place: "Plans.md", sum: "0".repeat(20), ...old },
  }));
  const { lines } = await ann.call(listActivity, { each: true, git: false });
  assert.deepEqual(lines.map(one => [one.title, one.by?.person ?? null, one.from]).sort(), [["Brought over", "gh-dan", "others"], ["Never brought over", null, "others"]]);
});
