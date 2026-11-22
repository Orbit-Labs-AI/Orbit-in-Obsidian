import test from "node:test";
import assert from "node:assert/strict";

import { renameHarness } from "./collab-host.mjs";

const pulling = (workspace, { added = [], deleted = [], modified = [] } = {}) =>
  workspace.trigger("orbit-sync:pulling", { before: "a1", target: "b2", added, modified, deleted });
const pulled = (workspace, { added = [], deleted = [] } = {}) =>
  workspace.trigger("orbit-sync:pulled", { changed: added, before: "a1", after: "b2", added, modified: [], deleted, at: 1 });

test("a folder renamed on this device right after a sync cycle started keeps its rule and hidden lines", () => {
  const { plugin, workspace, items, records } = renameHarness({ rules: ["/OldSpecs"], hidden: ["/OldSpecs/.claude"] });
  workspace.trigger("orbit-sync:changed", { state: "syncing" });
  plugin.onRename(items.get("Specs"), "OldSpecs");
  assert.deepEqual(plugin.settings.rules, ["/Specs"]);
  assert.deepEqual(plugin.settings.hidden, ["/Specs/.claude"]);
  assert.equal(records.length, 1);
});

test("renaming a folder there, back and there again within a minute keeps its rule on the last name", () => {
  const { plugin, items } = renameHarness({ rules: ["/OldSpecs"] });
  const folder = items.get("Specs");
  const recent = new Date().toISOString();
  plugin.historyCache = [
    { v: 1, id: "e2", time: recent, device: "abcdef12", type: "rename", from: "Specs", to: "OldSpecs" },
    { v: 1, id: "e1", time: recent, device: "abcdef12", type: "rename", from: "OldSpecs", to: "Specs" },
  ];
  plugin.onRename(folder, "OldSpecs");
  assert.deepEqual(plugin.settings.rules, ["/Specs"]);
});

test("a rename that the pull in progress applies writes no rule, hidden line or history entry", () => {
  const { plugin, workspace, items, records } = renameHarness({ rules: ["/OldSpecs"], hidden: ["/OldSpecs/.claude"] });
  pulling(workspace, { deleted: ["OldSpecs/doc.md"], added: ["Specs/doc.md"] });
  plugin.onRename(items.get("Specs"), "OldSpecs");
  assert.deepEqual(plugin.settings.rules, ["/OldSpecs"]);
  assert.deepEqual(plugin.settings.hidden, ["/OldSpecs/.claude"]);
  assert.equal(records.length, 0);
});

test("a file rename that the pull in progress applies is recognized by its own two paths", () => {
  const { plugin, workspace, items, records } = renameHarness({ rules: ["/Specs/draft.md"] });
  pulling(workspace, { deleted: ["Specs/draft.md"], added: ["Specs/doc.md"] });
  plugin.onRename(items.get("Specs/doc.md"), "Specs/draft.md");
  assert.deepEqual(plugin.settings.rules, ["/Specs/draft.md"]);
  assert.equal(records.length, 0);
});

test("a rename on this device during a pull of other paths is followed", () => {
  const { plugin, workspace, items, records } = renameHarness({ rules: ["/OldSpecs"] });
  pulling(workspace, { deleted: ["Elsewhere/a.md"], added: ["Elsewhere/b.md"], modified: ["Specs/doc.md"] });
  plugin.onRename(items.get("Specs"), "OldSpecs");
  assert.deepEqual(plugin.settings.rules, ["/Specs"]);
  assert.equal(records.length, 1);
});

test("a folder rename is a pull's own only when every file the pull removes there arrives under the new name", () => {
  const { plugin, workspace, items } = renameHarness({ rules: ["/OldSpecs"] });
  pulling(workspace, { deleted: ["OldSpecs/doc.md", "OldSpecs/gone.md"], added: ["Specs/doc.md"] });
  plugin.onRename(items.get("Specs"), "OldSpecs");
  assert.deepEqual(plugin.settings.rules, ["/Specs"]);
});

