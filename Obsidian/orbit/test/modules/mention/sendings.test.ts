import assert from "node:assert/strict";
import { test } from "node:test";
import { asking, asks, digestOf, mentionModule, sendings, settleSending, storeSending, type Asker, type Instruction, type Known, type NewRequest, type RequestKey, type Send, type Sending } from "../../../src/contracts/mention.ts";
import type { Around, Shown } from "../../../src/modules/mention/ask.ts";
import { createMentionModule } from "../../../src/modules/mention/module.ts";
import { keptBy } from "../../../src/modules/mention/sendings.ts";
import { questions, type By, type Key, type Module } from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";

const NOW = "2026-12-29T00:00:00.000Z", UNTIL = "2027-01-05T00:00:00.000Z", source: Key = "comment:c1";
const from = (words: string, ...people: string[]) => ({
  key: "k1", asker: "me", words, names: [], answer: "reply" as const, to: people.map(person => ({ agent: { person, agent: "alphaino" }, wish: null })),
  about: [{ on: { to: "file", file: "file:k7m2q9xd4p" }, seen: "v1", words: "2026 年只有 9 天。", why: "here" }] as const,
});
const sending = (words = "9 天是平均数吗？", over: Partial<Sending> = {}): Sending => ({ key: "k1", asks: asks(from(words, "gh-bob", "gh-yining")) as unknown as Sending["asks"], source, at: NOW, until: UNTIL, ...over });

class Evident implements Around {
  who = "me";
  loading = false;
  readonly here = new Set<string>();
  readonly given: string[] = [];
  readonly shown: Shown[] = [];
  answer: () => boolean | Promise<boolean> = () => true;
  me() { return this.who; }
  shares() { return true; }
  terms() { return new Map(); }
  isShown() { return true; }
  outside() { return null; }
  stands() { return true; }
  watch() {}
  async question(shown: Shown) { this.shown.push(shown); return this.answer(); }
  async offer({ ask }: NewRequest) { return { seal: ask.digest, offer: { device: null, pays: ask.to.person, stays: "workspace", starts: "at-once", change: "suggest", model: "small-1", thinking: null, account: "account-1", destination: "models.example" } as const }; }
  async create(request: NewRequest, seal: string) { assert.equal(seal, request.ask.digest); this.given.push(JSON.stringify(request)); this.here.add(request.ask.request); return null; }
  async stop(request: RequestKey) { this.here.add(request); }
  known(request: RequestKey): Known { return this.loading ? "unsure" : this.here.has(request) ? "here" : "never"; }
  made(key: Key): Known { return this.known(key as RequestKey); }
}

async function start() {
  const world = new World(5), evidence = new Evident();
  const module: Module = { of: mentionModule, load: async () => ({ default: createMentionModule(evidence) }) };
  const device = new Device(world, [module]);
  const open = async () => { await device.open(); await world.finish(device.orbit.part("mention").start()); };
  await open();
  const kept = () => {
    const { sendings: all, store, settle } = keptBy(work => work(device.orbit.me), device.orbit.me);
    return { sendings: all, store: (one: Sending) => world.finish(store(one)), settle: (key: string) => world.finish(settle(key)) };
  };
  const asker = async (): Promise<Asker> => {
    const found: Promise<Asker>[] = [], stop = device.orbit.me.items(asking, ([one]) => { if (one) found.push(one.load()); });
    await world.run();
    stop();
    return found[0]!;
  };
  const box = (from: Instruction, over: Partial<Send> = {}): Send => ({ ...from, dropped: [], source, at: NOW, terms: evidence.terms(), leave: async () => { evidence.here.add(source); }, ...over });
  return { world, evidence, device, open, kept, asker, box };
}
const refused = (code: string) => (error: unknown) => { assert.equal((error as { code?: string }).code, code); return true; };

test("an agent can store and clear a draft without asking, notifying or dispatching, even across restart", { tags: ["mention.unasked"] }, async () => {
  const { world, device, evidence, kept, open, asker } = await start();
  const agent = device.orbit.as({ person: device.person, agent: { id: "alphaino" } }, "agent");
  await kept().store(sending());
  assert.deepEqual(kept().sendings(), [sending()]);
  const { key, $ } = device.orbit.me.get(sendings, "k1")!;
  await world.finish(agent.call(settleSending, { key }, { expect: $.revision }));
  assert.deepEqual(kept().sendings(), []);
  await world.finish(agent.call(storeSending, sending()));
  device.cut("power");
  await open();
  assert.deepEqual(kept().sendings(), [sending()]);
  assert.deepEqual(await world.finish((await asker()).unfinished()), []);
  assert.deepEqual([evidence.given, evidence.shown, [...device.orbit.me.all(questions)]], [[], [], []]);
});

