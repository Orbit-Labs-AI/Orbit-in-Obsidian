import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createDecision, decisionModule, decisions, defaultTieBreaker, getDecision, quickDecision, requestDecision, setTieBreaker, updateDecision,
  type DecisionKey,
} from "../../../src/contracts/decision.ts";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { detailModule } from "../../../src/contracts/detail.ts";
import { getBlocks } from "../../../src/contracts/docmodel.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import { members, type Member, type Members } from "../../../src/contracts/identity.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { taskModule } from "../../../src/contracts/task.ts";
import { contract, give, implement, offer, updateSettings, type Module, type Of, type Operation, type Options, type Setup } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { screens, type Screens } from "../../../src/ui/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { Desk, DELTA } from "../docmodel/desk.ts";
import { only } from "../task/fixture.ts";
import { Clock } from "./fixture.ts";

const bob: Member = { key: "bob", name: "Bobby", also: ["B"], ids: ["bob", "earlier"], hue: 0, me: false, left: false, stands: "confirmed" };
let roster: Member[] = [bob];
const directory: Members = {
  list: () => roster, of: id => roster.find(person => person.ids.includes(id)) ?? null,
  groups: () => [], folder: () => null,
};
const of = contract({ id: "identity", points: [members], gives: [give(members, { id: "identity.members", feature: "identity.members", data: {} })] });
const identity: Module = { of, load: async () => ({ default: implement(of, () => ({ gives: { "identity.members": directory } })) }) };
const live = [...modules.filter(one => one.of.id !== "identity"), identity];
const told: string[] = [];
const surface = { get here() { told.push("here"); return { host: { life: { ended: true } } }; } } as unknown as Screens;

class Team extends Device {
  readonly noticed: boolean;
  constructor(world: World, parts: readonly Module[], person: string, noticed = false) { super(world, parts, person); this.noticed = noticed; }
  override setup(): Setup {
    const base = super.setup();
    return { ...base, workspace: { kind: "team" as const, name: "Press" }, ...this.noticed && { services: [...base.services!, offer(screens, surface)] } };
  }
}

async function team() {
  const world = new Clock(77), hub = new Hub(world);
  const open = async (person: string, noticed = false) => {
    const device = new Team(world, live, person, noticed);
    const orbit = await device.open(), { me } = orbit;
    for (const { of } of live.filter(one => one.of.id === "access")) await world.finish(orbit.part(of.id).start());
    await world.finish(orbit.part("decision").start());
    const call = <I, O>(op: Operation<I, O>, input: NoInfer<I>, options: Options = {}) => world.finish(me.call(op, input, { press: orbit.press(), ...options }));
    const get = async (key: DecisionKey) => (await call(getDecision, { decision: key })).out;
    return { device, orbit, me, call, get };
  };
  const a = await open("ann"), b = await open("bob");
  const meet = async () => { for (const { device } of [a, b, a, b]) await world.finish(hub.meet(device, "git")); };
  const ask = async (settings: Partial<Of<typeof createDecision.input>> = {}) =>
    (await a.call(createDecision, { question: "Which press?", options: [{ words: "A" }, { words: "B" }], voters: ["ann", "bob"], ...settings })).out.decisions[0]!;
  const close = async () => { await a.device.close(); await b.device.close(); };
  return { world, hub, open, a, b, meet, ask, close };
}

