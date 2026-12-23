"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { loadLocal } = require("./load.cjs");
const { openTaskStore, readDocument } = require("../../orbit-core/collab/document-store");
const md = require("../markdown"), personal = require("../personal-tasks");
const { Journal } = require("../../orbit-core/collab/journal");
const { newId } = require("../../orbit-core/runtime/ids");
const parseYaml = text => { try { return JSON.parse(text); } catch { return require("../properties").parse(`---\n${text}\n---\n`).frontmatter; } };
class TFile { constructor(path, body) { this.path = path; this.extension = path.split(".").at(-1); this.stat = { size: Buffer.byteLength(body) }; } }
const host = { TFile, parseYaml, stringifyYaml: value => JSON.stringify(value, null, 2) };
const { WorkspaceService } = loadLocal(path.join(__dirname, "../workspace.js"), host);
const memberPath = login => `团队/成员与分工/${login === "bob" ? "Bob B" : "Alice A"} (@${login})/任务与待办.md`;
function fixture(entries = {}, initialActor = "alice") {
  let actor = initialActor; const files = new Map(), objects = new Map(), folders = new Set(), writes = [], reads = [], folderCalls = [];
  const put = (p, raw) => { files.set(p, raw); if (!objects.has(p)) objects.set(p, new TFile(p, raw)); objects.get(p).stat.size = Buffer.byteLength(raw); };
  for (const [p, raw] of Object.entries(entries)) put(p, raw);
  const adapter = { exists: async p => files.has(p) || folders.has(p), read: async p => { reads.push(p); if (!files.has(p)) throw new Error("Missing"); return files.get(p); },
    write: async (p, raw) => { put(p, raw); writes.push(p); }, rename: async (from, to) => { put(to, files.get(from)); files.delete(from); objects.delete(from); }, append: async (p, text) => { put(p, (files.get(p) || "") + text); writes.push(p); },
    list: async p => { const inside = [...files.keys()].filter(f => f.startsWith(`${p}/`)).map(f => f.slice(p.length + 1)); return { files: inside.filter(f => !f.includes("/")).map(f => `${p}/${f}`), folders: [...new Set(inside.filter(f => f.includes("/")).map(f => `${p}/${f.split("/")[0]}`))] }; } };
  const vault = { adapter, getMarkdownFiles: () => [...objects.values()].filter(file => file.extension === "md"), getAbstractFileByPath: p => objects.get(p) || null,
    read: file => adapter.read(file.path), createFolder: async p => folders.add(p), on: () => ({}),
    create: async (p, raw) => { if (files.has(p)) throw new Error("Exists"); put(p, raw); writes.push(p); return objects.get(p); },
    process: async (file, edit) => { const raw = edit(files.get(file.path)); put(file.path, raw); writes.push(file.path); } };
  const app = { vault, workspace: { trigger() {}, getLeavesOfType: () => [] }, plugins: { plugins: {} } };
  const plugin = { app, getActor: () => actor, validateNotePath(p) { if (!md.safePath(p) || p.startsWith("Notes/Restricted/")) throw new Error("Excluded"); },
    registerEvent() {}, getMembers: () => [{ id: "alice", label: "Alice A" }, { id: "bob", label: "Bob B" }],
    extension: { async ensureMemberFolders(login) { folderCalls.push(login); const tasksPath = memberPath(login), memberFolder = tasksPath.slice(0, tasksPath.lastIndexOf("/")); folders.add(memberFolder); return { memberFolder, tasksPath, weeklyFolder: `团队/进展汇报/周报/${login}`, boardPath: `${memberFolder}/看板.md` }; } } };
  openTaskStore(app, { actor: () => actor });
  const service = new WorkspaceService(plugin);
  plugin.journal = new Journal({ adapter, actor: () => actor, externalTask: id => Boolean(service.get(id)) });
  service.scope = md.validateScope({ version: 1, watchedFolders: ["Notes"], excludedFolders: [] });
  return { service, plugin, app, files, objects, writes, reads, put, folderCalls, as: login => { actor = login; } };
}
const fm = (value, body) => `---\n${JSON.stringify(value, null, 2)}\n---\n${body}`;
const commentsFor = (f, comments) => { const list = f.plugin.journal.list.bind(f.plugin.journal); f.plugin.journal.list = kind => kind === "comment" ? comments : list(kind); };
const comment = (id, taskId, text, parentId = "", owner = "bob", deleted = false) => ({ id, values: { taskId, text, parentId, owner, deleted }, conflicts: {} });
const update = (f, id, patch, options = {}) => f.service.updateTask(id, patch, { expectedHeads: f.service.get(id).heads, ...options });

