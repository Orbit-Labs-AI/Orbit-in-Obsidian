import assert from "node:assert/strict";
import { test } from "node:test";
import { BUILT_IN } from "../../../src/contracts/agent.ts";
import { mentionModule, type Instruction, type Known } from "../../../src/contracts/mention.ts";
import type { Key } from "../../../src/kernel/index.ts";
import { Agreed, Asking, type Live } from "../../../src/modules/mention/ask.ts";
import { createMentionModule, keptBy, type Evidence } from "../../../src/modules/mention/sendings.ts";
import { Bench, instruction, reply } from "./bench.ts";

const COMMENT = "comment:one" as Key, AT = "2026-12-29T00:00:00.000Z";

class Joint extends Bench {
  readonly questions: string[] = [];
  committed = false;
  asking!: Asking;
  constructor(programs: 0 | 1 = 1) {
    const evidence: { now?: Evidence } = {};
    super({ programs, more: [{ of: mentionModule, load: async () => ({ default: createMentionModule({ known: one => evidence.now!.known(one), made: one => evidence.now!.made(one) }) }) }] });
    this.evidence = evidence;
  }
  readonly evidence: { now?: Evidence };
  override async open(): Promise<this> {
    await super.open();
    const made = (): Known => this.committed ? "here" : "never", port = this.port();
    const live: Live = {
      ...port, ...keptBy(this.orbit.me), made, me: () => "ada", shares: () => true, outside: () => null, stands: () => true, watch: () => undefined,
      question: async shown => { this.questions.push(shown.terms[0]!.pays); return true; },
    };
    this.evidence.now = { known: port.known, made };
    this.orbit.me.live(mentionModule.collections[0], {}, () => undefined);
    this.asking = new Asking(live);
    await this.pass();
    return this;
  }
  async ask(change: Partial<Instruction> = {}) { return this.soon(this.asking.send({ ...instruction, ...change }, COMMENT, AT)); }
}

test("Send in a comment box asks the agent once, and the stored sending goes as soon as the agent has it", { tags: ["agent.request"] }, async () => {
  const bench = await new Joint().open(), agreed = await bench.ask();
  assert.ok(agreed instanceof Agreed);
  assert.deepEqual([bench.program.runs.length, [...bench.orbit.me.all(mentionModule.collections[0])].length], [0, 1], "nothing starts before the words are out");
  bench.committed = true;
  const outcome = await bench.soon(bench.asking.dispatch(agreed));
  assert.deepEqual([outcome.asked, outcome.open], [[agreed.sending.asks[0].request], []]);
  assert.deepEqual([bench.program.runs.length, bench.replies().length], [1, 1]);
  assert.equal([...bench.orbit.me.all(mentionModule.collections[0])].length, 0);
  assert.deepEqual(await bench.ask(), { stopped: "sent" });
  assert.deepEqual((await bench.soon(bench.asking.dispatch(agreed))).asked, [], "the same yes is worth nothing twice");
  assert.equal(bench.program.runs.length, 1);
});

test("if Orbit closes between the words and the request, nobody is asked until a new click", { tags: ["agent.request"] }, async () => {
  const bench = await new Joint().open(), agreed = await bench.ask();
  assert.ok(agreed instanceof Agreed);
  bench.committed = true;
  bench.device.cut("killed");
  await bench.open();
  assert.equal(bench.program.runs.length, 0);
  const [left] = await bench.soon(bench.asking.unfinished());
  assert.deepEqual(left!.open, agreed.sending.asks);
  const old = await bench.soon(bench.asking.dispatch(agreed));
  assert.deepEqual([old.open.map(one => one.why), bench.program.runs.length], [["changed"], 0], "the yes of before the restart is over");
  const again = await bench.soon(bench.asking.again(instruction.key));
  assert.ok(again instanceof Agreed);
  assert.equal((await bench.soon(bench.asking.dispatch(again))).asked.length, 1);
  assert.equal(bench.program.runs.length, 1);
});

test("terms that change after the yes and a discarded sending start nothing", { tags: ["agent.request", "agent.stop"] }, async () => {
  const bench = await new Joint().open(), agreed = await bench.ask();
  assert.ok(agreed instanceof Agreed);
  bench.committed = true;
  bench.program.current = { ...bench.program.current, account: "account-2" };
  assert.deepEqual((await bench.soon(bench.asking.dispatch(agreed))).open.map(one => one.why), ["changed"]);
  assert.equal(await bench.soon(bench.asking.discard(instruction.key)), null);
  assert.deepEqual(await bench.soon(bench.port().offer({ ask: agreed.sending.asks[0], until: agreed.sending.until })), { cannot: "over" });
  assert.equal(bench.program.runs.length, 0);
});

test("without a program, or for an agent that isn't here, the box says so and keeps the words", { tags: ["agent.request"] }, async () => {
  const none = await new Joint(0).open(), refused = await none.ask();
  assert.ok("stopped" in refused && refused.stopped === "unavailable");
  const bench = await new Joint().open(), other = await bench.ask({ to: [{ agent: { person: "ada", agent: "claude-code" }, wish: null }] });
  assert.ok("stopped" in other && other.stopped === "no-home");
  assert.deepEqual([bench.rows().length, [...bench.orbit.me.all(mentionModule.collections[0])].length], [0, 0]);
  assert.ok(BUILT_IN && reply);
});
