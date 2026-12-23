"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { loadLocal } = require("./load.cjs");
const { Journal } = require("../../orbit-core/collab/journal");
const { project, ROOT_OF } = require("../../orbit-core/collab/core-constants");
const { newId } = require("../../orbit-core/runtime/ids");
const md = require("../markdown");
const { captureAnchor, resolveAnchor } = require("../comment-anchor");
const { CommentsService, discussionTopics } = require("../comments");
class TFile { constructor(path, raw) { this.path = path; this.extension = "md"; this.stat = { size: Buffer.byteLength(raw) }; } }
const { WorkspaceService } = loadLocal(path.join(__dirname, "../workspace.js"), { TFile, parseYaml: text => { try { return JSON.parse(text); } catch { return require("../properties").parse(`---\n${text}\n---\n`).frontmatter; } }, stringifyYaml: JSON.stringify });
function fixture(entries = { "Notes/a.md": "Before\nA selected passage\nAfter\n" }) {
  const files = new Map(), objects = new Map(), folders = new Set(), writes = [], reads = [];
  let actor = "alice";
  const put = (p, raw) => { files.set(p, raw); if (!objects.has(p)) objects.set(p, new TFile(p, raw)); objects.get(p).stat.size = Buffer.byteLength(raw); };
  for (const [p, raw] of Object.entries(entries)) put(p, raw);
  const adapter = { exists: async p => files.has(p) || folders.has(p), mkdir: async p => folders.add(p),
    read: async p => { reads.push(p); if (!files.has(p)) throw new Error("Missing source"); return files.get(p); },
    write: async (p, raw) => { writes.push(p); put(p, raw); },
    rename: async (from, to) => { const raw = files.get(from); if (raw === undefined) throw new Error("Missing rename source"); files.delete(from); objects.delete(from); put(to, raw); },
    list: async p => ({ files: [...files.keys()].filter(file => file.startsWith(`${p}/`) && !file.slice(p.length + 1).includes("/")), folders: [] }) };
  const app = { plugins: { plugins: {} }, vault: { adapter, getAbstractFileByPath: p => objects.get(p), getMarkdownFiles: () => [...objects.values()].filter(file => file.path.endsWith(".md")),
    read: file => adapter.read(file.path), createFolder: adapter.mkdir, create: async (p, raw) => { await adapter.write(p, raw); return objects.get(p); }, process: async (file, callback) => adapter.write(file.path, callback(files.get(file.path))) },
    workspace: { trigger() {}, getLeavesOfType: () => [] } };
  const memberFolders = { async ensureMemberFolders(login) { const memberFolder = `团队/成员与分工/${login} (@${login})`; await adapter.mkdir(memberFolder); return { memberFolder, tasksPath: `${memberFolder}/任务与待办.md` }; } };
  const plugin = { app, settingsTrusted: true, settings: {}, getActor: () => actor, getMembers: () => [], withJournal: callback => callback(), extension: memberFolders,
    validateNotePath(p) { if (!md.safePath(p) || p.startsWith("Notes/Blocked/")) throw new Error("Excluded source"); } };
  const workspace = plugin.workspaceService = new WorkspaceService(plugin);
  const comments = plugin.commentsService = new CommentsService(plugin);
  const journal = plugin.journal = new Journal({ adapter, actor: () => actor, externalTask: id => workspace.get(id), externalDocument: (values, id) => plugin.commentsService.journalSource(values, id) });
  plugin.mutate = (kind, id, patch, options) => kind === "comment" && (patch.documentId || journal.get(kind, id)?.values.documentId) ? plugin.commentsService.mutate(id, patch, options) : journal.mutate(kind, id, patch, options);
  plugin.api = { version: 1, comments, workspace, getActor: plugin.getActor, getMembers: () => [],
    get: (kind, id) => kind === "task" ? workspace.get(id) || journal.get(kind, id) : journal.get(kind, id),
    list: kind => kind === "task" ? workspace.list() : journal.list(kind), mutate: plugin.mutate };
  const rename = (old, next) => { const file = objects.get(old), raw = files.get(old); objects.delete(old); files.delete(old); file.path = next; objects.set(next, file); files.set(next, raw); };
  return { app, plugin, workspace, comments, journal, put, objects, files, writes, reads, rename, as: value => { actor = value; } };
}
async function root(f, path = "Notes/a.md", from = 7, to = 25) {
  await f.workspace.scan();
  const anchor = await f.comments.capture({ path, expectedHash: md.digest(f.files.get(path)), from, to });
  const record = await f.comments.add({ topicKind: "document", anchor, text: "Please review @bob", expectedSourceHash: anchor.documentHash, expectedTopicHeads: [] });
  await f.comments.refresh(); return record;
}
const options = (f, record) => ({ ...f.comments.revision("document", record.values.documentId), expectedHeads: record.heads });

test("a surrogate pair at either context boundary never makes a selected passage too long or splits a character", async t => {
  const edge = "📌" + "a".repeat(47), pad = "📌" + "b".repeat(14);
  const left = pad + edge, body = "Review " + edge, raw = left + body + "c".repeat(63) + "📌";
  const f = fixture({ "Notes/a.md": raw });
  t.after(() => f.comments.dispose());
  const { values } = await root(f, "Notes/a.md", left.length, left.length + body.length);
  assert.equal(values.anchor.quote, body);
  assert.equal(values.anchor.prefix, left.slice(2));
  assert.equal(values.anchor.suffix, "c".repeat(63));
  assert.equal(values.range.start.context, "a".repeat(47));
  assert.equal(values.range.end.quote, "a".repeat(47));
});

