"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createPageHost, page } = require("./helpers/page-host.cjs");

test("Identity and Sync exempt only a roster member's managed pages from folder rules", async t => {
  const root = "Team", folder = root + "/bob (@bob)/", live = folder + "任务与待办.md";
  const notice = "> [!info] 由 Orbit 自动维护，请在看板中编辑任务。";
  const legacy = page({ orbit_kind: "personal-tasks" });
  const paths = [
    [live, page({ Owner: "bob" }, notice), true],
    [folder + "已完成任务 2026 Q1.md", legacy, true],
    [folder + "个人看板.md", page({ orbit_kind: "personal-board" }), true],
    [folder + "已完成任务 2026 Q2.md", page({ orbit_kind: "other" }, notice), false],
    [folder + "已完成任务 2026 Q3.md", page({ Owner: "bob" }), false],
    [folder + "已完成任务 2026 Q4.md", notice, false],
    [folder + "随笔.md", legacy, false],
    [folder + "x/任务与待办.md", legacy, false],
    [root + "/other (@bob)/任务与待办.md", legacy, false],
    [root + "/nobody (@nobody)/任务与待办.md", legacy, false],
    ["Other/bob (@bob)/任务与待办.md", legacy, false],
  ];
  const deny = { owners: ["bob"], editors: [] };
  const access = { schema: 1, enforce: true, rules: { "Team/": deny, "Other/": deny } };
  const f = createPageHost({ files: Object.fromEntries(paths), access });
  const { plugin } = f;
  plugin.settings.memberRoot = root;
  const { WorkspaceService } = f.load("orbit-collab-core/workspace.js");
  const ws = plugin.workspaceService = new WorkspaceService(plugin);
  t.after(() => { ws.dispose(); plugin.access.dispose(); });
  ws.scope = f.load("orbit-collab-core/markdown.js").validateScope({ version: 1, watchedFolders: ["Team", "Other"], excludedFolders: [] });
  await ws.scan();
  const host = plugin.access;
  assert.equal(host.can("edit", live).reason, "loading");
  await host.load();
  const { AccessPart } = f.load("orbit-sync/src/engine-access.js");
  const team = { memberRoot: root, members: plugin.getMembers() };
  for (const [path, before, allowed] of paths) {
    assert.equal(host.can("edit", path).ok, allowed, path);
    const verdict = AccessPart.prototype.verdictOf({ path, action: "edit", before, after: before + "Edit", actor: "alice", context: host.context(), team });
    assert.equal(verdict.held, !allowed, path);
  }
  assert.equal(host.can("edit", live, { actor: "" }).reason, "unknown");
  assert.equal(host.can("edit", live, { doc: { owner: "bob", permission: "owner" } }).reason, "document");
  assert.equal(host.can("edit", live, { to: "Other/a.md" }).reason, "folder");
  for (const action of ["create", "move", "rename", "delete"]) assert.equal(host.can(action, live).reason, "folder");
  assert.ok(host.can("create", root + "/alice (@alice)/任务与待办.md").ok);
  host.state.protection = { paths: [live], allow: [] };
  assert.equal(host.can("edit", live).reason, "protected");
  host.state.protection = null;
  f.disk.set(live, page({ Owner: "bob" }));
  f.fileAt(live).stat.mtime++;
  assert.equal(host.can("edit", live).reason, "folder", "the indexed marker no longer proves the page is managed");
  assert.ok(host.can("edit", live).pendingBoardPage, "only a guarded Board operation may check the pending page");
  assert.throws(() => ws.assertEditDoc(live, ws.documentSnapshot(live, f.disk.get(live))), /Access rules|@bob/);
  await ws.scan();
  assert.equal(host.can("edit", live).reason, "folder");
  assert.ok(!host.can("edit", live).pendingBoardPage);
});