test("new tasks share a dedicated canonical member file, not one note per task or assignee", async () => {
  const f = fixture();
  const one = await f.service.createTask({ title: "**First** $x_i$", assignees: ["bob", "alice"], priority: "urgent" });
  const two = await f.service.createTask({ title: "Second", assignees: ["bob"] });
  assert.equal(one.source.path, memberPath("bob")); assert.equal(two.source.path, one.source.path);
  assert.deepEqual(f.folderCalls, ["bob", "bob"]);
  assert.equal(f.service.list().filter(record => record.source.personal).length, 2);
  assert.equal(f.service.get(one.id).values.permission, "team"); assert.equal(f.service.get(one.id).values.priority, "urgent");
  assert.deepEqual(f.service.get(one.id).assignees, ["bob", "alice"]);
  const properties = md.splitFrontmatter(f.files.get(one.source.path), parseYaml).properties;
  assert.equal(properties.Owner, "bob"); assert.equal(properties.orbit_kind, undefined); assert.equal(properties.orbit_member, undefined); assert.equal(properties.origin, undefined);
  assert.equal([...f.files.keys()].filter(p => /Agent\/collaboration\/tasks\/[0-9a-f-]+\.md$/.test(p)).length, 0);
  const owned = await f.service.createTask({ title: "Unassigned" }); assert.equal(owned.source.path, memberPath("alice"));
});

test("all managed member tasks remain indexed under a narrow scope, but explicit exclusions win", async () => {
  const f = fixture(); const task = await f.service.createTask({ title: "Outside Notes", assignees: ["bob"] });
  f.service.scope.watchedFolders = ["Different"]; await f.service.scan(); assert.ok(f.service.get(task.id));
  f.service.scope.excludedFolders = ["团队/成员与分工"]; const count = f.reads.length; await f.service.scan();
  assert.equal(f.service.get(task.id), null); assert.ok(!f.reads.slice(count).includes(task.source.path));
  await assert.rejects(f.service.createTask({ title: "Excluded", assignees: ["bob"] }), /excluded/);
});

test("without Identity's member folder service a vault never gets a task in a guessed member folder", async () => {
  const live = fixture(); delete live.plugin.extension; live.app.vault.adapter.getBasePath = () => "/synthetic/vault";
  await assert.rejects(live.service.createTask({ title: "No guessing" }), /folders are unavailable/);
  assert.deepEqual(live.writes, []);
});

test("acceptance leaves a foreign heading/list/prose unchanged and is idempotent across scans and concurrent calls", async () => {
  const raw = fm({ orbit_author: "bob", orbit_permission: "owner" }, "# **Review** $x^2$ @bob\n\nRich paragraph.\n\n1. Nested work\n   $$\n   x+y\n   $$\n\n```js\nconst example = '@alice';\n```\n");
  const f = fixture({ "Notes/source.md": raw }); await f.service.scan();
  const source = f.service.list().find(record => record.source.structure === "heading");
  const [accepted, again] = await Promise.all([f.service.promote(source.id), f.service.promote(source.id)]);
  assert.equal(again.id, accepted.id); assert.notEqual(accepted.id, source.id); assert.equal(accepted.nativeKind, "task");
  assert.equal(accepted.values.note, "Notes/source.md"); assert.equal(accepted.values.sourceId, source.id);
  assert.equal(accepted.values.title, "**Review** $x^2$"); assert.equal(accepted.values.owner, "alice");
  assert.ok(accepted.source.text.includes(source.source.text));
  assert.equal(f.files.get("Notes/source.md"), raw); assert.ok(!f.writes.includes("Notes/source.md"));
  assert.ok(f.service.get(source.id)); await f.service.scan(); assert.equal((await f.service.promote(source.id)).id, accepted.id);
  assert.equal(f.service.list().filter(record => record.source.personal).length, 1);
});

