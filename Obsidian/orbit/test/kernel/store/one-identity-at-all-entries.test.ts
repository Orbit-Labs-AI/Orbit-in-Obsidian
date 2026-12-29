import { test } from "node:test";
import assert from "node:assert/strict";
import { open, keysOf, newKeys } from "./adapter.ts";

test("window, CLI and tool validate the same task; a signed author is checked on demand even in a pack", { tags: ["ops.audit-writes"] }, async () => {
  const pair = await newKeys();
  let current = true;
  const keys = keysOf(pair, (id, act) => current && id === pair.id && act.by.person === "ann" ? { open: pair.open } : undefined);
  const d = await open(1, { keys, sent: () => true });
  const calls = ["window", "cli", "tool"];
  for (const via of calls) {
    await assert.rejects(Promise.resolve(d.via(via, "x".repeat(301))), { reason: "invalid" });
    const result = await d.via(via, "work");
    assert.equal((await d.act(result.act!))?.via, via);
    assert.equal(d.task(result.out.id)?.$.made.by?.person, "ann");
  }
  const item = await d.create("agent work", {}, "helper");
  for (let i = 0; i < 12; i++) await d.create("task " + i);
  await d.pack();
  const reader = await open(2, { person: "ben", keys, disk: d.disk.fork() });
  assert.equal(reader.files().length, 1);
  assert.equal(reader.task(item.out.id)?.$.made.by?.agent?.id, "helper");
  assert.equal(await reader.proven(item.act!), true);
  const switched = await open(3, { person: "ben", keys });
  const mismatch = await switched.create("stale profile label");
  await reader.receive(switched.files());
  assert.equal(await reader.proven(mismatch.act!), false, "the key was not vouched for under this label");
  current = false;
  assert.equal(await reader.proven(item.act!), false);
});
