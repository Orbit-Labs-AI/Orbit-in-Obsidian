import { test } from "node:test";
import assert from "node:assert/strict";
import { collection, contract, implement, key, operation, shape, text, writes, type Module } from "../../src/kernel/index.ts";
import { Device, World } from "../kit/world/world.ts";

const name = { en: "Records", zh: "记录" };
const records = collection({ id: "records.rows", feature: "records.change", key: { key: key("record") }, fields: { title: text(100), decision: text(20) } });
const base = { name, what: name, input: shape({}), says: () => name.en, feature: "records.change" } as const;
const edit = operation({ ...base, id: "records.rename", does: "write", agent: "may", writes: [writes(records, { fields: ["title"] })], replaces: ["orbit/records/operation/records.edit", "personal/records/operation/records.edit"] });
const accept = operation({ ...base, id: "records.accept", does: "write", agent: "never", writes: [writes(records, { only: { decision: ["yes"] } })] });
const add = operation({ ...base, id: "records.create", does: "write", agent: "may", writes: [writes(records, { create: true })] });
const of = contract({ id: "records", name, what: name, operations: { add, edit, accept }, collections: [records] });
const start = implement(of, () => ({ operations: {
  add(tx) { tx.create(records, { title: "original", decision: "" }, { key: "record:one" }); },
  edit(tx) { tx.change(records, "record:one", { decision: "yes" }); },
  accept(tx) { tx.change(records, "record:one", { decision: "yes" }); },
} }));
const rows = { of, load: async () => ({ default: start }) };

async function copy(source: Device, extra: Module[] = []) {
  const reader = new Device(source.world, [rows, ...extra]);
  reader.disk = source.disk.after("killed", reader.fuse);
  const orbit = await reader.open();
  await source.world.finish(orbit.part(of.id).start());
  return orbit;
}

test("a missing person or agent ID never writes a record, even under a request key", { tags: ["ops.operator-attribution"] }, async () => {
  const world = new World(), device = new Device(world, [rows]);
  const orbit = await device.open();
  await world.finish(orbit.part(of.id).start());
  for (const by of [{ person: "" }, { person: "ann", agent: { id: "" } }, { person: "  " }, null]) {
    await assert.rejects(world.finish(orbit.as(by!, "agent").call(add, {}, { key: "bad" })), { code: "invalid" });
    assert.equal(orbit.me.get(records, "record:one"), undefined);
  }
  assert.equal((await copy(device)).me.get(records, "record:one"), undefined);
});

test("a colleague leaving does not remove their old work from a fresh device", async () => {
  const world = new World(), author = new Device(world, [rows]);
  const a = await author.open();
  await world.finish(a.me.call(add, {}));
  let allowed = true;
  const access = contract({ id: "rights", name, what: name, guards: true });
  const guard = { of: access, load: async () => ({ default: implement(access, () => ({ guard: {
    may: () => allowed ? { yes: true } : { yes: false, code: "not-allowed", says: name }, sees: () => true,
  } })) }) };
  const warm = await copy(author, [guard]);
  allowed = false;
  const fresh = await copy(author, [guard]);
  for (const orbit of [warm, fresh]) {
    assert.equal(orbit.me.get(records, "record:one")?.title, "original");
    assert.equal(orbit.me.may(edit).yes, false);
  }
});

test("old names describe past changes but only current names can start an operation", async () => {
  const world = new World(), author = new Device(world, [rows]);
  const a = await author.open();
  const first = await world.finish(a.me.call(add, {}));
  await assert.rejects(world.finish(a.me.call(edit, {})), /cannot write/);
  const base = { in: records.id, id: "record:one", seen: [first.act!] };
  const send = (op: string, set: Record<string, string>) => world.finish(a.store.commit({ op, by: { person: "ann", agent: { id: "agent" } }, via: "agent", do: [{ ...base, set, over: Object.fromEntries(Object.keys(set).map(field => [field, [first.act!]])) }] }));
  await send("records.edit", { title: "past" });
  const renamed = await copy(author);
  assert.equal(renamed.me.get(records, "record:one")?.title, "past");
  await send("future.describe", { title: "future" });
  await send("records.rename", { decision: "yes" });
  await send("records.edit", { decision: "no" });
  await send("future.decide", { decision: "yes" });
  await send("records.accept", { decision: "yes" });
  const fresh = await copy(author);
  assert.equal(fresh.me.get(records, "record:one")?.title, "future");
  assert.throws(() => fresh.named("records.edit"), { code: "unknown" });
  assert.equal(fresh.named("records.rename").id, edit.id);
  assert.equal(fresh.me.get(records, "record:one")?.decision, "yes");
  assert.equal(fresh.me.get(records, "record:one")?.$.last.by?.agent?.id, "agent");
});
