import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./adapter.ts";

test("the same limited query should return the same first task after sync", async () => {
  const a = await open(1), b = await open(2);
  await a.create("plan 1");
  await a.create("plan 2");
  await b.receive(a.files().reverse());
  const first = async (d: typeof a) => d.task((await d.search("plan")).out.found[0]!)!.title;
  assert.equal(await first(a), await first(b));
});
