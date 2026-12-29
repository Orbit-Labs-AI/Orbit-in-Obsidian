import assert from "node:assert/strict";
import { test } from "node:test";
import { collection, type AnyCollection, type Revision } from "../../../src/kernel/store/record.ts";
import { each, flag, key, maybe, one, text } from "../../../src/kernel/store/schema.ts";
import { Tx } from "../../../src/kernel/store/tx.ts";
import { decode, logRoot, open, type Device } from "./adapter.ts";
import { Disk, hash, turn, type File } from "./disk.ts";

const note = collection({ id: "judge.notes", feature: "judge.write", key: { key: key("note") },
  fields: { title: text(80), stage: one(["draft", "ready"]), tags: each(text(40), 20), approved: maybe(flag()) },
  countsFor: { approved: ["title"] }, furthest: { stage: ["draft", "ready"] } });
const bag = collection({ id: "judge.bags", feature: "judge.write", key: { key: key("bag") }, fields: { tags: each(text(40), 20) } });
const id = "note:one";
const until = async (done: () => boolean) => { for (let i = 0; i < 2000 && !done(); i++) await turn(); assert.ok(done(), "never happened"); };
const file = (acts: unknown[], device = "import", writer = "handmade0000"): File => {
  const body = acts.map(act => JSON.stringify(act) + "\n").join("");
  const all = body + JSON.stringify({ seal: "", of: acts.length, sum: hash(body).slice(0, 20) }) + "\n";
  return [`log/${device}/${writer}-1-${acts.length}.${hash(all).slice(0, 20)}.jsonl`, all];
};
async function decide(d: Device, fn: (tx: Tx) => void, of: AnyCollection = note, more: { revision?: Revision; key?: string } = {}) {
  await d.store.load(of);
  const by = { person: d.person };
  const tx = new Tx(d.store, by, d.clock.now(), more.key, () => "fixed", c => c === of, () => assert.fail("no nested decision"));
  if (more.revision) tx.expect(more.revision);
  fn(tx);
  const changes = await tx.end();
  if (!changes.length) return undefined;
  const act = await d.store.commit({ by, via: "window", op: "judge.write", do: changes, ...(more.key && { req: await d.store.hash([by.person, null, more.key]), sum: await d.store.hash(["judge.write", null]), out: null }) });

  return act;
}
const titles = (d: Device) => d.tasks().map(task => task.title).sort();

test("a saved line with an unnamed author keeps the words but never credits a person", { tags: ["ops.operator-attribution"] }, async () => {
  const a = await open(1), b = await open(2);
  const act = await decide(a, tx => tx.create(note, { title: "old", stage: "draft" }, { key: id }));
  await b.store.load(note);
  const authors = [{ person: "" }, { person: "ann", agent: { id: "" } }];
  await b.receive([file(authors.map((by, i) => ({ ...act, act: "handmade0000." + (i + 1), by, do: [{ ...act!.do[0], id: id + i }] })))]);
  for (const i of authors.keys()) {
    const key = `${id}${i}` as const, row = b.store.lookUp.get(note, key)!;
    assert.equal(row.title, "old");
    assert.equal(row.$.made.by, undefined);
    assert.equal(b.store.lookUp.wrote(note, key, "title")!.by, undefined);
  }
});

test("what arrives while records are being read from the log is in the records", async () => {
  const phone = await open(1), laptop = await open(2), colleague = await open(3, { person: "ben" });
  await phone.create("only on the phone");
  await phone.create("asked twice", { key: "k" });
  await laptop.create("asked twice", { key: "k" });
  await colleague.create("from ben");
  const c = await open(4, { disk: phone.disk.fork() }, false);
  let go = () => {}, held = false;
  const gate = new Promise<void>(resolve => { go = resolve; });
  c.disk.hook = async (kind, path) => { if (kind === "read" && !held && c.disk.data.has(path) && path.startsWith(logRoot + phone.id)) { held = true; await gate; } };
  const loading = c.loadTasks();
  await until(() => held);
  for (const [path, body] of [...laptop.files(), ...colleague.files()]) c.disk.data.set(path, body);
  c.disk.notify();
  await until(() => c.store.known.split(";").length === 3);
  go();
  await loading;
  await c.still();
  const fresh = await open(5, { disk: c.disk.fork() });
  assert.deepEqual(titles(fresh), ["asked twice", "from ben", "only on the phone"]);
  await c.save();
  const restarted = await open(6, { disk: c.disk.fork(), local: c.local.fork() });
  assert.deepEqual([titles(c), titles(restarted)], [titles(fresh), titles(fresh)]);
});

