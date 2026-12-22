import assert from "node:assert/strict";
import { test } from "node:test";
import { createMemoryDisk } from "../disk.mjs";
import { createVault } from "../vault.mjs";
import { createMetadataCache } from "../obsidian/metadata.mjs";

async function fixture(t, files, delay) {
  const vault = createVault(createMemoryDisk(files));
  const cache = createMetadataCache(vault, { delay });
  const events = [];
  for (const name of ["finished", "changed", "deleted", "resolve", "resolved"]) cache.on(name, file => events.push(name + (file ? " " + file.path : "")));
  t.after(() => { cache.dispose(); vault.adapter.unwatch(); });
  await vault.load();
  await cache.initialize();
  return { vault, cache, clock: vault.clock, events };
}

test("the index finishes loading before parsing; until changed the previous cache stays readable", async t => {
  const { vault, cache, clock, events } = await fixture(t, { "a.md": "# old" }, 20);
  const file = vault.getFileByPath("a.md");
  assert.deepEqual(events, ["finished"]);
  assert.equal(cache.getFileCache(file), null);
  await clock.advance(20);
  assert.deepEqual(events, ["finished", "changed a.md", "resolve a.md", "resolved"]);
  const seen = [];
  cache.on("changed", (target, text, data) => seen.push([target.path, text, data.headings[0].heading]));
  await vault.modify(file, "# newer");
  cache.onCleanCache(() => events.push("clean"));
  await clock.advance(19);
  assert.equal(cache.getCache(file.path).headings[0].heading, "old");
  await clock.advance(1);
  assert.deepEqual(seen, [["a.md", "# newer", "newer"]]);
  assert.deepEqual(events.slice(-4), ["changed a.md", "resolve a.md", "resolved", "clean"]);
  assert.equal(cache.isCacheClean(), true);
});

test("matching timestamps and sizes let a same-length edit escape the index", async t => {
  const { vault, cache } = await fixture(t, { "a.md": "# abc" });
  const a = vault.getFileByPath("a.md");
  await cache.flush();
  await vault.modify(a, "# def", { mtime: a.stat.mtime });
  await cache.flush();
  assert.equal(cache.getFileCache(a).headings[0].heading, "abc");
});

test("references include embeds and properties; moves and deletes resolve again without a changed event", async t => {
  const { vault, cache, events } = await fixture(t, {
    "a.md": '---\nsee: "[[b]]"\n---\n[[b#Title]] ![[p.png]] [[gone.md]] [[#here]]',
    "b.md": "# Title", "p.png": "image",
  });
  await cache.flush();
  assert.deepEqual(cache.getCache("p.png"), {});
  assert.deepEqual({ ...cache.resolvedLinks["a.md"] }, { "b.md": 2, "p.png": 1, "a.md": 1 });
  assert.deepEqual({ ...cache.unresolvedLinks["a.md"] }, { gone: 1 });
  events.length = 0;
  const file = vault.getFileByPath("b.md");
  await vault.rename(file, "new.md");
  assert.equal(cache.getCache("b.md"), null);
  assert.equal(cache.getFileCache(file).headings[0].heading, "Title");
  await cache.flush();
  assert.equal(cache.unresolvedLinks["a.md"].b, 2);
  let deleted;
  cache.on("deleted", (_, data) => { deleted = data.headings[0].heading; });
  await vault.delete(file);
  await cache.flush();
  assert.equal(deleted, "Title");
  assert.equal(cache.getFileCache(file), null);
  assert.ok(!events.some(item => item.startsWith("changed")));
  await vault.create("b.md", "back");
  await cache.flush();
  assert.equal(cache.resolvedLinks["a.md"]["b.md"], 2);
});

test("an exact path wins, then the nearest folder and shortest suffix; ignored files remain resolvable", async t => {
  const { vault, cache } = await fixture(t, { "a/b.md": "", "long/sub/b.md": "", "long/s.md": "", "q": "" });
  vault.setConfig("userIgnoreFilters", ["LONG/", "/^a\\/b\\.md$/"]);
  assert.equal(cache.isUserIgnored("long/sub/b.md"), true);
  assert.equal(cache.isUserIgnored("a/b.md"), true);
  assert.equal(cache.isUserIgnored("q"), false);
  assert.equal(cache.getFirstLinkpathDest("B", "long/s.md")?.path, "long/sub/b.md");
  assert.equal(cache.getFirstLinkpathDest("B", "s.md")?.path, "a/b.md");
  assert.equal(cache.getFirstLinkpathDest("../a/B", "long/s.md")?.path, "a/b.md");
  assert.equal(cache.getFirstLinkpathDest("/b", "s.md"), null);
  assert.equal(cache.fileToLinktext(vault.getFileByPath("a/b.md"), "long/s.md"), "a/b");
  vault.setConfig("newLinkFormat", "relative");
  assert.equal(cache.fileToLinktext(vault.getFileByPath("a/b.md"), "long/s.md", false), "../a/b.md");
});

test("a pending parse cannot resurrect a deleted file or its links, and disposal removes its work", async t => {
  const { vault, cache, clock, events } = await fixture(t, { "a.md": "# old" }, 100);
  await vault.delete(vault.getFileByPath("a.md"));
  await vault.create("a.md", "# new");
  await cache.flush();
  assert.equal(cache.getCache("a.md").headings[0].heading, "new");
  assert.equal(events.filter(item => item.startsWith("changed")).length, 1);
  await vault.create("b.md", "text");
  cache.dispose();
  await clock.advance(200);
  assert.equal(cache.getCache("b.md"), null);
  assert.equal(Object.keys(vault._).length, 0);
});
