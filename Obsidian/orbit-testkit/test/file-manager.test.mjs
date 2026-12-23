import assert from "node:assert/strict";
import { test } from "node:test";
import { createMemoryDisk } from "../disk.mjs";
import { createVault } from "../vault.mjs";
import { createMetadataCache } from "../obsidian/metadata.mjs";
import { createFileManager } from "../obsidian/file-manager.mjs";

async function fixture(t, files, options) {
  const vault = createVault(createMemoryDisk(files));
  await vault.load();
  const cache = createMetadataCache(vault);
  await cache.initialize();
  await cache.flush();
  t.after(() => { cache.dispose(); vault.adapter.unwatch(); });
  return { vault, cache, manager: createFileManager(vault, cache, options) };
}

test("concurrent property edits read inside vault.process and never replace the body", async t => {
  const { vault, manager } = await fixture(t, { "a.md": "body\r\n", "x.txt": "x" });
  const file = vault.getFileByPath("a.md");
  await Promise.all([
    manager.processFrontMatter(file, fm => { fm.count = 1; }),
    manager.processFrontMatter(file, fm => { fm.count += 1; }),
  ]);
  assert.equal(await vault.read(file), "---\ncount: 2\n---\nbody\r\n");
  await manager.processFrontMatter(file, fm => { delete fm.count; });
  assert.equal(await vault.read(file), "body\r\n");
  await manager.processFrontMatter(vault.getFileByPath("x.txt"), () => assert.fail());
});

test("malformed YAML or a throwing callback leaves the whole file untouched", async t => {
  const original = "---\na: [\n---\ntext";
  const { vault, manager } = await fixture(t, { "a.md": original, "b.md": "body" });
  const [a, b] = ["a.md", "b.md"].map(path => vault.getFileByPath(path));
  await assert.rejects(manager.processFrontMatter(a, () => {}));
  await assert.rejects(manager.processFrontMatter(b, () => { throw new Error("stop"); }), /stop/);
  assert.equal(await vault.read(a), original);
  assert.equal(await vault.read(b), "body");
});

test("rename waits for clean metadata and asks before updating links, not before moving the file", async t => {
  const confirmations = [];
  const { vault, manager, cache } = await fixture(t, { "a.md": "body", "b.md": "" }, {
    confirmLinks: changes => { confirmations.push(changes.length); return false; },
  });
  const source = vault.getFileByPath("b.md");
  const target = vault.getFileByPath("a.md");
  await vault.modify(source, "[[a]]");
  const moved = manager.renameFile(target, "c.md");
  await Promise.resolve();
  assert.equal(target.path, "a.md");
  await cache.flush();
  await moved;
  assert.equal(target.path, "c.md");
  assert.deepEqual(confirmations, [1]);
  assert.equal(await vault.read(source), "[[a]]");
});

test("automatic updates rewrite properties, embeds, aliases and subpaths, not code or other text", async t => {
  const { vault, manager } = await fixture(t, {
    "a.md": "# topic",
    "b.md": '---\nsee: "[[a]]"\n---\n![[a#topic]] [[a|label]] \x60[[a]]\x60\n[title](a.md)',
  });
  vault.setConfig("alwaysUpdateLinks", true);
  await manager.renameFile(vault.getFileByPath("a.md"), "new name.md");
  const text = await vault.read(vault.getFileByPath("b.md"));
  assert.match(text, /see: .?\[\[new name\]\]/);
  assert.ok(text.endsWith("![[new name#topic]] [[new name|label]] \x60[[a]]\x60\n[title](new%20name.md)"));
});

test("link generation follows the vault format and a failed move does not poison the next one", async t => {
  const { vault, manager } = await fixture(t, { "a b.md": "", "b.md": "" });
  const file = vault.getFileByPath("a b.md");
  assert.equal(manager.generateMarkdownLink(file, "b.md", "#t", "alias"), "[[a b#t|alias]]");
  assert.equal(manager.generateMarkdownLink(file, file.path, "#t"), "[[#t]]");
  vault.setConfig("useMarkdownLinks", true);
  assert.equal(manager.generateMarkdownLink(file, "b.md"), "[a b](a%20b.md)");
  await assert.rejects(manager.renameFile(file, "b.md"), /exists/);
  await manager.renameFile(file, "c.md");
  assert.equal(file.path, "c.md");
  assert.equal(await manager.trashFile(vault.getRoot()), false);
  assert.equal(await manager.trashFile(file), true);
  assert.equal(file.deleted, true);
});

test("a new note takes a free name, makes the folders of its name and never doubles its extension", async t => {
  const { vault, manager } = await fixture(t, { "Work/Untitled.md": "", "Ideas/old.md": "" });
  const work = vault.getFolderByPath("Work");
  const made = async (...args) => (await manager.createNewFile(...args)).path;
  assert.equal(await made(work), "Work/Untitled 1.md");
  assert.equal(await made(null, "Plans/2027/spring.md", "md", "text"), "Plans/2027/spring.md");
  assert.equal(await vault.read(vault.getFileByPath("Plans/2027/spring.md")), "text");
  assert.equal(await made(null, "ideas/new"), "Ideas/new.md");
  assert.equal(await made(null, "map.canvas"), "map.canvas");
  assert.equal(await made(work, "list", "unknown"), "Work/list.md");
  assert.equal((await manager.createNewFolder(work)).path, "Work/Untitled");
  assert.equal((await manager.createNewFolder(null)).path, "Untitled");
});

test("the vault's setting decides where a note without a folder goes", async t => {
  const { vault, manager } = await fixture(t, { "Work/a.md": "", "Inbox/b.md": "", "c.md": "" });
  const parent = source => manager.getNewFileParent(source).path;
  assert.equal(parent("Work/a.md"), "/");
  vault.setConfig("newFileLocation", "current");
  assert.deepEqual(["Work/a.md", "c.md", ""].map(parent), ["Work", "/", "/"]);
  vault.setConfig("newFileLocation", "folder");
  vault.setConfig("newFileFolderPath", "Inbox");
  assert.equal(parent("Work/a.md"), "Inbox");
  vault.setConfig("newFileFolderPath", "Gone");
  assert.equal(parent("Work/a.md"), "/");
});