test("anchors retain UTF-16 offsets, normalized line endings, context and exact source revision", () => {
  const raw = "\uFEFF# Heading\r\nBefore 😀 target afterwards\r\n";
  const text = raw.replace(/\r\n/g, "\n").replace(/^\uFEFF/, ""), from = text.indexOf("😀"), to = from + "😀 target".length;
  const anchor = captureAnchor("Notes/a.md", raw, { from, to });
  assert.equal(anchor.quote, "😀 target"); assert.equal(anchor.documentHash, md.digest(raw));
  assert.deepEqual(resolveAnchor(anchor, raw), { status: "attached", from, to, line: 1, exact: true, quote: "😀 target", strong: true });
  assert.throws(() => captureAnchor("private/a.md", raw), /Invalid/);
  assert.throws(() => captureAnchor("Notes/a.md", "x".repeat(5000), { from: 0, to: 5000 }), /Invalid/);
});

test("drift follows the passage through edits around and inside it, is ambiguous on identical copies and detached when its own text is gone", () => {
  const raw = `${"a".repeat(80)}target${"b".repeat(80)}`;
  const anchor = captureAnchor("Notes/a.md", raw, { from: 80, to: 86 }), quoted = text => { const r = resolveAnchor(anchor, text); return r.status === "attached" ? text.slice(r.from, r.to) : r.status; };
  assert.equal(quoted(`New heading\n${raw}`), "target");
  assert.equal(quoted(raw.replace("target", "gone")), "detached");
  assert.equal(quoted(raw.replace("atarget", "xtarget")), "target");
  assert.equal(quoted(`${raw}\ntarget`), "target");
  const prose = `Intro line.\n\nIt says the quick brown fox jumps over the lazy dog and more.\n`, at = prose.indexOf("the quick");
  const passage = captureAnchor("Notes/p.md", prose, { from: at, to: at + 43 }), found = text => { const r = resolveAnchor(passage, text); return r.status === "attached" ? text.slice(r.from, r.to) : r.status; };
  assert.equal(found(prose.replace("the quick", "NEW the quick").replace("brown", "brwn")), "the quick brwn fox jumps over the lazy dog");
  assert.equal(found(prose.replace("lazy dog", "sleepy dog EXTRA")), "the quick brown fox jumps over the sleepy dog");
  assert.equal(quoted(`${raw}\n${raw}`), "ambiguous");
  assert.equal(quoted("Something else entirely."), "detached");
});

test("plain safe-vault Markdown is indexed automatically without task syntax or source writes", async () => {
  const f = fixture({ "Notes/a.md": "plain prose", "Elsewhere/b.md": "another", "private/x.md": "secret", "Notes/Archive/x.md": "old", ".config/x.md": "hidden", "Notes/Blocked/x.md": "excluded", "Agent/templates/x.md": "template" });
  await f.workspace.scan(); assert.deepEqual(f.comments.documents().map(d => d.path).sort(), ["Elsewhere/b.md", "Notes/a.md"]);
  assert.equal(f.reads.some(p => /private|Archive|\.config|Blocked|templates/.test(p)), false);
  assert.equal(f.writes.some(p => ["Notes/a.md", "Elsewhere/b.md"].includes(p)), false);
  f.workspace.scope = md.validateScope({ version: 1, watchedFolders: ["Notes"], excludedFolders: [] }); await f.workspace.scan();
  assert.deepEqual(f.comments.documents().map(d => d.path), ["Notes/a.md"]);
  f.workspace.scopeError = "Invalid scope"; assert.deepEqual(f.comments.documents(), []);
  await assert.rejects(f.comments.capture({ path: "Notes/a.md", expectedHash: md.digest("plain prose") }), /Save and reindex/);
});

test("root and nested replies use the one journal; topic/parent are immutable and writes never touch source", async () => {
  const f = fixture(), original = f.files.get("Notes/a.md"); const first = await root(f);
  f.as("bob");
  const reply = await f.comments.add({ topicKind: "document", topicId: first.id, text: "My reply", ...f.comments.revision("document", first.id), expectedParentHeads: first.heads });
  assert.equal(reply.values.documentId, first.id); assert.equal(reply.values.parentId, first.id); assert.equal(reply.values.anchor, null);
  const nested = await f.comments.add({ topicKind: "document", topicId: first.id, parentId: reply.id, text: "Nested", ...f.comments.revision("document", first.id), expectedParentHeads: reply.heads });
  assert.equal(nested.values.parentId, reply.id);
  await assert.rejects(f.comments.mutate(reply.id, { parentId: "" }, options(f, reply)), /anchor|root|immutable/);
  await assert.rejects(f.comments.mutate(reply.id, { documentId: newId() }, options(f, reply)), /detached|immutable/);
  assert.equal(f.journal.list("comment").length, 3); assert.equal(f.files.get("Notes/a.md"), original);
  assert.equal(f.writes.includes("Notes/a.md"), false); f.comments.dispose();
});

