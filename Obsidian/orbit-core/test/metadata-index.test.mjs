import { test } from "node:test";
import assert from "node:assert/strict";
import metadataIndex from "../runtime/metadata-index.js";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";
import { createMetadataCache } from "../../orbit-testkit/obsidian/metadata.mjs";
import { createVault } from "../../orbit-testkit/vault.mjs";

const { isIndexComplete, whenIndexComplete } = metadataIndex;

test("Obsidian's index is complete once every file has been read, not at the first resolved, and again after each change", async t => {
  const vault = createVault(createMemoryDisk({ "a.md": "[[b]]", "b.md": "text" })), metadataCache = createMetadataCache(vault, { delay: 20 }), app = { vault, metadataCache }, seen = [];
  t.after(() => { metadataCache.dispose(); vault.adapter.unwatch(); });
  await vault.load();
  assert.equal(isIndexComplete(app), false, "Obsidian has not begun");
  await metadataCache.initialize();
  whenIndexComplete(app, () => seen.push(Object.keys(metadataCache.resolvedLinks["a.md"])));
  metadataCache.trigger("resolved");
  assert.deepEqual([isIndexComplete(app), seen], [false, []], "Obsidian says resolved whenever its queue is empty, also between two files");
  await vault.clock.advance(20);
  assert.deepEqual([isIndexComplete(app), seen], [true, [["b.md"]]]);
  await vault.modify(vault.getFileByPath("b.md"), "[[a]]");
  assert.equal(isIndexComplete(app), false);
  await vault.clock.advance(20);
  assert.deepEqual([isIndexComplete(app), seen.length], [true, 1]);
});

test("an index that cannot be asked counts as incomplete", () => {
  const broken = { metadataCache: { isCacheClean() { throw new TypeError("Cannot read properties of null"); } } };
  for (const app of [undefined, {}, { metadataCache: {} }, broken]) assert.equal(isIndexComplete(app), false);
  assert.doesNotThrow(() => whenIndexComplete({ metadataCache: {} }, () => assert.fail("nobody can tell when")));
});
