"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createPageHost } = require("./helpers/page-host.cjs");

const folder = "Team/alice (@alice)", taskPath = folder + "/任务与待办.md";
const archive = "Archive/2026-11-09-move/" + taskPath;
const source = "Notes/Protected/Plan.md", text = "@alice please plan\n\n- [ ] Review\n";
const token = "22222222-2222-4222-8222-222222222222";

async function setup(t) {
  const h = createPageHost({ files: { [archive]: "Old tasks", [source]: text }, protection: { paths: ["Archive/", "Notes/Protected/"], allow: [] } });
  const { plugin, extension, disk, app, fileAt } = h;
  app.vault.getFiles = () => [...disk.keys()].map(fileAt);
  app.vault.on("modify", file => { file.stat.mtime++; file.stat.size = disk.get(file.path).length; });
  plugin.settings.memberRoot = "Team";
  const { place } = h.load("orbit-collab-core/store-layout.js");
  const map = place("memberFolders") + "/alice.json";
  disk.set(map, JSON.stringify({ schema: 1, token, login: "alice", folders: { member: { path: folder }, weekly: { path: "" } } }));
  disk.set(folder + "/orbit-member-folder.json", JSON.stringify({ schema: 1, token, login: "alice", kind: "member" }));
  plugin.journal.get = () => null;
  const { WorkspaceService } = h.load("orbit-collab-core/workspace.js");
  const ws = new WorkspaceService(plugin);
  ws.audit = plugin.workspaceService.audit;
  ws.ensureStore = async () => {};
  plugin.workspaceService = ws;
  extension.ensureMemberFolders = async () => ({ memberFolder: folder, tasksPath: taskPath });
  ws.scope = h.load("orbit-collab-core/markdown.js").validateScope({ version: 1, watchedFolders: ["Notes", "Team"], excludedFolders: [] });
  plugin.api.get = (kind, id) => ws.get(id);
  plugin.api.mutate = h.load("orbit-identity/src/plugin.js").prototype.mutate.bind(plugin);
  t.after(() => { extension.dispose(); plugin.access.dispose(); });
  await plugin.access.ready();
  await ws.scan();
  assert.equal(ws.diagnostics.length, 0);
  const mention = ws.list().find(r => r.nativeKind === "mention"), parent = ws.list().find(r => r.nativeKind === "todo");
  assert.ok(mention && parent);
  return { ...h, ws, map, mention, parent };
}

test("the profile follows a member's binding without creating, renaming or opening archived and excluded copies", async t => {
  const h = await setup(t);
  h.disk.set(taskPath, h.ws.personalDocument("alice"));
  const before = [...h.writes];
  const resolve = async () => (await h.plugin.memberTaskFile("alice"))?.path;
  assert.equal(await resolve(), taskPath);
  const { MemberProfileModal } = h.load("orbit-identity/src/dialogs.js");
  const modal = new MemberProfileModal(h.plugin, "alice"), opened = [];
  modal.close = () => { modal.closed = true; };
  modal.render = () => {};
  h.app.workspace.getLeaf = () => ({ async openFile(file) { opened.push(file.path); } });
  await modal.findTasks();
  assert.equal(modal.taskFile.path, taskPath);
  const moved = "Elsewhere/alice (@alice)";
  for (const file of ["任务与待办.md", "orbit-member-folder.json"]) {
    await h.app.vault.rename(h.fileAt(folder + "/" + file), moved + "/" + file);
    h.disk.set("Archive/" + folder + "/" + file, h.disk.get(moved + "/" + file));
  }
  assert.equal(await resolve(), moved + "/任务与待办.md");
  await modal.openTasks();
  assert.deepEqual(opened, [moved + "/任务与待办.md"]);
  h.ws.scope.excludedFolders.push("Elsewhere");
  assert.equal(await resolve(), undefined);
  assert.deepEqual(h.writes, before);
  assert.equal(JSON.parse(h.disk.get(h.map)).folders.member.path, folder);
});

test("reading a profile's binding releases its metadata subscriptions on unload", async t => {
  const h = await setup(t), subscriptions = new Set();
  h.app.metadataCache.on = event => { subscriptions.add(event); return event; };
  h.app.metadataCache.offref = event => subscriptions.delete(event);
  await h.plugin.memberTaskFile("alice");
  h.extension.dispose();
  assert.equal(subscriptions.size, 0);
});

test("a task's own permission still protects it on an editable member page", async t => {
  const h = await setup(t);
  const task = await h.ws.createTask({ title: "Private", permission: "owner" });
  const before = h.disk.get(taskPath);
  h.state.actor = "bob";
  await assert.rejects(h.request("task.update", { id: task.id, expectedHeads: task.heads, patch: { title: "Changed" } }), { code: "FORBIDDEN" });
  assert.equal(h.disk.get(taskPath), before);
});

test("a protected archive is not the destination for a new task", async t => {
  const h = await setup(t);
  const task = await h.request("task.create", { values: { title: "New" } });
  assert.equal(task.source.path, taskPath);
  assert.equal(h.disk.get(archive), "Old tasks");
});

test("tasks can refer to a protected parent and mention without changing the source page", async t => {
  const h = await setup(t);
  const { request, ws, plugin, disk, parent, mention } = h;
  const task = await ws.createTask({ title: "New" });
  const child = { title: "Child", parentId: parent.id, assignees: ["alice"] };
  assert.equal((await request("task.create", { values: child })).source.path, taskPath);
  const id = h.load("orbit-core/runtime/ids.js").newId();
  assert.equal((await plugin.api.mutate("task", id, { ...child, title: "Other" }, {})).source.path, taskPath);
  const link = () => ({ id: mention.id, taskId: task.id, expectedHeads: ws.get(task.id).heads });
  assert.ok((await request("task.link", link())).values.mentions.includes(mention.id));
  assert.ok(!(await request("task.unlink", link())).values.mentions?.includes(mention.id));
  assert.equal((await request("task.accept", { id: mention.id })).source.path, taskPath);
  assert.equal(disk.get(source), text);
  assert.equal(disk.get(archive), "Old tasks");
});

test("the bridge checks the destination of every task write and keeps guarded updates guarded", async t => {
  const { request, ws, plugin, disk, mention } = await setup(t);
  const own = await ws.createTask({ title: "Own" });
  const id = own.id, guarded = () => ({ id, expectedHeads: ws.get(id).heads });
  await assert.rejects(request("task.update", { id, expectedHeads: ["stale"], patch: { title: "Changed" } }), { code: "CONFLICT" });
  const before = disk.get(taskPath);
  plugin.access.state.protection = { paths: [taskPath, "Notes/Protected/"], allow: [] };
  const link = () => ({ ...guarded(), id: mention.id, taskId: id });
  for (const [op, args] of [
    ["task.create", { values: { title: "Other" } }], ["task.update", { ...guarded(), patch: { title: "Changed" } }],
    ["task.toggle", guarded()], ["task.link", link()], ["task.accept", { id: mention.id }],
  ]) await assert.rejects(request(op, args), { code: "FORBIDDEN" }, op);
  assert.equal(disk.get(taskPath), before);
  plugin.access.state.protection.paths = ["Notes/Protected/"];
  await ws.linkMention(mention.id, id, guarded().expectedHeads);
  const linked = disk.get(taskPath);
  plugin.access.state.protection.paths.push(taskPath);
  await assert.rejects(request("task.unlink", link()), { code: "FORBIDDEN" });
  assert.equal(disk.get(taskPath), linked);
});
