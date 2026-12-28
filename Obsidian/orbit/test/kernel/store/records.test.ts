import assert from "node:assert/strict";
import { test } from "node:test";
import { collection, patch, type AnyCollection, type Revision } from "../../../src/kernel/store/record.ts";
import { byPerson, each, flag, key, long, maybe, named, one, text } from "../../../src/kernel/store/schema.ts";
import { Tx } from "../../../src/kernel/store/tx.ts";
import { open, type Device } from "./adapter.ts";

const article = collection({ id: "article.notes", feature: "article.write", shownAs: "title", key: { key: key("note") },
  fields: { title: text(80), approved: maybe(flag()), tags: each(text(40), 20), choices: byPerson(flag()), refs: named(text(100), 20),
    stage: one(["draft", "ready"]), point: maybe(text(30)) },
  countsFor: { approved: ["title"] }, furthest: { stage: ["draft", "ready"] }, quiet: ["point"],
});
const id = "note:one";
async function decide(d: Device, fn: (tx: Tx) => void, of: AnyCollection = article, revision?: Revision) {
  await d.store.load(of);
  const by = { person: d.person };
  const tx = new Tx(d.store, by, d.clock.now(), undefined, () => "fixed", c => c === of, () => assert.fail("no nested decision"));
  if (revision) tx.expect(revision);
  fn(tx);
  const changes = await tx.end();
  if (!changes.length) return undefined;
  const act = await d.store.commit({ by, via: "window", op: "article.write", do: changes });

  return act;
}

test("a claim never accepts a version the reviewer did not see; confirming the new version resolves it", async () => {
  const a = await open(1), b = await open(2, { person: "ben" });
  await decide(a, tx => tx.create(article, { title: "ten", stage: "draft" }, { key: id }));
  await b.receive(a.files());
  await decide(b, tx => tx.change(article, id, { title: "ten thousand" }));
  await decide(a, tx => tx.change(article, id, { approved: true }));
  await a.receive(b.files());
  const before = a.store.lookUp.get(article, id)!;
  assert.equal(a.store.lookUp.nameOf(id), "ten thousand");
  assert.equal(a.store.nameOf(id, () => false), id);
  assert.equal(a.store.lookUp.nameOf("other:one"), "other:one");
  assert.equal(before.approved, null);
  assert.ok(before.$.open.some(one => one.is === "in-question"));
  await decide(a, tx => tx.change(article, id, { approved: true }), article, before.$.revision);
  const after = a.store.lookUp.get(article, id)!;
  assert.ok(after.approved);
  assert.equal(after.$.open.length, 0);
  assert.equal(after.$.made.by.person, "ann");
  assert.equal(a.store.lookUp.wrote(article, id, "title")?.by.person, "ben");
});

test("two people who add a tag while apart have no conflict, and a third can go on adding", async () => {
  const a = await open(1), b = await open(2, { person: "ben" });
  await decide(a, tx => tx.create(article, { title: "new", stage: "draft" }, { key: id }));
  await b.receive(a.files());
  const left = await decide(a, tx => tx.change(article, id, { tags: { add: ["red"] } }));
  await decide(b, tx => tx.change(article, id, { tags: { add: ["blue"] } }));
  await a.receive(b.files());
  await b.receive(a.files());
  assert.deepEqual(a.store.lookUp.get(article, id)!.$.open, []);
  assert.deepEqual(a.store.lookUp.get(article, id)?.tags, b.store.lookUp.get(article, id)?.tags);
  assert.deepEqual(Object.keys(left!.do[0]!.set), ["tags/red"]);
  await decide(a, tx => tx.change(article, id, { tags: { add: ["green"] } }));
  assert.equal(a.store.lookUp.get(article, id)!.tags.at(-1), "green");
});

test("a patch names only touched entries; by-person writes cannot change somebody else's answer", async () => {
  const a = await open(1), b = await open(2, { person: "ben" });
  const input = patch(article, ["refs", "tags", "choices"]);
  assert.ok(input.check({ tags: { add: ["a"] }, choices: true }).ok);
  assert.ok(!input.check({ title: "outside" }).ok);
  const made = await decide(a, tx => tx.create(article, { title: "new", stage: "draft", tags: ["z", "x"] }, { key: id }));
  assert.ok(made?.do[0]?.made);
  await b.receive(a.files());
  const edit = await decide(a, tx => tx.change(article, id, { tags: { add: ["a"], remove: ["x"], order: ["a"] }, refs: { home: "p" }, choices: true }));
  assert.ok(!Object.hasOwn(edit!.do[0]!.set, "tags/z"));
  await decide(b, tx => tx.change(article, id, { choices: false, refs: { work: "r" } }));
  await a.receive(b.files());
  const row = a.store.lookUp.get(article, id)!;
  assert.deepEqual(row.tags, ["a", "z"]);
  assert.deepEqual(row.refs, { home: "p", work: "r" });
  assert.deepEqual(row.choices, { ann: true, ben: false });
  assert.equal(row.point, null);
  await assert.rejects(decide(a, tx => tx.resolve(article, id, "choices/ben", true, row.$.revision)), { reason: "forbidden" });
});

