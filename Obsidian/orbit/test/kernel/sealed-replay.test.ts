import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { oldWriter } from "../../src/contracts/old-records.ts";
import { collection, contract, implement, key, operation, shape, text, writes, type OldRecord } from "../../src/kernel/index.ts";
import { Hub } from "../kit/world/carriers.ts";
import { Device, World } from "../kit/world/world.ts";

const name = { en: "Transfer", zh: "迁入" }, feature = "transfer.import-records";
const rows = collection({ id: "archive.rows", feature, oldRights: {}, key: { id: key("entry") }, fields: { title: text(80), address: text(80) } });
const writer = oldWriter(rows, feature);
const spec = { feature, name, what: name, agent: "never", input: shape({}), says: () => "move" } as const;
const run = operation({ ...spec, id: "archive.run", does: "reach", imports: true });
const change = operation({ ...spec, id: "archive.change", does: "write", writes: [writes(rows, { create: true, fields: ["title"] })] });
const normal = operation({ ...spec, id: "archive.normal", does: "write", writes: [writes(rows, { fields: ["address"] })] });
const archive = contract({ id: "archive", name, collections: [rows], operations: { take: writer.solo, run, change, normal } });
const policy = contract({ id: "policy", name, guards: true });
const first = "entry:old", mine = "entry:private", live = "entry:live";
const by = { person: "gh-nora" }, at = "2026-12-28T12:00:00.000Z";
const original = { edition: "team", from: "team:message", place: "old.json", by, made: { by, at }, at, values: { title: "Original", address: "" } } as const;
const resolved = { ...original, values: { ...original.values, address: "lee / Orbit Agent" } };

async function desk(t: TestContext, world = new World()) {
  let hidden = false;
  let item: { key: string; record: OldRecord<typeof rows>; private: boolean };
  const device = new Device(world, [
    { of: policy, load: async () => ({ default: implement(policy, () => ({ guard: {
      may: () => ({ yes: true }), sees: (_, of) => of !== rows || !hidden,
    } })) }) },
    { of: archive, load: async () => ({ default: implement(archive, () => ({ operations: {
      take: writer.take,
      change(tx) {
        tx.change(rows, first, { title: "Edited on this device" });
        tx.create(rows, { title: "Live", address: "" }, { key: live });
      },
      normal(tx) { tx.takeOver(rows, first, resolved, () => true); },
      run: { async run(_, turn) {
        if (hidden) {
          assert.equal(turn.get(rows, first)?.id, undefined);
          assert.equal([...turn.all(rows)].length, 0);
        }
        await turn.call(writer.solo, item);
        if (hidden) assert.equal([...turn.all(rows)].length, 0);
      } },
    } })) }) },
  ], "owner");
  const orbit = await device.open();
  t.after(() => device.close());
  const press = () => ({ press: orbit.press() });
  const take = (record: OldRecord<typeof rows>, key = first as string) => {
    item = { key, record, private: key === mine };
    return world.finish(orbit.me.call(run, {}, press()));
  };
  return { world, device, orbit, press, take, hide(value: boolean) { hidden = value; orbit.rightsChanged(); } };
}

test("a sealed address replay updates the original key without exposing it or restoring the old title", async t => {
  const { world, orbit, press, take, hide } = await desk(t);
  await take(original);
  await world.finish(orbit.me.call(change, {}, press()));
  hide(true);
  await take(resolved);
  await take(resolved);
  assert.equal(orbit.me.get(rows, first)?.id, undefined);
  hide(false);
  const row = orbit.me.get(rows, first);
  assert.deepEqual([row?.title, row?.address], ["Edited on this device", resolved.values.address]);
  assert.equal([...orbit.me.all(rows)].length, 2);
});

test("the sealed run rejects mismatched origin, private and live rows and unsealed writes", async t => {
  const { world, orbit, press, take, hide } = await desk(t);
  await take(original);
  await take(original, mine);
  await world.finish(orbit.me.call(change, {}, press()));
  hide(true);
  const denied = { code: "missing" };
  for (const patch of [{ from: "other" }, { by: { person: "other" } }, { made: { by, at: "2026-12-21T12:00:00.000Z" } }, { place: "other.json" }, { edition: "personal" }] as const) {
    await assert.rejects(take({ ...resolved, ...patch }), denied, JSON.stringify(patch));
  }
  for (const id of [mine, live]) await assert.rejects(take(resolved, id), denied, id);
  await assert.rejects(world.finish(orbit.me.call(run, {})), { code: "person-only" });
  await assert.rejects(world.finish(orbit.me.call(writer.solo, { key: first, record: resolved }, press())), denied);
  await assert.rejects(world.finish(orbit.me.call(normal, {}, press())), denied);
  hide(false);
  assert.deepEqual([...orbit.me.all(rows)].map(row => row.address), ["", "", ""]);
});

test("the same maintainer on another device cannot replay a hidden record", async t => {
  const a = await desk(t), b = await desk(t, a.world), hub = new Hub(a.world);
  await a.take(original);
  for (const d of [a, b]) await a.world.finish(hub.meet(d.device, "git"));
  await a.world.run();
  await a.world.finish(b.orbit.store.load(rows));
  assert.equal(b.orbit.me.get(rows, first)?.title, "Original");
  b.hide(true);
  await assert.rejects(b.take(resolved), { code: "missing" });
  b.hide(false);
  assert.equal(b.orbit.me.get(rows, first)?.address, "");
});
