import assert from "node:assert/strict";
import { test } from "node:test";
import { collection } from "../../../src/kernel/store/record.ts";
import { flag, key, long, maybe, text } from "../../../src/kernel/store/schema.ts";
import { Tx } from "../../../src/kernel/store/tx.ts";
import { open, type Device } from "./adapter.ts";

async function decide(d: Device, of: ReturnType<typeof collection>, fn: (tx: Tx) => void) {
  await d.store.load(of);
  const by = { person: d.person };
  const tx = new Tx(d.store, by, d.clock.now(), undefined, () => "fixedid000000001", c => c === of, () => assert.fail("no nested decision"));
  fn(tx);
  const { act, saved } = d.store.commit({ by, via: "window", op: "t.op", do: tx.end() });
  await saved;
  return act;
}

test("concurrent deletions produce the same $.open order regardless of file delivery order", async () => {
  const col = collection({ id: "t.del", feature: "t.del", key: { id: key("d") }, fields: { title: text(80) } });
  const a = await open(1, { person: "ann" }), b = await open(2, { person: "ben" }), c = await open(3, { person: "chen" });
  const r1 = await open(4), r2 = await open(5);
  try {
    const made = await decide(a, col, tx => tx.create(col, { title: "v1" }, { key: "d:1" }));
    await b.receive(a.files());
    await c.receive(a.files());
    const dA = await decide(a, col, tx => tx.delete(col, "d:1"));
    const dB = await decide(b, col, tx => tx.delete(col, "d:1"));
    const eC = await decide(c, col, tx => tx.change(col, "d:1", { title: "v2" }));
    await r1.store.load(col);
    await r2.store.load(col);
    await r1.receive([a.file(made.act), c.file(eC.act), a.file(dA.act), b.file(dB.act)]);
    await r2.receive([a.file(made.act), c.file(eC.act), b.file(dB.act), a.file(dA.act)]);
    assert.deepEqual(r1.store.lookUp.get(col, "d:1")?.$.open, r2.store.lookUp.get(col, "d:1")?.$.open);
  } finally {
    for (const d of [a, b, c, r1, r2]) await d.close();
  }
});

test("a stale concurrent approval does not hide a valid approval of the newer version", async () => {
  const col = collection({ id: "t.rev", feature: "t.rev", key: { id: key("rev") }, fields: { title: text(80), approved: maybe(flag()) }, countsFor: { approved: ["title"] } });
  const a = await open(1, { person: "ann" }), b = await open(2, { person: "ben" });
  try {
    await decide(a, col, tx => tx.create(col, { title: "v1" }, { key: "rev:1" }));
    await b.receive(a.files());
    for (let i = 0; i < 5; i++) await a.create("pad" + i);
    await decide(b, col, tx => tx.change(col, "rev:1", { title: "v2" }));
    await decide(b, col, tx => tx.change(col, "rev:1", { approved: true }));
    await decide(a, col, tx => tx.change(col, "rev:1", { approved: true }));
    await a.receive(b.files());
    const row = a.store.lookUp.get(col, "rev:1")!;
    assert.ok(row.approved === true || row.$.open.some(o => o.is === "other-value" && o.field === "approved" && o.wrote.by.person === "ben"));
  } finally {
    await a.close();
    await b.close();
  }
});

test("long text conflicts expose LongText instead of the $apart sentinel and allow saving the literal text $apart", async () => {
  const notes = collection({ id: "t.notes", feature: "t.notes", key: { id: key("note") }, fields: { body: long(2000) } });
  const a = await open(1), b = await open(2);
  try {
    await decide(a, notes, tx => tx.create(notes, { body: "initial" }, { key: "note:1" }));
    await b.receive(a.files());
    await decide(a, notes, tx => tx.change(notes, "note:1", { body: "left body" }));
    await decide(b, notes, tx => tx.change(notes, "note:1", { body: "right body" }));
    await a.receive(b.files());
    const clash = a.store.lookUp.get(notes, "note:1")!.$.open.find(o => o.is === "other-value" && o.field === "body");
    assert.ok(clash && clash.is === "other-value" && typeof clash.value === "object" && clash.value !== null && "long" in clash.value);
    await decide(a, notes, tx => tx.create(notes, { body: "first" }, { key: "note:2" }));
    await decide(a, notes, tx => tx.change(notes, "note:2", { body: "$apart" }));
    assert.equal((await a.store.archive.text(notes, "note:2", "body")).text, "$apart");
  } finally {
    await a.close();
    await b.close();
  }
});