test("only the revision that includes all current heads may settle a conflict, even by keeping the shown value", async () => {
  const a = await open(1), b = await open(2);
  await decide(a, tx => tx.create(article, { title: "new", stage: "draft" }, { key: id }));
  await b.receive(a.files());
  await decide(a, tx => tx.change(article, id, { title: "left" }));
  const earlier = a.store.lookUp.get(article, id)!.$.revision;
  await decide(b, tx => tx.change(article, id, { title: "right" }));
  await a.receive(b.files());
  const row = a.store.lookUp.get(article, id)!;
  assert.notEqual(earlier, row.$.revision);
  assert.ok(row.$.open.some(one => one.is === "other-value"));
  await assert.rejects(decide(a, tx => tx.change(article, id, { title: "third" })), { reason: "conflict" });
  await assert.rejects(decide(a, tx => tx.change(article, id, { title: "third" }), article, earlier), { reason: "changed" });
  await assert.rejects(decide(a, tx => tx.resolve(article, id, "title", "third", earlier)), { reason: "changed" });
  assert.equal(await decide(a, tx => tx.change(article, id, { title: row.title })), undefined);
  await decide(a, tx => tx.resolve(article, id, "title", row.title, row.$.revision));
  assert.equal(a.store.lookUp.get(article, id)!.$.open.length, 0);
});

test("withdrawing a deletion does not withdraw another deletion or replace the original author", async () => {
  const a = await open(1), b = await open(2, { person: "ben" });
  await decide(a, tx => tx.create(article, { title: "work", stage: "draft" }, { key: id }));
  await b.receive(a.files());
  const left = await decide(a, tx => tx.delete(article, id));
  await decide(b, tx => tx.delete(article, id));
  await a.receive(b.files());
  await assert.rejects(decide(a, tx => tx.restore(article, id, "$gone", null, left!.act)), { reason: "stale" });
  assert.equal(a.store.lookUp.fate(article, id), "deleted");
  await decide(a, tx => tx.restore(article, id));
  assert.equal(a.store.lookUp.get(article, id)!.$.made.by.person, "ann");
});

test("live updates name exactly the changed rows and long text stays out of the checkpoint", async () => {
  const notes = collection({ id: "article.long", feature: "article.read", key: { key: key("note") }, fields: { body: long(2000) } });
  const a = await open(1), stop = new AbortController();
  await a.store.load(notes);
  const seen: unknown[] = [];
  a.store.live(notes, {}, (rows, act, change) => seen.push([rows.length, act?.op, change]), stop.signal);
  await a.still();
  await decide(a, tx => tx.create(notes, { body: "secret phrase" }, { key: id }), notes);
  await a.still();
  assert.equal((await a.store.archive.text(notes, id, "body")).text, "secret phrase");
  await a.save();
  assert.ok(![...a.local.data.values()].some(text => text.includes("secret phrase")));
  await decide(a, tx => tx.change(notes, id, { body: "edited long paragraph" }), notes);
  await a.still();
  await a.save();
  assert.ok(![...a.local.data.values()].some(text => text.includes("edited long paragraph")));
  const b = await open(2, { disk: a.disk.fork(), local: a.local.fork() });
  await b.store.load(notes);
  assert.equal(b.store.lookUp.get(notes, id)?.body.length, "edited long paragraph".length);
  await decide(a, tx => tx.delete(notes, id), notes);
  await a.still();
  stop.abort();
  assert.deepEqual(seen, [[0, undefined, { all: true }],
    [1, "article.write", { came: [id], went: [], changed: [] }],
    [1, "article.write", { came: [], went: [], changed: [id] }],
    [0, "article.write", { came: [], went: [id], changed: [] }]]);
});

test("device-only drafts survive restart, evict only older drafts and never reach a shared log", async () => {
  const drafts = collection({ id: "notes.drafts", feature: "notes.draft", key: { id: text(40) }, fields: { title: text(100), body: long(5000) }, place: "device", most: 2 });
  const a = await open(1);
  for (const key of ["one", "two", "three"]) await decide(a, tx => tx.create(drafts, { title: key, body: "Draft " + key }, { key }), drafts);
  assert.equal(a.files().length, 0);
  const b = await open(2, { disk: a.disk.fork(), local: a.local.fork() });
  await b.store.load(drafts);
  assert.deepEqual([...b.store.lookUp.all(drafts)].map(row => row.id), ["two", "three"]);
  assert.equal((await b.store.history(drafts, "two")).length, 0);
  assert.equal((await b.store.archive.text(drafts, "two", "body")).text, "Draft two");
  assert.equal((await b.store.archive.texts(drafts, ["three"], "body")).get("three"), "Draft three");
});
