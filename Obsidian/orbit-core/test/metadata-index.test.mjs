import { test } from "node:test";
import assert from "node:assert/strict";
import metadataIndex from "../runtime/metadata-index.js";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";
import { createMetadataCache } from "../../orbit-testkit/obsidian/metadata.mjs";
import { createVault } from "../../orbit-testkit/vault.mjs";

const { isIndexComplete, whenIndexComplete, isIndexCompleteSoon } = metadataIndex;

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

test("a reader waits a moment for the index, not for the whole vault", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const waiting = [], metadataCache = { read: false, isCacheClean() { return this.read; }, onCleanCache: work => waiting.push(work) }, app = { metadataCache };
  const soon = isIndexCompleteSoon(app);
  metadataCache.read = true;
  waiting.shift()();
  assert.equal(await soon, true);
  assert.equal(await isIndexCompleteSoon(app), true);
  assert.equal(waiting.length, 0, "a complete index makes nobody wait");
  metadataCache.read = false;
  const late = isIndexCompleteSoon(app);
  t.mock.timers.tick(3000);
  assert.equal(await late, false);
});

test("an index that cannot be asked counts as incomplete", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const starting = { metadataCache: { isCacheClean: () => false, onCleanCache() { throw new TypeError("Cannot read properties of null"); } } }, answer = isIndexCompleteSoon(starting);
  t.mock.timers.tick(3000);
  assert.deepEqual([await answer, await isIndexCompleteSoon({ metadataCache: {} })], [false, false]);
  const broken = { metadataCache: { isCacheClean() { throw new TypeError("Cannot read properties of null"); } } };
  for (const app of [undefined, {}, { metadataCache: {} }, broken]) assert.equal(isIndexComplete(app), false);
  assert.doesNotThrow(() => whenIndexComplete({ metadataCache: {} }, () => assert.fail("nobody can tell when")));
});
