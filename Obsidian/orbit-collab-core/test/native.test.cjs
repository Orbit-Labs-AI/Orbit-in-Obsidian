"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { loadLocal } = require("./load.cjs");
const { Journal } = require("../../orbit-core/collab/journal");
const { ROOT_OF, LEGACY_ROOT } = require("../../orbit-core/collab/core-constants");
const { tallyDecision } = require("../../orbit-core/collab/decisions-tally");
const { newId } = require("../../orbit-core/runtime/ids");
const md = require("../markdown");
const { openTaskStore } = require("../../orbit-core/collab/document-store");
const parseYaml = text => { try { return JSON.parse(text); } catch { return require("../properties").parse(`---\n${text}\n---\n`).frontmatter; } };
class TFile { constructor(path, body) { this.path = path; this.extension = path.split(".").at(-1); this.stat = { size: Buffer.byteLength(body) }; } }
const host = { TFile, parseYaml, stringifyYaml: object => JSON.stringify(object, null, 2), FuzzySuggestModal: class {}, Modal: class {}, EditorSuggest: class {}, MarkdownView: class {}, Notice: class {} };
const { WorkspaceService } = loadLocal(path.join(__dirname, "../workspace.js"), host);
function fixture(entries = {}, actor = "alice") {
  const files = new Map(), objects = new Map(), folders = new Set(), reads = [], writes = [];
  function put(file, body) { files.set(file, body); if (!objects.has(file)) objects.set(file, new TFile(file, body)); objects.get(file).stat.size = Buffer.byteLength(body); }
  for (const [p, body] of Object.entries(entries)) put(p, body);
  const adapter = { exists: async p => files.has(p) || folders.has(p), mkdir: async p => folders.add(p),
    read: async p => { reads.push(p); if (!files.has(p)) throw new Error("Missing file"); return files.get(p); },
    write: async (p, value) => { writes.push(p); put(p, value); },
    rename: async (from, to) => { if (!files.has(from)) throw new Error("Missing file"); put(to, files.get(from)); files.delete(from); objects.delete(from); writes.push(to); },
    append: async (p, text) => { writes.push(p); put(p, (files.get(p) || "") + text); },
    list: async p => { const inside = [...files.keys()].filter(f => f.startsWith(`${p}/`)).map(f => f.slice(p.length + 1)); return { files: inside.filter(f => !f.includes("/")).map(f => `${p}/${f}`), folders: [...new Set(inside.filter(f => f.includes("/")).map(f => `${p}/${f.split("/")[0]}`))] }; } };
  const vault = { adapter, configDir: ".obsidian", getMarkdownFiles: () => [...objects.values()].filter(f => f.extension === "md"),
    getAbstractFileByPath: p => objects.get(p) || null, read: f => adapter.read(f.path),
    createFolder: async p => folders.add(p),
    create: async (p, body) => { if (files.has(p)) throw new Error("Exists"); put(p, body); writes.push(p); return objects.get(p); },
    process: async (f, transform) => { const updated = transform(files.get(f.path)); put(f.path, updated); writes.push(f.path); },
    on: () => ({}),
  };
  const app = { vault, plugins: { plugins: {} }, workspace: { trigger() {} }, fileManager: {
    processFrontMatter: async (f, edit) => { const parsed = md.splitFrontmatter(files.get(f.path), parseYaml); edit(parsed.properties); put(f.path, `---\n${JSON.stringify(parsed.properties)}\n---\n${parsed.body}`); writes.push(f.path); }
  } };
  const memberFolders = async login => { const memberFolder = `团队/成员与分工/${login} (@${login})`; folders.add(memberFolder); return { memberFolder, tasksPath: `${memberFolder}/任务与待办.md` }; };
  const plugin = { app, getActor: () => actor, registerEvent() {}, register() {}, settings: { autoAttributeNewNotes: true }, extension: { ensureMemberFolders: memberFolders },
    validateNotePath: p => { if (!md.safePath(p) || p.startsWith("Notes/Restricted/")) throw new Error("Excluded"); return p; } };
  plugin.journal = new Journal({ adapter, actor: () => actor, externalTask: id => Boolean(service.get(id)) });
  openTaskStore(app, { actor: () => actor });
  const service = new WorkspaceService(plugin); plugin.workspaceService = service;
  service.scope = md.validateScope({ version: 1, watchedFolders: ["Notes"], excludedFolders: [] });
  return { service, plugin, app, files, reads, writes, put, objects, as: value => { actor = value; } };
}
async function legacyTask(f, title) {
  const id = newId(), p = `Agent/collaboration/tasks/${id}.md`;
  f.put(p, `---\n${JSON.stringify({ orbit_kind: "task", orbit_id: id, orbit_author: "alice", orbit_title: title, orbit_status: "todo", orbit_assignees: [] }, null, 2)}\n---\n\n- [ ] ${title} ^orbit-${id}\n`);
  await f.service.scan(); return f.service.get(id);
}
test("scan native todos, nested todos, mentions and requests, not code/YAML/email", () => {
  const raw = `---\n{"orbit_author":"alice"}\n---\n# Heading @ignored\n- [ ] Deliver @Bob 📅 2027-01-02\n    - [x] Nested @alice\nPlease review @alice and @bob.\n\n#decision Choose a route @bob\n\n\`\`\`md\n- [ ] Example @ignored\n\`\`\`\nEmail a@b.example and \`@ignored\`\n`;
  const result = md.scanMarkdown("Notes/work.md", raw, parseYaml);
  assert.deepEqual(result.map(r => r.nativeKind), ["mention", "todo", "todo", "request"]);
  assert.equal(result[0].source.structure, "heading"); assert.deepEqual(result[0].assignees, ["ignored", "alice", "bob"]);
  assert.deepEqual(result[1].assignees, ["ignored", "bob"]); assert.equal(result[1].values.due, "2027-01-02");
  assert.equal(result[1].values.title, "Deliver 📅 2027-01-02"); assert.equal(result[2].values.status, "done");
  assert.ok(!result.some(record => record.values.title.startsWith("Email")));
  assert.ok(result.every(record => !record.values.title.startsWith("Example")));
});
test("scope rejects protected and hidden descendants before source reads", async () => {
  const f = fixture({ "Notes/a.md": "- [ ] Visible @alice", "Notes/Restricted/a.md": "- [ ] Secret @alice", "Notes/Archive/a.md": "- [ ] Historical", "私有/a.md": "- [ ] Secret", "Elsewhere/a.md": "- [ ] Outside" });
  await f.service.scan();
  assert.equal(f.service.list().length, 1);
  assert.equal(f.reads.some(p => /Restricted|Archive|私有|Elsewhere/.test(p)), false);
  assert.equal([...f.files.values()].some(body => body.includes('"text": "- [ ] Secret')), false);
});
test("candidate scanning does not rewrite source Markdown", async () => {
  const raw = "Discuss @bob.\n\n#decision Choose @alice"; const f = fixture({ "Notes/a.md": raw }); await f.service.scan();
  assert.equal(f.files.get("Notes/a.md"), raw); assert.equal(f.writes.includes("Notes/a.md"), false);
  assert.equal(f.service.query({ member: "bob", kind: "mention" }).length, 1);
  assert.ok(f.files.has(".obsidian/plugins/orbit-identity/index/alice.json"));
  assert.equal(f.files.has("Agent/collaboration/index/alice.json"), false);
});
test("a query answers a task that was archived with its page only with the archived ones, and never one that was deleted with it", async () => {
  const f = fixture({ "Notes/a.md": "- [ ] Stays @bob\n- [ ] Archived @bob\n- [ ] Deleted @bob\n" }), fates = new Map();
  await f.service.scan();
  const idOf = title => f.service.list().find(record => record.values.title.startsWith(title)).id, titles = options => f.service.query(options).map(record => record.values.title).sort();
  f.app.plugins.plugins["orbit-identity"] = { api: { references: { recordState: (kind, id) => (kind === "task" && fates.get(id)) || null } } };
  assert.deepEqual(titles({ member: "bob" }), ["Archived", "Deleted", "Stays"]);
  fates.set(idOf("Archived"), { state: "archived", at: "2026-12-20T08:00:00.000Z", actor: "alice" }).set(idOf("Deleted"), { state: "deleted" });
  for (const options of [{}, { member: "bob" }, { status: "todo" }]) assert.deepEqual(titles(options), ["Stays"]);
  assert.deepEqual(f.service.query({ includeArchived: true }).map(record => [record.values.title, record.values.archived === true, record.lifecycle?.by ?? ""]).sort(), [["Archived", true, "alice"], ["Stays", false, ""]]);
});
test("title edits preserve inline status, assignees and an existing block reference", () => {
  const raw = "- [ ] Review @bob <!-- orbit-status:in-review --> ^existing";
  const before = md.scanMarkdown("Notes/a.md", raw, parseYaml)[0];
  const next = md.patchBlock(raw, before, { title: "Review revised draft" });
  const record = md.scanMarkdown("Notes/a.md", next, parseYaml)[0];
  assert.equal(record.values.status, "in-review"); assert.deepEqual(record.assignees, ["bob"]);
  assert.match(next, /\^existing$/); assert.match(next, /orbit-id:/); assert.equal(record.id, before.id);
  assert.equal(md.scanMarkdown("Notes/renamed.md", next, parseYaml)[0].id, before.id);
});
test("an identical paragraph at a stale line never authorizes the wrong edit", () => {
  const raw = "- [ ] Same\n- [ ] Same\n"; const record = md.scanMarkdown("Notes/a.md", raw, parseYaml)[0];
  assert.throws(() => md.patchBlock("- [ ] Same\n", record, { status: "done" }), /document changed/);
});
test("promotion creates a separate task and preserves the original request", async () => {
  const raw = "#decision Pick an approach @bob", f = fixture({ "Notes/a.md": raw }); await f.service.scan();
  const record = f.service.list()[0]; const next = await f.service.promote(record.id);
  assert.equal(next.nativeKind, "task"); assert.equal(next.values.status, "todo"); assert.notEqual(next.id, record.id);
  assert.equal(next.values.sourceId, record.id); assert.equal(f.files.get("Notes/a.md"), `${raw} ^orbit-${record.id}`);
  assert.equal((await f.service.promote(record.id)).id, next.id);
});
test("a task made from a mention in a quoted table links to the quote around it, under the ID the quote already has", async t => {
  const table = "> [!info] Budget\n> | Item | Who |\n> | --- | --- |\n> | Ship | @alice |\n";
  for (const [raw, known] of [[table, ""], [table + ">\n> ^numbers\n", "numbers"], [table + "\n^numbers\n", "numbers"]]) {
    const f = fixture({ "Notes/a.md": raw });
    t.after(() => f.service.dispose());
    await f.service.scan();
    const mention = f.service.list().find(item => item.source.structure === "table"), task = await f.service.promote(mention.id);
    assert.ok(f.files.get(task.source.path).includes(`(../../../Notes/a.md#^${known || `orbit-${mention.id}`})`), f.files.get(task.source.path));
    assert.ok(f.files.get("Notes/a.md").split("\n").slice(0, 5).every(line => line.startsWith(">")), "the callout stays in one piece");
    assert.deepEqual([f.service.get(mention.id).source.stable, (await f.service.promote(mention.id)).id], [true, task.id]);
  }
});
test("giving one item in a quote an ID is no change of its neighbours for the history", async t => {
  const { observedItem } = require("../history-store"), f = fixture({ "Notes/a.md": "> - [ ] Ship\n> - [ ] Pack\n" });
  t.after(() => f.service.dispose());
  await f.service.scan();
  const [ship, pack] = f.service.list().sort((a, b) => a.source.line - b.source.line), before = observedItem(pack);
  await f.service.pinTask(ship.id);
  await f.service.scan();
  assert.deepEqual(observedItem(f.service.get(pack.id)), before);
  assert.equal(f.service.get(pack.id).source.linkId, `orbit-${ship.id}`);
});
test("checking a to-do or commenting on a mention leaves the code example below it alone when that is indented with Tab", async t => {
  const example = "\n\t```md\n\t- [ ] Example @bob\n\t```\n", f = fixture({ "Notes/a.md": "- [ ] Ship" + example, "Notes/b.md": "- Ask @bob" + example });
  t.after(() => f.service.dispose());
  await f.service.scan();
  const [todo, mention, ...rest] = f.service.list().sort((a, b) => a.source.path.localeCompare(b.source.path));
  assert.deepEqual([todo.source.path, mention.source.path, rest.length], ["Notes/a.md", "Notes/b.md", 0]);
  await f.service.updateTask(todo.id, { status: "done" }, { expectedHeads: todo.heads });
  await f.service.pinTask(mention.id, mention.heads);
  assert.equal(f.files.get("Notes/a.md"), `- [x] Ship ^orbit-${todo.id}${example}`);
  assert.equal(f.files.get("Notes/b.md"), `- Ask @bob ^orbit-${mention.id}${example}`);
});
test("pinning stabilizes durable references before a note rename or title edit", async () => {
  const f = fixture({ "Notes/a.md": "Please review @bob ^existing" }); await f.service.scan();
  const record = f.service.list()[0]; await f.service.pinTask(record.id);
  const raw = f.files.get("Notes/a.md").replace("Please review", "Please review the draft");
  assert.equal(md.scanMarkdown("Notes/other.md", raw, parseYaml)[0].id, record.id);
  assert.match(raw, /\^existing$/);
});
test("managed task note targets its own anchor, never an earlier checklist", async () => {
  const f = fixture(); const record = await f.service.createTask({ title: "Managed", assignees: ["alice", "bob"] });
  const raw = f.files.get(record.source.path).replace("- [ ] Managed", "- [ ] A separate checklist\n\n- [ ] Managed"); f.put(record.source.path, raw); await f.service.scan();
  await f.service.updateTask(record.id, { status: "done" }, { expectedHeads: f.service.get(record.id).heads });
  assert.match(f.files.get(record.source.path), /- \[ \] A separate checklist/);
  assert.match(f.files.get(record.source.path), /- \[x\] Managed/);
  assert.deepEqual(f.service.get(record.id).assignees, ["alice", "bob"]);
});
test("missing or duplicated primary task anchors fail closed", async () => {
  const f = fixture(); const record = await f.service.createTask({ title: "Managed" });
  const raw = f.files.get(record.source.path); const missing = raw.replace(`^orbit-${record.id}`, "");
  assert.throws(() => md.scanMarkdown(record.source.path, missing, parseYaml), /missing.*anchor/);
  assert.throws(() => md.scanMarkdown(record.source.path, `${raw}\n- [ ] Another ^orbit-${record.id}`, parseYaml), /multiple primary anchors/);
});
test("legacy Bases property and native checkbox changes reconcile with unknown external authorship", async () => {
  const f = fixture(); const record = await legacyTask(f, "Managed"); const p = record.source.path;
  f.put(p, f.files.get(p).replace('"orbit_status": "todo"', '"orbit_status": "done"')); await f.service.scan();
  assert.match(f.files.get(p), /- \[x\]/);
  f.put(p, f.files.get(p).replace("- [x]", "- [ ]")); await f.service.scan();
  assert.equal(f.service.get(record.id).values.status, "todo");
  const history = await f.service.history(record.id);
  assert.ok(history.some(event => event.action === "native-bases-reconcile-completed" && event.actor === null));
});
test("incompatible concurrent legacy checkbox and status edits preserve the source", async () => {
  const f = fixture(); const record = await legacyTask(f, "Managed"); const p = record.source.path;
  const changed = f.files.get(p).replace('"orbit_status": "todo"', '"orbit_status": "in-review"').replace("- [ ]", "- [x]");
  f.put(p, changed); await f.service.scan(); assert.equal(f.files.get(p), changed); assert.match(f.service.quarantined()[0].message, /incompatibly/);
  assert.deepEqual(f.service.diagnostics, []);
});
async function markedNote(text) {
  const f = fixture({ "Notes/a.md": "\uFEFF" + text }), { read } = f.app.vault;
  f.app.vault.read = async file => (await read(file)).replace(/^\uFEFF/, "");
  await f.service.scan();
  return f;
}
test("Board edits a task after a byte order mark and still refuses a change to the line endings", async () => {
  const f = await markedNote("- [ ] Call the printer @alice\r\n"), [task] = f.service.list();
  const done = await f.service.updateTask(task.id, { status: "done" }, { expectedHeads: task.heads });
  const text = f.files.get("Notes/a.md");
  assert.match(text, /^\uFEFF- \[x\] Call the printer .*\r\n$/);
  assert.equal(done.source.documentHash, md.digest(text.slice(1)));
  const changed = text.replace(/\r\n/g, "\n");
  f.put("Notes/a.md", changed);
  await assert.rejects(f.service.updateTask(task.id, { status: "todo" }, { expectedHeads: done.heads }), /changed after display/);
  assert.equal(f.files.get("Notes/a.md"), changed);
});
test("promoting a mention preserves the byte order marks on both the source and the member task page", async () => {
  const f = await markedNote("Please review @alice\n"), [mention] = f.service.list();
  const first = await f.service.createTask({ title: "Existing" }), p = first.source.path;
  f.put(p, "\uFEFF" + f.files.get(p));
  await f.service.scan();
  const task = await f.service.promote(mention.id);
  assert.equal(task.values.sourceId, mention.id);
  assert.match(f.files.get("Notes/a.md"), /^\uFEFFPlease review @alice \^orbit-/);
  assert.match(f.files.get(p), /^\uFEFF---/);
  assert.equal(task.source.documentHash, md.digest(f.files.get(p).slice(1)));
});
test("editing a document task keeps its byte order mark and returns the hash the next read sees", async () => {
  const text = '---\n{"orbit_kind":"document-task","orbit_author":"alice"}\n---\n# Manual\n';
  const f = await markedNote(text);
  const result = await f.service.updateDocument("Notes/a.md", { status: "in-review" }, md.digest(text));
  const changed = f.files.get("Notes/a.md");
  assert.match(changed, /^\uFEFF---/);
  assert.equal(result.documentHash, md.digest(changed.slice(1)));
  assert.equal(f.service.list()[0].values.status, "in-review");
});
test("dragging the card of a document task changes only its own properties in a page with Windows line ends", async () => {
  const f = await markedNote("---\r\norbit_kind: document-task\r\norbit_author: alice\r\nreviewed_with: Bob and Carol\r\n---\r\n# Manual\r\n"), [task] = f.service.list();
  await f.service.updateTask(task.id, { status: "in-progress", rank: 5 }, { expectedHeads: task.heads });
  const [{ values }] = f.service.list(), changed = f.files.get("Notes/a.md");
  assert.deepEqual([values.status, values.rank], ["in-progress", 5]);
  assert.match(changed, /^\uFEFF---\r\n[\s\S]*\r\nreviewed_with: Bob and Carol\r\n[\s\S]*\r\n---\r\n# Manual\r\n$/);
  assert.doesNotMatch(changed, /[^\r]\n/);
});
test("linking a mention, checking off a to-do and changing properties leave every other line of a page with Windows line ends and a byte order mark as it was", async () => {
  const page = ["---", "orbit_kind: document-task", "orbit_status: todo", "reviewed_with: Bob and Carol", "---", "Ask @bob about the room", "", "- [ ] Order paper @alice", "\t```js", "\tif (a<b) order();", "\t```", "", "> Quote", "last line", ""];
  const f = await markedNote(page.join("\r\n")), recordOf = test => f.service.list().find(test), task = await f.service.createTask({ title: "Room" });
  const mention = recordOf(record => record.nativeKind === "mention"), todo = recordOf(record => record.nativeKind === "todo"), notes = [];
  await f.service.linkMention(mention.id, task.id, task.heads, true, { notes });
  await f.service.updateTask(todo.id, { status: "done" }, { expectedHeads: f.service.get(todo.id).heads });
  const { documentHash } = await f.service.updateDocument("Notes/a.md", { rank: 5 }, f.service.documents.get("Notes/a.md").source.documentHash);
  await f.service.updateDocument("Notes/a.md", { labels: ["paper"] }, documentHash);
  const written = f.files.get("Notes/a.md"), added = /^(?:updated: \d{4}-\d\d-\d\d|orbit_rank: 5|orbit_labels:|  - paper)$/;
  assert.deepEqual([notes, f.service.get(task.id).values.mentions], [[], [mention.id]]);
  assert.ok(written.startsWith("\uFEFF---\r\n") && !/[^\r]\n/.test(written), "the mark and the line ends stay");
  assert.deepEqual(written.slice(1).split("\r\n").filter(line => !added.test(line)), page.map(line => line === "Ask @bob about the room" ? line + " ^orbit-" + mention.id : line.replace("- [ ] Order paper @alice", "- [x] Order paper @alice ^orbit-" + todo.id)));
});
test("native source writes reject stale heads and stale raw file content", async () => {
  const f = fixture({ "Notes/a.md": "- [ ] Before @alice" }); await f.service.scan(); const old = f.service.list()[0];
  f.put("Notes/a.md", "- [ ] Different @alice");
  await assert.rejects(f.service.updateTask(old.id, { status: "done" }, { expectedHeads: old.heads }), /changed after display|not found/);
  assert.equal(f.files.get("Notes/a.md"), "- [ ] Different @alice");
});
test("a task change without heads is made on the note as it is now, not on the last scan, and never on a line that is gone", async () => {
  const f = fixture({ "Notes/a.md": "Start\n\n- [ ] Send the report @alice" });
  await f.service.scan();
  const [task] = f.service.list();
  f.put("Notes/a.md", "Start\nA pull adds this line.\n\n- [ ] Send the report @alice");
  await f.service.updateTask(task.id, { status: "done" });
  assert.match(f.files.get("Notes/a.md"), /^Start\nA pull adds this line\.\n\n- \[x\] Send the report/);
  f.put("Notes/a.md", "Start\nA pull adds this line.\n");
  await assert.rejects(f.service.updateTask(task.id, { status: "todo" }), /not found/);
  assert.equal(f.files.get("Notes/a.md"), "Start\nA pull adds this line.\n");
});
test("a note that changes again while its task is being completed stays as it is, and the reason is written for the member; only a program that names no heads is asked for them", async () => {
  const page = "Notes/a.md", f = fixture({ [page]: "Start\n\n- [ ] Send the report @alice" }), pulled = "Start\nA pull adds this line.\n\n- [ ] Send the report @alice";
  await f.service.scan();
  const [task] = f.service.list(), { vault } = f.app, { read } = vault;
  let reads = 0;
  vault.read = file => { if (++reads === 2) f.put(page, pulled); return read(file); };
  await assert.rejects(f.service.updateTask(task.id, { status: "done" }), { message: "Source document changed. Refresh before editing." });
  assert.equal(f.files.get(page), pulled);
  await assert.rejects(f.service.toggleTask(task.id), /provide current expectedHeads/);
  assert.equal(f.files.get(page), pulled);
});
test("the check that a task change brings along reads the page as it is now, so a due date that no scan has seen yet is never replaced", async () => {
  const f = fixture(), task = await legacyTask(f, "Send the report"), page = task.source.path, seen = [];
  const pulled = f.files.get(page).replace('"orbit_assignees"', '"orbit_due": "2026-11-25",\n  "orbit_assignees"');
  f.put(page, pulled);
  const beforeWrite = () => { seen.push(f.service.get(task.id).values.due); if (seen.at(-1)) throw new Error("A colleague has set a date."); };
  await assert.rejects(f.service.updateTask(task.id, { due: "2026-12-01" }, { beforeWrite }), /A colleague has set a date/);
  assert.deepEqual([seen[0], seen.at(-1)], ["", "2026-11-25"]);
  assert.equal(f.files.get(page), pulled);
});
test("checking a task changes only that line, including when Tasks inserts a new occurrence", async t => {
  for (const recur of [false, true]) {
    const before = "Start\r\nSome text\n\n", after = "\nNext line\r\nLast line\n", path = "Notes/mixed.md";
    const f = fixture({ [path]: before + "- [ ] Send" + after });
    t.after(() => f.service.dispose());
    await f.service.scan();
    const [task] = f.service.list();
    if (recur) {
      f.app.plugins.plugins["obsidian-tasks-plugin"] = { apiV1: { executeToggleTaskDoneCommand: line => line.replace("[ ]", "[x]") + "\r\n" + line } };
      await f.service.toggleTask(task.id, task.heads);
    } else await f.service.updateTask(task.id, { status: "done" }, { expectedHeads: task.heads });
    const following = recur ? "\n- [ ] Send ^orbit-" + f.service.list().find(item => item.id !== task.id).id : "";
    assert.equal(f.files.get(path), before + "- [x] Send ^orbit-" + task.id + following + after);
  }
});

test("a recurring task in a quote adds its next occurrence without taking away the quote's ID", async t => {
  const path = "Notes/a.md", f = fixture({ [path]: "> [!todo] Weekly ^plan\n> - [ ] Send\n" });
  t.after(() => f.service.dispose());
  await f.service.scan();
  const [task] = f.service.list();
  f.app.plugins.plugins["obsidian-tasks-plugin"] = { apiV1: { executeToggleTaskDoneCommand: line => line.replace("[ ]", "[x]") + "\n" + line } };
  await f.service.toggleTask(task.id, task.heads);
  const next = f.service.list().find(item => item.id !== task.id);
  assert.equal(f.files.get(path), `> [!todo] Weekly ^plan\n> - [x] Send <!-- orbit-id:${task.id} -->\n> - [ ] Send <!-- orbit-id:${next.id} -->\n`);
  assert.deepEqual([next.source.stable, next.source.linkId], [true, "plan"]);
});

test("Tasks recurrence keeps the completed identity in either order and preserves existing block links", async () => {
  for (const doneFirst of [false, true]) for (const suffix of ["", " <!-- orbit-status:in-review --> ^existing"]) {
    const f = fixture({ "Notes/a.md": `- [ ] Repeat @alice 🔁 every day${suffix}` }); await f.service.scan(); const old = f.service.list()[0];
    f.app.plugins.plugins["obsidian-tasks-plugin"] = { apiV1: { executeToggleTaskDoneCommand(line, p) {
      assert.equal(p, "Notes/a.md"); const lines = [line, line.replace("[ ]", "[x]")]; return (doneFirst ? lines.reverse() : lines).join("\n");
    } } };
    await f.service.toggleTask(old.id, old.heads);
    const items = f.service.list(); assert.equal(items.length, 2); assert.equal(new Set(items.map(item => item.id)).size, 2);
    assert.equal(f.service.get(old.id).values.status, "done");
    assert.equal(items.find(item => item.id !== old.id).values.status, "todo");
    if (suffix) { assert.equal(f.service.get(old.id).source.blockId, "existing"); assert.equal(f.files.get("Notes/a.md").match(/\^existing/g).length, 1); }
  }
});
test("without a Tasks recurrence API, a recurring task is not approximated", async () => {
  const raw = "- [ ] Repeat 🔁 every day"; const f = fixture({ "Notes/a.md": raw }); await f.service.scan(); const item = f.service.list()[0];
  await assert.rejects(f.service.toggleTask(item.id, item.heads), /Tasks 7.2/); assert.equal(f.files.get("Notes/a.md"), raw);
});
test("roster copies only GitHub identifiers, not roles, and does not impersonate joins", async () => {
  const raw = "| Account | Role |\n| `Alice` | Confidential role text |\n| `bob` | Another role |";
  const f = fixture({ "Roster.md": raw }); f.service.scope.rosterSource = "Roster.md"; await f.service.scan();
  assert.deepEqual(f.service.roster.map(m => m.id), ["alice", "bob"]); assert.equal(f.plugin.journal.list("member").length, 0);
  assert.equal(f.files.get("Agent/collaboration/members.json").includes("Confidential"), false); assert.equal(f.files.get("Roster.md"), raw);
});
test("legacy journal mirroring is lossless and de-duplicates identical events", async () => {
  const f = fixture(); await f.plugin.journal.mutate("member", "alice", { label: "Alice" });
  const p = [...f.files.keys()].find(p => p.startsWith(`${ROOT_OF()}/`) && p.endsWith(".json"));
  const legacy = p.replace(ROOT_OF(), LEGACY_ROOT); f.put(legacy, f.files.get(p)); await f.app.vault.adapter.mkdir(LEGACY_ROOT);
  await f.service.mirrorLegacy(); assert.equal(f.files.get(legacy), f.files.get(p)); assert.equal(f.plugin.journal.get("member", "alice").history.length, 1);
  f.put(legacy, f.files.get(p).replace('"Alice"', '"Different"'));
  await f.plugin.journal.refresh();
  assert.equal(f.plugin.journal.get("member", "alice"), null);
  assert.equal(f.plugin.journal.heldRecord("member", "alice").hold, "duplicate");
  assert.deepEqual(f.plugin.journal.errors(), []);
});
test("automatic attribution requires captured local creation intent, not an untracked file alone", async () => {
  let gitReads = 0;
  const { IdentityExtension } = loadLocal(path.join(__dirname, "../identity-extension.js"), host, { overrides: {
    "node:child_process": { execFile(_exe, args, _options, done) { gitReads++; assert.ok(args.includes("ls-files")); done(null, "Notes/imported.md\0"); } }
  } });
  const f = fixture({ "Notes/imported.md": "Imported prose", "Notes/new.md": "New prose" }); f.app.vault.adapter.getBasePath = () => "/synthetic/vault";
  const extension = new IdentityExtension(f.plugin); extension.ready = true;
  await extension.attribution.attribute(f.objects.get("Notes/imported.md")); assert.equal(gitReads, 0); assert.equal(f.files.get("Notes/imported.md"), "Imported prose");
  extension.attribution.localCreates.set("Notes/new.md", { actor: "alice", file: f.objects.get("Notes/new.md") }); await extension.attribution.attribute(f.objects.get("Notes/new.md"));
  const properties = require("../properties").parse(f.files.get("Notes/new.md")).frontmatter;
  assert.deepEqual(properties.Author, ["alice"]); assert.equal(properties.Owner, "alice"); assert.equal(properties.orbit_owner, undefined);
  assert.equal(properties.orbit_author, undefined); assert.equal(properties.tags, undefined); assert.equal(gitReads, 1);
});
test("draft decisions cannot accept ballots and only the owner opens voting", async () => {
  const f = fixture(); const id = newId();
  await f.plugin.journal.mutate("decision", id, { title: "Proposal", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], mode: "single", allowOther: true, eligible: ["bob"], quorum: 1, closesAt: "", status: "draft", outcome: "", rationale: "", taskId: "" });
  f.as("bob"); await assert.rejects(f.plugin.journal.mutate("ballot", `${id}--bob`, { decisionId: id, choices: ["a"], otherText: "", withdrawn: false }), /missing or closed/);
  await assert.rejects(f.plugin.journal.mutate("decision", id, { status: "open" }), /own record/);
  f.as("alice"); await f.plugin.journal.mutate("decision", id, { status: "open" });
  f.as("bob"); await f.plugin.journal.mutate("ballot", `${id}--bob`, { decisionId: id, choices: ["a"], otherText: "", withdrawn: false });
  assert.equal(tallyDecision(f.plugin.journal.get("decision", id), f.plugin.journal.list("ballot")).voters, 1);
});