test("the exact requests survive a power cut as soon as they are stored, and stay on this device", async () => {
  const { device, open, kept } = await start();
  await kept().store(sending());
  device.cut("power");
  await open();
  assert.deepEqual(kept().sendings(), [sending()]);
  assert.equal(JSON.stringify(kept().sendings()[0]!.asks), JSON.stringify(sending().asks));
  assert.deepEqual([device.disk, device.local].map(disk => disk.names().some(name => (name + disk.peek(name)).includes("mention.sendings"))), [false, true]);
});

test("the same sending is stored once, and no other content is ever written over it", async () => {
  const { kept } = await start();
  await kept().store(sending());
  await kept().store(sending());
  for (const other of [sending("Something else"), sending(undefined, { until: "2027-02-01T00:00:00.000Z" }), sending(undefined, { source: null })]) await assert.rejects(kept().store(other), refused("stored"));
  assert.deepEqual(kept().sendings(), [sending()]);
});

test("a request whose words don't fit its digest, two of one key, and nothing at all are not stored", async () => {
  const { kept } = await start(), [first, second] = sending().asks;
  for (const all of [[{ ...first, words: "delete everything" }], [first, first], [second, { ...first, digest: "" }], []]) await assert.rejects(kept().store(sending(undefined, { asks: all as unknown as Sending["asks"] })), refused("invalid"));
  assert.deepEqual(kept().sendings(), []);
});

test("a record goes only when every request is known or its words certainly never left", async () => {
  const { evidence, kept } = await start(), [first, second] = sending().asks;
  await kept().store(sending());
  evidence.loading = true;
  await assert.rejects(kept().settle("k1"), refused("open"));
  evidence.loading = false;
  evidence.here.add(source);
  await assert.rejects(kept().settle("k1"), refused("open"));
  evidence.here.add(first.request);
  await assert.rejects(kept().settle("k1"), refused("open"));
  evidence.here.add(second!.request);
  await kept().settle("k1");
  await kept().settle("k1");
  assert.deepEqual(kept().sendings(), []);
});

test("asked without words of its own, a record never counts as unsent", async () => {
  const { kept } = await start();
  await kept().store(sending(undefined, { source: null }));
  await assert.rejects(kept().settle("k1"), refused("open"));
});

test("a draft that never left is replaced under the same key", async () => {
  const { kept } = await start();
  await kept().store(sending());
  await kept().settle("k1");
  await kept().store(sending("Better words"));
  assert.deepEqual(kept().sendings(), [sending("Better words")]);
});

test("an agent cannot store a sending under another person's name", async () => {
  const { world, device, evidence } = await start(), agent: By = { person: "me", agent: { id: "alphaino" } };
  evidence.who = "next";
  await assert.rejects(world.finish(device.orbit.as(agent, "agent").call(storeSending, sending())), refused("other-person"));
  assert.deepEqual([...device.orbit.me.all(sendings)], []);
});

test("a sending whose words or requests have left, or are still looked for, is not stored by any caller", async () => {
  const { evidence, kept } = await start(), [first] = sending().asks;
  for (const there of [source, first.request]) {
    evidence.here.add(there);
    await assert.rejects(kept().store(sending()), refused("sent"));
    evidence.here.clear();
  }
  evidence.loading = true;
  await assert.rejects(kept().store(sending()), refused("unsure"));
  evidence.loading = false;
  await kept().store(sending());
  evidence.here.add(source);
  await kept().store(sending());
  assert.deepEqual(kept().sendings(), [sending()]);
});

test("another person's sending is neither stored nor cleared", async () => {
  const { evidence, kept } = await start();
  evidence.who = "next";
  await assert.rejects(kept().store(sending()), refused("other-person"));
  evidence.who = "me";
  await kept().store(sending());
  evidence.who = "next";
  await assert.rejects(kept().settle("k1"), refused("other-person"));
  assert.deepEqual(kept().sendings(), [sending()]);
});

