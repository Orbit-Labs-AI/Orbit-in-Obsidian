import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./adapter.ts";

test("a duplicate of the same confirmed request cannot undo the user's later deletion", async () => {
  const a = await open(1), b = await open(2);
  const key = { key: "ticket" };
  const first = await a.create("work", key);
  const again = await b.create("work", key);
  assert.equal(first.out.id, again.out.id);
  await a.erase(first.out.id);
  await a.receive(b.files());
  assert.equal(a.fate(first.out.id), "deleted");
  const fresh = await open(3, { disk: a.disk.fork() });
  assert.equal(fresh.fate(first.out.id), "deleted");
});