test("unsaved editor contents block source writes even when disk is unchanged", async () => {
  const raw = "- [ ] Original"; const f = fixture({ "Notes/a.md": raw }); await f.service.scan();
  const record = f.service.list()[0];
  f.app.workspace.getLeavesOfType = () => [{ view: { file: f.objects.get("Notes/a.md"), editor: { getValue: () => "- [ ] Unsaved user text" } } }];
  await assert.rejects(f.service.updateTask(record.id, { title: "Replacement" }, { expectedHeads: record.heads }), /unsaved or newer/);
  assert.equal(f.files.get("Notes/a.md"), raw);
});

test("standalone indented code and HTML comments do not create assignments", () => {
  const raw = "    - [ ] Example @alice\n\nText <!-- @alice -->\n\n- Parent\n    - [ ] Real @bob";
  const items = md.scanMarkdown("Notes/a.md", raw, parseYaml);
  assert.equal(items.length, 1); assert.deepEqual(items[0].assignees, ["bob"]);
});

test("API status completion also honors Tasks instead of bypassing recurrence", async () => {
  const f = fixture({ "Notes/a.md": "- [ ] Repeat 🔁 every day" }); await f.service.scan(); const task = f.service.list()[0];
  await assert.rejects(f.service.updateTask(task.id, { status: "done" }, { expectedHeads: task.heads }), /Tasks 7.2/);
  assert.match(f.files.get("Notes/a.md"), /^- \[ \]/);
});