test("an unlisted local log stays named while unreadable and clears on recovery", { tags: ["store.late-files"] }, async () => {
  const a = await open(1);
  await a.create("one");
  const two = await a.create("two");
  await a.save();
  const disk = a.disk.fork(), list = disk.list.bind(disk), path = a.file(two.act!)[0]!;
  disk.list = async folder => (await list(folder)).filter(name => name !== path);
  disk.hook = (kind, file) => { if (kind === "read" && file === path) throw new Error("EACCES"); };
  const b = await open(3, { disk, local: a.local.fork() });
  assert.deepEqual(titles(b), ["one", "two"]);
  assert.ok(b.store.log.unread.has(path));
  delete disk.hook;
  await b.status();
  assert.ok(!b.store.log.unread.has(path));
});

test("opening more collections cannot postpone the first retry of a locked file", { tags: ["store.busy-retry"] }, async () => {
  const source = await open(1);
  await source.create("locked");
  const target = await open(2, { disk: source.disk.fork() }, false);
  const until = target.clock.now() + 500;
  target.disk.hook = (kind, path) => {
    if (kind === "read" && path.startsWith(logRoot) && target.clock.now() < until) throw new Error("EBUSY");
  };
  await target.store.load(note);
  await target.load();
  assert.deepEqual(titles(target), []);
  target.clock.wakes.clear();
  target.clock.advance(1000);
  await turn();
  await target.still();
  assert.deepEqual(titles(target), ["locked"]);
});

test("a file that cannot be read for a moment while records are rebuilt is named, and its acts come back", { tags: ["store.busy-retry"] }, async () => {
  const a = await open(1);
  await a.create("one");
  await a.create("two");
  const c = await open(2, { disk: a.disk.fork() }, false);
  let failed = false;
  c.disk.hook = (kind, path) => { if (kind === "read" && !failed && path.startsWith(logRoot)) { failed = true; throw new Error("EBUSY: resource busy or locked"); } };
  await c.loadTasks();
  const named = c.store.log.unread.size;
  await c.receive();
  await c.save();
  const again = await open(3, { disk: c.disk.fork(), local: c.local.fork() });
  assert.deepEqual(titles(again), ["one", "two"], `lost for good on this device, files named: ${named}, after a full check: ${(await again.status()).unread.length}`);
});

test("a local retry cannot impersonate the parent of a waiting edit", async () => {
  const phone = await open(1), laptop = await open(2);
  const made = await phone.create("work", { key: "k" });
  const edit = await phone.edit(made.out.id, { status: "doing" });
  await laptop.receive([phone.file(edit.act!)]);
  assert.equal(laptop.fate(made.out.id), "travelling");
  const retry = await laptop.create("work", { key: "k" });
  assert.notEqual(retry.act, made.act);
  assert.equal(retry.out.id, made.out.id);
  assert.equal(laptop.task(made.out.id)?.status, "open");
  await laptop.receive(phone.files());
  assert.equal(laptop.task(made.out.id)?.status, "doing");
  assert.equal(laptop.fate(made.out.id), "here");
});

test("one act that names a record twice hides no other file", async () => {
  const a = await open(1), b = await open(2), c = await open(3);
  const made = await a.create("parent"), edit = await a.edit(made.out.id, { title: "child" });
  await b.create("innocent");
  const act = decode(a.file(edit.act!))[0]!;
  await c.receive([file([{ ...act, do: [act.do[0], act.do[0]] }])]);
  await c.receive([...a.files(), ...b.files()]);
  assert.deepEqual(titles(c), ["child", "innocent"]);
});