test("own edit/delete and root-only resolve/reopen require exact comment/topic/source revisions", async () => {
  const f = fixture(), first = await root(f);
  await assert.rejects(f.comments.resolve(first.id, true, {}), /expectedHeads/);
  f.as("bob"); await assert.rejects(f.comments.resolve(first.id, true, options(f, first)), /owner/);
  f.as("alice"); const closed = await f.comments.resolve(first.id, true, options(f, first)); assert.equal(closed.values.resolved, true);
  await assert.rejects(f.comments.add({ topicKind: "document", topicId: first.id, text: "Blocked", ...f.comments.revision("document", first.id), expectedParentHeads: closed.heads }), /resolved/);
  await assert.rejects(f.comments.resolve(first.id, false, options(f, first)), /changed/);
  const opened = await f.comments.resolve(first.id, false, options(f, closed));
  const edited = await f.comments.edit(first.id, { text: "Revised" }, options(f, opened));
  const deleted = await f.comments.edit(first.id, { deleted: true }, options(f, edited));
  assert.equal(deleted.history.length, 5); assert.equal(deleted.history.find(event => !event.parents.length).patch.text, "Please review @bob"); f.comments.dispose();
});

test("append guards reject disk drift, unsaved editors, replacement, new exclusion, scope failure and actor/provider reload", async () => {
  for (const fault of ["disk", "editor", "replace", "exclude", "scope", "actor", "provider"]) {
    const f = fixture(), first = await root(f), before = f.journal.list("comment").length;
    const originalWrite = f.app.vault.adapter.exists; let injected = false;
    f.app.vault.adapter.exists = async p => {
      if (p.endsWith(".json") && p.startsWith(`${ROOT_OF()}/`) && !f.files.has(p) && !injected) {
        injected = true;
        if (fault === "disk") f.put("Notes/a.md", "Changed after review");
        if (fault === "editor") f.app.workspace.getLeavesOfType = () => [{ view: { file: f.objects.get("Notes/a.md"), editor: { getValue: () => "unsaved" } } }];
        if (fault === "replace") f.objects.set("Notes/a.md", new TFile("Notes/a.md", f.files.get("Notes/a.md")));
        if (fault === "exclude") f.workspace.scope.excludedFolders.push("Notes");
        if (fault === "scope") f.workspace.scopeError = "Invalid scope";
        if (fault === "actor") f.as("bob");
        if (fault === "provider") f.plugin.commentsService = new CommentsService(f.plugin);
      }
      return originalWrite(p);
    };
    await assert.rejects(f.comments.edit(first.id, { text: "Must not save" }, options(f, first)), undefined, fault);
    assert.equal(f.journal.list("comment").length, before); assert.equal(f.journal.get("comment", first.id).history.length, 1, fault); f.comments.dispose();
  }
});

test("same-file rename preserves immutable topic, path reuse cannot inherit it, reload requires proof or explicit owner reattach", async () => {
  const f = fixture(), first = await root(f), old = first.values.anchor.path;
  f.rename(old, "Notes/renamed.md"); await f.workspace.scan(); await f.comments.refresh();
  assert.equal(f.comments.location(first.id).path, "Notes/renamed.md"); assert.equal(f.journal.get("comment", first.id).values.anchor.path, old);
  f.put(old, f.files.get("Notes/renamed.md")); await f.workspace.scan(); await f.comments.refresh();
  assert.equal(f.comments.location(first.id).path, "Notes/renamed.md");
  f.objects.delete(old); f.files.delete(old);
  f.comments.dispose(); const service = f.plugin.commentsService = new CommentsService(f.plugin); f.plugin.api.comments = service;
  await f.workspace.scan(); await service.refresh(); assert.equal(service.location(first.id).status, "detached");
  const anchor = await service.capture({ path: "Notes/renamed.md", expectedHash: md.digest(f.files.get("Notes/renamed.md")), from: 7, to: 25 });
  f.as("bob"); await assert.rejects(service.reattach(first.id, anchor, { expectedHeads: first.heads, expectedSourceHash: anchor.documentHash }), /owner/);
  f.as("alice"); const attached = await service.reattach(first.id, anchor, { expectedHeads: first.heads, expectedSourceHash: anchor.documentHash });
  assert.equal(attached.id, first.id); await service.refresh(); assert.equal(service.location(first.id).status, "attached"); service.dispose();
});

for (const keyed of [false, true]) test(`a ${keyed ? "keyed" : "plain"} page follows a pulled move from its last local name, never a replacement while move evidence is pending`, async t => {
  const old = "Notes/a.md", local = "Notes/b.md", pulled = "Notes/c.md";
  const raw = (keyed ? `---\n${JSON.stringify({ orbit_document_id: newId() })}\n---\n` : "") + "Monday plan.";
  const f = fixture({ [old]: raw });
  t.after(() => f.comments.dispose());
  const { id } = await root(f, old, 0, 0);
  const scan = async () => { await f.workspace.scan(); await f.comments.refresh(); };
  f.rename(old, local); f.put(old, "Another plan.");
  await scan();
  assert.equal(f.comments.location(id).path, local);
  f.objects.delete(local); f.files.delete(local); f.put(pulled, raw);
  await scan();
  assert.equal(f.comments.location(id).status, "detached");
  assert.equal(f.comments.canWrite("document", id), false);
  f.plugin.moves = { resolve: path => path === local ? pulled : path };
  await f.comments.refresh();
  assert.equal(f.comments.location(id).path, pulled);
  assert.equal(f.comments.canWrite("document", id), true);
  f.objects.delete(pulled); f.put(pulled, raw);
  await scan();
  assert.equal(f.comments.location(id).status, "attached");
  assert.equal(f.comments.location(id).path, pulled);
  assert.equal(f.comments.canWrite("document", id), true);
});