test("native task relations reject self-cycles and unknown targets", async () => {
  const f = fixture(); const task = await f.service.createTask({ title: "Task" });
  await assert.rejects(f.service.updateTask(task.id, { blockedBy: [task.id] }, { expectedHeads: task.heads }), /itself/);
  await assert.rejects(f.service.createTask({ title: "Task", decisionId: newId() }), /decision is missing/);
});

test("invalid managed task identity or status is diagnosed, not silently reinterpreted", async () => {
  const f = fixture(); const task = await legacyTask(f, "Task"); const raw = f.files.get(task.source.path);
  assert.throws(() => md.scanMarkdown(task.source.path, raw.replace(task.id, "bad-id"), parseYaml), /invalid orbit_id/);
  assert.throws(() => md.scanMarkdown(task.source.path, raw.replace('"orbit_status": "todo"', '"orbit_status": "unsupported"'), parseYaml), /unsupported orbit_status/);
});

test("physical aliases cannot escape the vault or bypass protected path segments", t => {
  const fs = require("node:fs"), os = require("node:os");
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-path-fixture-")); t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const root = path.join(temp, "vault"); fs.mkdirSync(root); fs.mkdirSync(path.join(root, "Notes")); fs.mkdirSync(path.join(root, "Archive"));
  fs.writeFileSync(path.join(temp, "outside.md"), "Synthetic outside fixture");
  fs.symlinkSync(path.join(temp, "outside.md"), path.join(root, "Notes", "alias.md"));
  fs.symlinkSync(path.join(root, "Archive"), path.join(root, "Notes", "hidden-target"));
  assert.throws(() => md.assertPhysicalPath(root, "Notes/alias.md"), /outside.*protected/);
  assert.throws(() => md.assertPhysicalPath(root, "Notes/hidden-target/new.md"), /outside.*protected/);
  assert.doesNotThrow(() => md.assertPhysicalPath(root, "Notes/new.md"));
});