test("one value of a wrong kind hides no other record of the collection", async () => {
  const a = await open(1);
  await decide(a, tx => tx.create(note, { title: "fine", stage: "draft" }, { key: id }));
  const act = (await a.act((a.store.table(note).get(id) as any).$.made.act))!;
  await a.receive([file([{ ...act, act: "handmade0000.1", do: [{ in: note.id, id: "note:odd", made: true, seen: [], set: { title: "odd", stage: "draft", tags: 5, "tags/x": "x" } }] }])]);
  assert.ok([...a.store.table(note).all()].some(row => (row as any).key === id));
});

test("two people who set the same value have no conflict, so the next change needs no resolution", async () => {
  const a = await open(1), b = await open(2, { person: "ben" });
  await decide(a, tx => tx.create(note, { title: "work", stage: "draft" }, { key: id }));
  await b.receive(a.files());
  for (const d of [a, b]) await decide(d, tx => tx.change(note, id, { stage: "ready", tags: { add: ["red"] } }));
  await a.receive(b.files());
  assert.deepEqual(a.store.lookUp.get(note, id)!.$.open, []);
  await decide(a, tx => tx.change(note, id, { stage: "draft" }));
  await decide(a, tx => tx.change(note, id, { tags: { remove: ["red"] } }));
});

test("a change by an unknown operation survives a warm restart just as on a fresh device", async () => {
  const a = await open(1), b = await open(2);
  const made = await a.create("work"), edit = await a.edit(made.out.id, { title: "a field of the newer operation" });
  await b.receive([a.file(made.act!), file([{ ...decode(a.file(edit.act!))[0]!, op: "next.edit" }])]);
  assert.equal(b.task(made.out.id)?.title, "a field of the newer operation");
  await b.save();
  const updated = await open(3, { disk: b.disk.fork(), local: b.local.fork() }), fresh = await open(4, { disk: b.disk.fork() });
  await updated.receive();
  assert.equal(fresh.task(made.out.id)?.title, "a field of the newer operation");
  assert.equal(updated.task(made.out.id)?.title, fresh.task(made.out.id)?.title);
});

test("a repeated request stays while one of its copies is there", async () => {
  const early = await open(1), late = await open(2);
  await late.create("step");
  await early.create("asked twice", { key: "k" }); await late.create("asked twice", { key: "k" });
  const c = await open(3, {}, false);
  await c.receive([...late.files(), ...early.files()]);
  await c.receive([], early.files().map(([path]) => path));
  await c.loadTasks();
  const fresh = await open(4, { disk: c.disk.fork() });
  assert.deepEqual(titles(fresh), ["asked twice", "step"]);
  assert.deepEqual(titles(c), titles(fresh));
});

test("an edit of a record that began empty waits for its creation", async () => {
  const a = await open(1), b = await open(2, { person: "ben" }), c = await open(3);
  await decide(a, tx => tx.create(bag, {}, { key: "bag:one" }), bag);
  await b.receive(a.files());
  await decide(b, tx => tx.change(bag, "bag:one", { tags: { add: ["x"] } }), bag);
  await c.store.load(bag);
  await c.receive(b.files().filter(([path]) => path.includes(b.id)));
  assert.equal(c.store.lookUp.get(bag, "bag:one")?.$.made.by?.person, undefined, "shown as created by whoever edited it");
});

test("a whole file found after a failed flush counts as written", async () => {
  const a = await open(1);
  let once = true;
  a.disk.hook = (kind, path) => { if (kind === "flush" && once && !path.endsWith(".part")) { once = false; throw new Error("EIO"); } };
  await a.create("work");
  await a.receive();
  assert.deepEqual(titles(a), ["work"]);
});