test("acceptance rejects stale source documents and unsaved editors without altering either source or destination", async () => {
  const f = fixture({ "Notes/a.md": "Discuss @bob" }); await f.service.scan(); const source = f.service.list()[0];
  f.put("Notes/a.md", "Discuss @bob\n\nUnrelated concurrent text");
  await assert.rejects(f.service.promote(source.id), /document changed/); assert.ok(!f.files.has(memberPath("bob")));
  await f.service.scan(); const current = f.service.list()[0];
  f.app.workspace.getLeavesOfType = () => [{ view: { file: f.objects.get("Notes/a.md"), editor: { getValue: () => "Unsaved" } } }];
  await assert.rejects(f.service.promote(current.id), /unsaved or newer/);
});

test("status moves the entire task, rich manual content and comments, preserving all unrelated bytes", async () => {
  const outside = fm({ author: "bob", custom: "Do not reformat" }, "# Manual introduction\n\nUnrelated **notes**.\n");
  const f = fixture({ [memberPath("bob")]: outside });
  const first = await f.service.createTask({ title: "First", assignees: ["bob"], description: "Manual $x$\n\n```js\nconst x = 1;\n```" });
  const second = await f.service.createTask({ title: "Second", assignees: ["bob"] });
  const p = first.source.path; f.put(p, `${f.files.get(p)}\n# Outside managed region\nKeep me exactly.\n`);
  await f.service.scan();
  const c = [comment(newId(), first.id, "Discussion\nwith continuation")]; commentsFor(f, c); await f.service.syncTaskComments(first.id);
  const before = f.files.get(p), secondBlock = personal.parsePersonalTasks(before).tasks.find(task => task.data.id === second.id).text;
  await update(f, first.id, { status: "in-review", priority: "high" });
  const after = f.files.get(p), moved = personal.parsePersonalTasks(after).tasks.find(task => task.data.id === first.id);
  assert.equal(moved.section, "in-review"); assert.ok(moved.text.includes("const x = 1;")); assert.ok(moved.text.includes("Discussion\n  with continuation"));
  assert.ok(after.startsWith(outside)); assert.ok(after.endsWith("\n# Outside managed region\nKeep me exactly.\n")); assert.ok(after.includes(secondBlock));
  assert.equal(f.service.get(first.id).values.priority, "high"); assert.equal(f.service.list().filter(item => item.id === first.id).length, 1);
});

test("parentId supports subtasks and rejects missing parents, self-links and cycles", async () => {
  const f = fixture(); const root = await f.service.createTask({ title: "Root" });
  const child = await f.service.createTask({ title: "Child", parentId: root.id, assignees: ["bob"] });
  assert.equal(child.parentId, root.id); assert.equal(child.depth, 1);
  await assert.rejects(update(f, root.id, { parentId: child.id }), /cycle/);
  await assert.rejects(update(f, child.id, { parentId: child.id }), /itself/);
  await assert.rejects(f.service.createTask({ title: "Orphan", parentId: newId() }), /Task unavailable/);
  await update(f, child.id, { parentId: "" }); assert.equal(f.service.get(child.id).depth, 0);
});

test("permission modes and owner-only permission changes apply to personal tasks", async () => {
  const f = fixture(); const task = await f.service.createTask({ title: "Task", assignees: ["alice"] });
  f.as("bob"); await update(f, task.id, { title: "Team edit" });
  await assert.rejects(update(f, task.id, { permission: "owner" }), /Only the owner/);
  f.as("alice"); await update(f, task.id, { permission: "participants", editors: ["bob"] });
  f.as("bob"); await update(f, task.id, { priority: "high" });
  f.as("alice"); await update(f, task.id, { permission: "owner" });
  f.as("bob"); await assert.rejects(update(f, task.id, { title: "Forbidden" }), /permission/);
});

