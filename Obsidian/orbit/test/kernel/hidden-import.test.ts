import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { oldWriter } from "../../src/contracts/old-records.ts";
import { collection, contract, implement, key, operation, shape, text, writes, type Module } from "../../src/kernel/index.ts";
import { Hub, carrier } from "../kit/world/carriers.ts";
import { Device, World } from "../kit/world/world.ts";

const feature = "transfer.import-records", name = { en: "Import", zh: "导入" };
const rows = collection({ id: "letters.rows", feature, oldRights: {}, key: { id: key("letter") }, fields: { title: text(80) } });
const writer = oldWriter(rows, feature);
const hidden = "letter:x";
const missing = { ...writer.team, id: "letters.missing", writes: [] } as const;
const start = operation({
  id: "letters.start", name, what: name, feature, does: "reach", imports: true, agent: "never",
  input: shape({ action: text(40) }), says: () => "Import",
});
const edit = operation({
  id: "letters.edit", name, what: name, feature, does: "write", agent: "may", input: shape({ title: text(80) }),
  writes: [writes(rows, { create: true, fields: ["title"] })], says: () => "Edit",
});
const of = contract({ id: "letters", name, guards: true, collections: [rows], operations: { restore: writer.team, start, edit, missing } });
const entry: Module = { of, load: async () => ({ default: implement(of, () => ({
  guard: { may: () => ({ yes: true }), sees: () => false, reads: () => [] },
  operations: {
    restore: writer.take, missing: writer.take,
    edit(tx, { title }) {
      if (title === "live") tx.create(rows, { title }, { key: hidden });
      else tx.change(rows, hidden, { title });
    },
    start: { async run({ action }, turn) {
      const person = action === "author" ? "another" : "writer";
      await turn.call(action === "undeclared" ? missing : writer.team, {
        key: hidden, ...(action.startsWith("private") && { private: true }),
        record: {
          from: action === "other" ? "other" : "team:letter", place: "letters/x.json",
          by: { person }, made: { by: { person } }, values: { title: action },
        },
      });
    } },
  },
})) }) };

async function setup(t: TestContext, world = new World(), person = "keeper") {
  const device = new Device(world, [entry], person, { carrier: carrier(() => true), privacy: { tell: () => {} } });
  device.setup = () => ({ person, workspace: { kind: "team", name: "Vault" } });
  const orbit = await device.open();
  orbit.setRole("maintainer");
  t.after(() => device.close());
  return {
    world, device, orbit, stored: () => orbit.store.lookUp.get(rows, hidden)?.title,
    run: (action: string) => world.finish(orbit.me.call(start, { action }, { press: orbit.press() })),
  };
}

test("a sealed import can complete its own hidden historical row without making it readable", { tags: ["transfer.import-records"] }, async t => {
  const { orbit, run, stored } = await setup(t);
  await run("initial");
  assert.equal(orbit.me.get(rows, hidden), undefined);
  await run("complete");
  assert.equal(stored(), "complete");
  assert.deepEqual([...orbit.me.all(rows)], []);
  assert.equal(orbit.me.get(rows, hidden), undefined);
});

test("neither a regular edit nor another origin, author, unsealed call or undeclared table can change a hidden import", { tags: ["transfer.import-records"] }, async t => {
  const { world, orbit, run, stored } = await setup(t);
  await run("initial");
  await assert.rejects(world.finish(orbit.me.call(edit, { title: "other" })));
  for (const action of ["other", "author", "undeclared"]) await assert.rejects(run(action));
  await assert.rejects(world.finish(orbit.me.call(writer.team, {
    key: hidden, record: { from: "team:letter", place: "letters/x.json", by: { person: "writer" }, made: { by: { person: "writer" } }, values: { title: "direct" } },
  }, { press: orbit.press() })));
  assert.equal(stored(), "initial");
});

test("a hidden live record and a private record are never sealed import targets", { tags: ["transfer.import-records"] }, async t => {
  const live = await setup(t);
  await live.world.finish(live.orbit.me.call(edit, { title: "live" }));
  await assert.rejects(live.run("take"));
  assert.equal(live.stored(), "live");
  const local = await setup(t);
  await local.run("private-one");
  await assert.rejects(local.run("private-two"));
  assert.equal(local.stored(), "private-one");
});

test("a different device cannot complete a hidden import even for the same person", { tags: ["transfer.import-records"] }, async t => {
  const world = new World(), hub = new Hub(world);
  const first = await setup(t, world), second = await setup(t, world);
  await first.run("initial");
  for (const device of [first.device, second.device]) {
    await world.finish(hub.meet(device, "git"));
    await world.run();
  }
  assert.equal(second.stored(), "initial");
  await assert.rejects(second.run("second"));
  assert.equal(second.stored(), "initial");
});
