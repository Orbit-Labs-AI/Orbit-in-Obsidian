import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./adapter.ts";
import { hash } from "./disk.ts";

test("a carrier that filters JSONL leaves the actual local files marked as held, never as delivered", { tags: ["store.held-records"] }, async () => {
  let nudges = 0, enabled = false;
  const a = await open(1, { carrier: { most: 5_000_000, nudge: () => { nudges++; },
    carries: path => enabled || path.endsWith(".md") ? { yes: true } : { yes: false, why: "type-off", says: { en: "JSONL disabled", zh: "未启用 JSONL" } },
    arrived: piece => {
      const text = a.disk.data.get(piece.path)!;
      assert.equal(piece.bytes, Buffer.byteLength(text));
      assert.equal(piece.sum, hash(text).slice(0, 20));
      return enabled ? "yes" : "not-yet";
    },
  } });
  const made = await a.create("任务");
  assert.equal(nudges, 1);
  const held = (await a.store.health()).held;
  assert.deepEqual(held.map(item => [item.path, item.why]), [[a.file(made.act!)[0], "type-off"]]);
  assert.equal((await a.store.archive.travel(made.act!)).is, "held");
  enabled = true;
  assert.equal((await a.store.health()).held.length, 0);
  assert.equal((await a.store.archive.travel(made.act!)).is, "elsewhere");
});

test("the carrier limit counts the closing line too and a refusal never opens a sequence gap", { tags: ["store.capacity-limits"] }, async () => {
  let most = 5_000_000;
  const a = await open(1, { carrier: { get most() { return most; }, nudge() {}, carries: () => ({ yes: true }), arrived: () => "never" } });
  const first = await a.create("任务");
  most = Buffer.byteLength(a.file(first.act!)[1]) - 1;
  await assert.rejects(Promise.resolve(a.create("任务")), { reason: "too-large" });
  most = 5_000_000;
  await a.create("works again");
  assert.equal(a.tasks().length, 2);
  assert.deepEqual((await a.status()).missing, []);
});