test("an explicitly restricted member document is not bypassed by appending a new task", async () => {
  const p = memberPath("bob"), raw = fm({ orbit_author: "bob", orbit_permission: "owner" }, "Manual member content\n");
  const f = fixture({ [p]: raw });
  await assert.rejects(f.service.createTask({ title: "Do not append", assignees: ["bob"] }), /permission/); assert.equal(f.files.get(p), raw);
  const uncertain = fixture({ "Notes/doc.md": fm({ author: "Alice Smith" }, "Manual") }); await uncertain.service.scan();
  const unchanged = uncertain.files.get("Notes/doc.md");
  await assert.rejects(uncertain.service.updateDocument("Notes/doc.md", { permission: "owner" }, md.digest(unchanged)), /Only the owner can change permissions/);
  assert.equal(uncertain.files.get("Notes/doc.md"), unchanged);
});

test("caller mutation during await cannot smuggle an owner or permission change into a validated patch", async () => {
  const f = fixture(); const task = await f.service.createTask({ title: "Task", permission: "owner" }); const patch = { title: "Allowed" };
  const audit = f.service.audit.bind(f.service); f.service.audit = async data => { const result = await audit(data); patch.owner = "bob"; patch.permission = "team"; return result; };
  await update(f, task.id, patch); assert.equal(f.service.get(task.id).values.owner, "alice"); assert.equal(f.service.get(task.id).values.permission, "owner");
});

test("the final callback rechecks identity, scope, file lifetime, full document and decision guards", async () => {
  for (const mutation of ["actor", "scope", "replace", "document", "beforeWrite"]) {
    const f = fixture(); const task = await f.service.createTask({ title: "Preserve", permission: "owner" });
    const raw = f.files.get(task.source.path); let valid = true;
    const audit = f.service.audit.bind(f.service);
    f.service.audit = async data => {
      const result = await audit(data);
      if (data.action === "task-update-intent") {
        if (mutation === "actor") f.as("bob");
        if (mutation === "scope") f.service.scope.excludedFolders = ["团队"];
        if (mutation === "replace") f.objects.set(task.source.path, new TFile(task.source.path, raw));
        if (mutation === "document") f.put(task.source.path, `${raw}\nUnrelated editor change`);
        valid = false;
      }
      return result;
    };
    await assert.rejects(update(f, task.id, { status: "done" }, { beforeWrite() { if (mutation === "beforeWrite" && !valid) throw new Error("Superseded decision"); } }), /Identity changed|Source moved|changed|Superseded/);
    assert.equal(f.files.get(task.source.path), mutation === "document" ? `${raw}\nUnrelated editor change` : raw);
  }
});

test("comment projection nests replies, retains tombstones, is deterministic and never scans into duplicate tasks", async () => {
  const f = fixture(); const task = await f.service.createTask({ title: "Discussion", description: "User-editable content @bob" });
  const parent = newId(), reply = newId();
  const comments = [comment(reply, task.id, "Reply", parent, "alice"), comment(parent, task.id, "Old private wording", "", "bob", true)];
  commentsFor(f, comments); await f.service.syncTaskComments(task.id);
  const raw = f.files.get(task.source.path); assert.match(raw, /评论：\n- （已删除）\n  - @alice：Reply/); assert.ok(!raw.includes("Old private wording"));
  assert.ok(raw.includes("User-editable content @bob")); assert.equal(f.service.list().length, 1);
  const count = f.writes.length; await f.service.syncTaskComments(task.id); await f.service.scan(); assert.equal(f.writes.length, count);
  comments.reverse(); await f.service.syncTaskComments(task.id); assert.equal(f.files.get(task.source.path), raw);
  comments[0].values.text = "Changed"; comments[0].values.deleted = false; await f.service.syncTaskComments(task.id); assert.ok(f.files.get(task.source.path).includes("Changed"));
});

test("rich comment fences render as nested content and projection never replaces the editable content region", async () => {
  const f = fixture(); const task = await f.service.createTask({ title: "Rich comments", description: "Manual text" });
  commentsFor(f, [comment(newId(), task.id, "```js\nconst answer = 42;\n```\n\n$$\nx+y\n$$")]);
  await f.service.syncTaskComments(task.id); const raw = f.files.get(task.source.path);
  assert.ok(raw.includes("- @bob：\n  \n  ```js\n  const answer = 42;\n  ```"));
  const projection = /<!-- orbit-comments:begin [^\n]+\n[\s\S]*?<!-- orbit-comments:end [^\n]+\n/.exec(raw)[0];
  const moved = raw.replace(projection, "").replace("<!-- orbit-content:end -->", () => `${projection}<!-- orbit-content:end -->`);
  f.put(task.source.path, moved); await f.service.scan();
  await assert.rejects(f.service.syncTaskComments(task.id), /overlap user-editable content/); assert.equal(f.files.get(task.source.path), moved);
});

