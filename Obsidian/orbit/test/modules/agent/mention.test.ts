import assert from "node:assert/strict";
import { test } from "node:test";
import { installObsidianStub } from "../../ui/rich-field/obsidian-stub.ts";
import { BUILT_IN, type Handoff } from "../../../src/contracts/agent.ts";
import type { PickedItem } from "../../../src/contracts/editor.ts";
import { asking, asks, mentionModule, noWish, recipients, TRIGGER, type Asker, type Instruction, type Known, type Offer, type Outcome, type Requests, type Send, type Stopped, type Wish } from "../../../src/contracts/mention.ts";
import type { Key } from "../../../src/kernel/index.ts";
import type { Around } from "../../../src/modules/mention/ask.ts";
import { createMentionModule } from "../../../src/modules/mention/module.ts";
import { Names } from "../../../src/modules/mention/names.ts";
import { Offers, runsOf } from "../../../src/modules/mention/offers.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { Bench, instruction } from "./bench.ts";

installObsidianStub();
const { goingOf } = await import("../../../src/modules/mention/strip.ts");
const ME = { to: "agent", person: "ada", agent: BUILT_IN } as const;
const COMMENT = "comment:one" as Key, AT = "2026-12-29T00:00:00.000Z", [only] = asks(instruction);
const done = (out: Outcome | Stopped): Outcome => { assert.ok("asked" in out, JSON.stringify(out)); return out; };

class Joint extends Bench {
  readonly questions: string[] = [];
  committed = false;
  asker!: Asker;
  readonly now: { port?: Requests };
  readonly offers: Offers;
  constructor(programs: 0 | 1 = 1) {
    const now: { port?: Requests } = {};
    const offers = new Offers({ offer: request => now.port!.offer(request), me: () => "ada", now: () => Date.parse(AT), report: error => { throw error; } });
    const around: Around = {
      isShown: (ask, offer) => offers.isShown(ask, offer),
      offer: request => now.port!.offer(request), create: (request, seal) => now.port!.create(request, seal), known: one => now.port!.known(one), stop: one => now.port!.stop(one),
      made: (): Known => this.committed ? "here" : "never", me: () => "ada", shares: () => true, outside: () => null, stands: () => true, watch: () => undefined,
      question: async shown => { this.questions.push(shown.terms[0]!.pays); return true; },
    };
    super({ programs, more: [{ of: mentionModule, load: async () => ({ default: createMentionModule(around) }) }] });
    this.now = now;
    this.offers = offers;
  }
  override async open(): Promise<this> {
    await super.open();
    this.now.port = this.port();
    const found: Promise<Asker>[] = [];
    this.orbit.me.items(asking, ([one]) => { if (one) found.push(one.load()); });
    await this.pass();
    this.asker = await found[0]!;
    await this.pass();
    return this;
  }
  stored(): number { return [...this.orbit.me.all(mentionModule.collections[0])].length; }
  box(change: Partial<Instruction> = {}, over: Partial<Send> = {}): Send {
    return { ...instruction, ...change, dropped: [], source: COMMENT, at: AT, leave: async () => { this.committed = true; }, ...over };
  }
  async ask(change: Partial<Instruction> = {}, over: Partial<Send> = {}) { return this.soon(this.asker.send(this.box(change, over))); }
}

test("Send in a comment box asks the agent once, and the stored sending goes as soon as the agent has it", { tags: ["agent.request"] }, async () => {
  const bench = await new Joint().open();
  let before: number[] = [];
  const out = done(await bench.ask({}, { leave: async () => { before = [bench.program.runs.length, bench.stored()]; bench.committed = true; } }));
  assert.deepEqual(before, [0, 1], "nothing starts before the words are out");
  assert.deepEqual([out.asked, out.open], [[only!.request], []]);
  assert.deepEqual([bench.program.runs.length, bench.replies().length, bench.stored()], [1, 1, 0]);
  assert.deepEqual(await bench.ask(), { stopped: "sent" });
  assert.equal(bench.program.runs.length, 1);
});

test("if Orbit closes between the words and the request, nobody is asked until a new click", { tags: ["agent.request"] }, async () => {
  const bench = await new Joint().open();
  void bench.asker.send(bench.box({}, { leave: () => { bench.committed = true; bench.device.cut("killed"); return new Promise(() => {}); } }));
  await bench.pass();
  await bench.open();
  assert.equal(bench.program.runs.length, 0);
  const [left] = await bench.soon(bench.asker.unfinished());
  assert.deepEqual(left!.open, [only]);
  assert.equal(done(await bench.soon(bench.asker.again(instruction.key))).asked.length, 1);
  assert.equal(bench.program.runs.length, 1);
});

