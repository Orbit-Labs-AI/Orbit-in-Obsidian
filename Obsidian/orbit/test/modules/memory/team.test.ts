import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { desk as agentDesk } from "../../../src/contracts/agent.ts";
import { beside, type Beside, type ContextPacket, type Reader } from "../../../src/contracts/context.ts";
import { identityReads, type IdentityReads } from "../../../src/contracts/identity.ts";
import { checkForget, createEntry, endCopy, entries, forgetEntries, getEntry, lendEntries, listEntries, listFitting, mergeEntries, shareEntry, unshareEntry, type MemoryKey } from "../../../src/contracts/memory.ts";
import type { Ask } from "../../../src/contracts/mention.ts";
import { agentEntry, agree, contract, give, implement, Orbit, questions, type AgentEntry, type Module, type Setup } from "../../../src/kernel/index.ts";
import { sentOf } from "../../../src/shared/agent/question.ts";
import { proofStandIn } from "../../../src/shared/record-proof.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { modules } from "../../../src/modules/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { around, desk, refused } from "./fixture.ts";

class Team extends Device {
  override host() { return { ...super.host(), privacy: { git: async () => "excluded" as const } }; }
  override setup(): Setup { return { ...super.setup(), workspace: { kind: "team", name: "Studio" } }; }
}

test("sharing and taking back write the other copy first, hide private quotes, and only the owner may lend", { tags: ["memory.share", "memory.lend"] }, async () => {
  const world = new World(118);
  const { write, call, orbit, revision, row, agent, common, close } = await teamDesk(world, "ada");
  try {
    const privateSource = await write("Hidden contact");
    const mine = await write({ text: "Private text", details: "Secret detail", sources: [
      { at: privateSource, title: "Confidential title", words: "Hidden contact" },
      { at: "https://example.org", title: "Catalogue" },
    ] });
    await assert.rejects(agent()(lendEntries, { entries: [mine], lent: true }, { expect: revision(mine) }));
    await call(lendEntries, { entries: [mine], lent: true }, { expect: revision(mine), press: orbit.press() });
    assert.ok(row(mine)?.lent);
    const shared = (await call(shareEntry, { entry: mine, text: "Public text", about: ["person:me"] }, { key: "share-once", press: orbit.press() })).out.entry;
    assert.ok(!row(mine));
    const repeated = await call(shareEntry, { entry: mine, text: "Public text", about: ["person:me"] }, { key: "share-once", press: orbit.press() });
    assert.equal(repeated.out.entry, shared);
    assert.deepEqual(row(shared)?.about, ["person:ada"]);
    assert.equal(row(shared)?.$.private, false);
    assert.deepEqual(row(shared)?.sources.map(one => one.title), ["Catalogue"]);
    assert.doesNotMatch(common(), /Private text|Confidential title|Hidden contact|Secret detail/);
    assert.ok(!common().includes(privateSource));
    await assert.rejects(call(endCopy, { entry: shared, copy: privateSource }, { expect: revision(shared) }), refused("not-moved"));
    const back = (await call(unshareEntry, { entry: shared }, { key: "take-back", press: orbit.press() })).out.entry;
    assert.equal(row(back)?.text, "Public text");
    assert.ok(row(back)?.$.private);
    assert.ok(!row(shared));
    assert.ok(!common().includes(back));
  } finally { await close(); }
});

const teamModules = [...around, ...modules.filter(one => one.of.id === "memory")];
const teamDesk = (world: World, person: string, extra: Module[] = []) =>
  desk({ world, device: new Team(world, [...teamModules, ...extra], person) });

async function pair(t: TestContext, extra: Module[] = []) {
  const world = new World(319), hub = new Hub(world);
  const ada = await teamDesk(world, "ada"), bob = await teamDesk(world, "bob", extra);
  t.after(async () => { await ada.close(); await bob.close(); });
  const meet = async () => {
    for (const { device } of [ada, bob, ada, bob]) { await world.finish(hub.meet(device, "git")); await world.run(); }
  };
  const hers = await ada.write({ text: "Print at North.", shared: true });
  const his = await bob.write({ text: "Bind at West.", shared: true });
  await meet();
  await bob.correct(hers, { about: { add: ["person:me"] } });
  await meet();
  assert.deepEqual(ada.row(hers)?.about, ["person:bob"]);
  return { ada, bob, hers, his, meet, world };
}