for (const [name, { keyed, edit, deleted, archived }] of [
  ["a note restored from the trash", { deleted: true }],
  ["a note edited after it was restored from the trash", { deleted: true, edit: true }],
  ["a note restored with its unique document ID before the moves index is ready", { keyed: true, deleted: true, edit: true }],
  ["a note replaced in place with a colleague's edit", { edit: true }],
  ["a note edited after it was restored from the archive", { archived: true, edit: true }],
]) test(`${name} takes its discussion back without a restart`, async t => {
  const page = "Notes/a.md", archive = `Archive/${page}`;
  const raw = (keyed ? `---\n${JSON.stringify({ orbit_document_id: newId() })}\n---\n` : "") + "Before\nA selected passage\nAfter\n";
  const f = fixture({ [page]: raw }), from = raw.indexOf("A selected");
  t.after(() => f.comments.dispose());
  const { id } = await root(f, page, from, from + 18);
  const scan = async () => { await f.workspace.scan(); await f.comments.refresh(); };
  f.plugin.api.moves = { ready: () => !keyed, resolve: p => f.objects.has(p) ? p : null, trail: p => [p] };
  f.plugin.api.documentLifecycle = { status: p => ({ state: deleted && !f.objects.has(p) ? "deleted" : "live", path: p }) };
  f.objects.delete(page); f.files.delete(page);
  if (archived) {
    f.app.vault.getRoot = () => ({ children: [{ path: "Archive", children: [] }] });
    f.put(archive, raw);
    await scan();
    assert.notEqual(f.comments.location(id).status, "attached");
    f.objects.delete(archive); f.files.delete(archive);
  } else if (deleted) {
    await scan();
    assert.equal(f.comments.location(id).status, "deleted");
  }
  f.put(page, edit ? raw + "Written after the restore.\n" : raw);
  await scan();
  assert.equal(f.comments.location(id).status, "attached");
  assert.equal(f.comments.canWrite("document", id), true);
});

test("a changed file at the last name cannot inherit the discussion while the move is unknown or leads elsewhere", async t => {
  const f = fixture(), page = "Notes/a.md", other = "Notes/b.md";
  t.after(() => f.comments.dispose());
  const { id } = await root(f, page, 0, 0);
  let ready = false, destination = page;
  f.plugin.api.moves = { resolve: p => p, ready: () => ready, trail: () => [destination] };
  f.objects.delete(page); f.put(page, "A different page");
  await f.workspace.scan(); await f.comments.refresh();
  assert.equal(f.comments.location(id).status, "detached");
  assert.equal(f.comments.canWrite("document", id), false);
  ready = true; destination = other;
  await f.comments.refresh();
  assert.equal(f.comments.location(id).status, "detached");
  assert.equal(f.comments.canWrite("document", id), false);
});

test("pre-existing explicit document identity survives reload/rename; duplicates are ambiguous and deletion stays detached", async () => {
  const key = newId(), raw = `---\n${JSON.stringify({ orbit_document_id: key })}\n---\nA paragraph`;
  const f = fixture({ "Notes/a.md": raw }), first = await root(f, "Notes/a.md", 0, 0);
  f.rename("Notes/a.md", "Notes/new.md"); f.put("Notes/new.md", `${raw}\nchanged`);
  f.comments.dispose(); const service = f.plugin.commentsService = new CommentsService(f.plugin); f.plugin.api.comments = service;
  await f.workspace.scan(); await service.refresh(); assert.equal(service.location(first.id).status, "attached");
  f.put("Notes/copy.md", raw); await f.workspace.scan(); await service.refresh(); assert.equal(service.location(first.id).status, "ambiguous");
  f.objects.delete("Notes/copy.md"); f.files.delete("Notes/copy.md"); f.objects.delete("Notes/new.md"); f.files.delete("Notes/new.md");
  await f.workspace.scan(); await service.refresh(); assert.equal(service.location(first.id).status, "detached"); service.dispose();
});

test("journal remains backward compatible but rejects cross-topic document replies and malformed anchor fields", async () => {
  const f = fixture(), first = await root(f), other = await root(f);
  const before = f.journal.list("comment").length;
  await assert.rejects(f.comments.add({ topicKind: "document", topicId: first.id, parentId: other.id, text: "wrong topic", ...f.comments.revision("document", first.id), expectedParentHeads: other.heads }), /same topic/);
  assert.equal(f.journal.list("comment").length, before);
  const corrupt = structuredClone(first.history); corrupt[0].patch.anchor.from = -1;
  assert.throws(() => project("comment", first.id, corrupt), /anchor/);
  const tid = newId(), legacy = { schema: 1, id: newId(), entity: "comment", entityId: newId(), actor: "alice", at: new Date().toISOString(), parents: [], patch: { owner: "alice", taskId: tid, text: "Legacy", deleted: false } };
  const record = project("comment", legacy.entityId, [legacy]); assert.equal(record.values.documentId, ""); assert.equal(record.values.resolved, false); f.comments.dispose();
});

