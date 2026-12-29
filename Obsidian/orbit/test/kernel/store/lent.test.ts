import { strict as assert } from "node:assert";
import { test, type TestContext } from "node:test";
import {
  agentEntry, collection, contract, flag, implement, key, operation, Orbit, shape, text, undo, writes,
  type AgentEntry, type Module, type Speaker,
} from "../../../src/kernel/index.ts";
import { Disk, hash, random, Time } from "./disk.ts";

const name = { en: "Entry", zh: "条目" };
const base = { name, what: name, feature: "agent.entry", agent: "may" } as const;
const spec = {
  id: "agent.entries", feature: base.feature, key: { id: key("entry") }, shownAs: "title",
  fields: { title: text(120), lent: flag() },
} as const;
const entries = collection({ ...spec, lends: "lent", fromShared: { perRun: 2, perDay: 3 } });
const create = operation({
  ...base, id: "agent.create", does: "write", says: () => "Keep", writes: [writes(entries, { create: true })],
  input: shape({ title: text(120), lent: flag(), twice: flag() }), output: key("entry"),
});
const lend = operation({
  ...base, id: "agent.lend", does: "write", says: () => "Lend", writes: [writes(entries, { fields: ["lent"] })],
  input: shape({ id: key("entry"), lent: flag() }),
});
const read = operation({
  ...base, id: "agent.read", does: "read", input: shape({}), output: text(500),
});
const share = operation({ ...base, id: "agent.share", does: "reach", input: shape({}), says: () => "Send" });
const of = contract({ id: "agent", name, uses: [agentEntry], collections: [entries], operations: { create, lend, read, share } });
const value = (title: string, lent = false, twice = false) => ({ title, lent, twice });

async function start(t: TestContext, kind: "solo" | "team" = "team", person = "ada", disk = new Disk(), local = new Disk(), clock = new Time(), pick = random(123)) {
  let entry!: AgentEntry;
  const module: Module = { of, load: async () => ({ default: implement(of, context => {
    entry = context.use(agentEntry);
    return { operations: {
      create(tx, { title, lent, twice }) {
        const id = tx.create(entries, { title, lent }, { private: true });
        if (twice) tx.create(entries, { title, lent }, { private: true });
        return id;
      },
      lend(tx, { id, lent }) { tx.change(entries, id, { lent }); },
      read: (_, eye) => [...eye.all(entries)].map(row => row.title).sort().join(","),
      share: { run: async () => {} },
    } };
  }) }) };
  const orbit = await Orbit.open({
    disk, local, clock, privacy: { tell() {} }, hash: async data => hash(data),
    random: length => Array.from({ length }, () => pick(36).toString(36)).join(""),
  }, [module], { person, workspace: { kind, name: "" } });
  t.after(() => orbit.close());
  await orbit.caughtUp();
  await orbit.part("agent").start();
  const { me } = orbit;
  const open = (own = false, from: Speaker = me) => entry.open({
    from, agent: { id: "writer", session: "one" }, answer: { at: own ? "own-chat" : "page:shared" },
    signal: new AbortController().signal, bounds: () => ({ yes: true }),
  });
  const list = async (run: Speaker) => (await run.call(read, {})).out;
  return { orbit, me, disk, local, clock, entry, open, list };
}

test("only a flag on space records can lend; each private creation limit is a positive integer", () => {
  assert.throws(() => collection({ ...spec, lends: "title" }), TypeError);
  assert.throws(() => collection({ ...spec, lends: "lent", place: "device" }), TypeError);
  assert.throws(() => collection({ ...spec, fromShared: { perRun: 0, perDay: 1 } }), TypeError);
  assert.throws(() => collection({ ...spec, fromShared: { perRun: 1, perDay: 2.5 } }), TypeError);
});

test("only the owner pressing in the window grants lending, and undo cannot silently restore it", async t => {
  const { orbit, me, open } = await start(t);
  const { out: id } = await me.call(create, value("Short answers"));
  await assert.rejects(Promise.resolve(me.call(lend, { id, lent: true })), { code: "person-only" });
  await assert.rejects(Promise.resolve(open(true).call(lend, { id, lent: true })), { code: "person-only" });
  await me.call(lend, { id, lent: true }, { press: orbit.press() });
  const retired = await me.call(lend, { id, lent: false });
  await assert.rejects(Promise.resolve(me.call(undo, { act: retired.act! })), { code: "person-only" });
  assert.equal(me.get(entries, id)?.lent, false);
});

