import assert from "node:assert/strict";
import { test } from "node:test";
import type { App } from "obsidian";
import { protectedPath } from "../../../src/modules/split/hidden.ts";
import { desktopFolders } from "../../../src/platform/services/obsidian-explorer.ts";

test("when hidden indexing is unavailable the vault is left alone", () => {
  assert.equal(desktopFolders({ vault: { adapter: {} } } as App), undefined);
});

test("only opted-in hidden items enter the index, and hiding while indexing restores Obsidian's decision", { tags: ["split.hidden-items"] }, async () => {
  const indexed = new Set<string>(), removed: string[] = [];
  const opened = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const adapter = {
    fsPromises: { readdir: async () => [".obsidian", ".git", ".trash", ".split-explorer", ".claude", "Notes"] },
    getFullPath: (p: string) => p, getRealPath: (p: string) => p,
    queue: async (job: () => Promise<void>) => job(),
    reconcileInternalFile: (path: string): Promise<void> => adapter.reconcileDeletion(path, path),
    async reconcileFileInternal(_real: string, path: string) {
      if (path === ".missing") throw Object.assign(new Error("gone"), { code: "ENOENT" });
      indexed.add(path);
      if (path === ".pending") { opened.resolve(); await release.promise; }
    },
    async reconcileDeletion(_real: string, path: string) { indexed.delete(path); removed.push(path); },
  };
  const app = { vault: {
    adapter, getRoot: () => ({ path: "/", children: [] }),
    getAbstractFileByPath: (path: string) => indexed.has(path) ? { path } : null,
  } } as unknown as App;
  const original = adapter.reconcileDeletion;
  const close = desktopFolders(app)!(path => !protectedPath(path), e => { throw e; });
  await close.ready;
  assert.deepEqual([...indexed], [".claude"]);
  await adapter.reconcileDeletion("old.md", "old.md");
  await adapter.reconcileDeletion(".missing", ".missing");
  assert.deepEqual(removed, ["old.md", ".missing"]);
  const pending = adapter.reconcileDeletion(".pending", ".pending");
  await opened.promise;
  const leaving = close.stop();
  release.resolve();
  await Promise.all([pending, leaving]);
  assert.deepEqual([...indexed], []);
  assert.ok(original === adapter.reconcileDeletion);
});
