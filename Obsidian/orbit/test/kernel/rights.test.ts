import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./store/adapter.ts";
import { assertSteps, countSteps } from "../kit/count-steps.ts";
import { Device, World } from "../kit/world/world.ts";
import { modules } from "../kit/world/modules/index.ts";
import { createTask, changeTask, tasks } from "../kit/world/contracts/tasks.ts";
import { contract, implement, Refusal } from "../../src/kernel/index.ts";

test("only a person may reinstate a human acceptance after it was withdrawn", async () => {
  const d = await open(1);
  const { out: { id } } = await d.create("work");
  await d.edit(id, { status: "done" });
  await assert.rejects(Promise.resolve(d.accept(id, "helper")), { reason: "person-only" });
  const accepted = await d.accept(id);
  const withdrawal = await d.undo(accepted.act!);
  assert.equal(d.task(id)?.accepted, null);
  await Promise.resolve(d.undo(withdrawal.act!, "helper")).catch(e => {
    if (!["person-only", "forbidden"].includes(e.reason)) throw e;
  });
  assert.equal(d.task(id)?.accepted, null, "acceptance restored by " + d.head(id, "accepted")?.by?.agent?.id);
});

test("undoing an edit to all fields restores the task", { tags: ["ops.undo"] }, async () => {
  const a = await open(1);
  const { out: { id } } = await a.create("original");
  const changed = await a.edit(id, { title: "updated", status: "doing" });
  await a.undo(changed.act!);
  assert.equal(a.task(id)?.title, "original", "undo left task " + a.fate(id));
  assert.equal(a.task(id)?.status, "open");
});

test("undoing a creation after another person edits it must not orphan their work", { tags: ["ops.undo"] }, async () => {
  const a = await open(1), b = await open(2, { person: "bob" });
  const { out: { id }, act } = await a.create("original");
  await b.receive(a.files());
  await b.edit(id, { title: "Bob's text" });
  await a.receive(b.files());
  await Promise.resolve(a.undo(act!)).catch(e => { if (e.reason !== "stale") throw e; });
  assert.equal(a.task(id)?.title, "Bob's text", "undo left task " + a.fate(id));
});

test("undo keeps both rival titles and names the field it could not take back", { tags: ["ops.undo"] }, async () => {
  const a = await open(2), b = await open(1);
  const { out: { id } } = await a.create("original");
  await b.receive(a.files());
  await b.edit(id, { title: "other" });
  a.clock.advance(100);
  const changed = await a.edit(id, { title: "mine" });
  await a.receive(b.files());
  assert.equal(a.conflicts(id)[0]?.value, "other");
  const result = await a.undo(changed.act!);
  assert.deepEqual(result.out, { undone: 0, kept: [`tasks/${id}/title`] });
  assert.ok([a.task(id)?.title, ...a.conflicts(id).map(c => c.value)].includes("other"),
    "the competing title vanished; current title is " + a.task(id)?.title);
});

test("a retry passes the current access check before returning a cached result", async () => {
  let allowed = true;
  const world = new World(), of = contract({ id: "rights", name: { en: "Access", zh: "权限" }, guards: true });
  const mac = new Device(world, [...modules, { of, load: async () => ({ default: implement(of, () => ({
    guard: { sees: () => true, may: () => { if (!allowed) throw new Refusal("forbidden", "denied"); return { yes: true }; } },
  })) }) }]);
  const orbit = await mac.open();
  const retry = () => world.finish(orbit.me.call(createTask, { title: "private" }, { key: "ticket" }));
  await retry();
  allowed = false;
  await assert.rejects(retry(), { reason: "forbidden" });
});

