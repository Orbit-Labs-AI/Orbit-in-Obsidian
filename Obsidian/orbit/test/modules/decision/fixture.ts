import { conclude, createDecision, decisions, getDecision, startVote, vote, type DecisionKey } from "../../../src/contracts/decision.ts";
import { agentEntry, contract, give, implement, type Caller, type Context, type FieldOf, type Module, type Of, type Operation, type Options, type Stay } from "../../../src/kernel/index.ts";
import { members, type Member, type Members } from "../../../src/contracts/identity.ts";
import { mayChangeDecision } from "../../../src/modules/decision/write.ts";
import { modules } from "../../../src/modules/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";

const ann: Member = { key: "ann", name: "Ann", also: [], ids: ["ann"], hue: 0, me: false, left: false, stands: "confirmed" };
const bob: Member = { key: "bob", name: "Bobby", also: ["B"], ids: ["bob"], hue: 0, me: false, left: false, stands: "confirmed" };
const roster: readonly Member[] = [ann, bob];
const directory: Members = {
  list: () => roster, of: id => roster.find(person => person.ids.includes(id)) ?? null,
  groups: () => [], folder: () => null,
};
const identityOf = contract({ id: "identity", points: [members], gives: [give(members, { id: "identity.members", feature: "identity.members", data: {} })] });
const identity: Module = { of: identityOf, load: async () => ({ default: implement(identityOf, () => ({ gives: { "identity.members": directory } })) }) };

export class Clock extends World {
  override run(until = this.now + 300) { return super.run(until); }
}

/** Keeps some decisions from one person, as a rule for private records does. */
export function hides(from: string, keys: ReadonlySet<string>): Module {
  const of = contract({ id: "secrets", name: { zh: "秘密", en: "Secrets" }, guards: true, reads: [decisions] });
  return { of, load: async () => ({ default: implement(of, () => ({ guard: {
    sees: (by, collection, key) => by.person !== from || collection.id !== decisions.id || !keys.has(key), may: () => ({ yes: true }),
  } })) }) };
}

/** Asks the rule as the guard does: with what stands, who wrote it, who acts and when. */
export const asks = (me: Stay, key: DecisionKey, now: number, solo = false) => {
  const before = me.get(decisions, key)!, wrote = (field: FieldOf<typeof decisions>, member?: string) => me.wrote(decisions, key, field, member);
  return (by: Partial<Parameters<typeof mayChangeDecision>[1]> & { person: string }, field: FieldOf<typeof decisions>, value?: unknown) =>
    mayChangeDecision({ is: "change", before, wrote, field, new: value, other: () => null }, { solo, maintains: false, restores: false, now, ...by }).yes;
};

/** Lets an agent in on the way that AlphainO takes. */
export function hands() {
  let context: Context | undefined;
  const of = contract({ id: "tool", name: { zh: "代办", en: "Hands" }, uses: [agentEntry] });
  const module: Module = { of, load: async () => ({ default: implement(of, given => { context ??= given; return {}; }) }) };
  return { module, open: (from: Caller, at?: "own-chat") => context!.use(agentEntry).open({
    from, ...at && { answer: { at } }, agent: { id: "alphaino" }, signal: new AbortController().signal, bounds: () => ({ yes: true }),
  }) };
}

export async function desk(settings: Partial<Of<typeof createDecision.input>> = {}, more: readonly Module[] = []) {
  const world = new Clock(77), hub = new Hub(world), parts = more.some(one => one.of.id === "identity") ? more : [...more, identity],
    all = [...modules.filter(live => !parts.some(stub => stub.of.id === live.of.id)), ...parts];
  class Team extends Device {
    override setup() { return { ...super.setup(), workspace: { kind: "team" as const, name: "Press" } }; }
  }
  const notices: string[] = [];
  let decision: DecisionKey;
  const open = async (person: string, device: Device = new Team(world, all, person, { privacy: { tell: message => notices.push(message.en) } })) => {
    const orbit = await device.open(), { me } = orbit;
    for (const { of } of [...more, ...all.filter(one => one.of.id === "access")]) await world.finish(orbit.part(of.id).start());
    await world.finish(orbit.part("decision").start());
    const call = <I, O>(op: Operation<I, O>, input: NoInfer<I>, options: Options = {}) =>
      world.finish(me.call(op, input, { press: orbit.press(), ...options }));
    const get = async (key = decision) => (await call(getDecision, { decision: key })).out;
    const cast = async (n: number, seen?: Awaited<ReturnType<typeof get>>) => {
      const shown = seen ?? await get();
      return call(vote, { decision: shown.decision, wording: shown.wording, options: [shown.options[n]!.id] }, { expect: shown.revision });
    };
    const end = async (n?: number, seen?: Awaited<ReturnType<typeof get>>) => {
      const shown = seen ?? await get();
      return call(conclude, { decision: shown.decision, wording: shown.wording, review: shown.revision,
        ...n !== undefined && { outcome: [shown.options[n]!.id], reason: "Faster", again: "2027-12-31" } }, { expect: shown.revision });
    };
    return { device, orbit, me, call, get, cast, end };
  };
  const a = await open("ann"), b = await open("bob");
  const meet = async (left = a, right = b) => {
    for (const { device } of [left, right, left, right]) await world.finish(hub.meet(device, "git"));
  };
  const ask = async (settings: Partial<Of<typeof createDecision.input>> = {}) => (await a.call(createDecision, {
    question: "Which press?", options: [{ words: "A" }, { words: "B" }], voters: ["ann", "bob"], ...settings,
  })).out.decisions[0]!;
  decision = await ask(settings);
  await meet();
  const start = async (closes?: Of<typeof startVote.input>["closes"]) => { await a.call(startVote, { decision, ...closes !== undefined && { closes } }); await meet(); };
  return { a, b, decision, world, meet, open, start, ask, notices };
}
