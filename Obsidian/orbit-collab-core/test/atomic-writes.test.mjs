import { test } from "node:test";
import assert from "node:assert/strict";

import { createAdapter } from "../../orbit-testkit/adapter.mjs";
import { explore } from "../../orbit-testkit/schedule.mjs";

test("two writes of one file at the same moment leave one of them whole and no temporary file", async () => {
  const folder = "Collaboration/records", file = `${folder}/test.json`, texts = ["{\"a\":1}", "{\"a\":2}"], left = new Set();
  await explore(async ({ program, run }) => {
    const app = program(), adapter = createAdapter(app.disk, { clock: app.time });
    const { atomicWriteFile } = app.source("orbit-core/storage/vault-paths.js");
    await Promise.all(texts.map((text, index) => run(`writer ${index + 1}`, () => atomicWriteFile(adapter, file, text))));
    assert.ok(texts.includes(app.disk.text(file)), app.disk.text(file));
    assert.deepEqual(app.disk.paths(folder), [file]);
    left.add(app.disk.text(file));
  }, { runs: 80 });
  assert.equal(left.size, 2, "in some order either writer comes last");
});
