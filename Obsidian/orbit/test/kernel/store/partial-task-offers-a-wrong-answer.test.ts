import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./adapter.ts";

test("the displayed task must not combine fields from before and after a missing change", async () => {
  const a = await open(1), b = await open(2), phone = await open(3);
  const { out: { id }, act } = await a.create("before");
  await b.receive(a.files());
  await b.edit(id, { title: "after", status: "doing" });
  await a.receive(b.files());
  const done = await a.edit(id, { status: "done" });
  await phone.receive([a.file(act!), a.file(done.act!)]);
  const status = await phone.status(), row = phone.task(id);
  assert.ok(!row || status.missing.length || row.title !== "before" || row.status !== "done",
    "no writer saw this row, but the receiver shows before/done with " + JSON.stringify(status));
});