test("source navigation opens duplicates at the last known line and never opens unsafe passages", async () => {
  const f = fixture(), first = await root(f), opened = [];
  f.app.workspace.getLeaf = mode => { assert.equal(mode, "tab"); return { openFile: async (file, options) => opened.push({ path: file.path, ...options }) }; };
  await f.comments.open(first.id, { source: true }); assert.equal(opened[0].eState.line, 1);
  f.put("Notes/a.md", f.files.get("Notes/a.md").repeat(2)); await f.workspace.scan();
  await f.comments.open(first.id, { source: true }); assert.equal(f.comments.location(first.id).status, "ambiguous"); assert.equal(opened[1].eState.line, 1);
  f.rename("Notes/a.md", "private/a.md"); await f.workspace.scan();
  await assert.rejects(f.comments.open(first.id, { source: true }), /unavailable/); assert.equal(opened.length, 2); f.comments.dispose();
});

test("discussion is open on an owner-only page but changing an existing range still needs permission to edit the page", async t => {
  const path = "Notes/a.md", raw = `---\n${JSON.stringify({ Author: ["alice"], orbit_owner: "bob", orbit_permission: "owner" })}\n---\nOwned source`;
  const f = fixture({ [path]: raw });
  t.after(() => f.comments.dispose());
  f.plugin.getMembers = () => ["alice", "bob", "carol"].map(id => ({ id }));
  const first = await root(f, path, raw.indexOf("Owned"), raw.length);
  const anchor = await f.comments.capture({ path, expectedHash: md.digest(raw), from: raw.indexOf("source"), to: raw.length });
  const opts = () => options(f, f.journal.get("comment", first.id));
  assert.equal(f.comments.canWrite("document", first.id), true);
  assert.equal(f.comments.canChangeRange(first.id), false);
  assert.equal(f.comments.canHint(first.id), false);
  await assert.rejects(f.comments.changeRange(first.id, anchor), /may edit/);
  await assert.rejects(f.comments.reattach(first.id, anchor, opts()), /permission|may edit/);
  await assert.rejects(f.journal.mutate("comment", first.id, { anchor }, opts()), /permission|may edit/);
  await assert.rejects(f.comments.mutate(first.id, { range: f.comments.writes.capturedRange(anchor) }, opts()), /permission|may edit/);
  assert.equal(f.journal.get("comment", first.id).values.anchor.quote, "Owned source");
  f.as("carol");
  const reply = await f.comments.add({ topicKind: "document", topicId: first.id, text: "Please check", ...opts(), expectedParentHeads: first.heads });
  assert.equal(reply.values.owner, "carol");
  await f.comments.react(first.id, "like", { ...opts(), expectedCommentHeads: first.heads, expectedHeads: [] });
  assert.equal(f.comments.reactions(first.id).like, 1);
  await assert.rejects(f.comments.edit(first.id, { text: "Not mine" }, opts()), /owner/);
  await assert.rejects(f.comments.resolve(first.id, true, opts()), /owner/);
  f.as("alice");
  const edited = await f.comments.edit(first.id, { text: "My correction" }, opts());
  assert.equal(edited.values.text, "My correction");
  assert.equal((await f.comments.resolve(first.id, true, opts())).values.resolved, true);
  assert.equal((await f.comments.resolve(first.id, false, opts())).values.resolved, false);
  await assert.rejects(f.comments.edit(first.id, { text: "Too late" }, {
    ...opts(), beforeWrite: () => { f.plugin.getMembers = () => [{ id: "bob" }]; },
  }), /permission|membership/);
  assert.equal(f.journal.get("comment", first.id).values.text, "My correction");
  for (const login of ["", "outsider"]) {
    f.as(login);
    assert.equal(f.comments.canWrite("document", first.id), false);
    await assert.rejects(f.comments.capture({ path, expectedHash: md.digest(raw) }), /identity|member/);
  }
  assert.equal(f.files.get(path), raw);
  assert.equal(f.writes.includes(path), false);
});

test("own document text conflicts remain explicitly resolvable without allowing replies or foreign edits", async () => {
  const f = fixture(), first = await root(f);
  const edited = await f.comments.edit(first.id, { text: "First edit" }, options(f, first));
  const alternate = { schema: 1, id: newId(), entity: "comment", entityId: first.id, actor: "alice", at: new Date().toISOString(), parents: first.heads, patch: { text: "Concurrent edit" } };
  f.put(`${ROOT_OF()}/${alternate.id}.json`, JSON.stringify(alternate)); await f.journal.refresh();
  const conflicted = f.journal.get("comment", first.id); assert.ok(conflicted.conflicts.text); assert.equal(f.comments.canWrite("document", first.id), true);
  await assert.rejects(f.comments.add({ topicKind: "document", topicId: first.id, text: "Reply", ...f.comments.revision("document", first.id), expectedParentHeads: conflicted.heads }), /changed/);
  await assert.rejects(f.comments.edit(first.id, { text: "Replacement" }, options(f, conflicted)), /resolve/);
  const resolved = await f.comments.edit(first.id, { text: "Reviewed replacement" }, { ...options(f, conflicted), resolve: true });
  assert.deepEqual(resolved.conflicts, {}); assert.equal(resolved.values.text, "Reviewed replacement"); assert.equal(resolved.history.length, edited.history.length + 2); f.comments.dispose();
});

