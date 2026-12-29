import assert from "node:assert/strict";
import test from "node:test";
import { accessModule, sightRule, type MaySee } from "../../../src/contracts/access.ts";
import { inboxModule, listWaiting, waiting } from "../../../src/contracts/inbox.ts";
import { collection, contract, give, implement, key, operation, shape, text, undo, whole, writes, type Module } from "../../../src/kernel/index.ts";
import { carrier, Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";

const name = { zh: "留言", en: "Letter" }, feature = "access.sight";
const letters = collection({ id: "post.letters", key: { letter: key("letter") }, feature, shownAs: "title",
  fields: { title: text(80), person: text(80), agent: text(80) } });
const rooms = collection({ id: "rooms.names", key: { room: key("room") }, feature, fields: { person: text(80) } });
const make = operation({ id: "post.make", name, what: name, feature, does: "write", agent: "may",
  input: shape({ count: whole(1, 10_000) }), writes: [writes(letters, { create: true })], says: () => "Post" });
const enter = operation({ id: "rooms.enter", name, what: name, feature, does: "write", agent: "may",
  input: shape({ person: text(80) }), writes: [writes(rooms, { create: true, fields: ["person"] })], says: () => "Move" });
const directory = contract({ id: "rooms", collections: [rooms], operations: { enter } });
const room: Module = { of: directory, load: async () => ({ default: implement(directory, () => ({ operations: {
  enter(tx, { person }) {
    if (tx.get(rooms, "room:first")) tx.change(rooms, "room:first", { person });
    else tx.create(rooms, { person }, { key: "room:first" });
  },
} })) }) };
type See = MaySee<typeof letters, typeof rooms>;
const addressed: See = ({ before }, by) => before.person === by.person && (!by.agent || before.agent === by.agent.id);

class TeamDevice extends Device {
  override setup() { return { ...super.setup(), workspace: { kind: "team" as const, name: "Post" } }; }
}

async function setup(...rules: See[]) {
  const of = contract({
    id: "post", collections: [letters], operations: { make },
    gives: [
      ...rules.map((may, i) => ({ ...sightRule(letters, may, [rooms]), id: "post.letters-" + i })),
      give(waiting, { id: "post.waiting", feature, data: {} }),
    ],
  });
  const post: Module = { of, load: async () => ({ default: implement(of, () => ({
    operations: {
      make(tx, { count }) {
        for (let i = 0; i < count; i++) tx.create(letters, {
          title: "Confidential " + i, person: i % 2 ? "carol" : "bob", agent: "editor",
        }, { key: `letter:${i}` });
      },
    },
    gives: {
      "post.waiting": { read: look => ({ entries: [...look.all(letters)].map(row => ({
        entry: "post/" + row.letter, round: "first", kind: "message" as const, item: row.letter, title: row.title,
        where: null, line: null, from: null, since: null, due: null, revision: row.$.revision, private: false,
      })) }) },
    },
  })) }) };
  const world = new World(), device = new TeamDevice(world, [
    { of: accessModule, load: () => import("../../../src/modules/access/index.ts") },
    { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") },
    room, post,
  ], "bob", { carrier: carrier(() => true) });
  const orbit = await device.open();
  return { world, device, orbit, post: (count = 1) => world.finish(orbit.me.call(make, { count })) };
}

test("only the addressed person and agent can see a letter by key, name, live list, search, Inbox or undo", { tags: ["access.sight"] }, async t => {
  const { world, device, orbit, post } = await setup(addressed);
  t.after(() => device.close());
  const { act } = await post();
  for (const [by, sees] of [[{ person: "bob" }, true], [{ person: "bob", agent: { id: "editor" } }, true],
    [{ person: "bob", agent: { id: "other" } }, false], [{ person: "carol" }, false]] as const) {
    const stop = new AbortController(), reader = orbit.stay(orbit.as(by, "agent"), stop.signal);
    const live: string[][] = [];
    reader.live(letters, {}, rows => { live.push(rows.map(one => one.title)); });
    await world.finish(orbit.still());
    const expected = sees ? ["Confidential 0"] : [];
    assert.deepEqual(live.at(-1), expected);
    assert.equal(reader.get(letters, "letter:0")?.title, expected[0]);
    assert.equal(reader.nameOf("letter:0").includes("Confidential"), sees);
    assert.equal(reader.fate(letters, "letter:0"), sees ? "here" : "unknown");
    assert.deepEqual([...reader.all(letters)].filter(one => one.title.includes("Confidential")).map(one => one.title), expected);
    const entries = (await world.finish(reader.call(listWaiting, { search: "Confidential" }))).out.entries;
    assert.deepEqual(entries.map(entry => entry.title), expected);
    if (!sees) {
      await assert.rejects(world.finish(reader.call(undo, { act: act! }, { press: orbit.press() })),
        error => !JSON.stringify(error).includes("Confidential"));
    }
    stop.abort();
  }
  assert.equal(orbit.me.get(letters, "letter:0")?.title, "Confidential 0");
});

test("visibility opens cold dependencies and updates a live list even when the letter itself did not change", { tags: ["access.sight"] }, async t => {
  const { device, orbit, world, post } = await setup(({ other }, by) => other(rooms, "room:first")?.before.person === by.person);
  await world.finish(orbit.me.call(enter, { person: "bob" }));
  await post();
  await device.close();
  const again = await device.open();
  t.after(() => device.close());
  const seen: number[] = [];
  again.me.live(letters, {}, rows => { seen.push(rows.length); });
  await world.finish(again.still());
  assert.equal(again.part("rooms").state, "idle");
  assert.equal(seen.at(-1), 1);
  for (const person of ["carol", "bob"]) {
    await world.finish(again.me.call(enter, { person }));
    await world.finish(again.still());
    assert.equal(seen.at(-1), person === "bob" ? 1 : 0);
  }
});

test("a device that opens an empty list before first sync sees the first permitted delivery without reopening", { tags: ["access.sight"] }, async t => {
  const { world, device, orbit, post } = await setup(({ other }, by) => other(rooms, "room:first")?.before.person === by.person);
  const hub = new Hub(world), second = new TeamDevice(world, device.modules, "bob", { carrier: carrier(() => true) });
  const next = await second.open();
  t.after(async () => { await second.close(); await device.close(); });
  const sizes: number[] = [];
  next.me.live(letters, {}, rows => { sizes.push(rows.length); });
  await world.finish(next.still());
  assert.equal(sizes.at(-1), 0);
  await world.finish(orbit.me.call(enter, { person: "bob" }));
  await post();
  for (const one of [device, second]) {
    await world.finish(hub.meet(one, "git"));
    await world.run();
  }
  await world.finish(next.still());
  assert.equal(next.part("rooms").state, "idle");
  assert.equal(sizes.at(-1), 1);
});

test("a sight rule does not turn an ordinary arrival into a global rights change", { tags: ["access.sight"] }, async t => {
  const { device, world, orbit, post } = await setup(addressed);
  t.after(() => device.close());
  const sizes: number[] = [];
  orbit.me.live(letters, {}, rows => { sizes.push(rows.length); });
  await world.finish(orbit.still());
  let rights = 0;
  orbit.me.rights(() => { rights++; });
  await post();
  await world.finish(orbit.still());
  assert.equal(sizes.at(-1), 1);
  assert.equal(rights, 0);
});

test("no sight rule leaves records visible, duplicates and invalid decisions reveal nothing", { tags: ["access.sight"] }, async () => {
  const broken: See = () => { throw new Error("Confidential"); };
  for (const rules of [[], [addressed, addressed], [broken], [() => false], [() => "yes" as unknown as boolean]]) {
    const { orbit, device, post } = await setup(...rules);
    try {
      await post();
      assert.equal([...orbit.me.all(letters)].length, rules.length ? 0 : 1);
      assert.equal(orbit.problems.some(one => String(one.error).includes("Confidential")), false);
    } finally { await device.close(); }
  }
});

test("the person sees only the addressed half of ten thousand letters in under 50 ms", { tags: ["access.sight"] }, async t => {
  const { orbit, device, post } = await setup(addressed);
  t.after(() => device.close());
  await post(10_000);
  const times: number[] = [];
  for (let sample = 0; sample < 5; sample++) {
    const start = performance.now();
    const visible = [...orbit.me.all(letters)];
    times.push(performance.now() - start);
    assert.equal(visible.length, 5_000);
    assert.ok(visible.every(row => row.person === "bob"));
  }
  const median = times.sort((a, b) => a - b)[2]!;
  t.diagnostic("10,000 messages, median ms: " + median);
  assert.ok(median < 50, "median ms: " + median);
});
