import { test } from "node:test";
import assert from "node:assert/strict";
import { open, defective } from "./adapter.ts";

test("a recognized act from a newer collection version stays visibly unread across restart", async () => {
  const a = await open(1), b = await open(2);
  const made = await a.create("future");
  await b.receive([defective(a.file(made.act!), "futureCollection")]);
  assert.equal((await b.status()).newer, 1);
  await b.save();
  const restarted = await open(3, { disk: b.disk.fork(), local: b.local.fork() });
  assert.equal((await restarted.status()).newer, 1);
});
