import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./adapter.ts";

test("health reports missing acts when files written in the current session are deleted from the vault", { tags: ["store.intentional-removals", "store.held-records"] }, async () => {
  const a = await open(1);
  try {
    const made = await a.create("written in this session");
    const [path] = a.file(made.act!);
    a.disk.data.delete(path);
    const health = await a.store.health();
    assert.ok(health.missing.length > 0 || health.aside.length > 0);
  } finally {
    await a.close();
  }
});