test("a pull that Orbit Sync announced as done holds back its own renames for two more seconds, then renames are followed again", t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-22T08:00:00.000Z") });
  const { plugin, workspace, items, records } = renameHarness({ rules: ["/OldSpecs"] });
  pulling(workspace, { deleted: ["OldSpecs/doc.md"], added: ["Specs/doc.md"] });
  pulled(workspace, { deleted: ["OldSpecs/doc.md"], added: ["Specs/doc.md"] });
  t.mock.timers.tick(1999);
  plugin.onRename(items.get("Specs"), "OldSpecs");
  assert.deepEqual(plugin.settings.rules, ["/OldSpecs"]);
  assert.equal(records.length, 0);
  t.mock.timers.tick(2);
  plugin.onRename(items.get("Specs"), "OldSpecs");
  assert.deepEqual(plugin.settings.rules, ["/Specs"]);
  assert.equal(records.length, 1);
});

test("a pull whose end Orbit Sync never announces holds back its renames for one minute at most", t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-22T08:00:00.000Z") });
  const { plugin, workspace, items } = renameHarness({ rules: ["/OldSpecs"] });
  pulling(workspace, { deleted: ["OldSpecs/doc.md"], added: ["Specs/doc.md"] });
  t.mock.timers.tick(60e3);
  plugin.onRename(items.get("Specs"), "OldSpecs");
  assert.deepEqual(plugin.settings.rules, ["/OldSpecs"]);
  t.mock.timers.tick(1);
  plugin.onRename(items.get("Specs"), "OldSpecs");
  assert.deepEqual(plugin.settings.rules, ["/Specs"]);
});

test("paths are matched without regard to case, as the file system of the vault may store them", () => {
  const { plugin, workspace, items, records } = renameHarness({ rules: ["/OldSpecs"] });
  pulling(workspace, { deleted: ["oldspecs/doc.md"], added: ["specs/doc.md"] });
  plugin.onRename(items.get("Specs"), "OldSpecs");
  assert.deepEqual(plugin.settings.rules, ["/OldSpecs"]);
  assert.equal(records.length, 0);
});

test("the next pull replaces the paths of a pull whose end was never announced", () => {
  const { plugin, workspace, items } = renameHarness({ rules: ["/OldSpecs"] });
  pulling(workspace, { deleted: ["OldSpecs/doc.md"], added: ["Specs/doc.md"] });
  pulling(workspace, { deleted: ["Elsewhere/a.md"], added: ["Elsewhere/b.md"] });
  plugin.onRename(items.get("Specs"), "OldSpecs");
  assert.deepEqual(plugin.settings.rules, ["/Specs"]);
});

test("a pull that failed holds back none of the renames it had announced: its end closes it by the head it started from", () => {
  const { plugin, workspace, items, records } = renameHarness({ rules: ["/OldSpecs"] });
  pulling(workspace, { deleted: ["OldSpecs/doc.md"], added: ["Specs/doc.md"] });
  workspace.trigger("orbit-sync:pulled", { changed: [], before: "a1", after: "a1", added: [], modified: [], deleted: [], at: 1 });
  plugin.onRename(items.get("Specs"), "OldSpecs");
  assert.deepEqual(plugin.settings.rules, ["/Specs"]);
  assert.equal(records.length, 1);
});

test("a pull announced without path lists holds back no rename", () => {
  const { plugin, workspace, items } = renameHarness({ rules: ["/OldSpecs"] });
  workspace.trigger("orbit-sync:pulling");
  plugin.onRename(items.get("Specs"), "OldSpecs");
  assert.deepEqual(plugin.settings.rules, ["/Specs"]);
});

test("Split View listens for Orbit Sync's pull announcements only, not for its cycle state", () => {
  const { workspace } = renameHarness();
  assert.equal(workspace.count("orbit-sync:pulling"), 1);
  assert.equal(workspace.count("orbit-sync:pulled"), 1);
  assert.equal(workspace.count("orbit-sync:pull-finished"), 0);
  assert.equal(workspace.count("orbit-sync:changed"), 0);
});