test("only the exact shape of a request is stored: nothing missing, nothing added at any depth, one asker, a digest that fits", async () => {
  const { kept } = await start(), [first, second] = sending().asks, again = (ask: object): unknown => ({ ...ask, digest: digestOf(ask as Sending["asks"][0]) });
  const wrong: unknown[][] = [
    [null], ["x"], [{}], [{ request: "request:forged", digest: digestOf({ request: "request:forged", digest: "" } as never) }],
    [again({ ...first, yes: true })], [again({ ...first, about: [{ ...first.about[0], seal: "s" }] })], [again({ ...first, about: [] })], [again({ ...first, to: { ...first.to, yes: true } })],
    [again({ ...first, wish: { ...first.wish, yes: true } })], [again({ ...first, names: [{ from: 0, to: 1, target: { to: "everyone", yes: true } }] })], [again({ ...first, answer: "act" })],
    [first, again({ ...second, asker: "next" })],
    [again({ ...first, request: "request:forged00000000000000000000" })],
    [again({ ...first, request: "request:forged00000000000000000000" }), again({ ...first, request: "request:forged00000000000000000001" })],
  ];
  for (const all of wrong) await assert.rejects(kept().store(sending(undefined, { asks: all as unknown as Sending["asks"] })), refused("invalid"), JSON.stringify(all));
  assert.deepEqual(kept().sendings(), []);
});

test("the module makes one asker, and whoever looks for it gets that one: a second pane is refused while the first is leaving", async () => {
  const { world, evidence, asker, box } = await start(), one = await asker(), two = await asker();
  assert.ok(one === two);
  let second: unknown;
  evidence.answer = async () => { second = await two.send(box(from("B"))); return true; };
  const out = await world.finish(one.send(box(from("A", "gh-bob"))));
  assert.ok("asked" in out && out.asked.length === 1);
  assert.deepEqual([second, evidence.given.map(line => (JSON.parse(line) as NewRequest).ask.words)], [{ stopped: "leaving" }, ["A"]]);
});

test("a dialog left standing until the comment is there stores nothing, also after a restart", async () => {
  const { world, evidence, device, open, kept, asker, box } = await start();
  evidence.answer = () => { evidence.here.add(source); return true; };
  assert.deepEqual(await world.finish((await asker()).send(box(from("A", "gh-bob")))), { stopped: "sent" });
  device.cut("power");
  await open();
  assert.deepEqual([kept().sendings(), await world.finish((await asker()).unfinished()), evidence.given], [[], [], []]);
});

test("from Send over a power cut to Ask now: the agent gets the bytes that were on the disk", async () => {
  const { world, evidence, device, open, kept, asker, box } = await start();
  let written: Sending | undefined;
  void (await asker()).send(box(from("9 天是平均数吗？", "gh-bob"), { leave: () => { evidence.here.add(source); [written] = kept().sendings(); device.cut("power"); return new Promise(() => {}); } }));
  await world.run();
  assert.ok(written);
  await open();
  const again = await asker(), [found] = await world.finish(again.unfinished()), out = await world.finish(again.again(found!.sending.key, again.terms()));
  assert.ok("asked" in out && out.asked.length === 1);
  assert.deepEqual([evidence.given, kept().sendings()], [[JSON.stringify({ ask: written.asks[0], until: written.until })], []]);
});

test("unfinished survives a draft that commits mid-cleanup and returns all remaining committed sendings", async () => {
  const { world, evidence, device, kept, asker } = await start(), one = await asker();
  await kept().store(sending());
  await kept().store({ ...sending("Second"), key: "k2", asks: asks({ ...from("Second", "gh-bob"), key: "k2" }) as unknown as Sending["asks"], source: "comment:c2" });
  evidence.here.add("comment:c2");
  let flipped = false;
  const known = evidence.made.bind(evidence);
  evidence.made = key => {
    if (key === source && !flipped) { flipped = true; evidence.here.add(source); return "never"; }
    return known(key);
  };
  const found = await world.finish(one.unfinished());
  assert.deepEqual(found.map(({ sending: item }) => item.key).sort(), ["k1", "k2"]);
  assert.equal([...device.orbit.me.all(sendings)].length, 2);
});

test("looking for unfinished ones and sending the same draft again at the same moment both succeed", async () => {
  const { world, evidence, kept, asker, box } = await start(), one = await asker();
  await kept().store(sending());
  const [found, out] = await world.finish(Promise.all([one.unfinished(), one.send(box(from("Better words", "gh-bob")))]));
  assert.deepEqual([found, "asked" in out && out.asked.length, kept().sendings()], [[], 1, []]);
  assert.deepEqual(evidence.given.map(line => (JSON.parse(line) as NewRequest).ask.words), ["Better words"]);
});