test("adding oneself as a subject cannot grant removal, and the forget preview names only a confirmed author", { tags: ["memory.forget"] }, async t => {
  let confirmed = false;
  const reads = { proof: proofStandIn(() => confirmed ? "proven" : "unknown") } as IdentityReads;
  const of = contract({ id: "who-is-who", gives: [give(identityReads, { id: "who-is-who.reads", feature: "identity.me", data: {} })] });
  const { ada, bob, hers, his, meet } = await pair(t, [{
    of, load: async () => ({ default: implement(of, () => ({ gives: { "who-is-who.reads": reads } })) }),
  }]);
  const preview = async () => (await bob.call(checkForget, { entries: [hers, his] })).out;
  const pending = await preview();
  assert.deepEqual(pending.goes.map(row => row.entry), [his]);
  assert.deepEqual(pending.stays, [{ entry: hers, text: "Print at North.", by: null }]);
  confirmed = true;
  const known = await preview();
  assert.deepEqual(known.goes, pending.goes);
  assert.deepEqual(known.stays, [{ entry: hers, text: "Print at North.", by: "ada" }]);
  const target = { entries: [hers] };
  await assert.rejects(bob.call(forgetEntries, target, { expect: bob.revision(hers), press: bob.orbit.press() }), refused("not-author"));
  await ada.call(forgetEntries, target, { expect: ada.revision(hers), press: ada.orbit.press() });
  await meet();
  assert.equal(bob.me.fate(entries, hers), "deleted");
});

test("a shared merge needs the author of every entry, even the one kept, for people and agents", { tags: ["memory.merge"] }, async t => {
  const { bob, hers, his } = await pair(t);
  for (const call of [bob.agent(), bob.call]) for (const keys of [[his, hers], [hers, his]]) {
    await assert.rejects(call(mergeEntries, { entries: keys, text: "Bind at West." }, { expect: bob.revision(...keys) }), refused("not-author"));
  }
  const other = await bob.write({ text: "Keep the proof.", shared: true });
  await bob.merge([his, other], { text: "Keep the bound proof." });
  assert.deepEqual(bob.row(his)?.merged, [other]);
});

test("Git replay rejects a legacy non-author's whole shared merge and deletion, not their ordinary edits", { tags: ["memory.merge", "memory.forget"] }, async t => {
  const { ada, bob, hers, his, meet, world } = await pair(t);
  const { store } = bob.orbit, table = store.table(entries);
  await world.finish(store.commit({ by: bob.me.by, via: "window", op: mergeEntries.id, do: [
    table.change(his, { text: "Legacy merge", [`merged/${hers}`]: true }), table.change(hers, { $gone: true }),
  ] }));
  await world.finish(store.commit({ by: bob.me.by, via: "window", op: forgetEntries.id, do: [table.change(hers, { $gone: true })] }));
  await bob.correct(his, { always: true });
  await meet();
  assert.equal(ada.row(hers)?.text, "Print at North.");
  assert.deepEqual([ada.row(his)?.text, ada.row(his)?.always, ada.row(his)?.merged], ["Bind at West.", true, []]);
});

test("a solo marker on a shared Git act cannot authorize a peer's deletion", { tags: ["memory.forget"] }, async t => {
  const { ada, bob, hers, meet, world } = await pair(t);
  const { store } = bob.orbit;
  const fromPeer = { by: bob.me.by, via: "window", op: forgetEntries.id, solo: "a".repeat(24),
    do: [store.table(entries).change(hers, { $gone: true })] };
  const act = await world.finish(store.commit(fromPeer));
  await meet();
  assert.ok(ada.common().includes(fromPeer.solo));
  assert.equal(ada.orbit.store.privateAct(act.act), false);
  assert.equal(ada.row(hers)?.text, "Print at North.");
});

