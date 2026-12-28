import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./adapter.ts";

test("a delete arriving before the edit it removes cannot show the old task as current", async () => {
  const a = await open(1), b = await open(2), phone = await open(3);
  const { out: { id }, act } = await a.create("before");
  await b.receive(a.files());
  const edit = await b.edit(id, { title: "after", status: "done" });
  await a.receive(b.files());
  const gone = await a.erase(id);
  await phone.receive([a.file(act!), a.file(gone.act!)]);
  const status = await phone.status(), shown = phone.fate(id);
  await phone.receive([b.file(edit.act!)]);
  assert.equal(phone.fate(id), "deleted");
  assert.ok(shown !== "here" || status.missing.length > 0,
    "before arrival of the missing edit: " + shown + " " + JSON.stringify(status));
});