test("caller mutation during awaited source reads cannot replace the reviewed comment patch or heads", async () => {
  const f = fixture(), first = await root(f), patch = { text: "Reviewed text" }, given = options(f, first), revisions = { ...given, expectedHeads: [...given.expectedHeads] };
  const read = f.app.vault.read;
  f.app.vault.read = async file => { patch.text = "Caller changed this"; revisions.expectedHeads.length = 0; return read(file); };
  const result = await f.comments.edit(first.id, patch, revisions);
  assert.equal(result.values.text, "Reviewed text"); f.comments.dispose();
});

test("native mention service writes require topic/source revisions and deliberate pinning, not a second store", async () => {
  const f = fixture({ "Notes/a.md": "Please review @bob" }); await f.workspace.scan();
  const topic = f.workspace.list().find(record => record.nativeKind === "mention");
  await assert.rejects(f.comments.add({ topicKind: "task", topicId: topic.id, text: "Missing revisions" }), /changed/);
  await assert.rejects(f.comments.add({ topicKind: "task", topicId: topic.id, text: " ", ...f.comments.revision("task", topic.id) }), /text/);
  assert.equal(f.files.get("Notes/a.md"), "Please review @bob");
  const first = await f.comments.add({ topicKind: "task", topicId: topic.id, text: "Review note", ...f.comments.revision("task", topic.id) });
  assert.equal(first.values.taskId, topic.id); assert.equal(f.journal.list("comment").length, 1); assert.equal(f.workspace.get(topic.id).source.stable, true);
  const revisions = { expectedHeads: first.heads, ...f.comments.revision("task", topic.id) };
  f.put("Notes/a.md", f.files.get("Notes/a.md") + "\nExternal change");
  await assert.rejects(f.comments.edit(first.id, { text: "Stale" }, revisions), /changed/);
  assert.equal(f.journal.get("comment", first.id).values.text, "Review note"); f.comments.dispose();
});

for (const [where, quote] of [["a callout that holds only its title", "> [!question] @bob 周五前能定稿吗？"], ["a callout with a body", "> [!question] @bob 周五前能定稿吗？\n> 细节在附件。"], ["a quote", "> @bob 周五前能定稿吗？"], ["a callout that begins with a table", "> [!question] @bob 周五前能定稿吗？\n> | 事项 | 时间 |\n> | --- | --- |\n> | 定稿 | 周五 |"]]) {
  test("a member can comment more than once on a mention in " + where + ", and the note gets one ID", async t => {
    const f = fixture({ "Notes/周会.md": "# 周会\n\n" + quote + "\n\n下一段。\n" });
    t.after(() => f.comments.dispose());
    await f.workspace.scan();
    const topic = f.workspace.list().find(record => record.nativeKind === "mention");
    for (const text of ["周四给你。", "收到。"]) {
      const comment = await f.comments.add({ topicKind: "task", topicId: topic.id, text, ...f.comments.revision("task", topic.id) });
      assert.equal(comment.values.taskId, topic.id);
    }
    assert.equal(f.journal.list("comment").length, 2);
    assert.equal(f.files.get("Notes/周会.md").split("orbit-container-id").length, 2);
    assert.equal(f.workspace.get(topic.id).source.stable, true);
  });
}

test("actor-owned reactions toggle like/dislike/neutral without changing another author's comment", async () => {
  const f = fixture(), first = await root(f), original = structuredClone(first);
  const options = () => ({ ...f.comments.revision("document", first.id), expectedCommentHeads: f.journal.get("comment", first.id).heads,
    expectedHeads: f.journal.get("reaction", `${first.id}--${f.plugin.getActor()}`)?.heads || [] });
  f.as("bob");
  let record = await f.comments.react(first.id, "like", options());
  assert.equal(record.id, `${first.id}--bob`); assert.deepEqual(f.comments.reactions(first.id), { like: 1, dislike: 0, own: "like", excluded: 0 });
  record = await f.comments.react(first.id, "dislike", options());
  assert.equal(record.history.length, 2); assert.equal(f.comments.reactions(first.id).like, 0);
  f.as("carol"); await f.comments.react(first.id, "dislike", options()); assert.equal(f.comments.reactions(first.id).dislike, 2);
  await assert.rejects(f.journal.mutate("reaction", record.id, { value: "neutral" }, { expectedHeads: record.heads }), /own/);
  await f.comments.react(first.id, "neutral", options()); assert.equal(f.comments.reactions(first.id).dislike, 1);
  assert.deepEqual(f.journal.get("comment", first.id), original); assert.equal(f.writes.includes("Notes/a.md"), false); f.comments.dispose();
});

test("reactions need their own revisions and comment/topic revisions, with final scope/provider guards", async () => {
  for (const fault of ["heads", "comment", "topic", "value", "scope", "provider", "actor", "deleted"]) {
    const f = fixture(), first = await root(f); f.as("bob");
    const options = { ...f.comments.revision("document", first.id), expectedHeads: [], expectedCommentHeads: first.heads };
    if (fault === "heads") delete options.expectedHeads;
    if (fault === "comment") options.expectedCommentHeads = [];
    if (fault === "topic") options.expectedTopicHeads = [];
    if (["scope", "provider", "actor"].includes(fault)) {
      const exists = f.app.vault.adapter.exists;
      f.app.vault.adapter.exists = async p => {
        if (p.endsWith(".json") && !f.files.has(p)) {
          if (fault === "scope") f.workspace.scopeError = "Invalid scope";
          if (fault === "provider") f.plugin.api = { ...f.plugin.api };
          if (fault === "actor") f.as("carol");
        }
        return exists(p);
      };
    }
    if (fault === "deleted") { f.as("alice"); await f.comments.edit(first.id, { deleted: true }, { ...options, expectedHeads: first.heads }); f.as("bob"); }
    await assert.rejects(f.comments.react(first.id, fault === "value" ? "applause" : "like", options), undefined, fault);
    assert.equal(f.journal.list("reaction").length, 0, fault); f.comments.dispose();
  }
});

