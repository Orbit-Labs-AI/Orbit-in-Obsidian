import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./adapter.ts";

test("one valid operation must fit the carrier in its final UTF-8 form or refuse before committing", { tags: ["store.capacity-limits"] }, async () => {
  const a = await open(1);
  const { out: { id } } = await a.create("plan");
  const waitsFor = Array.from({ length: 9_200 }, (_, i) => "卷".repeat(195) + String(i));
  const result = await Promise.resolve(a.edit(id, { waitsFor })).catch(e => {
    if (e.reason !== "too-large") throw e;
  });
  if (!result) return assert.equal(a.task(id)?.waitsFor.length, 0);
  const sizes = a.files().map(([, s]) => Buffer.byteLength(s));
  assert.ok(Math.max(...sizes) <= 5_000_000, "acknowledged a " + Math.max(...sizes) + "-byte file");
});
