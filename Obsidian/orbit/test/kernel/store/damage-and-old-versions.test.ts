import { test } from "node:test";
import assert from "node:assert/strict";
import { open, defective } from "./adapter.ts";

test("unknown, cut, hand-edited, empty and future files do not become trusted data on first arrival", async () => {
  const a = await open(1);
  const { act } = await a.create("first");
  const file = a.file(act!);
  const [name, text] = file;
  for (const bad of ["", text.slice(0, -2), text + text, "<<<<<<< HEAD\n" + text, text.replace("first", "other")]) {
    const b = await open(2);
    await b.receive([[name, bad]]);
    assert.equal(b.tasks().length, 0);
    assert.equal((await b.status()).unread.length, 1);
    await b.receive([file]);
    assert.equal(b.tasks().length, 1);
    assert.equal((await b.status()).unread.length, 0);
  }
  const b = await open(3);
  await b.receive([defective(file, "foreign"), defective(file, "future")]);
  assert.equal(b.tasks().length, 0);
  assert.equal((await b.status()).unread.length, 2);
});
