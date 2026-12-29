import { test } from "node:test";
import assert from "node:assert/strict";
import { open, dataset } from "./adapter.ts";

test("count one Git batch against 5,000 individually observed files", async t => {
  const { files } = await dataset(5_000, 1);
  for (const route of ["git", "individual"]) {
    const receiver = await open(22);
    receiver.disk.reset();
    receiver.local.reset();
    if (route === "git") await receiver.receive(files);
    else for (const file of files) await receiver.receive([file]);
    assert.equal(receiver.tasks().length, 5_000);
    const pull = { ...receiver.disk.counts, checkpointBytes: receiver.local.counts.bytesWritten };
    receiver.disk.reset();
    await receiver.receive();
    const unchanged = { ...receiver.disk.counts };
    assert.ok(pull.listed <= 5_000, `listed ${pull.listed} names`);
    t.diagnostic(JSON.stringify({ route, pull, unchanged }));
  }
});