test("pinning or renaming one identical task never steals its transient sibling's ID", () => {
  const raw = "- [ ] Same\n- [ ] Same"; const [first, second] = md.scanMarkdown("Notes/a.md", raw, parseYaml);
  const renamed = md.patchBlock(raw, first, { title: "Renamed" });
  assert.deepEqual(md.scanMarkdown("Notes/a.md", renamed, parseYaml).map(r => r.id), [first.id, second.id]);
  const reordered = `- [ ] Same\n- [ ] Renamed ^orbit-${first.id}`;
  assert.deepEqual(md.scanMarkdown("Notes/a.md", reordered, parseYaml).map(r => r.id), [second.id, first.id]);
});

test("a file moved during intent logging is never edited through its old reference", async () => {
  const raw = "- [ ] Preserve"; const f = fixture({ "Notes/a.md": raw }); await f.service.scan(); const record = f.service.list()[0];
  const audit = f.service.audit.bind(f.service);
  f.service.audit = async data => {
    const result = await audit(data);
    if (data.action === "source-edit-intent") {
      const file = f.objects.get("Notes/a.md"); f.files.delete(file.path); f.objects.delete(file.path);
      file.path = "Notes/Restricted/moved.md"; f.files.set(file.path, raw); f.objects.set(file.path, file);
    }
    return result;
  };
  await assert.rejects(f.service.updateTask(record.id, { title: "Overwrite" }, { expectedHeads: record.heads }), /Source moved/);
  assert.equal(f.files.get("Notes/Restricted/moved.md"), raw);
});

