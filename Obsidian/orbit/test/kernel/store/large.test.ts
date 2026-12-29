import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { collection, contract, each, implement, key, maybe, operation, patch, shape, text, whole, writes, type Difference } from "../../../src/kernel/index.ts";
import { Table } from "../../../src/kernel/store/table.ts";
import { Device, World } from "../../kit/world/world.ts";

const letters = collection({
  id: "post.letters", feature: "post.write", name: { zh: "信件", en: "Letters" }, key: { letter: key("letter") },
  fields: { title: text(200), to: maybe(text(80)), marks: each(text(20), 20) },
});
const stamp = (n: number) => ({ act: "writer." + n, n, at: "2026-12-29T08:00:00.000Z", device: "mac", by: { person: "me" } });
function filled(count: number) {
  const table = new Table(letters);
  for (let n = 1; n <= count; n++) table.fold(stamp(n), { in: letters.id, id: "letter:" + n, made: true, seen: [], set: { title: "Letter " + n, to: "Ann", "marks/new": true } });
  return table;
}
function counted(t: TestContext) {
  const stringify = JSON.stringify, count = { digests: 0 };
  t.mock.method(JSON, "stringify", (...given: Parameters<typeof JSON.stringify>) => { count.digests++; return stringify(...given); });
  return count;
}

test("reading 5,000 records seals none of them; the revision of one costs that one only", t => {
  const table = filled(5_000), count = counted(t);
  const rows = [...table.all()];
  assert.equal(rows.length, 5_000);
  assert.equal(count.digests, 0);
  const { revision } = rows[7]!.$;
  assert.ok(count.digests > 0 && count.digests < 12, String(count.digests));
  const once = count.digests;
  assert.equal(rows[7]!.$.revision, revision);
  assert.equal(count.digests, once);
});

test("whoever holds a record gives the revision of what he saw, also when he asks for it after a later change", () => {
  const table = filled(3), seen = table.get("letter:2")!, before = filled(3).get("letter:2")!.$.revision;
  table.fold(stamp(4), table.change("letter:2", { title: "Rewritten", "marks/new": null }));
  const now = table.get("letter:2")!;
  assert.equal(seen.$.revision, before);
  assert.equal(seen.title, "Letter 2");
  assert.notEqual(now.$.revision, before);
  assert.equal(now.$.revision, table.revision("letter:2"));
});

test("a record reads the same through every door: spread, JSON and a copy hold the revision", () => {
  const row = filled(1).get("letter:1")!, { revision } = row.$;
  assert.equal({ ...row.$ }.revision, revision);
  assert.equal(JSON.parse(JSON.stringify(row)).$.revision, revision);
  assert.equal(structuredClone(row).$.revision, revision);
  assert.ok(Object.isFrozen(row) && Object.isFrozen(row.$) && Object.isFrozen(row.$.made) && Object.isFrozen(row.$.open));
});

const words = (en: string) => ({ en, zh: en });
/** A post office with `count` letters, in the shared log or on this device only. */
async function office(place: "space" | "device", count: number) {
  const rows = collection({ id: "office.letters", feature: "office.keep", key: { letter: key("letter") }, fields: { title: text(200), n: whole(0, 100_000) }, ...place === "device" && { place } });
  const how = { feature: "office.keep", does: "write", agent: "may", name: words("keep"), what: words("keep"), ...place === "device" ? { silent: true as const } : { says: () => "keep" } };
  const fill = operation({ ...how, id: "office.fill", input: shape({ count: whole(0, 100_000) }), writes: [writes(rows, { create: true })] } as never) as any;
  const change = operation({ ...how, id: "office.change", input: shape({ letter: key("letter"), set: patch(rows, ["title", "n"]) }), writes: [writes(rows, { create: true, fields: ["title", "n"] })] } as never) as any;
  const of = contract({ id: "office", collections: [rows], operations: { fill, change } });
  const world = new World(3), device = new Device(world, [{ of, load: async () => ({ default: implement(of, () => ({ operations: {
    fill: (tx: any, { count }: { count: number }) => { for (let n = 0; n < count; n++) tx.create(rows, { title: "Letter " + n, n }, { key: "letter:l" + n }); },
    change: (tx: any, { letter, set }: any) => { if (tx.get(rows, letter)) tx.change(rows, letter, set); else tx.create(rows, { title: "New", n: 0, ...set }, { key: letter }); },
  } } as never)) }) }] as never);
  const { me } = await device.open();
  await world.finish(me.call(fill, { count }));
  const set = (letter: string, set: object) => world.finish(me.call(change, { letter, set }));
  return { rows, world, device, me, set };
}

for (const place of ["space", "device"] as const) {
  test(`one change among 2,000 records (${place}): whoever watches looks at one record and hears of one`, async () => {
    const { rows, world, device, me, set } = await office(place, 2_000);
    let asked = 0;
    const heard: { readonly rows: readonly any[]; readonly change: Difference<string> }[] = [];
    const stop = me.live(rows as never, { where: (row: any) => { asked++; return row.n % 2 === 0; } }, (rows, change) => { heard.push({ rows, change: change as Difference<string> }); });
    await world.run();
    assert.equal(heard.at(-1)!.rows.length, 1_000);
    const first = heard.at(-1)!.rows;
    asked = 0;
    await set("letter:l10", { title: "Rewritten" });
    await world.run();
    assert.deepEqual(heard.at(-1)!.change, { came: [], went: [], changed: ["letter:l10"] });
    if (place === "space") assert.equal(asked, 1);
    assert.equal(heard.at(-1)!.rows.filter((row, at) => row !== first[at]).length, 1);
    await set("letter:l12", { n: 13 });
    await set("letter:new", { n: 2 });
    await world.run();
    assert.deepEqual(heard.slice(-2).map(one => one.change), [{ came: [], went: ["letter:l12"], changed: [] }, { came: ["letter:new"], went: [], changed: [] }]);
    const count = heard.length;
    await set("letter:l11", { title: "Not one of those that are watched" });
    await world.run();
    assert.equal(heard.length, count);
    stop();
    await device.close();
  });
}

test("a list of 20 hears of the record that moves up when one leaves it", async () => {
  const { rows, world, device, me, set } = await office("space", 200);
  const heard: { readonly ids: readonly string[]; readonly change: Difference<string> }[] = [];
  me.live(rows as never, { limit: 20, order: (a: any, b: any) => a.n - b.n }, (rows, change) => { heard.push({ ids: rows.map((row: any) => row.letter), change: change as Difference<string> }); });
  await world.run();
  await set("letter:l3", { n: 9_000 });
  await world.run();
  assert.deepEqual(heard.at(-1)!.change, { came: ["letter:l20"], went: ["letter:l3"], changed: [] });
  assert.equal(heard.at(-1)!.ids.length, 20);
  await device.close();
});
