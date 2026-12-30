import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { App } from "obsidian";
import { inspectPath, revealFile, settingShowRecords, status } from "../../../src/contracts/split.ts";
import { updateSettings, type Line } from "../../../src/kernel/index.ts";
import { statusSettingsLines } from "../../../src/modules/split/view.ts";
import { protectedPath } from "../../../src/modules/split/hidden.ts";
import { desktopFolders } from "../../../src/platform/services/obsidian-explorer.ts";
import { openSplit } from "./kit.ts";

test("file settings count only nonempty sections and retain Manage even in an empty vault", { tags: ["split.sections"] }, async t => {
  for (const files of [{ "Plan.md": "# Plan" }, {}] as Record<string, string>[]) {
    const { world, orbit } = await openSplit({ files });
    const controller = new AbortController();
    t.after(async () => { controller.abort(); await world.finish(orbit.close()); });
    let lines: readonly Line[] = [];
    statusSettingsLines(true)(orbit.stay(orbit.me, controller.signal), rows => { lines = rows; });
    await world.finish(orbit.settled);
    const row = lines.find(one => one.id === "split-open-manager");
    assert.ok(row?.kind === "row" && row.control && "act" in row.control && row.control.act && "opens" in row.control.act);
    assert.equal(row.control.act.opens.id, "split.pane-manager");
    if (files["Plan.md"]) assert.deepEqual(row.what, { zh: "人工区 1 项。", en: "Human: 1." });
    else assert.doesNotMatch(row.what.zh + row.what.en, /0|Agent|人工区|Human/);
  }
});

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

test("the record folder stays out of the split list until its switch is turned on, and only the list changes", { tags: ["split.hidden-items"] }, async t => {
  assert.equal(settingShowRecords.normal, false);
  const { world, orbit } = await openSplit({ files: {
    "Notes/plan.md": "# Plan",
    "Orbit-Ob/log/a.jsonl": "{}",
    "Orbit-Ob/Tasks.md": "# Tasks",
    "Collaboration/log/b.jsonl": "{}",
    "Orbit/old.jsonl": "{}",
  } });
  t.after(async () => { await world.finish(orbit.close()); });
  const inspect = async (path: string) => (await world.finish(orbit.me.call(inspectPath, { path }))).out;
  const hidden = ["Orbit-Ob", "Orbit-Ob/log", "Orbit-Ob/log/a.jsonl", "Orbit-Ob/Tasks.md", "Collaboration/log/b.jsonl", "Orbit/old.jsonl"];
  for (const path of hidden) {
    const row = await inspect(path);
    assert.equal(row.visible, false, path + " starts hidden");
    assert.equal(row.hiddenBy, "records-off", path);
    assert.equal(row.section, "agent", path);
  }
  assert.equal((await inspect("Notes/plan.md")).visible, true);
  assert.deepEqual((await world.finish(orbit.me.call(revealFile, { path: "Orbit-Ob/log/a.jsonl" }))).out, { pane: null, why: "records" });
  const before = (await world.finish(orbit.me.call(status, {}))).out;
  await world.finish(orbit.me.call(updateSettings, { for: "device", set: { "split.show-records": true } }));
  for (const path of hidden) assert.equal((await inspect(path)).visible, true, path + " shows at once");
  const after = (await world.finish(orbit.me.call(status, {}))).out;
  assert.deepEqual([after.humanCount, after.agentCount, after.logCount, after.agentNoteCount], [before.humanCount, before.agentCount, before.logCount, before.agentNoteCount], "only visibility asks the switch");
  assert.deepEqual([before.hiddenCount, after.hiddenCount], [4, 0]);
  await world.finish(orbit.me.call(updateSettings, { for: "device", set: { "split.show-records": false } }));
  assert.equal((await inspect("Orbit-Ob/log/a.jsonl")).visible, false);
});

test("only the split file list asks the record folder switch", { tags: ["split.hidden-items"] }, () => {
  const root = join(import.meta.dirname, "../../../src");
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? files(join(dir, entry.name)) : entry.name.endsWith(".ts") ? [join(dir, entry.name).slice(root.length + 1)] : []);
  const callers = files(root).filter(file => readFileSync(join(root, file), "utf8").includes("settingShowRecords"));
  assert.deepEqual(callers.sort(), ["contracts/split.ts", "modules/split/engine.ts", "modules/split/sidebar.ts"]);
});
