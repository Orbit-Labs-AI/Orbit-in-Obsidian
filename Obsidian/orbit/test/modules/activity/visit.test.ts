import assert from "node:assert/strict";
import { test } from "node:test";
import { here, listActivity, markSeen, thisDevice } from "../../../src/contracts/activity.ts";
import { commentOf, comments, createComment, replyTo } from "../../../src/contracts/comment.ts";
import { createTask, deleteTask, tasks } from "../../../src/contracts/task.ts";
import { SigningWorld } from "../../kit/world/signing-world.ts";
import { World } from "../../kit/world/world.ts";
import { forged, join, SignedSeat, sync } from "../identity/signed-seats.ts";
import { only } from "../task/fixture.ts";
import { activity, comment, desk, HOUR, note, two, type Asked } from "./fixture.ts";

const quick = { timeout: 45_000 };

test("new is what has come since the last visit, also what was made before it; one’s own hand here is never new", { ...quick, tags: ["activity.visit"] }, async () => {
  const { world, mac, phone, meet } = await two();
  await mac.me(createTask, { title: "Seen" });
  assert.equal((await mac.list()).lines[0]!.fresh, false, "nothing is new on the first visit");
  await phone.me(createTask, { title: "Written on the train" });
  world.now += HOUR;
  await mac.seen();
  world.now += HOUR;
  await mac.me(createTask, { title: "My own" });
  await mac.agent(createTask, { title: "By my agent" });
  await meet();
  const fresh = (await mac.list({ period: "fresh", each: true })).lines;
  assert.deepEqual(fresh.map(one => [one.title, one.from]), [["By my agent", "here"], ["Written on the train", "mine"]]);
  await mac.seen();
  assert.deepEqual((await mac.list({ period: "fresh" })).lines, []);
  assert.ok(mac.orbit.me.get(here, thisDevice)?.visited);
  await phone.list();
  assert.equal(phone.orbit.me.get(here, thisDevice), undefined, "the visit belongs to the device");
});

test("alone nobody else is ever named; in a team each stands under his own name, an agent with whom he works for", { ...quick, tags: ["activity.timeline"] }, async () => {
  const solo = await two();
  await solo.phone.me(createTask, { title: "On the phone" });
  await solo.meet();
  assert.deepEqual((await solo.mac.list()).lines.map(one => [one.by, one.from]), [[{ person: "ada", agent: null }, "mine"]]);
  const { mac, phone, meet } = await two(true);
  await phone.me(createTask, { title: "By Bo" });
  await phone.agent(createTask, { title: "By Bo’s agent" });
  await meet();
  const { lines, who } = await mac.list({ each: true });
  assert.deepEqual(lines.map(one => [one.title, one.by, one.from]), [["By Bo’s agent", { person: "gh-bo", agent: "alphaino" }, "others"], ["By Bo", { person: "gh-bo", agent: null }, "others"]]);
  assert.deepEqual(who.map(one => one.id).sort(), ["gh-bo", "gh-bo/alphaino"]);
});

test("in a team a line names whom its proof names: the founder for what stood there before, and nobody for what nobody has signed", { ...quick, tags: ["activity.timeline"] }, async t => {
  const world = new SigningWorld(4131), kit = [comment, activity], alone = await SignedSeat.at(world, "Ann", kit, false);
  const { thread } = await alone.call(createComment, { on: { item: note }, text: "Before the team" });
  const ann = await alone.inTeam(), bob = await SignedSeat.at(world, "Bob", kit);
  t.after(async () => { await ann.close(); await bob.close(); });
  await join(ann, bob);
  await bob.call(replyTo, { thread, text: "By Bob" });
  await sync(ann, bob);
  const told = async (seat: SignedSeat, asked: Asked = {}) => (await seat.call(listActivity, { each: true, git: false, ...asked })).lines
    .filter(one => one.part).map(one => [one.title, one.by?.person ?? null, one.from, one.concerns]);
  const before = ["Before the team", ann.person, "here", false], byBob = ["By Bob", bob.person, "others", true];
  assert.deepEqual(await told(ann), [byBob, before]);
  assert.deepEqual(await told(bob), [["By Bob", bob.person, "here", false], ["Before the team", ann.person, "others", false]]);
  const lie = (seat: SignedSeat, writer: string, text: string) =>
    forged(seat, writer, replyTo.id, { in: comments.id, id: commentOf(writer), made: true, seen: [], set: { thread, said: { text, names: [] } } });
  world.now += HOUR;
  await ann.receive(lie(bob, "forgedforbob", "Not by Bob"), lie(ann, "forgedforann", "Not by Ann"));
  const lies = [["Not by Bob", null, "others", false], ["Not by Ann", null, "others", false]];
  assert.deepEqual((await told(ann)).slice(2), [byBob, before]);
  assert.deepEqual((await told(ann)).slice(0, 2).sort(), lies.sort(), "the line stays, and nobody is named");
  assert.deepEqual(await told(ann, { concerns: true }), [byBob]);
  assert.deepEqual(await told(ann, { who: [bob.person] }), [byBob]);
  assert.deepEqual(await told(ann, { who: ["me"] }), [before]);
});

test("what is private stands here with a mark and never in an answer to an agent", { ...quick, tags: ["activity.timeline"] }, async () => {
  const world = new World(9), { me, agent, list, orbit } = await desk(world);
  await me(createTask, { title: "For all" });
  const { would, out: { tasks: [secret] } } = await world.finish(orbit.me.call(createTask, { title: "Ask the doctor" }, { dry: true }));
  await world.finish(orbit.store.commit({ by: orbit.me.by, via: orbit.me.via, op: createTask.id, do: would! }, undefined, undefined, true));
  assert.deepEqual((await list({ each: true })).lines.map(one => [one.title, one.private]), [["Ask the doctor", true], ["For all", false]]);
  await me(deleteTask, { tasks: [secret!] }, { expect: orbit.me.get(tasks, secret!)!.$.revision });
  assert.deepEqual((await list({ each: true })).lines.map(one => one.private), [true, true, false], "also when it is gone");
  const heard = await agent(listActivity, { each: true });
  assert.deepEqual([heard.lines.map(one => one.title), heard.arrived, JSON.stringify(heard).includes("doctor")], [["For all"], "", false]);
});

test("an agent can’t say that the person has seen something", { ...quick, tags: ["activity.visit"] }, async () => {
  const { agent, list, orbit } = await desk(new World(12));
  await assert.rejects(agent(markSeen, { arrived: (await list()).arrived }), only("not-looked"));
  assert.equal(orbit.me.get(here, thisDevice), undefined);
});

test("whoever has looked while there was nothing yet finds the first thing marked", { ...quick, tags: ["activity.visit"] }, async () => {
  const world = new World(12), { list, seen, agent, me } = await desk(world);
  await seen();
  world.now += HOUR;
  await agent(createTask, { title: "The first one" });
  await me(createTask, { title: "My own" });
  assert.deepEqual((await list({ each: true })).lines.map(one => [one.title, one.fresh]), [["My own", false], ["The first one", true]]);
});
