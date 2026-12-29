import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./adapter.ts";

test("an edit that fills all mandatory fields is not the creation", async () => {
  const a = await open(1), b = await open(2, { person: "ben" }), phone = await open(3);
  const { out: { id } } = await a.create("first");
  await b.receive(a.files());
  const change = await b.edit(id, { title: "second", status: "doing" });
  await phone.receive([b.file(change.act!)]);
  const row = phone.task(id), state = await phone.status();
  assert.equal(row, undefined);
  assert.ok(state.missing.length);
  await phone.receive(a.files());
  assert.equal(phone.task(id)?.$.made.by?.person, a.person);
});
