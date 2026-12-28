import { test } from "node:test";
import assert from "node:assert/strict";
import { agree, stopWaiting, collection, contract, questions, flag, implement, list, maybe, operation, resolveConflict, shape, text, undo, updateSettings, writes, type Module } from "../../../src/kernel/index.ts";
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
  await assert.rejects(world.finish(orbit.as(helper, "mcp").call(finish, { id: key })), { code: "person-only" });
  const { act } = await world.finish(me.call(finish, { id: key }));
  await settle(world, orbit.as(helper, "mcp").call(undo, { act: act! }));
  assert.notEqual(orbit.me.get(notes, key)!.status, "accepted");
});

test("a yes is for one agent, request and plan, and the resulting act names it", async () => {
  const { world, orbit, me, make } = await start(), id = await make(), agent = orbit.as(helper, "mcp");
  await assert.rejects(world.finish(agent.call(stamp, { id }, { key: "here" })), { code: "ask-first" });
  const question = [...me.all(questions)][0]!;
  assert.equal(question.by.agent?.id, helper.agent.id);
  const yes = await world.finish(me.call(agree, { question: question.key }, { press: orbit.press() }));
  assert.ok(yes.act);
  await world.run(world.now + 10_000);
  const options = { key: "here", plan: question.plan.seal };
  const other = orbit.as({ person: helper.person, agent: { id: "other" } }, "mcp");
  await assert.rejects(world.finish(other.call(stamp, { id }, options)), { code: "plan-changed" });
  await assert.rejects(world.finish(agent.call(stamp, { id }, { ...options, key: "there" })), { code: "plan-changed" });
  const done = await world.finish(agent.call(stamp, { id }, options));
  assert.equal((await world.finish(orbit.store.log.find(done.act!)))!.cause, yes.act);
  assert.equal(me.get(notes, id)!.at, question.at);
  assert.equal([...me.all(questions)].length, 0);
  await assert.rejects(world.finish(me.call(agree, { question: question.key }, { press: orbit.press() })));
});

test("undo keeps a later title when its missing predecessor has been skipped", async () => {
  const { world, orbit, me, make } = await start(), id = await make(), missing = "missingtitle.1";
  const later = await world.finish(orbit.store.commit({ by: me.by, via: "window", op: rename.id,
    do: [{ in: notes.id, id, seen: [missing], over: { title: [missing] }, set: { title: "Monday" } }] }));
  await world.finish(me.call(stopWaiting, { of: notes.id, key: id }));
  const result = await world.finish(me.call(undo, { act: later.act }));
  assert.deepEqual(result.out, { undone: 0, kept: [`${notes.id}/${id}/title`] });
  assert.equal(result.act, undefined);
  assert.ok(orbit.store.table(notes).heads(id, "title").some(h => h.value === "Monday"));
});

test("undo cannot collapse a settlement into the first of two rival titles; both can be chosen again", async () => {
  const { world, orbit, me, make } = await start(), id = await make(), first = me.get(notes, id)!.$.last.act;
  const write = (title: string) => world.finish(orbit.store.commit({ by: me.by, via: "window", op: rename.id,
    do: [{ in: notes.id, id, seen: [first], over: { title: [first] }, set: { title } }] }));
  const monday = await write("Monday"), friday = await write("Friday");
  const choose = (take: string) => world.finish(me.call(resolveConflict, { of: notes.id, key: id, field: "title", take }, { expect: me.get(notes, id)!.$.revision }));
  const settled = await choose(friday.act);
  const result = await world.finish(me.call(undo, { act: settled.act! }));
  assert.deepEqual(result.out, { undone: 0, kept: [`${notes.id}/${id}/title`] });
  assert.match(result.plan!.says.en, /Monday/);
  assert.match(result.plan!.says.en, /Friday/);
  assert.equal(me.get(notes, id)!.title, "Friday");
  await choose(monday.act);
  assert.equal(me.get(notes, id)!.title, "Monday");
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

test("one drag judges the card and both subtasks with one press, or names the stale subtask and writes none", async () => {
  const id = text(50), card = collection({ id: "card.items", feature: "card.drag", key: { id }, fields: { title: text(50), done: maybe(flag()) }, countsFor: { done: ["title"] } });
  const base = { feature: "card.drag", name: words("card"), what: words("card"), says: () => "card", does: "write" } as const;
  const put = operation({ ...base, id: "card.put", input: shape({ id, title: text(50) }), agent: "may", writes: [writes(card, { create: true, fields: ["title"] })] });
  const judge = operation({ ...base, id: "card.judge", input: shape({ id }), agent: "never", writes: [writes(card, { fields: ["done"] })] });
  const move = operation({ ...base, id: "board.move", input: shape({ ids: list(id, 10) }), agent: "never", writes: [], with: [judge] });
  const owner = contract({ id: "card", collections: [card], operations: { put, judge } });
  const board = contract({ id: "board", needs: [owner], operations: { move } });
  const { world, orbit, me } = await start([
    { of: owner, load: async () => ({ default: implement(owner, () => ({ operations: {
      put(tx, { id, title }) { if (tx.get(card, id)) tx.change(card, id, { title }); else tx.create(card, { title }, { key: id }); },
      judge(tx, { id }) { tx.change(card, id, { done: true }); },
    } })) }) },
    { of: board, load: async () => ({ default: implement(board, () => ({ operations: {
      move(tx, { ids }) { for (const id of ids) tx.do(judge, { id }); },
    } })) }) },
  ]);
  const ids = ["parent", "first", "second"];
  for (const id of ids) await world.finish(me.call(put, { id, title: id }));
  const drawn = () => ids.map(id => me.get(card, id)!.$.revision);
  const expect = drawn();
  await world.finish(me.call(put, { id: "second", title: "edited" }));
  await assert.rejects(world.finish(me.call(move, { ids }, { press: orbit.press() })), { code: "unseen" });
  await assert.rejects(world.finish(me.call(move, { ids }, { expect: expect.slice(0, 2), press: orbit.press() })), { code: "unseen" });
  await assert.rejects(world.finish(me.call(move, { ids }, { expect, press: orbit.press() })), (e: any) => e.code === "changed" && JSON.stringify(e.detail).includes("second"));
  assert.ok(ids.every(id => !me.get(card, id)!.done));
  await world.finish(me.call(move, { ids }, { expect: drawn(), press: orbit.press() }));
  assert.ok(ids.every(id => me.get(card, id)!.done));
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
