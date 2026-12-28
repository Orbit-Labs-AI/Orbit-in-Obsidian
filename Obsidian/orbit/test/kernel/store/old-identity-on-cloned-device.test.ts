import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./adapter.ts";

for (const afterWrite of [false, true]) test(`a copied device ID does not run another installation's local-only rule (already writing: ${afterWrite})`, async () => {
  const a = await open(1);
  if (afterWrite) await a.create("separate work");
  const b = await open(2, { local: a.local.fork() });
  assert.equal(a.id, b.id);
  const { out: { id } } = await a.post("origin");
  const { out: { task } } = await a.convert(id);
  await b.receive(a.files());
  const done = await a.edit(task, { status: "done" });
  await a.still();
  await b.receive([a.file(done.act!)]);
  await b.still();
  assert.equal(a.comment(id)?.solved, true);
  assert.notEqual(b.comment(id)?.solved, true, "the clone resolved a comment without receiving the resolution");
});