test("same-member concurrent reaction roots converge or conflict causally; resolution/withdraw retain history", async () => {
  const f = fixture(), first = await root(f); f.as("bob");
  const options = { ...f.comments.revision("document", first.id), expectedHeads: [], expectedCommentHeads: first.heads };
  const reaction = await f.comments.react(first.id, "like", options);
  const duplicate = { ...reaction.history[0], id: newId() };
  f.put(`${ROOT_OF()}/${duplicate.id}.json`, JSON.stringify(duplicate)); await f.journal.refresh();
  assert.equal(f.comments.reactions(first.id).like, 1);
  const concurrent = { ...duplicate, id: newId(), patch: { ...duplicate.patch, value: "dislike" } };
  f.put(`${ROOT_OF()}/${concurrent.id}.json`, JSON.stringify(concurrent)); await f.journal.refresh();
  const current = f.journal.get("reaction", reaction.id); assert.equal(current.conflicts.value.length, 3);
  assert.deepEqual(f.comments.reactions(first.id), { like: 0, dislike: 0, own: "neutral", excluded: 1 });
  await assert.rejects(f.comments.react(first.id, "neutral", { ...options, expectedHeads: current.heads }), /resolve/);
  const withdrawn = await f.comments.react(first.id, "neutral", { ...options, expectedHeads: current.heads, resolve: true });
  assert.equal(withdrawn.history.length, 4); assert.deepEqual(withdrawn.conflicts, {});
  await assert.rejects(f.comments.react(first.id, "like", options), /changed/);
  const forged = { ...concurrent, id: newId(), actor: "carol" };
  assert.throws(() => project("reaction", reaction.id, [reaction.history[0], forged]), /owner|actor/); f.comments.dispose();
});

test("deleting a decision's page freezes replies, edits, resolution and reactions until the page returns, including cached topics", async t => {
  const f = fixture(), decisionId = newId(), page = "Notes/review.md";
  t.after(() => f.comments.dispose());
  f.app.plugins.plugins["orbit-identity"] = f.plugin;
  let gone = false;
  f.plugin.api.documentLifecycle = { version: 1, status: path => ({ state: gone && path === page ? "deleted" : "live", path }) };
  const decision = await f.journal.mutate("decision", decisionId, {
    title: "审阅：Review", rationale: "审阅 [[Notes/review]]", options: [{ id: "approve", label: "Approve" }, { id: "revise", label: "Revise" }],
    mode: "single", allowOther: false, eligible: ["alice"], quorum: 1, closesAt: "", status: "open", outcome: "", taskId: "",
  });
  const topic = { topicKind: "decision", topicId: decisionId, text: "Feedback", expectedTopicHeads: decision.heads };
  const first = await f.comments.add(topic);
  const opts = { expectedHeads: first.heads, expectedTopicHeads: decision.heads };
  const listed = () => f.comments.query({}).some(item => item.id === decisionId);
  assert.equal(listed(), true);
  gone = true;
  assert.equal(f.comments.archived("decision", decisionId), true);
  assert.equal(f.comments.canWrite("decision", decisionId), false);
  assert.equal(listed(), false);
  const refusal = { code: "archived" };
  await assert.rejects(f.comments.add(topic), refusal);
  await assert.rejects(f.comments.add({ ...topic, parentId: first.id, expectedParentHeads: first.heads }), refusal);
  await assert.rejects(f.comments.edit(first.id, { text: "Edit" }, opts), refusal);
  await assert.rejects(f.comments.resolve(first.id, true, opts), refusal);
  await assert.rejects(f.comments.react(first.id, "like", { ...opts, expectedHeads: [], expectedCommentHeads: first.heads }), refusal);
  gone = false;
  assert.equal(listed(), true);
  assert.equal(f.comments.canWrite("decision", decisionId), true);
  const mutate = f.plugin.mutate;
  f.plugin.mutate = (...args) => { gone = true; return mutate(...args); };
  await assert.rejects(f.comments.add(topic), refusal);
  assert.equal(f.journal.list("comment").length, 1);
  assert.equal(f.journal.list("reaction").length, 0);
});

