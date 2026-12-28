import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./adapter.ts";

test("two installs accepting an identical request offline record one effect", async () => {
  const a = await open(1), b = await open(2);
  const key = { key: "confirmed" };
  const { out: { id } } = await a.post("reply", undefined, key, "helper");
  await b.post("reply", undefined, key, "helper");
  await a.receive(b.files());
  assert.equal(a.comments().length, 1);
  assert.equal((await a.commentHistory(id)).length, 1, "the two effects have different act IDs");
});
