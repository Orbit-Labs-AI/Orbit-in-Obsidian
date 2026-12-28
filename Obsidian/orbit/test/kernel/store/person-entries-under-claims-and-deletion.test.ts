import assert from "node:assert/strict";
import { test } from "node:test";
import { collection } from "../../../src/kernel/store/record.ts";
import { byPerson, flag, key, named, one, text } from "../../../src/kernel/store/schema.ts";
import { Tx } from "../../../src/kernel/store/tx.ts";
import { open, type Device } from "./adapter.ts";

async function decide(d: Device, of: ReturnType<typeof collection>, fn: (tx: Tx) => void) {
  await d.store.load(of);
  const by = { person: d.person };
  const tx = new Tx(d.store, by, d.clock.now(), undefined, () => "fixedid000000001", c => c === of, () => assert.fail("no nested decision"));
  fn(tx);
  const { act, saved } = d.store.commit({ by, via: "window", op: "work.decide", do: tx.end() });
  await saved;
  return act;
}

test("a byPerson vote with countsFor lets colleagues vote and puts votes in question after an unseen edit", async () => {
  const decisions = collection({
    id: "work.decisions", feature: "work.decide", key: { id: key("dec") },
    fields: { proposal: text(200), votes: byPerson(one(["yes", "no"])) },
    countsFor: { votes: ["proposal"] },
  });
  const ann = await open(1, { person: "ann" }), ben = await open(2, { person: "ben" });
  try {
    await decide(ann, decisions, tx => tx.create(decisions, { proposal: "Spend 10" }, { key: "dec:1" }));
    await ben.receive(ann.files());
    await decide(ann, decisions, tx => tx.change(decisions, "dec:1", { votes: "yes" }));
    await ben.receive(ann.files());
    await decide(ben, decisions, tx => tx.change(decisions, "dec:1", { votes: "no" }));
    await decide(ben, decisions, tx => tx.change(decisions, "dec:1", { proposal: "Spend 10,000" }));
    await ann.receive(ben.files());
    const row = ann.store.lookUp.get(decisions, "dec:1")!;
    assert.ok(row.$.open.some(o => o.is === "in-question"));
  } finally {
    await ann.close();
    await ben.close();
  }
});

test("editing one member of a byPerson or named field during deleted-unseen neither blocks nor steals untouched entries", async () => {
  const col = collection({
    id: "t.poll", feature: "t.poll", key: { id: key("poll") },
    fields: { title: text(80), votes: byPerson(flag()), refs: named(text(80), 20) },
  });
  const ann = await open(1, { person: "ann" }), ben = await open(2, { person: "ben" });
  try {
    await decide(ann, col, tx => tx.create(col, { title: "v1", refs: { a: "from-ann" } }, { key: "poll:1" }));
    await decide(ann, col, tx => tx.change(col, "poll:1", { votes: true }));
    await ben.receive(ann.files());
    await decide(ann, col, tx => tx.delete(col, "poll:1"));
    await decide(ben, col, tx => tx.change(col, "poll:1", { title: "v2" }));
    await ben.receive(ann.files());
    const act = await decide(ben, col, tx => tx.change(col, "poll:1", { votes: false, refs: { b: "from-ben" } }));
    assert.equal(Object.hasOwn(act.do[0]!.set, "refs/a"), false);
    assert.equal(ben.store.lookUp.wrote(col, "poll:1", "refs", "a")?.by.person, "ann");
    assert.deepEqual(ben.store.lookUp.get(col, "poll:1")?.votes, { ann: true, ben: false });
  } finally {
    await ann.close();
    await ben.close();
  }
});
