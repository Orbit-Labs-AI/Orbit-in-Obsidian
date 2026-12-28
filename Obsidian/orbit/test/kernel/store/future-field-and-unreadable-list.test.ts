import assert from "node:assert/strict";
import { test } from "node:test";
import { collection } from "../../../src/kernel/store/record.ts";
import { each, key, maybe, one, text } from "../../../src/kernel/store/schema.ts";
import { Tx } from "../../../src/kernel/store/tx.ts";
import { open, type Device } from "./adapter.ts";
import { hash } from "./disk.ts";

async function decide(d: Device, of: ReturnType<typeof collection>, fn: (tx: Tx) => void) {
  await d.store.load(of);
  const by = { person: d.person };
  const tx = new Tx(d.store, by, d.clock.now(), undefined, () => "fixedid000000001", c => c === of, () => assert.fail("no nested decision"));
  fn(tx);
  const { act, saved } = d.store.commit({ by, via: "window", op: "t.evo", do: tx.end() });
  await saved;
  return act;
}

test("an unknown field from a newer build is kept and marked unreadable so deletions stay consistent across builds", async () => {
  const oldCol = collection({ id: "t.evo", feature: "t.edit", key: { id: key("evo") }, fields: { title: text(80) } });
  const newCol = collection({ id: "t.evo", feature: "t.edit", key: { id: key("evo") }, fields: { title: text(80), priority: maybe(one(["low", "high"])) } });
  const newer = await open(1), older = await open(2);
  try {
    await decide(newer, newCol, tx => tx.create(newCol, { title: "v1" }, { key: "evo:1" }));
    await decide(newer, newCol, tx => tx.change(newCol, "evo:1", { priority: "high" }));
    await older.receive(newer.files());
    await older.store.load(oldCol);
    const row = older.store.lookUp.get(oldCol, "evo:1")!;
    assert.ok(row.$.open.some(o => o.is === "unreadable" && o.field === "priority"));
    await decide(older, oldCol, tx => tx.delete(oldCol, "evo:1"));
    await newer.receive(older.files());
    assert.equal(newer.store.lookUp.fate(newCol, "evo:1"), "deleted");
  } finally {
    await newer.close();
    await older.close();
  }
});

test("an unreadable value on an ordered list bare path is marked instead of crashing reads", async () => {
  const col = collection({ id: "t.items", feature: "t.edit", key: { id: key("item") }, fields: { tags: each(text(20), 10) } });
  const a = await open(1);
  try {
    await a.store.load(col);
    const line = JSON.stringify({
      v: 1, act: "aaaaaaaaaaaa.1", n: 1, at: "2026-01-01T00:00:00.000Z", device: "dev1",
      by: { person: "ann" }, via: "window", op: "t.edit",
      do: [{ in: "t.items", id: "item:1", made: true, set: { tags: 42, "tags/red": "red" } }],
    }) + "\n";
    await a.receive([["log/dev1/aaaaaaaaaaaa-1-1." + hash(line).slice(0, 20) + ".jsonl", line]]);
    const row = a.store.lookUp.get(col, "item:1")!;
    assert.deepEqual(row.tags, ["red"]);
    assert.ok(row.$.open.some(o => o.is === "unreadable" && o.field === "tags"));
  } finally {
    await a.close();
  }
});