test("manually edited projections and invalid comment trees fail closed without overwriting content", async () => {
  const f = fixture(); const task = await f.service.createTask({ title: "Discussion" }); const id = newId();
  const comments = [comment(id, task.id, "Projected")]; commentsFor(f, comments); await f.service.syncTaskComments(task.id);
  const edited = f.files.get(task.source.path).replace("@bob：Projected", "@bob：MANUAL"); f.put(task.source.path, edited); await f.service.scan();
  await assert.rejects(f.service.syncTaskComments(task.id), /edited manually/); assert.equal(f.files.get(task.source.path), edited);
  assert.throws(() => personal.projectComments([comment(id, task.id, "Cycle", id)], task.id), /cycle/);
  assert.throws(() => personal.projectComments([comment(id, task.id, "Missing", newId())], task.id), /parent is missing/);
});

test("external checkbox and metadata status changes reconcile and move blocks without guessing conflicts", async () => {
  const f = fixture(); const task = await f.service.createTask({ title: "Managed" }); const p = task.source.path;
  f.put(p, f.files.get(p).replace('- [ ] Managed', '- [x] Managed')); await f.service.scan();
  assert.equal(f.service.get(task.id).values.status, "done"); assert.equal(personal.parsePersonalTasks(f.files.get(p)).tasks[0].section, "done");
  f.put(p, f.files.get(p).replace('"status":"done"', '"status":"todo"')); await f.service.scan();
  assert.equal(f.service.get(task.id).source.checkbox, " "); assert.equal(personal.parsePersonalTasks(f.files.get(p)).tasks[0].section, "todo");
  f.put(p, f.files.get(p).replace('"status":"todo"', '"status":"in-progress"')); await f.service.scan();
  assert.equal(personal.parsePersonalTasks(f.files.get(p)).tasks[0].section, "in-progress");
  const conflict = f.files.get(p).replace('"status":"in-progress"', '"status":"in-review"').replace('- [ ] Managed', '- [x] Managed');
  f.put(p, conflict); await f.service.scan(); assert.match(f.service.quarantined()[0].message, /incompatibly/); assert.equal(f.service.quarantined()[0].path, p);
  assert.deepEqual(f.service.diagnostics, []); assert.equal(f.service.get(task.id).values.status, "in-progress"); assert.equal(f.files.get(p), conflict);
});

test("legacy managed notes and inline todos retain their original location and guarded editing", async () => {
  const id = newId(), p = `Agent/collaboration/tasks/${id}.md`;
  const old = fm({ orbit_kind: "task", orbit_id: id, orbit_author: "alice", orbit_title: "Legacy", orbit_status: "todo", orbit_assignees: ["bob"], custom: "Preserve" }, `# Legacy\n\n- [ ] Legacy ^orbit-${id}\n\nUnrelated prose.\n`);
  const f = fixture({ [p]: old, "Notes/a.md": "- [ ] Inline @alice\n  - [ ] Child" }); await f.service.scan();
  await update(f, id, { priority: "high", status: "done", permission: "owner" });
  assert.equal(f.service.get(id).source.path, p); assert.ok(!f.service.get(id).source.personal); assert.ok(f.files.get(p).endsWith("\nUnrelated prose.\n"));
  assert.equal(md.splitFrontmatter(f.files.get(p), parseYaml).properties.custom, "Preserve");
  const inline = f.service.list().find(item => item.values.title === "Inline"); await update(f, inline.id, { title: "Updated" });
  assert.ok(f.files.get("Notes/a.md").endsWith("\n  - [ ] Child"));
  const writes = f.writes.length; assert.equal((await f.service.syncTaskComments(id)).id, id); assert.equal(f.writes.length, writes);
  f.as("bob"); await assert.rejects(update(f, id, { status: "todo" }), /permission/);
});

