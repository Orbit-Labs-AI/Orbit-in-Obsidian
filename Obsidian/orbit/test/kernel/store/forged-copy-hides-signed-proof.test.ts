import assert from "node:assert/strict";
import { test } from "node:test";
import { keysOf, newKeys, open } from "./adapter.ts";
import { hash } from "./disk.ts";

test("proven checks remaining files instead of failing when an invalid copy precedes the signed file", async () => {
  const pair = await newKeys();
  const vouched = (k: string) => k === pair.id ? { open: pair.open } : undefined;
  const a = await open(1, { keys: keysOf(pair, vouched) });
  const b = await open(2, { keys: keysOf(await newKeys(), vouched) });
  try {
    const made = await a.create("signed task");
    const [realName, realText] = a.file(made.act!);
    const actLine = realText.split("\n")[0] + "\n";
    const fakeSeal = JSON.stringify({ seal: pair.id, of: 1, sum: hash(actLine).slice(0, 20), sig: "AAAA".repeat(22) }) + "\n";
    const fakeText = actLine + fakeSeal;
    const fakeName = "log/000/aaaaaaaaaaaa-1-1." + hash(fakeText).slice(0, 20) + ".jsonl";
    await b.receive([[fakeName, fakeText], [realName, realText]]);
    assert.equal(await b.proven(made.act!), true);
  } finally {
    await a.close();
    await b.close();
  }
});
