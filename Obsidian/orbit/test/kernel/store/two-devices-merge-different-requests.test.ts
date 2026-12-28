import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./adapter.ts";

test("same key, different work on two offline installations stays visibly disputed on retry", async () => {
  const a = await open(1), b = await open(2);
  const key = { key: "ticket" };
  const request = await a.create("review", key);
  b.clock.advance(100);
  await b.create("publish", key);
  await a.receive(b.files());
  await b.receive(a.files());
  const retry = async (d: typeof a) => Promise.resolve(d.create("review", key)).then(
    r => r.again ? "replayed" : "created", e => e.reason);
  assert.equal(a.task(request.out.id)?.title, b.task(request.out.id)?.title);
  assert.deepEqual(await Promise.all([retry(a), retry(b)]), ["reused", "reused"]);
});
