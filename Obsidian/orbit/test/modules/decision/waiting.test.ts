import { test } from "node:test";
import assert from "node:assert/strict";
import { conclude, createDecision, getDecision, reword, startVote, vote } from "../../../src/contracts/decision.ts";
import { listWaiting, waiting, type WaitingSource } from "../../../src/contracts/inbox.ts";
import { modules } from "../../../src/modules/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { only } from "../task/fixture.ts";

async function inbox(team: boolean) {
  const world = new class extends World {
    override run(until = this.now + 50) { return super.run(until); }
  }(123);
  const device = new Device(world, modules, "ann"), setup = device.setup();
  if (team) device.setup = () => ({ ...setup, workspace: { kind: "team", name: "Editors" } });
  const orbit = await device.open(), me = orbit.me;
  await world.finish(orbit.part("decision").start());
  let source: WaitingSource | undefined;
  const stop = me.items(waiting, items => { source = items.find(i => i.id === "decision.waiting")?.code; });
  await world.run();
  stop();
  assert.ok(source, "decisions contribute what waits for me");
  const take = source, read = async () => {
    const expected = await take.read(me);
    const actual = (await world.finish(me.call(listWaiting, {}))).out.entries.filter(x => x.source === "decision.waiting");
    assert.deepEqual(actual.map(e => e.item), expected.entries.map(e => e.item));
    return expected;
  };
  const by = team ? me : orbit.as({ person: me.me, agent: { id: "helper" } }, "agent");
  const decision = (await world.finish(by.call(createDecision, { question: "Which press?", options: [{ words: "North" }, { words: "South" }] }))).out.decisions[0]!;
  const get = async () => (await world.finish(me.call(getDecision, { decision }))).out;
  return { me, orbit, world, decision, get, source: take, read, press: () => orbit.press() };
}

test("an Inbox vote is bound to the displayed wording, requires a press, and disappears on success", { tags: ["decision.reminders","decision.vote"] }, async () => {
  const { me, world, decision, get, read, source, press } = await inbox(true);
  const draft = (await read()).entries[0]!;
  assert.equal(draft.kind, "decide");
  await world.finish(me.call(startVote, { decision }, { press: press() }));
  const [before] = (await read()).entries;
  assert.notEqual(before!.round, draft.round);
  const steps = (entry: typeof draft) => source.steps!({ ...entry, source: "decision.waiting", read: false, until: null }, me);
  const cast = steps(before!)[1]!.act({ words: "", along: [] });
  assert.equal(cast.by.id, vote.id);
  const send = (event = false) => world.finish(me.call(cast.by, cast.input, { expect: cast.expect, ...event && { press: press() } }));
  await assert.rejects(send(), only("person-only"));
  await world.finish(me.call(reword, { decision, wording: (await get()).wording, question: "Which one is faster?" }, { press: press() }));
  assert.equal(steps(before!).length, 0);
  await assert.rejects(send(true), only("reworded"));
  const current = steps((await read()).entries[0]!)[1]!.act({ words: "", along: [] });
  await world.finish(me.call(current.by, current.input, { expect: current.expect, press: press() }));
  assert.equal((await read()).entries.length, 0);
  assert.equal((await get()).poll!.ballots[0]!.labels[0], "South");
});

test("nobody unknown is asked to vote, and a replaced vote offers no answer", { tags: ["decision.reminders","decision.rights"] }, async () => {
  const { me, orbit, world, decision, get, read, source, press } = await inbox(true);
  await world.finish(me.call(startVote, { decision }, { press: press() }));
  const [entry] = (await read()).entries;
  assert.equal(entry!.private, false);
  const stranger = await world.finish(orbit.as({ person: "unknown" }, "window").call(listWaiting, {}));
  assert.deepEqual(stranger.out.entries.filter(one => one.source === "decision.waiting"), []);
  const steps = async () => source.steps!({ ...entry!, revision: (await get()).revision, source: "decision.waiting", read: false, until: null }, me);
  assert.equal((await steps()).length, 2);
  await world.finish(me.call(createDecision, { question: "Which one instead?", replaces: [decision] }));
  assert.equal((await steps()).length, 0);
});

test("a question prepared by my agent leaves the Inbox on decision and returns before the day to look again", { tags: ["decision.reminders","decision.again"] }, async () => {
  const { me, world, decision, get, read, press } = await inbox(false);
  const before = (await read()).entries[0]!;
  assert.equal(before.from!.agent, "helper");
  const { wording } = await get();
  const answer = { decision, wording, words: "South", again: "2027-03-20" };
  await world.finish(me.call(conclude, answer, { press: press() }));
  const done = await read();
  assert.equal(done.entries.length, 0);
  assert.equal(done.next, new Date("2027-03-17T00:00:00").toISOString());
  await world.run(Date.parse(done.next!));
  const near = await read(), [again] = near.entries;
  assert.equal(near.next, new Date("2027-03-20T00:00:00").toISOString());
  await world.run(Date.parse(near.next!));
  assert.equal((await read()).next, new Date("2027-03-21T00:00:00").toISOString());
  assert.notEqual(again!.round, before.round);
  assert.equal(again!.due, "2027-03-20");
});
