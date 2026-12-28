import { test } from "node:test";
import assert from "node:assert/strict";
import { open, options } from "./adapter.ts";

test("saving from a preview cannot silently resolve a conflict the preview did not show", async () => {
  const a = await open(1), b = await open(2);
  const { out: { id } } = await a.create("original");
  await b.receive(a.files());
  await b.edit(id, { title: "remote" });
  await a.create("one unrelated step");
  await a.edit(id, { title: "local" });
  const expected = options(id, { title: a.task(id)!.title });
  await a.receive(b.files());
  assert.equal(a.conflicts(id)[0]?.value, "remote");
  await Promise.resolve(a.edit(id, { title: "revised" }, expected)).catch(e => { if (e.reason !== "stale") throw e; });
  assert.ok(a.conflicts(id).some(c => c.value === "remote"),
    "saving deleted a rival without an explicit resolution");
});