test("shared scope failure persists across scans and writes until the file is repaired", async () => {
  const f = fixture({ "Notes/a.md": "- [ ] Work" }); await f.service.scan(); const record = f.service.list()[0];
  const scope = JSON.stringify(f.service.scope); f.put("Agent/collaboration/settings.json", "<<<<<<< conflict");
  await assert.rejects(f.service.loadScope(), /scope is invalid/); const reads = f.reads.length;
  await assert.rejects(f.service.scan(), /scope is invalid/);
  await assert.rejects(f.service.updateTask(record.id, { title: "No" }, { expectedHeads: record.heads }), /scope is invalid/);
  assert.equal(f.reads.length, reads);
  f.put("Agent/collaboration/settings.json", scope); await f.service.loadScope(); await f.service.scan();
  assert.deepEqual(f.service.diagnostics, []);
});

test("creation intent belongs to a file object and creator, not a reusable path", async () => {
  const { IdentityExtension } = loadLocal(path.join(__dirname, "../identity-extension.js"), host, { overrides: {
    "node:child_process": { execFile() { throw new Error("No Git lookup is allowed for another file lifetime"); } }
  } });
  const f = fixture({ "Notes/new.md": "Local draft" }); const extension = new IdentityExtension(f.plugin); extension.ready = true;
  const original = f.objects.get("Notes/new.md"); extension.attribution.localCreates.set(original.path, { file: original, actor: "alice" });
  const imported = new TFile(original.path, "Imported"); f.objects.set(imported.path, imported); f.files.set(imported.path, "Imported");
  await extension.attribution.attribute(imported); assert.equal(f.files.get(imported.path), "Imported"); assert.equal(extension.attribution.localCreates.size, 0);
  extension.attribution.localCreates.set(imported.path, { file: imported, actor: "bob" }); await extension.attribution.attribute(imported);
  assert.equal(f.files.get(imported.path), "Imported"); assert.equal(extension.attribution.localCreates.size, 0);
});