test("the line above Send shows what the program gets, whatever was picked twice, taken out or picked again", { tags: ["mention.recipients", "mention.wish"] }, async () => {
  const names = new Names([{ address: ME, names: ["AlphainO"] }], false), large = { model: "large-1", thinking: "high" }, own = { model: null, thinking: null };
  const said = (...all: readonly { readonly wish: Wish; readonly ask?: boolean }[]) => ({
    text: all.map(() => "@AlphainO").join(" and ") + " how many?", lapsed: [],
    picks: all.map(({ wish, ask = true }, at): PickedItem => ({ id: String(at), trigger: TRIGGER, value: JSON.stringify({ target: ME, wish, ask }), text: "@AlphainO", from: at * 14, to: at * 14 + 9 })),
  });
  for (const [now, model] of [
    [said({ wish: own }), "small-1"], [said({ wish: large }), "large-1"], [said({ wish: large }, { wish: own }), "large-1"], [said({ wish: own }, { wish: large }), "large-1"],
    [said({ wish: large }, { wish: own }, { wish: own }), "large-1"], [said({ wish: large, ask: false }, { wish: own }), "small-1"], [said({ wish: own }, { wish: own }), "small-1"],
  ] as const) {
    const bench = await new Joint().open(), { current } = bench.program;
    bench.program.terms = async ({ ask: { wish } }) => ({ ...current, model: wish.model ?? current.model, thinking: wish.thinking });
    const [line, ...more] = goingOf(now, names), reading = bench.offers.of(line!.agent, line!.choice.wish);
    await bench.pass();
    done(await bench.ask({ words: now.text, to: recipients(now.picks, parse(now.text), null, now.lapsed).to }));
    const [{ terms, ask }] = bench.program.runs as [Handoff];
    assert.deepEqual([line!.how, more, reading.value, line!.choice.wish], ["asked", [], runsOf(terms), ask.wish]);
    assert.deepEqual([terms.model, bench.program.runs.length], [model, 1]);
  }
});

test("if account, model or destination change between looking and sending, the line is renewed and nothing goes out", { tags: ["mention.recipients"] }, async () => {
  for (const change of [{ account: "account-2" }, { model: "large-1" }, { destination: "elsewhere.example" }, { thinking: "high" }]) {
    const bench = await new Joint().open(), reading = bench.offers.of(ME, noWish);
    assert.equal(bench.offers.isShown(only!, bench.program.current as unknown as Offer), false, "nothing goes out before the terms are there to read");
    await bench.pass();
    const before = reading.value;
    bench.program.current = { ...bench.program.current, ...change };
    const out = await bench.ask();
    assert.equal("stopped" in out && out.stopped, "terms");
    assert.deepEqual([bench.program.runs.length, bench.stored(), bench.committed], [0, 0, false]);
    assert.notDeepEqual(reading.value, before);
    assert.equal(done(await bench.ask()).asked.length, 1);
    assert.deepEqual(reading.value, runsOf(bench.program.runs[0]!.terms));
  }
});

test("what counts as shown is what stood there at the press, even if the line is read anew before the request leaves", { tags: ["mention.recipients"] }, async () => {
  const bench = await new Joint().open(), reading = bench.offers.of(ME, noWish);
  await bench.pass();
  const pressed = bench.offers.now(), before = bench.program.current as unknown as Offer, now = { ...before, account: "account-2" };
  bench.program.current = { ...bench.program.current, account: "account-2" };
  bench.offers.renew();
  await bench.pass();
  assert.deepEqual(reading.value, runsOf(now));
  assert.deepEqual([bench.offers.isShown(only!, now, pressed), bench.offers.isShown(only!, before, pressed), bench.offers.isShown(only!, now, new Map())], [false, true, true]);
});

test("terms that change after the yes and a discarded sending start nothing", { tags: ["agent.request", "agent.stop"] }, async () => {
  const bench = await new Joint().open();
  const out = done(await bench.ask({}, { leave: async () => { bench.committed = true; bench.program.current = { ...bench.program.current, account: "account-2" }; } }));
  assert.deepEqual(out.open.map(one => one.why), ["changed"]);
  const [left] = await bench.soon(bench.asker.unfinished());
  assert.equal(await bench.soon(bench.asker.discard(instruction.key)), null);
  assert.deepEqual(await bench.soon(bench.port().offer({ ask: only!, until: left!.sending.until })), { cannot: "over" });
  assert.equal(bench.program.runs.length, 0);
});

test("without a program, or for an agent that isn't here, the box says so and keeps the words", { tags: ["agent.request"] }, async () => {
  const none = await new Joint(0).open(), refused = await none.ask();
  assert.ok("stopped" in refused && refused.stopped === "unavailable");
  const bench = await new Joint().open(), other = await bench.ask({ to: [{ agent: { person: "ada", agent: "claude-code" }, wish: null }] });
  assert.ok("stopped" in other && other.stopped === "no-home");
  assert.deepEqual([bench.rows().length, bench.stored(), bench.committed, none.committed], [0, 0, false, false]);
  assert.ok(BUILT_IN);
});
