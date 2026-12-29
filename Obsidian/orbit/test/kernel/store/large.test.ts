import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { collection, each, key, maybe, text } from "../../../src/kernel/index.ts";
import { Table } from "../../../src/kernel/store/table.ts";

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