test("native mutation preconditions are rechecked after asynchronous intent logging", async () => {
  const f = fixture(); const record = await f.service.createTask({ title: "Preserve" }); let valid = true;
  const audit = f.service.audit.bind(f.service); f.service.audit = async data => { const result = await audit(data); valid = false; return result; };
  await assert.rejects(f.service.updateTask(record.id, { status: "done" }, { expectedHeads: record.heads, beforeWrite() { if (!valid) throw new Error("Superseded decision"); } }), /Superseded/);
  assert.equal(f.service.get(record.id).values.status, "todo"); assert.match(f.files.get(record.source.path), /- \[ \]/);
});

test("managed note completion does not bypass recurrence or clone its task identity", async () => {
  const f = fixture(); const record = await f.service.createTask({ title: "Repeat 🔁 every day" });
  await assert.rejects(f.service.toggleTask(record.id, record.heads), /Recurring task notes/);
  assert.equal(f.service.get(record.id).values.status, "todo"); assert.match(f.files.get(record.source.path), /- \[ \]/);
});

test("document and blockquote topics can be pinned without becoming todos", async () => {
  for (const raw of ['---\n{"orbit_assignees":["alice"]}\n---\n# Topic\nBody', '> Review @alice\n> More $x$']) {
    const f = fixture({ "Notes/topic.md": raw }); await f.service.scan();
    const item = f.service.list()[0], pinned = await f.service.pinTask(item.id);
    assert.equal(pinned.id, item.id); assert.equal(pinned.nativeKind, "mention"); assert.equal(pinned.source.stable, true);
    assert.ok(!f.files.get("Notes/topic.md").includes("- [ ]"));
    const once = f.files.get("Notes/topic.md"); await f.service.pinTask(item.id); assert.equal(f.files.get("Notes/topic.md"), once);
  }
});

