import assert from "node:assert/strict";
import { test } from "node:test";
import { oldWriter } from "../../../../src/contracts/old-records.ts";
import { collection, contract, implement, key, text } from "../../../../src/kernel/index.ts";
import { Device, World } from "../../../kit/world/world.ts";

const feature = "transfer.import-records";
const tasks = collection({ id: "test.rows", feature, oldRights: {}, key: { key: key("task") }, fields: { title: text(50) } });
const writer = oldWriter(tasks, feature);
const of = contract({ id: "test", name: { en: "Test", zh: "测试" }, collections: [tasks], operations: { solo: writer.solo, team: writer.team } });
const module = { of, load: async () => ({ default: implement(of, () => ({ operations: { solo: writer.take, team: writer.take } })) }) };
const item = { key: "task:one", sum: "1".repeat(20), record: { values: { title: "First" }, from: "dev23", place: "Tasks.md" } };

test("a record reader must declare the fields that give rights, even if there are none", { tags: ["transfer.import-records"] }, () => {
  const incomplete = collection({ id: "test.incomplete", feature, key: { key: key("thing") }, fields: { title: text(50) } });
  assert.throws(() => oldWriter(incomplete, feature), /oldRights/);
});

test("a team store needs a maintainer, and the solo route is not a way around it", { tags: ["transfer.import-records"] }, async () => {
  const world = new World();
  for (const role of ["solo", "team", "maintainer"]) {
    const device = new Device(world, [module]);
    device.setup = () => ({ workspace: { kind: role === "solo" ? "solo" : "team", name: "" }, ...(role === "maintainer" && { environment: { role } }) });
    const orbit = await device.open();
    await world.finish(orbit.part("test").start());
    for (const op of [writer.team, writer.solo]) {
      const written = world.finish(orbit.me.call(op, item, { press: orbit.press() }));
      if (role === (op === writer.solo ? "solo" : "maintainer")) assert.equal((await written).out, "taken");
      else await assert.rejects(written, { code: "off" });
    }
    assert.equal(orbit.me.get(tasks, "task:one")?.title, role === "team" ? undefined : "First");
    await device.close();
  }
});