test("a guarded view forgets revoked rows before filters see them, even without a task edit", async () => {
  let allowed = true, evaluated = 0;
  const world = new World(), of = contract({ id: "access", name: { en: "Access", zh: "权限" }, guards: true });
  const mac = new Device(world, [...modules, { of, load: async () => ({ default: implement(of, () => ({
    guard: {
      may: ({ by }) => by.person !== "bob" || allowed ? { yes: true } : { yes: false, code: "forbidden", says: { en: "Private", zh: "私有" } },
      sees: (by, _, id) => by.person !== "bob" || (allowed && id !== secret),
    },
  })) }) }]);
  let secret = "";
  const orbit = await mac.open(), reader = orbit.as({ person: "bob" }, "window"), stop = new AbortController();
  const { out: { id } } = await world.finish(orbit.me.call(createTask, { title: "ordinary" }));
  secret = (await world.finish(orbit.me.call(createTask, { title: "private" }))).out.id;
  const pages: string[][] = [];
  orbit.stay(reader, stop.signal).live(tasks, { where: row => { evaluated++; return row.title.length > 0; } }, rows => pages.push(rows.map(row => row.id)));
  await world.run();
  assert.deepEqual(pages, [[id]]);
  assert.equal(reader.may(changeTask, { id, title: "edit" }).yes, true);
  allowed = false;
  orbit.rightsChanged();
  await world.run();
  assert.equal(reader.may(changeTask, { id, title: "edit" }).yes, false);
  assert.deepEqual(pages, [[id], []]);
  assert.equal(evaluated, 1);
  await assert.rejects(world.finish(reader.call(changeTask, { id, title: "edit" })), { reason: "forbidden" });
  stop.abort();
  await mac.close();
});

test("an agent cannot withdraw a decision that only a person may make", async () => {
  const phone = await open(8);
  const { out: { id } } = await phone.create("review");
  await phone.edit(id, { status: "done" });
  const acceptance = await phone.accept(id);
  await assert.rejects(Promise.resolve(phone.undo(acceptance.act!, "agent")), { reason: "person-only" });
  assert.equal(phone.task(id)?.accepted, "ann");
});

test("a saved preview binds the request and the actual changed heads, not just the final value", async () => {
  const a = await open(1);
  const preview = await a.create("original", { dry: true });
  assert.ok(preview.plan?.seal);
  assert.equal(a.tasks().length, 0);
  const { out: { id } } = await a.create("original", { plan: preview.plan.seal });
  assert.equal(id, preview.out.id);
  const rename = await a.edit(id, { title: "new" }, { dry: true });
  assert.ok(rename.plan);
  const seal = rename.plan.seal;
  await assert.rejects(Promise.resolve(a.edit(id, { title: "different" }, { plan: seal })));
  await a.edit(id, { title: "changed" });
  await a.edit(id, { title: "original" });
  await assert.rejects(Promise.resolve(a.edit(id, { title: "new" }, { plan: seal })));
  assert.equal(a.task(id)?.title, "original");
});

test("a preview or a saved edit goes through the gate in few steps, and the thousandth in no more than the first ones", async t => {
  const a = await open(7), steps = countSteps(), part = 100;
  const first = await a.create("initial");
  type Edit = (i: number) => PromiseLike<unknown>;
  const costOf = async (from: number, one: Edit) => {
    steps();
    for (let i = from; i < from + part; i++) await one(i);
    return steps() / part;
  };
  const ids: string[] = [];
  for (let i = 0; i < part; i++) ids.push((await a.create("task" + i)).out.id);
  const edits: readonly (readonly [string, number, Edit])[] = [
    ["a preview", 700, i => a.edit(first.out.id, { title: "preview" + i }, { dry: true })],
    ["a saved edit", 2_000, i => a.edit(ids[i % part]!, { title: "edit" + i })],
  ];
  for (const [what, most, one] of edits) {
    const early = await costOf(0, one);
    for (let i = part; i < 9 * part; i++) await one(i);
    const late = await costOf(9 * part, one);
    assertSteps(t, late, most, what);
    assert.ok(late < early * 1.2, `${what}: ${early} steps at first, ${late} after a thousand`);
  }
  assert.equal(a.task(first.out.id)?.title, "initial");
  assert.equal(a.task(ids[99]!)?.title, "edit999");
  await a.close();
});

test("dry runs check a request key and never offer a duplicate write", async () => {
  const a = await open(1);
  const first = await a.create("one", { key: "once" });
  const again = await a.create("one", { key: "once", dry: true });
  assert.equal(again.again, true);
  assert.equal(again.out.id, first.out.id);
  assert.deepEqual(again.would, []);
  await assert.rejects(Promise.resolve(a.create("another", { key: "once", dry: true })), { reason: "reused" });
  assert.equal(a.tasks().length, 1);
});
