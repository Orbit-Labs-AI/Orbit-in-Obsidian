import { test } from "node:test";
import { hash } from "./disk.ts";
import assert from "node:assert/strict";
import { logRoot, open, defective } from "./adapter.ts";

test("only whole groups survive damaged, unknown, hand-edited, empty and future files", { tags: ["store.held-records"] }, async () => {
  const a = await open(1);
  const { act } = await a.create("first");
  const file = a.file(act!);
  const [name, text] = file;
  for (const bad of ["", text.slice(0, -2), text + text, "<<<<<<< HEAD\n" + text, text.replace("first", "other")]) {
    const b = await open(2);
    await b.receive([[name, bad]]);
    assert.equal(b.tasks().length, Number(bad.includes(text)));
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

test("every unsigned group has an independent checksum; a cut joined file retains whole groups", async () => {
  const a = await open(1), b = await open(2);
  const one = await a.create("one"), two = await a.create("two");
  const before = a.file(one.act!)[1], after = a.file(two.act!)[1];
  const [line, end] = before.trimEnd().split("\n");
  assert.deepEqual(end ? JSON.parse(end) : undefined, { seal: "", of: 1, sum: hash(line + "\n").slice(0, 20) });
  const joined = logRoot + "recovery/joined." + hash(before + after).slice(0, 20) + ".jsonl";
  await b.receive([[joined, before + after.slice(0, -12)]]);
  assert.deepEqual(b.tasks().map(row => row.title), ["one"]);
  assert.equal((await b.status()).unread[0]?.[0], joined);
  await b.receive([[joined, before + after]]);
  assert.equal(b.tasks().length, 2);
  assert.equal((await b.status()).unread.length, 0);
});
