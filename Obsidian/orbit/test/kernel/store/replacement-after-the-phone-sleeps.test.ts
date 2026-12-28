import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./adapter.ts";

test("compact, delay replacement for six months, deliver deletion first and restore duplicate loose files", async () => {
  let sent = false;
  const a = await open(1, { sent: () => sent }), b = await open(2), phone = await open(3);
  for (let i = 0; i < 16; i++) await a.create("task " + i);
  const originals = a.files();
  await b.receive(originals);
  await phone.receive(originals);
  await phone.save();
  const gone = b.tasks()[0]!;
  await b.erase(gone.id);
  const deleted = b.files().filter(([name]) => !a.disk.data.has(name));
  await a.pack();
  a.clock.advance(180 * 86400000);
  await a.still();
  assert.ok(originals.every(([name]) => a.disk.data.has(name)));
  sent = true;
  await a.pack();
  const joined = a.files();
  assert.ok(joined.length < originals.length);
  const awake = await open(4, { disk: phone.disk.fork(), local: phone.local.fork() });
  await awake.receive(deleted, originals.map(([name]) => name));
  assert.ok((await awake.status()).missing.length);
  await awake.receive(joined);
  await awake.receive(originals);
  await awake.receive([...joined, ...deleted]);
  const fresh = await open(5, { disk: awake.disk.fork() });
  for (const reader of [awake, fresh]) {
    assert.equal(reader.tasks().length, 15);
    assert.equal(reader.fate(gone.id), "deleted");
    assert.equal((await reader.history(gone.id)).length, 2);
    assert.equal((await reader.status()).missing.length, 0);
  }
});
