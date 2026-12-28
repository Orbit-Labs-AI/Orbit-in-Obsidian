import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./adapter.ts";
import { turn } from "./disk.ts";

test("an unavailable disk ends the call without publishing an uncommitted result", async () => {
  const a = await open(1), view = new AbortController(), seen: number[] = [];
  a.watch(() => true, rows => seen.push(rows.length), view.signal);
  await a.still();
  a.disk.hook = kind => { if (kind === "write") throw new Error("ENOSPC"); };
  const call = a.create("never saved");
  let ended: string | undefined;
  void call.then(() => { ended = "saved"; }, e => { ended = e instanceof Error && "reason" in e ? String(e.reason) : String(e); });
  await turn();
  call.cancel();
  await turn();
  view.abort();
  assert.deepEqual([a.tasks().length, seen, ended], [0, [0], "failed"]);
});

test("physical skew cannot advance the number used for ordering", async () => {
  const a = await open(1), b = await open(2);
  const { out: { id } } = await a.create("initial");
  await b.receive(a.files());
  b.clock.advance(365 * 86400000);
  await b.edit(id, { title: "later clock" });
  await a.edit(id, { title: "earlier clock" });
  await a.receive(b.files());
  assert.equal(a.conflicts(id).length, 1);
  assert.deepEqual((await a.history(id)).map(x => x.n), [1, 2, 2]);
});
