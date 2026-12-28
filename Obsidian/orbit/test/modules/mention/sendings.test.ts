import assert from "node:assert/strict";
import { test } from "node:test";
import { asks, mentionModule, sendings, storeSending, type Known, type RequestKey, type Sending } from "../../../src/contracts/mention.ts";
import { Agreed, Asking, type Live } from "../../../src/modules/mention/ask.ts";
import { createMentionModule, keptBy, type Evidence } from "../../../src/modules/mention/sendings.ts";
import type { By, Key, Module } from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";

const NOW = "2026-12-29T00:00:00.000Z", UNTIL = "2027-01-05T00:00:00.000Z", source: Key = "comment:c1";
const from = (words: string, ...people: string[]) => ({
  key: "k1", asker: "me", words, names: [], answer: "reply" as const, to: people.map(person => ({ agent: { person, agent: "alphaino" }, wish: null })),
  about: [{ on: { to: "file", file: "file:k7m2q9xd4p" }, seen: "v1", words: "2026 年只有 9 天。", why: "here" }] as const,
});
const sending = (words = "9 天是平均数吗？", over: Partial<Sending> = {}): Sending => ({ key: "k1", asks: asks(from(words, "gh-bob", "gh-yining")) as unknown as Sending["asks"], source, at: NOW, until: UNTIL, ...over });

class Evident implements Evidence {
  loading = false;
  readonly here = new Set<string>();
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
    const { sendings: all, store, settle } = keptBy(device.orbit.me);
    return { sendings: all, store: (one: Sending) => world.finish(store(one)), settle: (key: string) => world.finish(settle(key)) };
  };
  return { world, evidence, device, open, kept };
}
const refused = (code: string) => (error: unknown) => { assert.equal((error as { code?: string }).code, code); return true; };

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

test("an agent can't store a sending without the yes of its person", async () => {
  const { world, device } = await start(), agent: By = { person: "me", agent: { id: "alphaino" } }, { asks: all, ...rest } = sending();
  await assert.rejects(world.finish(device.orbit.as(agent, "agent").call(storeSending, { ...rest, asks: all as never })), refused("ask-first"));
  assert.deepEqual([...device.orbit.me.all(sendings)], []);
});

test("from Send over a power cut to Ask now: the agent gets the bytes that were on the disk", async () => {
  const { world, evidence, device, open, kept } = await start(), given: string[] = [];
  const live = (): Live => ({
    ...kept(), known: request => evidence.known(request), made: key => evidence.made(key), me: () => "me", shares: () => true, outside: () => null, stands: () => true, watch: () => {}, question: async () => true,
    offer: async ({ ask }) => ({ seal: ask.digest, offer: { device: null, pays: ask.to.person, stays: "workspace", starts: "at-once", change: "suggest" } }),
    create: async (request, seal) => { assert.equal(seal, request.ask.digest); given.push(JSON.stringify(request)); evidence.here.add(request.ask.request); return null; },
    stop: async request => { evidence.here.add(request); },
  });
  assert.ok(await new Asking(live()).send(from("9 天是平均数吗？", "gh-bob"), source, NOW) instanceof Agreed);
  evidence.here.add(source);
  const written = kept().sendings()[0]!;
  device.cut("power");
  await open();
  const asking = new Asking(live()), [found] = await asking.unfinished(), agreed = await asking.again(found!.sending.key);
  assert.ok(agreed instanceof Agreed);
  assert.equal((await asking.dispatch(agreed)).asked.length, 1);
  assert.deepEqual([given, kept().sendings()], [[JSON.stringify({ ask: written.asks[0], until: written.until })], []]);
  await world.run();
});