test("a team default that no longer names a confirmed member never blocks creating a decision", { tags: ["decision.tie-breaker"] }, async t => {
  const { a, ask, close } = await team();
  t.after(close);
  roster = [bob];
  a.orbit.setRole("maintainer");
  await a.call(setTieBreaker, { tieBreaker: "bob" });
  roster = [{ ...bob, left: true }];
  const draft = await ask();
  assert.equal(a.me.get(decisions, draft)!.tieBreaker, null);
  assert.equal((await a.get(draft)).poll?.tieBreaker, "ann");
  const opened = await ask({ open: true });
  assert.equal(a.me.get(decisions, opened)!.tieBreaker, null);
  await a.call(updateSettings, { for: "team", set: { [defaultTieBreaker.id]: "Bobby" } });
  const unknown = await ask({ open: true });
  assert.equal(a.me.get(decisions, unknown)!.tieBreaker, null);
  for (const id of ["a/b", " bob", ""]) {
    await assert.rejects(a.call(createDecision, { question: "Which paper?", options: [{ words: "A" }, { words: "B" }], tieBreaker: id }), only("voting-rules"));
    await assert.rejects(a.call(updateDecision, { decision: draft, rules: { tieBreaker: id } }), only("voting-rules"));
  }
  await assert.rejects(a.call(setTieBreaker, { tieBreaker: "bob" }), only("voting-rules"));
  await assert.rejects(a.call(setTieBreaker, { tieBreaker: "Bobby" }), only("voting-rules"));
  roster = [bob];
  await a.call(updateSettings, { for: "team", set: { [defaultTieBreaker.id]: "bob" } });
  assert.equal(a.me.get(decisions, await ask())!.tieBreaker, "bob");
});

test("a maintainer hears once about each stale default, other members never", { tags: ["decision.tie-breaker"] }, async t => {
  const { world, hub, open, close } = await team();
  const keeper = await open("ann", true), member = await open("carl");
  t.after(async () => { await keeper.device.close(); await member.device.close(); await close(); });
  roster = [bob];
  keeper.orbit.setRole("maintainer");
  await keeper.call(setTieBreaker, { tieBreaker: "bob" });
  for (const { device } of [keeper, member, keeper, member]) await world.finish(hub.meet(device, "git"));
  roster = [{ ...bob, left: true }];
  told.length = 0;
  const make = (who: typeof keeper) => who.call(createDecision, { question: "Which press?", options: [{ words: "A" }, { words: "B" }] });
  await make(member);
  assert.deepEqual(told, []);
  await make(keeper);
  await make(keeper);
  assert.equal(told.length, 1);
  await keeper.call(updateSettings, { for: "team", set: { [defaultTieBreaker.id]: "Bobby" } });
  await make(keeper);
  assert.equal(told.length, 2);
});

const noteModules: readonly Module[] = [
  { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
  { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") },
  { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
  { of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") },
  { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") },
];

test("a quick decision and a requested decision are made although the team default has gone stale", { tags: ["decision.tie-breaker", "decision.quick", "decision.request"] }, async t => {
  const raw = "Which paper?\r\n- Smooth\r\n- Rough\r\n\r\nReduce the bid by 8 percent? #decision\r\n";
  class Notes extends Desk {
    override setup() { return { ...super.setup(), workspace: { kind: "team" as const, name: "Press" } }; }
  }
  const one = new Notes(new World(), undefined, true, noteModules);
  t.after(() => one.close());
  one.pages.files.set(DELTA, raw);
  await one.open();
  for (const id of ["guard", "document", "decision"]) await one.world.finish(one.orbit.part(id).start());
  await one.world.run();
  const me = one.orbit.me;
  await one.finish(me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "Diary" } }, { press: one.orbit.press() }));
  await one.finish(me.call(updateSettings, { for: "team", set: { [defaultTieBreaker.id]: "Bobby" } }, { press: one.orbit.press() }));
  const text = raw.replaceAll("\r\n", "\n"), version = async () => (await one.finish(me.call(getBlocks, { file: DELTA }))).version;
  const made = await one.finish(me.call(quickDecision, { path: DELTA, at: text.indexOf("- Smooth"), end: text.indexOf("\n\n"), since: await version() }));
  assert.equal(made.shown, "placed");
  assert.equal(me.get(decisions, made.decision!)!.tieBreaker, null);
  const asked = await one.finish(me.call(requestDecision, { path: DELTA, at: text.indexOf("Reduce"), since: await version() })).then(out => out, (error: any) => error);
  assert.notEqual(asked?.code, "voting-rules", String(asked));
});
