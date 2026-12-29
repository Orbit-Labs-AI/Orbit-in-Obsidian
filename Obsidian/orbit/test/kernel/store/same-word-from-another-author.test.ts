import assert from "node:assert/strict";
import { test } from "node:test";
import { collection, contract, each, implement, key, maybe, one, operation, shape, text, writes, type Module } from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";

const words = { en: "Say who may come in", zh: "说明谁可以进来" };
const doors = collection({
  id: "house.doors", feature: "house.doors", key: { door: key("door") }, signed: ["guests", "state"],
  fields: { guests: each(text(20), 10), state: maybe(one(["open", "shut"])), colour: text(20) },
});
const say = operation({
  id: "house.say", feature: "house.doors", does: "write", agent: "may", name: words, what: words, input: shape({ guest: text(20), colour: text(20) }),
  writes: [writes(doors, { create: true, fields: ["guests", "state", "colour"] })], says: () => "Say",
});
const house = contract({ id: "house", collections: [doors], operations: { say } });
const houseModule: Module = { of: house, load: async () => ({ default: implement(house, () => ({ operations: {
  say(tx, { guest, colour }) {
    if (tx.get(doors, "door:1")) tx.change(doors, "door:1", { guests: { add: [guest] }, state: "shut", colour });
    else tx.create(doors, { guests: [guest], state: "shut", colour }, { key: "door:1" });
  },
} })) }) };

test("a signed word that somebody writes again is his from then on, and any other value keeps its author", async () => {
  const world = new World(), device = new Device(world, [houseModule], "ann"), orbit = await device.open();
  const wrote = () => (["guests", "state", "colour"] as const).map(field => orbit.store.lookUp.wrote(doors, "door:1", field, ...field === "guests" ? ["eve"] : [])?.by?.person);
  await world.finish(orbit.me.call(say, { guest: "eve", colour: "red" }));
  assert.deepEqual(wrote(), ["ann", "ann", "ann"]);
  await world.finish(orbit.as({ person: "bob" }, "window").call(say, { guest: "eve", colour: "red" }));
  assert.deepEqual(wrote(), ["bob", "bob", "ann"]);
  const row = orbit.me.get(doors, "door:1")!;
  assert.deepEqual([row.guests, row.state, row.$.open.length], [["eve"], "shut", 0]);
  await device.close();
  const again = await device.open();
  await world.finish(again.me.call(say, { guest: "dan", colour: "red" }));
  assert.equal(again.store.lookUp.wrote(doors, "door:1", "guests", "eve")?.by?.person, "bob");
  await device.close();
});
