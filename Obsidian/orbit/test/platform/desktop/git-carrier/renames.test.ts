import assert from "node:assert/strict";
import { test } from "node:test";
import { rename } from "node:fs/promises";
import { join } from "node:path";
import { shared, type Side } from "./two.ts";

test("a pulled chain, swap and change of case reach Pages as pairs even for short files", { tags: ["document.pulled-renames", "document.tabs-follow"] }, async t => {
  const initial = { "A.md": "first", "B.md": "second", "X.md": "left", "Y.md": "right", "Name.md": "case" };
  const { add, at, seed } = await shared(t, initial);
  const pairs: string[] = [];
  const ann = await add("Ann"), ben = await add("Ben", {
    async carriedMoves(batch) {
      pairs.push(...batch.map(({ from, to }) => from + ":" + to));
      return new Map(batch.map(({ from }) => [from, "open" as const]));
    },
  });
  await Promise.all([ann.now(), ben.now()]);
  await ann.remove("A.md");
  await ann.write("B.md", "first");
  await ann.write("C.md", "second");
  await ann.write("X.md", "right");
  await ann.write("Y.md", "left");
  await ann.now();
  await at(seed, "pull", "-q", "--ff-only");
  await at(seed, "mv", "Name.md", "name.md");
  await at(seed, "commit", "-qm", "case");
  await at(seed, "push", "-q", "origin", "main");
  await ben.now();
  assert.deepEqual(pairs.sort(), ["A.md:B.md", "B.md:C.md", "Name.md:name.md", "X.md:Y.md", "Y.md:X.md"]);
  for (const [path, value] of Object.entries(initial)) assert.equal(await ben.read(path), value, path);
  assert.equal(await ben.read("C.md"), null);
});

for (const local of ["local", "one\n"]) {
  test("a taken destination keeps the old name across retries, with " + (local === "local" ? "different" : "identical") + " text", { tags: ["document.pulled-renames", "document.tabs-follow"] }, async t => {
    const { add, open } = await shared(t);
    const host = { async carriedMoves() { return assert.fail("the destination is not clear"); } };
    const ann = await add("Ann"), ben = await add("Ben", host);
    await Promise.all([ann.now(), ben.now()]);
    await ben.write("Taken.md", local);
    await ann.remove("Plan.md");
    await ann.write("Taken.md", "one\n");
    await ann.now();
    await ben.now();
    await ben.now();
    await ben.stop();
    const again = await open("Ben", host);
    await again.now();
    assert.equal(await again.read("Taken.md"), local);
    assert.equal(await again.read("Plan.md"), "one\n");
    assert.equal(again.carrier.place("Plan.md")?.at, "held-back");
  });
}

test("a host rename event does not postpone the text from the same pull", { tags: ["document.pulled-renames", "document.tabs-follow"] }, async t => {
  const old = "first\nsecond\nthird\nfourth\nfifth\n", next = old + "sixth\n";
  const { add } = await shared(t, { "A.md": old });
  const ann = await add("Ann"), ben: Side = await add("Ben", {
    async carriedMoves(pairs) {
      const { from, to } = pairs[0]!;
      await rename(join(ben.root, from), join(ben.root, to));
      ben.carrier.touched(from);
      ben.carrier.touched(to);
      return new Map([[from, null]]);
    },
  });
  await Promise.all([ann.now(), ben.now()]);
  await ann.remove("A.md");
  await ann.write("B.md", next);
  await ann.now();
  await ben.now();
  assert.equal(await ben.read("B.md"), next);
  assert.equal(await ben.git("status", "--porcelain"), "");
});

test("when a canvas holds the tail of a chain, the head is not split off", { tags: ["document.pulled-renames", "document.tabs-follow"] }, async t => {
  const { add } = await shared(t, { "A.canvas": "first", "B.canvas": "second" });
  const ann = await add("Ann"), ben = await add("Ben", {
    waits: path => path === "C.canvas" ? "open" : null,
    async carriedMoves() { return assert.fail("one destination is still open"); },
  });
  await Promise.all([ann.now(), ben.now()]);
  await ann.remove("A.canvas");
  await ann.write("B.canvas", "first");
  await ann.write("C.canvas", "second");
  await ann.now();
  assert.equal((await ben.now()).phase, "settled");
  assert.equal(await ben.read("A.canvas"), "first");
  assert.equal(await ben.read("B.canvas"), "second");
  assert.equal(ben.carrier.place("A.canvas")?.why, "open");
});