test("task, decision and document reactions share one schema and never count duplicate projections", async () => {
  const f = fixture(), doc = await root(f), decisionId = newId();
  await f.journal.mutate("decision", decisionId, { title: "Choose", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], mode: "single", allowOther: false, eligible: [], quorum: 1, closesAt: "", status: "open", outcome: "", rationale: "", taskId: "" });
  const decision = await f.comments.add({ topicKind: "decision", topicId: decisionId, text: "Decision feedback", ...f.comments.revision("decision", decisionId) });
  f.put("Notes/task.md", "- [ ] A task"); await f.workspace.scan(); const task = f.workspace.list().find(t => t.nativeKind === "todo");
  const taskComment = await f.comments.add({ topicKind: "task", topicId: task.id, text: "Task feedback", ...f.comments.revision("task", task.id) });
  f.as("bob");
  for (const [comment, kind, topicId] of [[doc, "document", doc.id], [decision, "decision", decisionId], [taskComment, "task", task.id]]) {
    await f.comments.react(comment.id, "like", { expectedHeads: [], expectedCommentHeads: comment.heads, ...f.comments.revision(kind, topicId) });
    const records = f.journal.list("reaction");
    assert.equal(require("../../orbit-core/comments/comment-topics").reactionSummary([...records, ...records], comment.id, "bob").like, 1);
  }
  assert.equal(f.journal.list("reaction").length, 3); assert.equal(f.journal.list("comment").length, 3); f.comments.dispose();
});

test("central Posts aggregates task, mention, decision, document and missing topics, with member/text filters", () => {
  const task = { id: newId(), values: { title: "Task", owner: "alice" }, assignees: ["alice"] };
  const mention = { id: newId(), nativeKind: "mention", values: { title: "Mention" }, source: { path: "Notes/request.md" } };
  const decision = { id: newId(), values: { title: "Decision", eligible: ["bob"] } }, documentId = newId();
  const comment = (values, id = newId()) => ({ kind: "comment", id, values: { owner: "alice", taskId: "", decisionId: "", documentId: "", parentId: "", text: "Body", deleted: false, ...values }, conflicts: {} });
  const comments = [comment({ taskId: task.id }), comment({ taskId: mention.id, text: "Ask @小波" }), comment({ decisionId: decision.id }), comment({ documentId, anchor: captureAnchor("Notes/a.md", "Source"), text: "Prose feedback" }, documentId), comment({ taskId: newId(), text: "Missing topic" })];
  const data = { tasks: [task, mention], decisions: [decision], comments, actor: "alice", members: [{ id: "bob", label: "小波" }] };
  assert.equal(discussionTopics(data).length, 5);
  assert.equal(discussionTopics(data, { member: "bob" }).length, 2);
  assert.equal(discussionTopics(data, { text: "prose" })[0].kind, "document");
  assert.equal(discussionTopics(data, { path: "Notes/a.md" }).length, 1);
  assert.equal(discussionTopics(data, { member: "@me" }).length, 5);
  comments[3].values.deleted = true; assert.equal(discussionTopics(data, { text: "prose" }).length, 0);
});

test("comment.query refuses a parameter it does not take and names the ones it takes", () => {
  const f = fixture();
  assert.throws(() => f.comments.query({ qaUnknown: 1 }), error => error.code === "INVALID_ARGUMENT" && /qaUnknown/.test(error.message) && /path, member, text/.test(error.message));
  assert.ok(Array.isArray(f.comments.query({ path: "Notes/a.md" })));
  assert.ok(Array.isArray(f.comments.query({ operation: "comment.query", member: "", text: "" })));
  f.comments.dispose();
});

test("after a rename comment.query, comment.threads and comment.thread give the page's current path, keep the capture path in originalPath only, and the earlier path finds the thread through the move", async () => {
  const f = fixture(), first = await root(f), old = first.values.anchor.path, renamed = "Notes/renamed.md";
  f.rename(old, renamed); await f.workspace.scan(); await f.comments.refresh();
  f.plugin.moves = { resolve: path => (path === old ? renamed : null) };
  const paths = value => [...new Set((JSON.stringify(value).match(/"path":"[^"]*"/g) || []).map(item => item.slice(8, -1)))];
  const topic = f.comments.query({}).find(item => item.id === first.id);
  assert.deepEqual(paths(topic), [renamed]);
  assert.equal(topic.originalPath, old);
  assert.equal(f.journal.get("comment", first.id).values.anchor.path, old);
  assert.deepEqual(f.comments.query({ path: renamed }).map(item => item.id), [first.id]);
  assert.deepEqual(f.comments.query({ path: old }).map(item => [item.id, item.path]), [[first.id, renamed]]);
  const listed = await f.comments.threads({ path: old });
  assert.deepEqual(listed.threads.map(thread => [thread.id, thread.path]), [[first.id, renamed]]);
  assert.deepEqual(paths(await f.comments.thread(first.id)), [renamed]);
  f.comments.dispose();
});

test("a page that left as one file and came back as another, as Git brings an archive and a restore to the other device, takes its thread back", async () => {
  const f = fixture(), first = await root(f), page = first.values.anchor.path, raw = f.files.get(page), archived = `Archive/${page}`;
  await f.comments.refresh(); assert.equal(f.comments.location(first.id).status, "attached");
  f.app.vault.getRoot = () => ({ children: [{ path: "Archive", children: [] }] });
  f.objects.delete(page); f.files.delete(page); f.put(archived, raw);
  await f.workspace.scan(); await f.comments.refresh();
  assert.notEqual(f.comments.location(first.id).status, "attached");
  f.objects.delete(archived); f.files.delete(archived); f.put(page, raw);
  await f.workspace.scan(); await f.comments.refresh();
  assert.equal(f.comments.location(first.id).status, "attached");
  assert.equal(f.comments.location(first.id).path, page);
  f.comments.dispose();
});
