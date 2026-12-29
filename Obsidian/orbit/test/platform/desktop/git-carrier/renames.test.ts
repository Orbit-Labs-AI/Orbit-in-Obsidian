import assert from "node:assert/strict";
import { test } from "node:test";
import { shared } from "./two.ts";

const tags = ["document.pulled-renames", "document.tabs-follow"];

test("a pulled chain, swap and change of case reach Pages as pairs even for short files", { tags }, async t => {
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

test("if a new name is already taken here, the old one is not deleted", { tags }, async t => {
  const { add } = await shared(t);
  const ann = await add("Ann"), ben = await add("Ben", {
    async carriedMoves() { return assert.fail("the destination is not clear"); },
  });
  await Promise.all([ann.now(), ben.now()]);
  await ben.write("Taken.md", "local");
  await ann.remove("Plan.md");
  await ann.write("Taken.md", "one\n");
  await ann.now();
  await ben.now();
  assert.equal(await ben.read("Taken.md"), "local");
  assert.equal(await ben.read("Plan.md"), "one\n");
  assert.equal(ben.carrier.place("Plan.md")?.at, "held-back");
});
