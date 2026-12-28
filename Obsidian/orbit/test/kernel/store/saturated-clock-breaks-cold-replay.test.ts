import assert from "node:assert/strict";
import { test } from "node:test";
import { encode, open } from "./adapter.ts";

test("cold replay preserves causal order after the causal number saturates at LAST_N", async () => {
  const a = await open(1), b = await open(2);
  const made = await a.create("earlier");
  const base = await a.act(made.act!);
  const bigId = "zzzzzzzzzzzz.1";
  await b.receive([encode([{ ...base, act: bigId, n: 9e15 }], "log/dev1/zzzzzzzzzzzz-1-1")]);
  const edit = await b.edit(made.out.id, { title: "later" });
  assert.ok(edit.act! < bigId);
  assert.equal(b.task(made.out.id)?.title, "later");
  const cold = await open(3, { disk: b.disk.fork() });
  try {
    assert.equal(cold.task(made.out.id)?.title, "later");
    assert.equal(cold.conflicts(made.out.id).length, 0);
  } finally {
    await a.close();
    await b.close();
    await cold.close();
  }
});
