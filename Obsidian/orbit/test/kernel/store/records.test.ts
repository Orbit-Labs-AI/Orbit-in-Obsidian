import assert from "node:assert/strict";
import { test } from "node:test";
import { collection, patch, type AnyCollection, type Revision } from "../../../src/kernel/store/record.ts";
import { byPerson, each, flag, key, long, maybe, named, one, text } from "../../../src/kernel/store/schema.ts";
import { Table } from "../../../src/kernel/store/table.ts";
import { Tx } from "../../../src/kernel/store/tx.ts";
import { writes, operation } from "../../../src/kernel/declare.ts";
import { tasks } from "../../kit/world/contracts/tasks.ts";
import { open, privateProof, type Device } from "./adapter.ts";

const article = collection({ id: "article.notes", feature: "article.write", shownAs: "title", key: { key: key("note") },
  fields: { title: text(80), approved: maybe(flag()), tags: each(text(40), 20), choices: byPerson(flag()), refs: named(text(100), 20),
    stage: one(["draft", "ready"]), point: maybe(text(30)) },
  countsFor: { approved: ["title"] }, furthest: { stage: ["draft", "ready"] }, quiet: ["point"],
});
test("optional map entries use the member schema and still enforce the key and value limits", { tags: ["store.field-merge"] }, () => {
  const table = new Table(collection({
    id: "article.properties", feature: "article.write", key: { key: key("note") },
    fields: { extra: maybe(named(text(6), 3, text(4))) },
  }));
  assert.equal(table.accepts("extra/id", "summer"), true);
  assert.equal(table.accepts("extra/id", null), true);
  assert.equal(table.accepts("extra/id", { id: "summer" }), false);
  assert.equal(table.accepts("extra/title", "summer"), false);
  assert.equal(table.accepts("extra/id", "overlong"), false);
  assert.equal(table.accepts("extra", { id: "summer" }), false);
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

test("only the owner can check visible old sums by record and source, even after deletion", { tags: ["transfer.import-records"] }, async () => {
  const a = await open(1);
  const first = await decide(a, tx => tx.takeOver(article, id, { from: "team", place: "Tasks", values: { title: "one", stage: "draft" } }, undefined, privateProof));
  const read = (owner: boolean, hidden = false) => new Tx(a.store, { person: a.person }, 0, undefined, () => "fixed", () => owner,
    () => assert.fail(), () => ({ ...a.store.lookUp, by: { person: a.person }, get: (of, key) => hidden ? undefined : a.store.lookUp.get(of, key) }));
  const sums = [first!.do[0]!.old!.sum];
  assert.equal(a.store.privateRecord(id), privateProof);
  assert.deepEqual(read(true).oldSums(article, id, "team", privateProof), sums);
  assert.deepEqual(read(true).oldSums(article, id, "personal", privateProof), []);
  assert.deepEqual(read(true).oldSums(article, "note:two", "team", privateProof), []);
  assert.deepEqual(read(false).oldSums(article, id, "team", privateProof), []);
  assert.deepEqual(read(true, true).oldSums(article, id, "team", privateProof), []);
  assert.deepEqual(read(true).oldSums(article, id, "team", !privateProof), []);
  await decide(a, tx => tx.delete(article, id));
  assert.deepEqual(read(true).oldSums(article, id, "team", privateProof), sums);
  assert.deepEqual(read(true).oldSums(article, id, "team", !privateProof), []);
});

test("a large checkpoint lets a later edit finish between slices without folding it into the old image", { tags: ["store.device-caches"] }, async () => {
  const d = await open(1);
  await decide(d, tx => {
    for (let i = 0; i < 600; i++) tx.create(article, { title: String(i), stage: "draft" }, { key: `note:${i}` });
  });
  const last = "note:599";
  let slices = 0;
  d.clock.date += 100;
  d.clock.frame = async () => {
    d.clock.date += 10;
    if (++slices === 1) await decide(d, tx => tx.change(article, last, { title: "during save" }));
  };
  await d.save();
  assert.ok(slices > 0, "checkpoint blocked the scheduler");
  const image = [...d.local.data].find(([file]) => file.startsWith("kernel/article.notes."))![1];
  assert.ok(!image.includes("during save"));
  const cold = await open(2, { local: d.local.fork(), disk: d.disk.fork() });
  await cold.store.load(article);
  assert.equal(cold.store.table(article).get(last)?.title, "during save");
  await d.save();
  const warm = await open(3, { local: d.local.fork(), disk: d.disk.fork() });
  await warm.store.load(article);
  assert.equal(warm.store.table(article).get(last)?.title, "during save");
});

test("an imported image records a stamp once and restores the source after a local edit", { tags: ["store.late-files", "store.device-caches"] }, async () => {
  const d = await open(1), source = { from: "team/articles", place: "a.md" };
  const taken = await decide(d, tx => tx.takeOver(article, id, { ...source, values: { title: "old", stage: "draft", point: "from source" } }, undefined, privateProof));
  await decide(d, tx => tx.change(article, id, { title: "changed here" }));
  await d.save();
  const image = [...d.local.data].find(([file]) => file.startsWith("kernel/article.notes."))![1];
  assert.equal(image.split(`"act":"${taken!.act}"`).length - 1, 1);
  const warm = await open(2, { local: d.local.fork(), disk: d.disk.fork() });
  const next = await decide(warm, tx => tx.takeOver(article, id, { ...source, previous: taken!.do[0]!.old!.sum, values: { title: "changed there", stage: "ready" } }, undefined, privateProof));
  assert.equal(next!.do[0]!.over!["title"]![0], taken!.act);
  assert.equal(warm.store.table(article).rivals(id).length, 1);
});

test("reading a page does not compute every revision and a later edit cannot change the displayed revision", { tags: ["store.field-merge"] }, async t => {
  const d = await open(1);
  await decide(d, tx => {
    for (let i = 0; i < 100; i++) tx.create(article, { title: String(i), stage: "draft" }, { key: `note:${i}` });
  });
  const table = d.store.table(article), expected = table.revision("note:0");
  const version = t.mock.method(table, "revision");
  const page = [...table.all()];
  assert.equal(page.length, 100);
  assert.equal(version.mock.callCount(), 0);
  const shown = page.find(row => row.key === "note:0")!;
  await decide(d, tx => tx.change(article, "note:0", { title: "changed" }));
  assert.equal(shown.$.revision, expected);
  assert.notEqual(table.get("note:0")!.$.revision, expected);
  await assert.rejects(decide(d, tx => tx.change(article, "note:0", { title: "stale" }), article, shown.$.revision), { reason: "changed" });
});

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
  assert.equal(after.$.made.by?.person, "ann");
  assert.equal(a.store.lookUp.wrote(article, id, "title")?.by?.person, "ben");
});

