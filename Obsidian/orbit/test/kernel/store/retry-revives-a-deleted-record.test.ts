import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./adapter.ts";

test("a retry of an old request cannot restore a record after receipt eviction", async () => {
  const a = await open(1);
  const options = { key: "original" };
  const first = await a.create("old", options);
  await a.erase(first.out.id);
  await Promise.all(Array.from({ length: 5_000 }, (_, i) => a.create("new " + i, { key: "new-" + i })));
  await a.still();
  await a.create("old", options);
  assert.equal(a.fate(first.out.id), "deleted");
});
