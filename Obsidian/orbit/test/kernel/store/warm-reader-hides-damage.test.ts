import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./adapter.ts";

test("a damaged file already in the catalog is reported as unreadable on a warm reader too", { tags: ["store.held-records"] }, async () => {
  const a = await open(1);
  const { act } = await a.create("first");
  const [name] = a.file(act!);
  await a.save();
  await a.receive([[name, ""]]);
  const warm = await open(2, { disk: a.disk.fork(), local: a.local.fork() });
  const cold = await open(3, { disk: a.disk.fork() });
  const states = await Promise.all([a.status(), warm.status(), cold.status()]);
  assert.deepEqual(states.map(s => s.unread.length), [1, 1, 1], "live, warm and fresh warnings");
});