test("a call that was cancelled before it was written is not reported as missing", async () => {
  const a = await open(1), stop = new AbortController();
  let go = () => {};
  const gate = new Promise<void>(resolve => { go = resolve; });
  a.disk.hook = async (kind, path) => { if (kind === "write" && path.startsWith(logRoot)) await gate; };
  const first = a.create("one");
  await until(() => a.store.log.waiting === 1);
  await turn();
  const cancelled = assert.rejects(Promise.resolve(a.create("two", { signal: stop.signal })), { reason: "cancelled" }), third = a.create("three");
  await until(() => a.store.log.waiting === 3);
  stop.abort();
  go();
  await cancelled; await first; await third;
  await a.still();
  assert.deepEqual((await a.store.health()).missing, []);
});

test("whole groups count in a file that lost its last line break or was renamed", async () => {
  const a = await open(1);
  await a.create("work");
  const [path, body] = a.files()[0]!;
  const seen: Record<string, number> = {};
  for (const [what, one] of Object.entries({ "last line break lost": [path, body.slice(0, -1)], "conflict copy": [path.replace(".jsonl", " (conflicted copy).jsonl"), body], "line added": [path, body + "{}\n"] } as Record<string, File>)) {
    const b = await open(2);
    await b.receive([one]);
    seen[what] = b.tasks().length;
  }
  assert.deepEqual(seen, { "last line break lost": 1, "conflict copy": 1, "line added": 1 });
});

test("joining costs no room where nobody can prove that a file arrived", async () => {
  const a = await open(1);
  for (let i = 0; i < 64; i++) await a.create("t" + i);
  const before = [a.files().length, a.disk.bytes];
  for (let i = 0; i < 4; i++) await a.pack();
  assert.ok(a.files().length <= before[0]! && a.disk.bytes <= before[1]!, `${before} files and bytes became ${[a.files().length, a.disk.bytes]}`);
});

test("of values that did not know of each other the one further along comes first, then a person's before an agent's", async () => {
  const a = await open(1), b = await open(2, { person: "ben" });
  await decide(a, tx => tx.create(note, { title: "work", stage: "draft" }, { key: id }));
  await b.receive(a.files());
  await decide(a, tx => tx.change(note, id, { stage: "ready" }));
  await b.create("later number");
  await decide(b, tx => tx.change(note, id, { stage: "draft", title: "other" }));
  await decide(b, tx => tx.change(note, id, { stage: "ready" }));
  await decide(b, tx => tx.change(note, id, { stage: "draft" }));
  await a.receive(b.files());
  assert.equal(a.store.lookUp.get(note, id)!.stage, "ready");
  const task = await a.create("task"), c = await open(3), d = await open(4, { person: "ben" });
  for (const one of [c, d]) await one.receive(a.files());
  await c.edit(task.out.id, { title: "by a person" });
  await d.create("later number");
  await d.edit(task.out.id, { title: "by an agent" }, { expect: d.task(task.out.id)!.$.revision }, "helper");
  await c.receive(d.files());
  assert.equal(c.task(task.out.id)?.title, "by a person");
});

test("a judgement stands when only a field changed that it does not count for", async () => {
  const a = await open(1);
  await decide(a, tx => tx.create(note, { title: "work", stage: "draft" }, { key: id }));
  await decide(a, tx => tx.change(note, id, { approved: true }));
  await decide(a, tx => tx.change(note, id, { tags: { add: ["red"] } }));
  assert.equal(a.store.lookUp.get(note, id)!.approved, true);
  assert.deepEqual(a.store.lookUp.get(note, id)!.$.open, []);
});

test("a value this Orbit does not know reads as the natural one and is marked", async () => {
  const a = await open(1);
  await decide(a, tx => tx.create(note, { title: "work", stage: "draft" }, { key: id }));
  const act = (await a.act((a.store.table(note).get(id) as any).$.made.act))!;
  await a.receive([file([{ ...act, act: "handmade0000.1", do: [{ in: note.id, id: "note:new", made: true, seen: [], set: { title: "new", stage: "archived" } }] }])]);
  const row = a.store.lookUp.get(note, "note:new")!;
  assert.equal(row.stage, "draft");
  assert.deepEqual(row.$.open, [{ is: "unreadable", field: "stage" }]);
});
