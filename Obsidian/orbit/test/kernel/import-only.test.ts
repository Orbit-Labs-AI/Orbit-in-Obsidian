import assert from "node:assert/strict";
import { test } from "node:test";
import { collection, contract, implement, operation, shape, text, writes, type Caller } from "../../src/kernel/index.ts";
import { Device, World } from "../kit/world/world.ts";

const name = { en: "Import", zh: "导入" }, feature = "transfer.import-records";
const rows = collection({ id: "old.rows", feature, oldRights: {}, key: { key: text(20) }, fields: { title: text(50) } });
const base = { name, what: name, feature, agent: "never", says: () => "import", input: shape({ key: text(20) }) } as const;
const take = operation({ ...base, id: "old.take", does: "write", imports: true, writes: [writes(rows, {})] });
const human = operation({ ...base, id: "old.human", does: "write", writes: [writes(rows, { create: true })] });
const read = operation({ ...base, id: "old.read", does: "reach", imports: true });
const other = operation({ ...base, id: "old.other", does: "reach" });
const of = contract({ id: "old", name, collections: [rows], operations: { take, human, read, other } });

async function setup() {
  let after: Caller | undefined;
  const run = async ({ key }: { key: string }, caller: Caller) => {
    after = caller;
    await caller.call(key === "human" ? human : take, { key });
    await caller.call(take, { key: "another" });
  };
  const world = new World(), device = new Device(world, [{ of, load: async () => ({ default: implement(of, () => ({
    operations: {
      read: { run }, other: { run },
      human(tx, { key }) { tx.create(rows, { title: key }, { key }); },
      take(tx, { key }) {
        if (key === "ordinary") { tx.create(rows, { title: key }, { key }); return; }
        tx.takeOver(rows, key, { from: "dev23", place: "Tasks.md", values: { title: key } });
        if (key === "altered") tx.change(rows, key, { title: "not in the old source" });
      },
    },
  })) }) }]);
  const orbit = await device.open();
  return { orbit, world, device, later: () => after! };
}

test("one press covers just this import run and its old records", { tags: ["transfer.import-records"] }, async () => {
  const { orbit, world, device, later } = await setup();
  const input = { key: "first" }, press = orbit.press();
  await assert.rejects(world.finish(orbit.me.call(read, input)), { code: "person-only" });
  for (const op of [read, take]) await assert.rejects(world.finish(orbit.me.call(op, input, { dry: true })), { code: "person-only" });
  await assert.rejects(world.finish(orbit.me.call(other, input, { press: orbit.press() })), { code: "person-only" });
  await assert.rejects(world.finish(orbit.me.call(read, { key: "human" }, { press: orbit.press() })), { code: "person-only" });
  await assert.rejects(world.finish(orbit.as({ person: "me", agent: { id: "a" } }, "agent").call(read, input, { press: orbit.press() })), { code: "person-only" });
  await world.finish(orbit.me.call(read, input, { press }));
  assert.equal(orbit.me.get(rows, "first")?.title, "first");
  assert.equal(orbit.me.get(rows, "another")?.title, "another");
  await assert.rejects(world.finish(orbit.me.call(take, input, { press })), { code: "person-only" });
  await assert.rejects(world.finish(later().call(take, input)), { code: "over" });
  await device.close();
});

test("an import cannot create ordinary data or change a field after takeOver", { tags: ["transfer.import-records"] }, async () => {
  const { orbit, world, device } = await setup();
  for (const key of ["ordinary", "altered"]) {
    await assert.rejects(world.finish(orbit.me.call(take, { key }, { press: orbit.press() })), { code: "forbidden" });
    assert.ok(!orbit.me.get(rows, key));
  }
  await device.close();
});
