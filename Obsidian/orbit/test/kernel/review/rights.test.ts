import { test } from "node:test";
import assert from "node:assert/strict";
import { contract, implement, operation, resolveConflict, shape, text, undo, updateSettings, writes, type Module } from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { accept, add, base, count, desk, deskModule, drive, erase, finish, notes, rename, settle, stamp, start, title, vote, words } from "./desk.ts";

const helper = { person: "ada", agent: { id: "helper" } };
const guard = (rule: { may?: (asked: any) => any; sees?: (by: any, of: any, key: string) => boolean }): Module => {
  const of = contract({ id: "access", name: words("access"), guards: true });
  return drive(of, () => ({ guard: { may: rule.may ?? (() => ({ yes: true })), sees: rule.sees ?? (() => true) } }));
};

test("R10 an agent changes settings and settles conflicts only after a person's yes", async () => {
  assert.equal(updateSettings.agent, "asks");
  assert.equal(resolveConflict.agent, "asks");
});

test("R10b an agent cannot change a setting of the team by itself", async () => {
  const { world, orbit } = await start();
  assert.equal(await settle(world, orbit.as(helper, "mcp").call(updateSettings, { set: { "desk.size": 7 }, for: "team" }, { key: "k" })), "ask-first");
});

test("R11 a note cannot start an operation that does not allow it, nor without a click", async () => {
  const { world, orbit, make } = await start(), key = await make();
  await settle(world, orbit.as({ person: "ada" }, "note").call(rename, { id: key, title: "from a synced note" }));
  assert.equal(title(orbit, key), "first");
});

test("R12 a refusal does not tell the values of a record that the caller may not see", async () => {
  const { world, orbit, make } = await start([guard({ sees: by => !by.agent, may: ({ by, changes }) => by.agent && changes ? { yes: false, code: "not-allowed", says: words("no") } : { yes: true } })]);
  const key = await make("the secret title");
  let refusal: any;
  await settle(world, orbit.as(helper, "mcp").call(rename, { id: key, title: "x" }, { expect: { ["desk.notes/" + key]: { title: "guess" } } }).then(undefined, (error: any) => { refusal = error; }));
  assert.ok(refusal);
  assert.doesNotMatch(refusal.message + JSON.stringify(refusal.detail), /secret/);
});

test("R13 finishing by mistake can be undone", async () => {
  const { world, orbit, me, make } = await start(), key = await make();
  const { act } = await world.finish(me.call(finish, { id: key }));
  assert.equal(await settle(world, me.call(undo, { act: act! })), "done");
  assert.equal(orbit.me.get(notes, key)!.status, "open");
});

test("R13b an agent that undoes cannot bring an acceptance back", async () => {
  const { world, orbit, me, make } = await start(), key = await make();
  await world.finish(me.call(accept, { id: key }, { press: orbit.press() }));
  const { act } = await world.finish(orbit.as(helper, "mcp").call(finish, { id: key }));
  await settle(world, orbit.as(helper, "mcp").call(undo, { act: act! }));
  assert.notEqual(orbit.me.get(notes, key)!.status, "accepted");
});

test("R14 a rule that answers later is no yes", async () => {
  const of = contract({ id: "access", name: words("access"), guards: true });
  const { world, orbit, me } = await start([{ of, load: async () => ({ default: implement(of, () => ({ may: (async () => ({ yes: false, code: "forbidden", says: words("denied") })) as any })) }) }]);
  assert.notEqual(await settle(world, me.call(add, { title: "x" })), "done");
});

test("R15 only the rights of what was really done are asked", async () => {
  const both = operation({ ...base("both"), id: "index.both", does: "write", agent: "may", says: () => "both", input: shape({ title: text(300) }), writes: [], with: [add, erase] });
  const of = contract({ id: "index", name: words("index"), needs: [desk], operations: { both } });
  const { world, me } = await start([
    drive(of, () => ({ operations: { both: (tx: any, { title }: any) => { tx.do(add, { title }); } } })),
    guard({ may: ({ operation }) => operation.id === "desk.erase" ? { yes: false, code: "not-allowed", says: words("only a maintainer deletes") } : { yes: true } }),
  ]);
  assert.equal(await settle(world, me.call(both, { title: "x" })), "done");
});

test("R19 what one device takes from a colleague's vote, the other takes too", async () => {
  const world = new World(), ada = await start([], "ada", world), bob = await start([], "bob", world);
  const carry = async (from: Device, to: Device) => { for (const name of from.disk.names("log/")) to.disk.put(name, from.disk.peek(name)!); await world.run(); };
  const key = await ada.make();
  const cast = await world.finish(ada.me.call(vote, { id: key, value: "yes" }));
  await carry(ada.device, bob.device);
  const result = await settle(world, bob.me.call(undo, { act: cast.act! }), 500);
  await carry(bob.device, ada.device);
  assert.deepEqual(ada.orbit.me.get(notes, key)!.votes, bob.orbit.me.get(notes, key)!.votes, result);
});

test("R20 a person has time to read the plan before he says yes", async () => {
  const { world, orbit, make } = await start(), key = await make(), agent = orbit.as(helper, "mcp");
  let plan: any;
  await settle(world, agent.call(stamp, { id: key }, { key: "k" }).then(undefined, (error: any) => { plan = error.detail; }));
  await world.run(world.now + 5000);
  assert.equal(await settle(world, agent.call(stamp, { id: key }, { key: "k", plan: plan.seal, press: orbit.press(plan.seal) })), "done");
});