test("Canvas exports are new files, never task rewrites or replacements of edited layouts", async () => {
  const source = "- [ ] Native work @alice"; const f = fixture({ "Notes/a.md": source }); await f.service.scan();
  const id = f.service.list()[0].id; const first = await f.service.exportCanvas([id]);
  assert.equal(first.snapshot, true); assert.equal(first.count, 1);
  assert.equal(JSON.parse(f.files.get(first.path)).nodes.find(node => node.type === "file").file, "Notes/a.md");
  f.put(first.path, "Manual Canvas layout"); const second = await f.service.exportCanvas([id]);
  assert.notEqual(second.path, first.path); assert.equal(f.files.get(first.path), "Manual Canvas layout");
  assert.equal(f.files.get("Notes/a.md"), source); assert.equal(f.writes.includes("Notes/a.md"), false);
});

test("a reused physical path check is forgotten when the vault changes", t => {
  const fs = require("node:fs"), os = require("node:os");
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-path-fixture-")); t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const root = path.join(temp, "vault"); fs.mkdirSync(path.join(root, "Notes"), { recursive: true });
  fs.writeFileSync(path.join(temp, "outside.md"), "Synthetic outside fixture");
  assert.doesNotThrow(() => md.assertPhysicalPath(root, "Notes/late.md"));
  fs.symlinkSync(path.join(temp, "outside.md"), path.join(root, "Notes", "late.md"));
  md.forgetPhysicalPaths();
  assert.throws(() => md.assertPhysicalPath(root, "Notes/late.md"), /outside.*protected/);
  assert.throws(() => md.assertPhysicalPath(root, "Notes/late.md"), /outside.*protected/, "a reused failure still throws");
});
