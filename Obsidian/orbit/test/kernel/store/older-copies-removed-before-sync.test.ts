import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./adapter.ts";

test("a backward clock jump cannot substitute for evidence that a replacement reached the carrier", { tags: ["store.intentional-removals"] }, async () => {
  const a = await open(1, { sent: () => false });
  for (let i = 0; i < 16; i++) await a.create("task " + i);
  const originals = a.files();
  await a.pack();
  assert.ok(a.files().length > originals.length);
  a.clock.advance(-2 * 365 * 86400000);
  await a.pack();
  const removed = originals.filter(([p]) => !a.disk.data.has(p));
  assert.equal(removed.length, 0, "removed originals while disconnected after setting the clock backwards");
});