test("document permissions are owner-only, are recorded beside the page and never in it, and use full-document CAS", async () => {
  const raw = '---\n{ "orbit_author" : "alice", "custom" : [1, 2], "orbit_priority" : "low" }\n---\n# Manual\n\nParagraph @bob\n', edited = `${raw}More\n`;
  const f = fixture({ "Notes/doc.md": raw }); await f.service.scan();
  const facts = () => { const { permission, priority, editors } = readDocument(f.app, "Notes/doc.md", { orbit_author: "alice", orbit_priority: "low" }); return [permission, priority, editors]; };
  const result = await f.service.updateDocument("Notes/doc.md", { priority: "urgent", permission: "owner", editors: ["bob"] }, md.digest(raw));
  assert.deepEqual([f.files.get("Notes/doc.md"), result.documentHash, facts()], [raw, md.digest(raw), ["owner", "urgent", ["bob"]]]);
  f.put("Notes/doc.md", edited);
  await assert.rejects(f.service.updateDocument("Notes/doc.md", { priority: "low" }, md.digest(raw)), /changed/);
  f.as("bob"); await assert.rejects(f.service.updateDocument("Notes/doc.md", { priority: "low" }, md.digest(edited)), /permission/);
  f.as("alice"); const audit = f.service.audit.bind(f.service); f.service.audit = async data => { const id = await audit(data); f.as("bob"); return id; };
  await assert.rejects(f.service.updateDocument("Notes/doc.md", { priority: "low" }, md.digest(edited)), /Identity changed/);
  assert.deepEqual([f.files.get("Notes/doc.md"), facts()], [edited, ["owner", "urgent", ["bob"]]]);
});

test("the execution properties of a document task stay in its page, without reformatting other JSON/YAML fields", async () => {
  const raw = '---\n{ "orbit_kind" : "document-task", "orbit_author" : "alice", "custom" : [1, 2] }\n---\n# Manual\n\nParagraph @bob\n';
  const f = fixture({ "Notes/doc.md": raw }); await f.service.scan();
  const result = await f.service.updateDocument("Notes/doc.md", { status: "in-review", priority: "high" }, md.digest(raw)), changed = f.files.get("Notes/doc.md");
  const { orbit_status: status, orbit_priority: priority } = md.splitFrontmatter(changed, parseYaml).properties;
  assert.deepEqual([result.documentHash, status, priority], [md.digest(changed), "in-review", undefined]);
  assert.ok(changed.includes('"custom" : [1, 2]') && changed.endsWith("# Manual\n\nParagraph @bob\n"));
  const { values } = f.service.list().find(item => item.nativeKind === "document-task");
  assert.deepEqual([values.status, values.priority], ["in-review", "high"]);
});

test("inline todos under an assigned section remain editable without treating the structural heading as a task relation", async () => {
  const f = fixture({ "Notes/a.md": "# Section @bob\n\n- [ ] Parent\n  - [ ] Child" }); await f.service.scan();
  const task = f.service.list().find(item => item.values.title === "Parent"); await update(f, task.id, { status: "in-review" });
  assert.equal(f.service.get(task.id).values.status, "in-review"); assert.ok(f.files.get("Notes/a.md").endsWith("  - [ ] Child"));
});

test("pinned accepted sources and canonical task IDs survive source and member-folder renames", async () => {
  const sourceId = newId(), raw = `Discuss @bob ^orbit-${sourceId}`;
  const f = fixture({ "Notes/source.md": raw }); await f.service.scan(); const task = await f.service.promote(sourceId);
  const rename = (from, to) => { const file = f.objects.get(from); f.objects.delete(from); f.files.delete(from); file.path = to; f.objects.set(to, file); f.files.set(to, from === "Notes/source.md" ? raw : taskRaw); };
  const taskRaw = f.files.get(task.source.path); rename("Notes/source.md", "Notes/renamed.md"); rename(task.source.path, "团队/成员与分工/New Alias (@bob)/任务与待办.md");
  await f.service.scan(); assert.equal((await f.service.promote(sourceId)).id, task.id); assert.equal(f.service.list().filter(item => item.source.personal).length, 1);
});

