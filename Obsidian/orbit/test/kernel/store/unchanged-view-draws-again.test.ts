import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./adapter.ts";

test("a task outside the visible limit should not redraw an unchanged page", async () => {
  const a = await open(1);
  await Promise.all(Array.from({ length: 200 }, (_, i) => a.create("visible " + i)));
  const stop = new AbortController();
  const pages: string[] = [];
  a.watch(() => true, rows => pages.push(rows.map(r => r.id).join()), stop.signal,
    (x, y) => x.title < y.title ? -1 : 1);
  await a.still();
  await a.create("z-unseen");
  await a.still();
  stop.abort();
  assert.equal(new Set(pages).size, 1);
  assert.equal(pages.length, 1, "identical pages drawn");
});
