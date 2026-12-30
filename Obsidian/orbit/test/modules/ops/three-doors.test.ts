import assert from "node:assert/strict";
import { test } from "node:test";
import { agentEntry, command, contract, Refusal, undo, ways as waysPoint, type Asked, type Context, type May, type Module } from "../../../src/kernel/index.ts";
import { plans, runSteps, toolModule } from "../../../src/contracts/tool.ts";
import { modules } from "../../../src/modules/index.ts";
import { goes, type AnyWay, type Offers } from "../../../src/ui/shell/ways.ts";
import { add, desk, deskModule, drive, notes, rename, words } from "../../kernel/review/desk.ts";
import { Device, World } from "../../kit/world/world.ts";

test("one edit of one record through the page button, the Obsidian command and the agent's change is the same before and after a right is withdrawn, and Undo takes back exactly that edit", { tags: ["ops.edit-verdict", "ops.undo", "ops.check-access"] }, async t => {
  const refused = { en: "Only a maintainer may change this note.", zh: "只有维护者可以修改这条笔记。" };
  let allowed = true;
  const guard: Module = drive(contract({ id: "desk-guard", guards: true }), () => ({ guard: {
    sees: () => true,
    may: ({ operation }: Asked): May => operation === rename && !allowed ? { yes: false, code: "not-allowed", says: refused } : { yes: true },
  } }));
  let context!: Context;
  const host: Module = drive(contract({ id: "agent", name: words("agent"), uses: [agentEntry] }), given => { context = given; return {}; });
  const tool = modules.find(({ of }) => of === toolModule);
  assert.ok(tool, "the installed tool module owns the agent change path");
  const world = new World(31);
  const device = new Device(world, [{ of: { ...desk, gives: [command(rename)] }, load: deskModule.load }, tool, host, guard], "ada");
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.part("desk").start());
  await world.finish(orbit.part("tool").start());
  await world.finish(orbit.part("agent").start());
  const { me } = orbit;
  const make = async (title: string) => (await world.finish(me.call(add, { title }))).out.id;
  const target = await make("First"), other = await make("Other");
  let ways: readonly AnyWay[] = [];
  me.items(waysPoint, items => { ways = items; });
  const way = ways.find(({ data }) => data.kind === "command");
  assert.ok(way, "the command way is registered");
  const entry = context.use(agentEntry), stop = new AbortController(), stayEnd = new AbortController();
  t.after(() => { stop.abort(); stayEnd.abort(); });
  const run = entry.open({ from: me, agent: { id: "alphaino", session: "run:one" }, signal: stop.signal, bounds: () => ({ yes: true }) });
  const stay = orbit.stay(me, stayEnd.signal);
  const offers: Offers = { orbit, dialogs: [], open: async () => {} };
  const history = () => world.finish(orbit.store.history(notes, target));
  const doors = [
    { name: "button", edit: (title: string) => world.finish(stay.call(rename, { id: target, title }, { expect: me.get(notes, target)!.$.revision, press: orbit.press() })) },
    { name: "command", edit: async (title: string) => {
      const go = goes(offers, way, { id: target, title });
      if (go instanceof Refusal) throw go;
      return world.finish(go(orbit.press()));
    } },
    { name: "change", edit: (title: string) => world.finish(run.call(runSteps, { steps: [{ operation: rename.id, input: { id: target, title }, expect: [me.get(notes, target)!.$.revision] }] }, { key: "change:" + title })) },
  ];
  for (const door of doors) {
    const before = await history();
    await door.edit("Edited");
    assert.equal(me.get(notes, target)?.title, "Edited", door.name + ": the edit was not written");
    assert.equal(me.get(notes, other)?.title, "Other", door.name + ": another record changed");
    const after = await history();
    assert.equal(after.length, before.length + 1, door.name + ": expected exactly one new act on the record");
    assert.equal(after.at(-1)!.op, rename.id, door.name);
    const undone = await world.finish(me.call(undo, { act: after.at(-1)!.act }, { press: orbit.press() }));
    assert.deepEqual(undone.out, { undone: 1, kept: [] }, door.name + ": Undo did not take back exactly this edit");
    assert.equal(me.get(notes, target)?.title, "First", door.name + ": Undo restored another value");
    assert.equal(me.get(notes, other)?.title, "Other", door.name + ": Undo changed another record");
    assert.equal((await history()).at(-1)!.undoes, after.at(-1)!.act, door.name + ": Undo did not record which edit it took back");
  }
  assert.equal([...me.all(plans)].length, 1, "the agent change left one plan");
  allowed = false;
  const before = await history(), revision = me.get(notes, target)!.$.revision;
  const verdict = me.may(rename, { id: target, title: "Withdrawn" });
  assert.equal(verdict.yes, false);
  const answers: { readonly code: string; readonly en: string; readonly zh: string }[] = [];
  for (const door of doors) {
    await assert.rejects(door.edit("Withdrawn"), (error: unknown) => {
      assert.ok(error instanceof Refusal, door.name + ": " + String(error));
      answers.push({ code: error.code, en: error.says.en, zh: error.says.zh });
      return error.code === "not-allowed" && error.says.en === refused.en && error.says.zh === refused.zh;
    }, door.name + ": expected the refusal the interface gives");
  }
  assert.deepEqual(answers, [
    { code: "not-allowed", en: refused.en, zh: refused.zh },
    { code: "not-allowed", en: refused.en, zh: refused.zh },
    { code: "not-allowed", en: refused.en, zh: refused.zh },
  ], "the three doors gave different refusals");
  assert.equal(me.get(notes, target)?.title, "First", "a refused edit was written");
  assert.equal(me.get(notes, target)!.$.revision, revision, "a refused edit changed the record");
  assert.equal((await history()).length, before.length, "a refused edit left an act on the record");
  assert.equal(me.get(notes, other)?.title, "Other", "a refused edit changed another record");
});