test("two people who add a tag while apart have no conflict, and a third can go on adding", { tags: ["store.field-merge"] }, async () => {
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

test("concurrent marks of one person use the later clock before n, even after a reload; a change that saw both wins", { tags: ["store.field-merge"] }, async () => {
  const busy = await open(1), ahead = await open(2);
  try {
    await decide(busy, tx => tx.create(article, { title: "Harbour", stage: "draft" }, { key: id }));
    await ahead.receive(busy.files());
    await decide(busy, tx => tx.change(article, id, { title: "Harbour dues" }));
    const earlier = await decide(busy, tx => tx.change(article, id, { choices: true }));
    ahead.clock.advance(3_600_000);
    const later = await decide(ahead, tx => tx.change(article, id, { choices: false }));
    assert.ok(earlier!.n > later!.n && earlier!.at < later!.at);
    await busy.receive(ahead.files());
    await ahead.receive(busy.files());
    const restored = new Table(article);
    restored.overlay(busy.store.table(article).toText());
    for (const table of [busy.store.table(article), ahead.store.table(article), restored]) {
      assert.deepEqual(table.heads(id, "choices/ann").map(head => head.stamp.act), [later!.act, earlier!.act]);
      assert.deepEqual(table.get(id)!.choices, { ann: false });
    }
    const third = await decide(busy, tx => tx.change(article, id, { choices: null }));
    assert.ok(third!.at < later!.at);
    await ahead.receive(busy.files());
    for (const device of [busy, ahead]) {
      assert.deepEqual(device.store.table(article).heads(id, "choices/ann").map(head => head.stamp.act), [third!.act]);
      assert.deepEqual(device.store.lookUp.get(article, id)!.choices, {});
    }
  } finally {
    await busy.close();
    await ahead.close();
  }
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

test("only the revision that includes all current heads may settle a conflict, even by keeping the shown value", { tags: ["store.field-merge"] }, async () => {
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

test("trash lists the last whole record even while an edit waits for its parent", { tags: ["store.deletion-receipts"] }, async () => {
  const a = await open(1), b = await open(2, { person: "ben" });
  await decide(a, tx => tx.create(article, { title: "work", stage: "draft" }, { key: id }));
  await b.receive(a.files());
  const parent = await decide(b, tx => tx.change(article, id, { title: "new" }));
  const edit = await decide(b, tx => tx.change(article, id, { title: "newer" }));
  const deletion = await decide(a, tx => tx.delete(article, id));
  const look = a.store.lookUp;
  assert.equal(look.deleted(article, id)?.$.last.act, deletion!.act);
  await a.receive([b.file(edit!.act)]);
  assert.equal(look.get(article, id), undefined);
  assert.equal(look.fate(article, id), "on-its-way");
  assert.deepEqual(look.deleted(article, id)?.$.open.map(q => q.is), ["incomplete"]);
  assert.deepEqual([...look.deletedOf(article)].map(row => [row.key, row.title, row.$.last.by?.person]), [[id, "work", "ann"]]);
  await a.receive([b.file(parent!.act)]);
  assert.equal(look.get(article, id)?.title, "newer");
  assert.deepEqual([...look.deletedOf(article)], []);
});

test("a second restore cannot combine a live null deletion head with another edit", async () => {
  const a = await open(31);
  await decide(a, tx => tx.create(article, { title: "old", stage: "draft" }, { key: id }));
  await decide(a, tx => tx.delete(article, id));
  await decide(a, tx => tx.restore(article, id));
  await assert.rejects(decide(a, tx => {
    tx.restore(article, id);
    tx.change(article, id, { point: "unexpected" });
  }), { code: "stale" });
  assert.equal(a.store.lookUp.get(article, id)?.point, null);
});

test("a restore that also clears the parent writes nothing under the one-field deletion rule", async () => {
  const a = await open(1);
  const parent = (await a.create("parent")).out.id, child = (await a.create("child")).out.id;
  await a.move(child, parent);
  await a.erase(child);
  await a.edit(parent, { status: "done" });
  const before = a.files().length;
  await assert.rejects(decide(a, tx => {
    tx.restore(tasks, child);
    tx.restore(tasks, child, "parent", null);
  }, tasks, a.store.table(tasks).revision(child)), { reason: "invalid" });
  assert.equal(a.files().length, before);
  assert.equal(a.task(child), undefined);
  assert.equal(a.store.lookUp.deleted(tasks, child)?.parent, parent);
});

test("withdrawing a deletion does not withdraw another deletion or replace the original author", { tags: ["store.deletion-receipts"] }, async () => {
  const a = await open(1), b = await open(2, { person: "ben" });
  await decide(a, tx => tx.create(article, { title: "work", stage: "draft" }, { key: id }));
  await b.receive(a.files());
  const left = await decide(a, tx => tx.delete(article, id));
  await decide(b, tx => tx.delete(article, id));
  await a.receive(b.files());
  await assert.rejects(decide(a, tx => tx.restore(article, id, "$gone", null, left!.act)), { reason: "stale" });
  assert.equal(a.store.lookUp.fate(article, id), "deleted");
  await decide(a, tx => tx.restore(article, id));
  assert.equal(a.store.lookUp.get(article, id)!.$.made.by?.person, "ann");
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

test("withdrawing approval alone is not a judgement, and two rival titles cannot be approved together", { tags: ["store.record-flags"] }, async () => {
  const a = await open(69), b = await open(70);
  const name = { en: "Withdraw", zh: "撤销" };
  const withdraw = operation({ id: "article.withdraw", name, what: name, feature: "article.write", does: "write", agent: "may", input: text(50),
    says: () => name.en, writes: [writes(article, { fields: ["approved"], only: { approved: [null] } })] });
  await decide(a, tx => tx.create(article, { title: "one", stage: "draft", approved: true }, { key: id }));
  await decide(a, tx => { tx.require(withdraw); tx.change(article, id, { approved: null }); });
  assert.equal(a.store.lookUp.get(article, id)?.approved, null);
  await b.receive(a.files());
  await decide(a, tx => tx.change(article, id, { title: "two" }));
  await decide(b, tx => tx.change(article, id, { title: "three" }));
  await a.receive(b.files());
  const read = a.store.lookUp.get(article, id)!;
  await assert.rejects(decide(a, tx => tx.change(article, id, { approved: true }), article, read.$.revision), { code: "conflict" });
});

test("a judgement cannot cover an unreadable value and an older build cannot write over it", async () => {
  const older = await open(67), newer = await open(68);
  const next = collection({ id: article.id, feature: article.feature, key: article.key, fields: { title: text(240) } });
  await decide(newer, tx => tx.create(next, { title: "x".repeat(120) }, { key: id }), next);
  await older.receive(newer.files());
  await older.store.load(article);
  const row = older.store.lookUp.get(article, id)!;
  assert.equal(row.title, "");
  assert.ok(row.$.open.some(q => q.is === "unreadable" && q.field === "title"));
  for (const patch of [{ approved: true }, { title: "cannot see the original" }]) {
    await assert.rejects(decide(older, tx => tx.change(article, id, patch), article, row.$.revision), { code: "unreadable" });
  }
  await decide(older, tx => tx.delete(article, id), article, row.$.revision);
  assert.equal(older.store.lookUp.fate(article, id), "deleted");
  await decide(older, tx => tx.restore(article, id));
  await newer.receive(older.files());
  assert.equal(newer.store.lookUp.get(next, id)?.title, "x".repeat(120));
});

test("going on without a missing reply cannot resolve or approve it, even at the instant it returns", { tags: ["store.stop-waiting"] }, async () => {
  const a = await open(61), b = await open(62), c = await open(63);
  const make = await decide(a, tx => tx.create(article, { title: "start", stage: "draft" }, { key: id }));
  const lost = await decide(a, tx => tx.change(article, id, { title: "first reply" }));
  const latest = await decide(a, tx => tx.change(article, id, { title: "latest reply" }));
  await b.store.load(article);
  await b.receive([a.file(make!.act), a.file(latest!.act)]);
  const table = b.store.table(article);
  const approve = (rev: Revision) => decide(b, tx => tx.change(article, id, { approved: true }), article, rev);
  await assert.rejects(approve(table.revision(id)), { code: "incomplete" });
  const skipped = await b.store.commit({ op: "store.stop-waiting", via: "window", by: { person: "ann" }, do: [], skips: b.store.missing(article.id, id) });
  const carried = b.file(skipped.act);
  await c.store.load(article);
  await c.receive([carried, a.file(latest!.act), a.file(make!.act)]);
  const row = b.store.lookUp.get(article, id)!;
  assert.equal(row.title, "latest reply");
  assert.ok(row.$.open.some(q => q.is === "incomplete" && q.waiting === 0));
  await assert.rejects(approve(row.$.revision), { code: "incomplete" });
  await assert.rejects(decide(b, tx => tx.resolve(article, id, "title", row.title, row.$.revision)), { code: "incomplete" });
  await decide(c, tx => tx.delete(article, id), article, c.store.table(article).revision(id));
  assert.equal(c.store.lookUp.fate(article, id), "deleted");
  for (const reader of [b, c]) await reader.receive([a.file(lost!.act)]);
  await assert.rejects(approve(row.$.revision), { code: "changed" });
  assert.ok(c.store.lookUp.get(article, id)?.$.open.some(q => q.is === "deleted-unseen"));
  await approve(b.store.table(article).revision(id));
  assert.equal(b.store.lookUp.get(article, id)?.approved, true);
});

test("an old source may know the original date and only the last author, neither fact is invented", { tags: ["store.late-files"] }, async () => {
  const a = await open(86), b = await open(87);
  const source = { from: "team/articles", place: "a.md", by: { person: "bo" }, made: { at: "2025-01-04T10:00:00Z" } };
  const taken = await decide(a, tx => tx.takeOver(article, id, { ...source, values: { title: "first", stage: "draft" } }, undefined, privateProof));
  await b.receive(a.files());
  const origin = (await b.act(taken!.act))!.do[0]!.old!;
  const { sum, ...given } = origin;
  assert.equal(sum, await a.store.hash([source.place, source.by, null, source.made, { title: "first", stage: "draft" }]));
  assert.deepEqual(given, source);
  for (const device of [a, b]) {
    await device.store.load(article);
    const { made, last } = device.store.lookUp.get(article, id)!.$;
    assert.deepEqual(made.old, { from: source.from, place: source.place, broughtBy: taken!.by });
    assert.equal(made.by, undefined);
    assert.equal(made.at, source.made.at);
    assert.equal(made.device, null);
    assert.deepEqual(last.by, source.by);
    assert.equal(last.at, undefined);
    assert.deepEqual(device.store.lookUp.wrote(article, id, "title"), last);
  }
});

test("only a declared ordinary state can arrive already in effect, with its actual writer and date", { tags: ["transfer.import-records"] }, async () => {
  const d = await open(820), of = collection({ id: "thread.threads", feature: "thread.write", key: { key: key("note") },
    fields: { words: text(80), resolved: maybe(flag()), approved: maybe(flag()) },
    countsFor: { resolved: ["words"], approved: ["words"] }, oldRights: { approved: [] }, oldStates: ["resolved"],
  });
  const old = { from: "older", place: "Comments", by: { person: "maya" }, at: "2026-09-02T00:00:00Z" };
  await decide(d, tx => tx.takeOver(of, id, { ...old, values: { words: "One", resolved: true, approved: true } }, undefined, privateProof), of);
  const row = d.store.lookUp.get(of, id)!;
  assert.deepEqual([row.resolved, row.approved], [true, null]);
  const stamp = d.store.lookUp.wrote(of, id, "resolved")!;
  assert.deepEqual([stamp.by, stamp.at], [old.by, old.at]);
  assert.throws(() => collection({ ...of, oldStates: ["approved"] }), /oldStates/);
});

test("a second old snapshot is still not a verified judgement", { tags: ["transfer.import-records"] }, async () => {
  const d = await open(821), source = { from: "older", place: "Articles" };
  const first = await decide(d, tx => tx.takeOver(article, id, { ...source, values: { title: "Print", stage: "draft" } }, undefined, privateProof));
  await decide(d, tx => tx.takeOver(article, id, {
    ...source, previous: first!.do[0]!.old!.sum, values: { title: "Print", stage: "ready", approved: true },
  }, undefined, privateProof));
  assert.equal(d.store.lookUp.get(article, id)?.approved, null);
  assert.ok(d.store.lookUp.get(article, id)?.$.open.some(one => one.is === "in-question" && one.field === "approved"));
});

test("a proven old predecessor can replace its own fields but not an unrelated branch, and an unproven deletion hides nothing", async () => {
  const a = await open(88), b = await open(89);
  const source = { from: "team/articles", place: "a.md" };
  const first = await decide(a, tx => tx.takeOver(article, id, { ...source, values: { title: "initial", stage: "draft", point: "old", approved: true } }, undefined, privateProof));
  assert.equal(a.store.lookUp.get(article, id)?.approved, null);
  const other = await decide(a, tx => tx.takeOver(article, id, { ...source, values: { title: "another source head", stage: "ready" } }, undefined, privateProof));
  await b.receive(a.files());
  const previous = first!.do[0]!.old!.sum;
  const next = await decide(b, tx => tx.takeOver(article, id, { ...source, previous, values: { title: "next", stage: "draft" } }, undefined, privateProof));
  const change = next!.do[0]!;
  assert.deepEqual(change.seen, [first!.act]);
  assert.deepEqual(change.over?.title, [first!.act]);
  assert.equal(change.set.point, null);
  assert.ok(!("previous" in change.old!));
  assert.deepEqual(b.store.table(article).heads(id, "title").map(h => h.stamp.act).sort(), [next!.act, other!.act].sort());
  assert.equal(await decide(b, tx => { assert.equal(tx.takeOver(article, id, { ...source, values: null }, undefined, privateProof), "nothing-new"); }), undefined);
  await decide(b, tx => tx.takeOver(article, id, { ...source, previous: next!.do[0]!.old!.sum, values: null }, undefined, privateProof));
  assert.equal(b.store.lookUp.fate(article, id), "here");
  assert.ok(b.store.lookUp.get(article, id)!.$.open.some(q => q.is === "deleted-unseen"));
});

test("device-only drafts survive restart, evict only older drafts and never reach a shared log", { tags: ["store.drafts", "store.device-caches"] }, async () => {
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