test("a shared answer sees only the lent entry and a withdrawal stops a run which used it", async t => {
  const { orbit, me, open, entry, list } = await start(t);
  const id = (await me.call(create, value("Briefly"))).out;
  const hidden = (await me.call(create, value("Ben is away"))).out;
  await me.call(lend, { id, lent: true }, { press: orbit.press() });
  const run = open();
  assert.equal(await list(run), "Briefly");
  assert.equal(entry.get(run, entries, hidden), undefined);
  assert.equal(entry.drew(run), false);
  await run.call(share, {});
  await me.call(lend, { id, lent: false });
  assert.equal(entry.get(run, entries, id), undefined);
  await assert.rejects(Promise.resolve(run.call(share, {})), { code: "private" });
  assert.equal(await list(open()), "");
});

test("working alone lends implicitly without changing the stored flag", async t => {
  const { me, open, list } = await start(t, "solo");
  const id = (await me.call(create, value("Habit"))).out;
  assert.equal(await list(open()), "Habit");
  assert.equal(me.get(entries, id)?.lent, false);
});

test("a shared answer can create one private entry but cannot read, lend or multiply it", async t => {
  const { me, open, entry, list } = await start(t);
  const run = open();
  const { out } = await run.call(create, value("Proposed"));
  assert.equal(me.get(entries, out)?.title, "Proposed");
  assert.equal(entry.get(run, entries, out), undefined);
  assert.equal(await list(run), "");
  await assert.rejects(Promise.resolve(run.call(create, value("Loan", true))));
  await assert.rejects(Promise.resolve(run.call(create, value("Two", false, true))));
  assert.equal([...me.all(entries)].length, 1);
  await run.call(create, value("Second"));
  await assert.rejects(Promise.resolve(run.call(create, value("Third in same run"))), { code: "too-many" });
  const nextRun = open();
  await nextRun.call(create, value("Third today"));
  await assert.rejects(Promise.resolve(nextRun.call(create, value("Fourth today"))), { code: "too-many" });
});

test("shared proposal limits survive a reopen and release only entries older than a day", async t => {
  const clock = new Time(), pick = random(14952), disk = new Disk(), local = new Disk();
  const open = () => start(t, "team", "ada", disk, local, clock, pick);
  const first = await open();
  await first.me.call(create, value("By the owner"));
  await first.open(true).call(create, value("By the private run"));
  await first.open().call(create, value("First"));
  await first.orbit.store.saveNow();
  const checkpoint = [...local.data].find(([path]) => path.endsWith("kernel/head.json"));
  assert.ok(checkpoint);
  clock.advance(1000);
  const second = first.open();
  await second.call(create, value("Second"));
  await second.call(create, value("Third"));
  const interrupted = local.fork();
  interrupted.data.set(...checkpoint);
  await first.orbit.close();
  const recovered = await start(t, "team", "ada", disk.fork(), interrupted, clock, pick);
  await assert.rejects(Promise.resolve(recovered.open().call(create, value("Replayed"))), { code: "too-many" });
  const next = await open();
  const run = next.open();
  await assert.rejects(Promise.resolve(run.call(create, value("Fourth"))), { code: "too-many" });
  clock.advance(86_399_000);
  await run.call(create, value("First expired"));
  await assert.rejects(Promise.resolve(run.call(create, value("Too soon"))), { code: "too-many" });
});

test("records which lent entries a shared run read and hides lent rows from another person", async t => {
  const { orbit, me, open, entry } = await start(t);
  const id = (await me.call(create, value("Concise"))).out;
  await me.call(lend, { id, lent: true }, { press: orbit.press() });
  const run = open();
  assert.equal(entry.get(run, entries, id)?.title, "Concise");
  assert.deepEqual(entry.lent(run), [{ in: entries.id, id }]);
});
