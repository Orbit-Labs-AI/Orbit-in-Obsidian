import assert from "node:assert/strict";
import { test } from "node:test";
import {
  choiceOf, listTargets, mentionModule, mentionSources, sendings, type Ask, type MentionEntry, type MentionSource, type Offer, type TermsShown,
} from "../../../src/contracts/mention.ts";
import { contract, give, implement, type Context, type Eye, type Module } from "../../../src/kernel/index.ts";
import { Asking, type Around, type Shown } from "../../../src/modules/mention/ask.ts";
import { listOf, type Row } from "../../../src/modules/mention/list.ts";
import { Names } from "../../../src/modules/mention/names.ts";
import { questionOf } from "../../../src/modules/mention/question.ts";
import { SourceBook } from "../../../src/modules/mention/sources.ts";
import { state } from "../../../src/ui/component.ts";
import type { Host } from "../../../src/ui/host.ts";
import { Device, World } from "../../kit/world/world.ts";

const tool: MentionEntry = {
  kind: "tool", name: "Tide chart", target: { to: "tool", tool: "harbour.chart" },
  where: "Harbour", also: ["tides"], into: false, cannot: null, outside: "charts.example",
};

function catalog(source: MentionSource): Module {
  const of = contract({
    id: "catalog",
    gives: [give(mentionSources, { id: "catalog.tools", feature: "mention.tool", data: { kinds: ["tool"] } })],
  });
  return { of, load: async () => ({ default: implement(of, () => ({ gives: { "catalog.tools": source } })) }) };
}

test("list-targets lists contributed tools with outside destination, hides people and broadcasts alone, and starts nothing", { tags: ["mention.tool", "mention.everyone", "mention.choose"] }, async t => {
  const seen: string[] = [];
  const world = new World(7);
  const mention: Module = { of: mentionModule, load: () => import("../../../src/modules/mention/index.ts") };
  const toolsMod = catalog({
    find(asking) {
      seen.push(asking.query);
      return [tool, { ...tool, kind: "everyone", name: "Everyone", target: { to: "everyone" } }];
    },
  });
  const device = new Device(world, [mention, toolsMod]);
  await device.open();
  t.after(() => device.close());

  const { out } = await world.finish(device.orbit.me.call(listTargets, { query: "tide" }));
  assert.deepEqual(out.entries.filter(row => row.kind === "tool"), [{
    name: "Tide chart", target: tool.target, kind: "tool", into: false, cannot: null, where: "Harbour", outside: "charts.example",
  }]);
  assert.ok(seen.includes("tide"));

  const { out: peopleOnly } = await world.finish(device.orbit.me.call(listTargets, { kinds: ["person", "group", "everyone"] }));
  assert.deepEqual(peopleOnly.entries, []);
  assert.deepEqual([...device.orbit.me.all(sendings)], []);
});