for (const before of [false, true]) for (const action of ["merge", "forget"] as const) {
  test(`a team owner's agent can ${action} private entries made ${before ? "before joining anonymously" : "in the team"}`, { tags: ["memory.merge", "memory.forget"] }, async t => {
    const world = new World(322), device = new Team(world, teamModules, "ada");
    const make = async (orbit: Orbit) => (await world.finish(orbit.me.call(createEntry, { text: "Private proof" }))).out.entry;
    let earlier: MemoryKey | undefined;
    if (before) {
      const solo = await world.finish(Orbit.open(device.host(), device.modules, { ...device.setup(), person: "me", workspace: { kind: "solo", name: "" } }));
      try {
        await world.finish(solo.part("memory").start());
        earlier = await make(solo);
      } finally { await world.finish(solo.close()); }
    }
    const { orbit, write, row, revision, me, agent, call, common, close } = await desk({ device, world });
    t.after(close);
    const entry = earlier ?? await make(orbit), run = agent("run:private");
    assert.equal(row(entry)?.$.made.by?.person, before ? "me" : "ada");
    if (action === "merge") {
      const first = await write("Keep the proof");
      const done = await run(mergeEntries, { entries: [first, entry], text: "Keep the proof" }, { expect: revision(first, entry) });
      assert.ok(orbit.store.privateAct(done.act));
      assert.deepEqual(row(first)?.merged, [entry]);
    } else {
      const target = { entries: [entry] }, options = { expect: revision(entry), key: "forget-private" };
      await assert.rejects(run(forgetEntries, target, options), refused("ask-first"));
      const question = [...me.all(questions)][0]!;
      await call(agree, { question: question.key }, { press: orbit.press() });
      const done = await run(forgetEntries, target, { ...options, plan: question.plan.seal });
      assert.ok(orbit.store.privateAct(done.act));
    }
    assert.equal(me.fate(entries, entry), "deleted");
    assert.ok(!common().includes(entry));
  });
}

for (const share of [true, false]) test(`a stale ${share ? "share" : "unshare"} preview cannot copy a newly added source`, { tags: ["memory.share"] }, async t => {
  const { write, correct, row, revision, call, orbit, close, list, common } = await teamDesk(new World(320), "ada");
  t.after(close);
  const entry = await write({ text: "Reviewed", shared: !share });
  const preview = revision(entry);
  await correct(entry, { sources: { add: [{ at: "https://example.org", title: "Unreviewed source" }] } });
  const options = { expect: share ? preview[0]! : preview, key: "stale", press: orbit.press() };
  await assert.rejects(share ? call(shareEntry, { entry, text: "Reviewed", about: [] }, options) : call(unshareEntry, { entry }, options), refused("changed"));
  assert.equal(row(entry)?.$.private, share);
  assert.equal((await list()).length, 1);
  if (share) assert.doesNotMatch(common(), /Unreviewed source/);
});

async function lending(t: TestContext, { about = [], merged = false }: { about?: string[]; merged?: boolean } = {}) {
  let agents!: AgentEntry, along!: Beside;
  const of = contract({ id: "agent", name: { zh: "智能体", en: "Agent" }, uses: [agentEntry], points: [agentDesk],
    gives: [give(agentDesk, { id: "agent.here", feature: "agent.progress", data: {} })] });
  const world = new World(321);
  const { orbit, write, call, merge, revision, close } = await teamDesk(world, "ada", [{ of, load: async () => ({ default: implement(of, context => {
    agents = context.use(agentEntry);
    context.defer(context.items(beside, items => { if (items[0]?.code) along = items[0].code; }));
    return { gives: { "agent.here": { session: "window", askedByOwner: by => by.person === context.me && by.agent?.session === "run:owner" } } };
  }) }) }]);
  t.after(close);
  await world.finish(orbit.part("agent").start());
  const hidden = await write("Private quote");
  const entry = await write({ text: "Keep the proof.", about, always: true, details: "Unreviewed details", sources: [{ at: hidden, title: "Private title", words: "Private quote" }] });
  const alias = merged ? await write("Superseded") : undefined;
  if (alias) await merge([entry, alias], { text: "Keep the proof." });
  await call(lendEntries, { entries: [entry], lent: true }, { expect: revision(entry), press: orbit.press() });
  const run = (at: "own-chat" | "comment:shared") => agents.open({
    from: orbit.me, agent: { id: "writer", session: "run:owner" }, signal: new AbortController().signal, bounds: () => ({ yes: true }), answer: { at },
  });
  const shared = run("comment:shared");
  const reader: Reader = { ...shared, get: (of, key) => agents.get(shared, of, key) };
  return { shared, own: run("own-chat"), entry, alias, world, hidden, reader, along };
}

