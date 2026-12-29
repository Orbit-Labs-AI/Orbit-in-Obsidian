import assert from "node:assert/strict";
import { test } from "node:test";
import { collection } from "../../../src/kernel/store/record.ts";
import { key, text } from "../../../src/kernel/store/schema.ts";
import { Tx } from "../../../src/kernel/store/tx.ts";
import { open, type Device } from "./adapter.ts";

async function decide(d: Device, of: ReturnType<typeof collection>, fn: (tx: Tx) => void, requestKey?: string) {
  await d.store.load(of);
  const by = { person: d.person };
  const tx = new Tx(d.store, by, d.clock.now(), requestKey, () => "fixedid000000001", c => c === of, () => assert.fail("no nested decision"));
  fn(tx);
  const changes = await tx.end();
  const act = await d.store.commit({ by, via: "window", op: "test.write", do: changes, ...(requestKey ? { req: await d.store.hash([by.person, null, requestKey]), sum: await d.store.hash(["test.write", null]), out: null } : {}) });

  return act;
}

test("a lower-numbered keyed twin arriving while blocked on a missing parent still wins tie-breaks", async () => {
  const a = await open(1), b = await open(2), c = await open(3), d1 = await open(4), d2 = await open(5);
  try {
    const root = await a.create("root"), id = root.out.id;
    await b.receive(a.files());
    await c.receive(a.files());
    for (let i = 0; i < 9; i++) await a.create("padA" + i);
    for (let i = 0; i < 4; i++) await c.create("padC" + i);
    const ka = await a.edit(id, { title: "keyed-title" }, { key: "same-edit" });
    const kb = await b.edit(id, { title: "keyed-title" }, { key: "same-edit" });
    assert.notEqual(ka.act, kb.act);
    const rc = await c.edit(id, { title: "rival-title" });
    const fRoot = a.file(root.act!), fA = a.file(ka.act!), fB = b.file(kb.act!), fC = c.file(rc.act!);
    await d1.receive([fA]);
    await d1.receive([fB]);
    await d1.receive([fRoot, fC]);
    await d2.receive([fRoot, fA, fB, fC]);
    assert.equal(d1.task(id)?.title, d2.task(id)?.title);
  } finally {
    for (const d of [a, b, c, d1, d2]) await d.close();
  }
});

test("a conflict on another request does not prevent twins from converging", async () => {
  const a = await open(1), b = await open(2), c = await open(3), d1 = await open(4), d2 = await open(5);
  try {
    const root = await a.create("root"), id = root.out.id;
    await b.receive(a.files());
    await c.receive(a.files());
    for (let i = 0; i < 8; i++) await a.create("padA" + i);
    const ka = await a.edit(id, { title: "same-title" }, { key: "shared-k" });
    const kb = await b.edit(id, { title: "same-title" }, { key: "shared-k" });
    const kc = await c.edit(id, { title: "diff-title" }, { key: "shared-k" });
    const fRoot = a.file(root.act!), fA = a.file(ka.act!), fB = b.file(kb.act!), fC = c.file(kc.act!);
    await d1.receive([fRoot]);
    await d1.receive([fA]);
    await d1.receive([fC]);
    await d1.receive([fB]);
    await d2.receive([fRoot]);
    await d2.receive([fB]);
    await d2.receive([fC]);
    await d2.receive([fA]);
    assert.equal(d1.task(id)?.title, d2.task(id)?.title);
  } finally {
    for (const d of [a, b, c, d1, d2]) await d.close();
  }
});

test("the earliest twin gives the same author and table horizon in either arrival order", async () => {
  const col = collection({ id: "t.race", feature: "t.race", key: { id: key("r") }, fields: { title: text(80) } });
  const a = await open(1, { person: "ann" }), b = await open(2, { person: "ann" }), c = await open(3, { person: "ben" });
  const d1 = await open(4), d2 = await open(5);
  try {
    for (let i = 0; i < 19; i++) await a.create("padA" + i);
    for (let i = 0; i < 9; i++) await c.create("padC" + i);
    const ka = await decide(a, col, tx => tx.create(col, { title: "from-keyed" }, { key: "r:1" }), "k-create");
    const kb = await decide(b, col, tx => tx.create(col, { title: "from-keyed" }, { key: "r:1" }), "k-create");
    const kc = await decide(c, col, tx => tx.create(col, { title: "from-ben" }, { key: "r:1" }));
    const fA = a.file(ka.act), fB = b.file(kb.act), fC = c.file(kc.act);
    await d1.store.load(col);
    await d2.store.load(col);
    await d1.receive([fA]);
    await d1.receive([fC]);
    await d1.receive([fB]);
    await d2.receive([fB]);
    await d2.receive([fC]);
    await d2.receive([fA]);
    assert.equal(d1.store.lookUp.get(col, "r:1")?.$.made.by?.person, "ann");
    assert.deepEqual(d1.store.lookUp.get(col, "r:1")?.$.made, d2.store.lookUp.get(col, "r:1")?.$.made);
    assert.deepEqual(d1.store.table(col).last, d2.store.table(col).last);
  } finally {
    for (const d of [a, b, c, d1, d2]) await d.close();
  }
});
