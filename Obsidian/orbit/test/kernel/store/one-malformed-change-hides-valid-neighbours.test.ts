import { test } from "node:test";
import assert from "node:assert/strict";
import { open, defective } from "./adapter.ts";

test("a malformed deletion is quarantined without stranding a later good task", async () => {
  const a = await open(1), b = await open(2);
  const first = await a.create("one"), good = await a.create("two");
  const file = defective(a.file(first.act!), "invalidDelete", a.file(good.act!));
  await b.receive([file]);
  await b.receive([file]);
  const state = await b.status();
  assert.ok(b.task(good.out.id) && state.unread.length,
    "no usable row and no unread file; reported errors=" + b.problems.map(p => String(p.error)).join());
});
