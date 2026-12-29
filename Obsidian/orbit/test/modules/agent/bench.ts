import {
  agentModule, BUILT_IN, drivers, requests, requestsBy, type Driver, type Handoff, type Terms, type Why,
} from "../../../src/contracts/agent.ts";
import { asks, type Ask, type Instruction, type NewRequest } from "../../../src/contracts/mention.ts";
import {
  collection, contract, give, implement, key, operation, shape, text, writes, type Context, type Gesture, type Key, type Module, type Orbit, type Tx,
} from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";

export const TASK = "task:labels" as Key;
const replies = collection({ id: "sample.replies", feature: "sample.reply", key: { reply: key("reply") }, fields: { text: text(1_000), of: text(400) } });
export const reply = operation({
  id: "sample.reply", feature: "sample.reply", does: "write", agent: "may",
  name: { zh: "回答", en: "Reply" }, what: { zh: "写下回答。", en: "Writes an answer." },
  input: shape({ of: text(400), text: text(1_000) }), output: shape({ reply: key("reply") }),
  writes: [writes(replies, { create: true })],
  says: () => "reply",
});

export const instruction: Instruction = {
  key: "comment-1", asker: "ada", words: "@{AlphainO} How many labels?", names: [], to: [{ agent: { person: "ada", agent: BUILT_IN }, wish: null }],
  about: [{ on: { to: "item", item: TASK }, seen: "r1", words: "Order the labels", why: "here" }], answer: "reply",
};

export class Program implements Driver {
  current: Terms = { model: "small-1", thinking: null, account: "account-1", destination: "models.example", seal: "seal-1" };
  readonly runs: Handoff[] = [];
  asked = 0;
  context!: Context;
  terms: Driver["terms"] = async () => { this.asked++; return { ...this.current }; };
  work = (handoff: Handoff): Promise<Why | null> => this.answer(handoff);
  run(handoff: Handoff): Promise<Why | null> { this.runs.push(handoff); return this.work(handoff); }
  say(handoff: Handoff, signal: AbortSignal): Promise<Key> {
    return this.context.work.run({ lane: "now", signal }, async caller =>
      (await caller.call(reply, { of: handoff.request, text: "12" }, { key: handoff.request + "/reply", signal })).out.reply);
  }
  async answer(handoff: Handoff): Promise<null> {
    await handoff.publish(signal => this.say(handoff, signal));
    return null;
  }
}

const programModule = (id: string, program: Program, agent: string): Module => {
  const of = contract({
    id, collections: id === "sample" ? [replies] : [], operations: id === "sample" ? { reply } : {},
    gives: [give(drivers, { id: `${id}.driver`, feature: "agent.request", data: { agent } })],
  });
  return { of, load: async () => ({ default: implement(of, context => {
    program.context = context;
    return { gives: { [`${id}.driver`]: program }, operations: id === "sample" ? { reply(tx: Tx, { of, text }: { of: string; text: string }) { return { reply: tx.create(replies, { of, text }) }; } } : {} } as never;
  }) }) };
};
const agentPart: Module = { of: agentModule, load: () => import("../../../src/modules/agent/index.ts") };

export class Bench {
  readonly world: World;
  readonly device: Device;
  readonly program = new Program();
  orbit!: Orbit;

  constructor({ seed = 1, programs = 1, agent = BUILT_IN, more = [] }: { seed?: number; programs?: 0 | 1 | 2; agent?: string; more?: readonly Module[] } = {}) {
    this.world = new World(seed);
    const given = [programModule("sample", this.program, agent), programModule("other", new Program(), agent)].slice(0, programs);
    this.device = new Device(this.world, [agentPart, ...given, ...more], "ada");
  }
  async open(): Promise<this> {
    this.orbit = await this.device.open();
    this.orbit.me.live(requests, {}, () => undefined);
    return this;
  }
  async again(): Promise<this> { await this.device.close(); return this.open(); }

  async soon<T>(work: PromiseLike<T>, ms = 2_000): Promise<T> {
    let result: { value: T } | { error: unknown } | undefined;
    work.then(value => { result = { value }; }, (error: unknown) => { result = { error }; });
    await this.world.run(this.world.now + ms);
    if (!result) throw new Error("the work has not ended in time");
    if ("error" in result) throw result.error;
    return result.value;
  }
  pass(ms = 2_000): Promise<void> { return this.world.run(this.world.now + ms); }

  port(press: () => Gesture | undefined = () => this.orbit.press()) { return requestsBy(this.orbit.me, press); }
  rows() { return [...this.orbit.me.all(requests)]; }
  row(request: Ask["request"]) { return this.orbit.me.get(requests, request); }
  replies() { return [...this.orbit.me.all(replies)]; }

  request(change: Partial<Instruction> = {}, days = 7): NewRequest {
    const [ask] = asks({ ...instruction, ...change });
    return { ask: ask!, until: new Date(Date.UTC(2026, 11, 29 + days)).toISOString() };
  }
  async sealed(request: NewRequest): Promise<string> {
    const offered = await this.soon(this.port().offer(request));
    if ("cannot" in offered) throw new Error(`cannot: ${offered.cannot}`);
    return offered.seal;
  }
  async send(request: NewRequest = this.request()): Promise<NewRequest> {
    const sent = await this.soon(this.port().create(request, await this.sealed(request)));
    if (sent !== null) throw new Error(`refused: ${sent}`);
    return request;
  }
}
