import { strict as assert } from "node:assert";
import { test } from "node:test";
import { createGroup, createMember, deleteGroup, groups, join, members, updateGroup, updateMember, type GroupId, type Members } from "../../../src/contracts/identity.ts";
import { undo, type Operation } from "../../../src/kernel/index.ts";
import { meet, Seat } from "./seats.ts";

interface One { readonly seat: Seat; readonly list: Members }
async function team(t: { after(run: () => unknown): void }, ...called: string[]): Promise<One[]> {
  return Promise.all(called.map(async name => {
    const seat = await Seat.at(name, { team: true });
    t.after(() => seat.orbit.close());
    return { seat, list: await new Promise<Members>(done => { seat.orbit.me.items(members, ([item]) => { if (item?.code) done(item.code); }); }) };
  }));
}
const people = [{ name: "Bob", username: "bob" }, { name: "Cem" }, { name: "Dana" }];
const no = <I>({ seat }: One, operation: Operation<I, any, never>, input: I, code: string) => assert.rejects(seat.press(operation, input), { code });
const shown = ({ list }: One) => list.groups().map(({ name, members }) => [name, [...members].sort()]);
const drop = ({ seat }: One, group: GroupId) => seat.orbit.me.call(deleteGroup, { group: group as `group:${string}` }, { press: seat.orbit.press(), expect: seat.orbit.me.get(groups, group as `group:${string}`)!.$.revision });

test("two people add somebody to a group at the same time and both stay; who is taken out meanwhile is out", { tags: ["identity.groups"] }, async t => {
  const [mac, pad] = await team(t, "Mac", "iPad") as [One, One];
  await mac.seat.press(createMember, { members: people });
  const { group } = await mac.seat.press(createGroup, { name: "Design", members: ["gh-bob"] });
  await meet(mac.seat, pad.seat);
  await mac.seat.press(updateGroup, { group, add: ["name:cem"], remove: ["gh-bob"] });
  await pad.seat.press(updateGroup, { group, add: ["name:dana"] });
  await meet(mac.seat, pad.seat);
  for (const one of [mac, pad]) {
    assert.deepEqual(shown(one), [["Design", ["name:cem", "name:dana"]]]);
    assert.deepEqual(one.seat.orbit.me.get(groups, group)?.$.open, []);
  }
});

test("the same group made on two devices while apart is one, with everybody of both", { tags: ["identity.groups"] }, async t => {
  const [mac, pad] = await team(t, "Mac", "iPad") as [One, One];
  await mac.seat.press(createMember, { members: people });
  await meet(mac.seat, pad.seat);
  await mac.seat.press(createGroup, { name: "Design", members: ["gh-bob"] });
  await pad.seat.press(createGroup, { name: "design", members: ["name:cem", "name:cem"] });
  await meet(mac.seat, pad.seat);
  assert.deepEqual(mac.list.groups().map(one => [...one.members].sort()), [["gh-bob", "name:cem"]]);
  assert.deepEqual(shown(mac), shown(pad));
});

test("what an @ took from a group stays as it was then, whatever becomes of the group", { tags: ["identity.groups"] }, async t => {
  const [mac] = await team(t, "Mac") as [One];
  await mac.seat.press(createMember, { members: people });
  const { group } = await mac.seat.press(createGroup, { name: "Design", members: ["gh-bob", "name:cem"] });
  const [then] = mac.list.groups();
  await mac.seat.press(updateGroup, { group, name: "Looks", add: ["name:dana"], remove: ["gh-bob"] });
  assert.deepEqual([then!.name, [...then!.members].sort()], ["Design", ["gh-bob", "name:cem"]]);
  assert.deepEqual(shown(mac), [["Looks", ["name:cem", "name:dana"]]]);
  await mac.seat.press(updateMember, { person: "name:dana", left: true });
  assert.deepEqual(shown(mac), [["Looks", ["name:cem"]]], "nobody mentions somebody who has left");
  await mac.seat.press(updateMember, { person: "name:dana", left: false });
  assert.deepEqual(shown(mac), [["Looks", ["name:cem", "name:dana"]]]);
});

test("a name never stands for a group and a person at once, and a name that is free again can be used", { tags: ["identity.groups", "identity.members"] }, async t => {
  const [mac] = await team(t, "Mac") as [One];
  await mac.seat.press(createMember, { members: people });
  const { group } = await mac.seat.press(createGroup, { name: "Design", members: [] });
  for (const [name, code] of [["Bob", "taken"], ["BOB", "taken"], ["design", "taken"], ["everyone", "everyone"], ["a/b", "shape"]] as const) await no(mac, createGroup, { name, members: [] }, code);
  await no(mac, createMember, { members: [{ name: "Design" }] }, "taken");
  await no(mac, updateMember, { person: "gh-bob", name: "design" }, "taken");
  await assert.rejects(mac.seat.press(join, { name: "Design" }), { code: "taken" });
  await mac.seat.press(updateGroup, { group, name: "DESIGN" });
  await mac.seat.press(updateGroup, { group, name: "Looks" });
  const again = await mac.seat.press(createGroup, { name: "Design", members: ["gh-bob"] });
  assert.notEqual(again.group, group);
  await drop(mac, again.group);
  assert.deepEqual(shown(mac), [["Looks", []]]);
  await mac.seat.press(createGroup, { name: "Design", members: ["name:cem"] });
  assert.deepEqual(shown(mac), [["Design", ["name:cem"]], ["Looks", []]]);
});

test("my agent makes, changes and deletes a group at once, and each act can be undone", { tags: ["identity.groups"] }, async t => {
  const [mac] = await team(t, "Mac") as [One], agent = mac.seat.orbit.as({ person: mac.seat.person, agent: { id: "bot" } }, "agent");
  await mac.seat.press(createMember, { members: people });
  const { out: { group } } = await agent.call(createGroup, { name: "Design", members: ["gh-bob"] });
  const { act: changed } = await agent.call(updateGroup, { group, add: ["name:cem"] });
  await agent.call(undo, { act: changed! });
  assert.deepEqual(shown(mac), [["Design", ["gh-bob"]]]);
  const { act: gone } = await drop(mac, group);
  assert.deepEqual(shown(mac), []);
  await mac.seat.orbit.me.call(undo, { act: gone! });
  assert.deepEqual(shown(mac), [["Design", ["gh-bob"]]]);
  await no(mac, updateGroup, { group: "group:nowhere", name: "Else" }, "no-group");
});

test("alone there is no group and none can be made", { tags: ["identity.groups"] }, async t => {
  const seat = await Seat.at("Mac");
  t.after(() => seat.orbit.close());
  await assert.rejects(seat.press(createGroup, { name: "Design", members: [] }), { code: "off" });
});