test("personal writes preserve CRLF and outside managed lines, and repeated metadata updates are deterministic", async () => {
  const f = fixture(); const task = await f.service.createTask({ title: "CRLF", description: "First\nSecond" });
  const p = task.source.path; f.put(p, f.files.get(p).replace(/\n/g, "\r\n") + "Manual @bob\r\n"); await f.service.scan();
  assert.ok(f.service.list().some(item => item.values.title === "Manual"));
  await update(f, task.id, { priority: "high", description: "Replacement\nwith math $x$" });
  const once = f.files.get(p); assert.ok(!/(?<!\r)\n/.test(once)); assert.ok(once.endsWith("Manual @bob\r\n"));
  await update(f, task.id, { priority: "high" }); assert.equal(f.files.get(p), once);
  commentsFor(f, [comment(newId(), task.id, "First\nSecond")]); await f.service.syncTaskComments(task.id);
  const projected = f.files.get(p); assert.ok(projected.includes("- @bob：First\r\n  Second\r\n"));
  await f.service.syncTaskComments(task.id); assert.equal(f.files.get(p), projected);
});

test("pulled comments project after their task arrives later, without rewriting on idle refresh", async () => {
  const f = fixture(), task = await f.service.createTask({ title: "Arrives later" }), raw = f.files.get(task.source.path);
  commentsFor(f, [comment(newId(), task.id, "Pulled reply")]);
  f.files.delete(task.source.path); f.objects.delete(task.source.path); await f.service.scan();
  await f.service.syncDiscussionProjections();
  f.put(task.source.path, raw); await f.service.scan(); await f.service.syncDiscussionProjections();
  assert.ok(f.files.get(task.source.path).includes("Pulled reply"));
  const writes = f.writes.length; await f.service.syncDiscussionProjections(); assert.equal(f.writes.length, writes);
});

test("corrupt or ambiguous personal metadata and duplicate IDs do not authorize writes", async () => {
  const f = fixture(); const task = await f.service.createTask({ title: "Managed" }); const raw = f.files.get(task.source.path);
  assert.throws(() => md.scanMarkdown(task.source.path, raw.replace(task.id, "bad-id"), parseYaml), /invalid orbit_id/);
  assert.throws(() => md.scanMarkdown(task.source.path, raw.replace('"status":"todo"', '"status":"unsupported"'), parseYaml), /unsupported orbit_status/);
  assert.throws(() => md.scanMarkdown(task.source.path, raw.replace(`^orbit-${task.id}`, ""), parseYaml), /missing.*anchor/);
  assert.throws(() => md.scanMarkdown(task.source.path, raw.replace(personal.END, ""), parseYaml), /region/);
  assert.throws(() => personal.appendTask(raw, personal.parsePersonalTasks(raw).tasks[0].data), /already exists/);
  assert.throws(() => md.scanMarkdown(task.source.path, `${raw}\n- [ ] Duplicate ^orbit-${task.id}`, parseYaml), /multiple primary anchors/);
});

test("an incremental scan rereads only sources whose stat changed", async () => {
  const f = fixture({ "Notes/a.md": "- [ ] Alpha @bob\n", "Notes/b.md": "- [ ] Beta @bob\n" });
  for (const [index, file] of [...f.objects.values()].entries()) Object.assign(file.stat, { mtime: 1000 + index, ctime: 1000 + index });
  await f.service.scan(); const first = f.reads.filter(p => p.startsWith("Notes/")).length;
  await f.service.scan();
  assert.equal(f.reads.filter(p => p.startsWith("Notes/")).length, first, "unchanged sources are not read again");
  f.put("Notes/a.md", "- [x] Alpha @bob\n"); f.objects.get("Notes/a.md").stat.mtime = 2000;
  await f.service.scan();
  assert.deepEqual(f.reads.filter(p => p.startsWith("Notes/")).slice(first), ["Notes/a.md"]);
  const box = title => f.service.list().find(record => record.values.title === title)?.source.checkbox;
  assert.equal(box("Alpha"), "x"); assert.equal(box("Beta"), " ");
  f.service.list().find(record => record.values.title === "Beta").values.title = "Changed";
  assert.ok(f.service.list().some(record => record.values.title === "Beta"));
  const revision = f.service.revision;
  await f.service.scan();
  assert.ok(f.service.list().some(record => record.values.title === "Beta"));
  assert.equal(f.service.revision, revision, "a scan that changes nothing keeps the revision");
});