test("a lent sentence does not expose or match private citations and unreviewed details in shared answers", { tags: ["memory.lend", "memory.look-up"] }, async t => {
  const { shared, own, entry, world, hidden } = await lending(t);
  const whole = (await world.finish(own.call(getEntry, { entry }))).out;
  assert.deepEqual([whole.details, whole.sources[0]?.words], ["Unreviewed details", "Private quote"]);
  const shown = (await world.finish(shared.call(getEntry, { entry }))).out;
  const listed = (await world.finish(shared.call(listEntries, {}))).out.entries;
  assert.deepEqual([shown.text, shown.details, shown.more, shown.sources, listed.map(row => row.sources)], ["Keep the proof.", "", false, [], [[]]]);
  assert.notEqual(shown.detailsDigest, whole.detailsDigest);
  assert.ok(!JSON.stringify([shown, listed]).includes(hidden));
  for (const search of ["Private", "Unreviewed"]) assert.equal((await world.finish(shared.call(listEntries, { search }))).out.entries.length, 0);
});

test("the reviewed lent sentence reaches a shared AlphainO question and its source stays private", { tags: ["memory.lend", "memory.along"] }, async t => {
  const { reader, along, world } = await lending(t);
  const { sources, current } = await world.finish(along.find(reader, { words: "What shall we keep?" } as Ask, []));
  assert.ok(current());
  const sent = sentOf({ request: "request:1", words: "What shall we keep?", limit: 60000, used: 0, hasPrivate: false, omitted: [],
    sources: sources.map((one, i) => ({ ...one, id: "S" + (i + 1), chars: one.text.length })) } as ContextPacket);
  assert.deepEqual(sent.sources.map(one => one.text), ["Keep the proof."]);
  assert.doesNotMatch(JSON.stringify(sent), /Private quote|Private title|Unreviewed details/);
});

test("a shared source check accepts the lent sentence but cannot match unreviewed details", { tags: ["memory.lend", "memory.by-itself"] }, async t => {
  const { shared, own, entry, world } = await lending(t);
  const cite = (words: string) => ({ text: "Keep the receipt.", sources: [{ at: entry, title: "Proof", words }] });
  for (const words of ["Absent from the entry", "Unreviewed details"]) {
    await assert.rejects(world.finish(shared.call(createEntry, cite(words))), refused("not-there"));
  }
  assert.equal((await world.finish(shared.call(createEntry, cite("Keep the proof.")))).out.already, false);
  assert.equal((await world.finish(own.call(createEntry, { ...cite("Unreviewed details"), text: "Private reminder." }))).out.already, false);
});

test("a shared source check cannot follow a private merged alias to a lent sentence", { tags: ["memory.lend", "memory.sources"] }, async t => {
  const { shared, own, world, alias } = await lending(t, { merged: true });
  const cite = { text: "Keep a copy.", sources: [{ at: alias!, title: "Previous entry", words: "Keep the proof." }] };
  await assert.rejects(world.finish(shared.call(createEntry, cite)), refused("not-there"));
  assert.equal((await world.finish(own.call(createEntry, cite))).out.already, false);
});

test("a scoped always-on lent memory stays out of unrelated shared questions", { tags: ["memory.lend", "memory.along"] }, async t => {
  const { shared, own, world, entry } = await lending(t, { about: ["Bindery"] });
  const unrelated = { words: "Unrelated lunch topic", near: [] };
  for (const reader of [own, shared]) assert.deepEqual((await world.finish(reader.call(listFitting, unrelated))).out.entries, []);
  const named = await world.finish(own.call(listFitting, { ...unrelated, words: "Bindery" }));
  assert.deepEqual(named.out.entries.map(row => row.entry), [entry]);
});