test("SourceBook ranks team people, aliases, groups and everyone, closes on space, and naming a tool alone never asks", { tags: ["mention.tool", "mention.choose", "mention.everyone", "mention.question"] }, async () => {
  const roster = new Names([
    { address: { to: "person", person: "ada" }, names: ["Ada"] },
    { address: { to: "person", person: "bob" }, names: ["Bob", "Bobby"], was: ["robert"] },
    { address: { to: "group", group: "boats" }, names: ["Crew"] },
  ], true);
  let onItems: ((items: readonly { readonly id: string; readonly data: { readonly kinds: readonly ("tool")[]; readonly order?: number }; readonly code: MentionSource; load(): Promise<MentionSource> }[]) => void) | undefined;
  const fakeContext = {
    signal: new AbortController().signal,
    items(_point: unknown, cb: typeof onItems) { onItems = cb; return () => {}; },
    defer() {},
  } as unknown as Context;
  const book = new SourceBook(fakeContext, {
    agents: () => [],
    names: () => roster,
    notes: () => null,
    register: () => undefined,
    everyone: () => "Everyone",
  });
  const provider: MentionSource = { find: () => [tool] };
  onItems?.([{ id: "catalog.tools", data: { kinds: ["tool"] }, code: provider, load: async () => provider }]);
  const eye = { signal: new AbortController().signal, by: { person: "ada" } } as unknown as Eye;

  const targets = async (query: string) => (await book.listTargets({ query, kinds: ["person", "group", "everyone"] }, eye)).entries.map(row => row.target);
  assert.deepEqual(await targets("ＢＯＢＢＹ"), [{ to: "person", person: "bob" }]);
  assert.deepEqual(await targets("cre"), [{ to: "group", group: "boats" }]);
  for (const query of ["everyone", "all", "所有人"]) assert.deepEqual(await targets(query), [{ to: "everyone" }]);
  for (const query of ["Bob ", "Bob speaks", " "]) assert.deepEqual(await targets(query), []);

  assert.equal(book.outside("harbour.chart"), undefined);

  const list = listOf({
    host: { language: state("en" as const) } as unknown as Host,
    notes: null,
    agents: () => [],
    names: () => roster,
    fileOf: path => ({ to: "file", path }),
    extra: ({ query, note, sends, signal }) => book.menuEntries(query, note || null, sends, signal),
  });
  const rows = await list.find({ query: "tide", note: "", where: "short", sends: true, inside: [], signal: new AbortController().signal });
  const toolRow = rows.find((row): row is Extract<Row, { is: "entry" }> => row.is === "entry" && row.entry.kind === "tool");
  assert.ok(toolRow);
  assert.equal(book.outside("harbour.chart"), "charts.example");
  assert.equal(choiceOf(list.value!(toolRow)!)?.ask, false);
  assert.equal(list.text(toolRow, { query: "tide", note: "", where: "short", sends: true, inside: [], signal: new AbortController().signal }), "[Tide chart](obsidian://orbit?tool=harbour.chart) ");

  const askedQuestions: Shown[] = [];
  const offer: Offer = { model: "m1", thinking: null, account: "a1", destination: "local", device: null, pays: "Ada", stays: "device", starts: "at-once", change: "reply" };
  let created = 0;
  const around: Around = {
    offer: async () => ({ offer, seal: "s1" }),
    create: async () => { created += 1; return null; },
    known: () => "never",
    stop: async () => undefined,
    made: () => "here",
    me: () => "ada",
    shares: () => true,
    terms: (): TermsShown => new Map(),
    isShown: () => true,
    outside: id => book.outside(id),
    stands: () => true,
    watch: () => undefined,
    question: async shown => { askedQuestions.push(shown); return true; },
  };
  const kept = new Map<string, { readonly key: string; readonly asks: readonly [Ask, ...Ask[]]; readonly source: null; readonly at: string; readonly until: string }>();
  const asking = new Asking(around, {
    sendings: () => [...kept.values()],
    store: async s => { kept.set(s.key, s as typeof kept extends Map<string, infer V> ? V : never); },
    settle: async key => { kept.delete(key); },
  });
  const res = await asking.send({
    key: "send:tool",
    asker: "ada",
    words: "Plot tide",
    names: [],
    to: [{ agent: { person: "ada", agent: "alphaino" }, wish: null }],
    dropped: [],
    about: [
      { on: { to: "file", file: "file:harbour" }, seen: null, words: "Harbour", why: "here" },
      { on: { to: "tool", tool: "harbour.chart" }, seen: null, words: null, why: "chosen" },
    ],
    answer: "reply",
    source: null,
    at: "2026-12-29T10:00:00.000Z",
    terms: new Map(),
    leave: async () => undefined,
  });
  assert.ok("asked" in res && res.asked.length === 1);
  assert.equal(created, 1);
  assert.equal(askedQuestions.length, 1);
  const copy = questionOf(askedQuestions[0]!, () => ["AlphainO", "AlphainO"]);
  assert.match(copy.says[1], /harbour.chart/);
  assert.match(copy.says[1], /charts.example/);
  onItems?.([]);
  assert.equal(book.outside("harbour.chart"), undefined, "a removed provider can no longer authorize its old destination");
});
