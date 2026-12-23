import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const { loadLocal } = require("./load.cjs");
const md = require("../markdown");
const { Journal } = require("../../orbit-core/collab/journal.js");
const { newId } = require("../../orbit-core/runtime/ids.js");
const layout = require("../store-layout");
const personal = require("../personal-tasks");
const boardLayout = require("../board-layout");
const taskGraph = require("../task-graph");
const storePages = require("../store-pages");
const { moveStore } = require("../store-move");
const { openTaskStore } = require("../../orbit-core/collab/document-store.js");

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const memberPath = (login) => `团队/成员与分工/${login === "bob" ? "Bob B" : login === "carol" ? "Carol C" : "Alice A"} (@${login})/任务与待办.md`;
const rolledPath = (login, quarter = "2026 Q1") => `团队/成员与分工/${login === "bob" ? "Bob B" : login === "carol" ? "Carol C" : "Alice A"} (@${login})/已完成任务 ${quarter}.md`;

const rawParseYaml = (text) => {
  try { return JSON.parse(text); }
  catch {
    if (/^\s*:|\[[^\]\n]*$/m.test(text)) throw new Error("Malformed YAML frontmatter");
    return require("../properties").parse(`---\n${text}\n---\n`).frontmatter;
  }
};

class TFile {
  constructor(filePath, body, mtime = Date.now()) {
    this.path = filePath;
    this.extension = filePath.split(".").at(-1);
    this.stat = { size: Buffer.byteLength(body, "utf8"), mtime };
  }
}

function createServiceFixture(entries = {}, options = {}) {
  let actor = options.actor ?? "alice";
  let parseYamlCalls = 0;
  let mtimeTick = 1000;
  let teamSettings = options.team ?? { schema: 1, tieBreaker: "", decisionFormat: 2, decisionFormatBy: "alice", decisionFormatAt: "2026-10-01T00:00:00.000Z" };

  const files = new Map();
  const objects = new Map();
  const folders = new Set();
  const reads = [];
  const writes = [];

  const put = (filePath, raw, bumpMtime = true) => {
    const prev = files.get(filePath);
    files.set(filePath, raw);
    const nextMtime = bumpMtime || !objects.has(filePath) ? ++mtimeTick : objects.get(filePath).stat.mtime;
    if (!objects.has(filePath)) objects.set(filePath, new TFile(filePath, raw, nextMtime));
    else {
      const obj = objects.get(filePath);
      obj.stat.size = Buffer.byteLength(raw, "utf8");
      if (bumpMtime || prev !== raw) obj.stat.mtime = ++mtimeTick;
    }
  };
  const drop = (filePath) => {
    files.delete(filePath);
    objects.delete(filePath);
  };

  for (const [p, body] of Object.entries(entries)) put(p, body, true);

  const adapter = {
    exists: async (p) => files.has(p) || folders.has(p) || [...files.keys()].some((k) => k.startsWith(`${p}/`)),
    read: async (p) => {
      reads.push(p);
      if (!files.has(p)) throw new Error(`Missing file: ${p}`);
      return files.get(p);
    },
    write: async (p, raw) => {
      put(p, raw, true);
      writes.push(p);
    },
    append: async (p, text) => { put(p, (files.get(p) || "") + text, true); writes.push(p); },
    remove: async (p) => {
      drop(p);
    },
    rename: async (from, to) => {
      const raw = files.get(from);
      if (raw === undefined) throw new Error(`Missing rename source: ${from}`);
      drop(from);
      put(to, raw, true);
    },
    stat: async (p) => {
      const obj = objects.get(p);
      return obj ? { size: obj.stat.size, mtime: obj.stat.mtime } : null;
    },
    mkdir: async (p) => {
      const parts = p.split("/").filter(Boolean);
      let acc = "";
      for (const part of parts) {
        acc = acc ? `${acc}/${part}` : part;
        folders.add(acc);
      }
    },
    rmdir: async (p) => { folders.delete(p); },
    list: async (p) => {
      const norm = p.replace(/\/+$/, "");
      const prefix = norm ? `${norm}/` : "";
      const outFiles = [];
      const outFolders = new Set();
      for (const key of files.keys()) {
        if (!key.startsWith(prefix)) continue;
        const rest = key.slice(prefix.length);
        if (!rest.includes("/")) outFiles.push(key);
        else outFolders.add(`${prefix}${rest.split("/")[0]}`);
      }
      for (const dir of folders) {
        if (!dir.startsWith(prefix)) continue;
        const rest = dir.slice(prefix.length);
        if (rest && !rest.includes("/")) outFolders.add(`${prefix}${rest}`);
      }
      return { files: outFiles, folders: [...outFolders] };
    },
  };

  const host = {
    TFile,
    parseYaml: (text) => { parseYamlCalls++; return rawParseYaml(text); },
    stringifyYaml: (value) => JSON.stringify(value, null, 2),
  };
  const { WorkspaceService } = loadLocal(path.join(__dirname, "../workspace.js"), host);

  const vault = {
    adapter,
    getMarkdownFiles: () => {
      const list = [...objects.values()].filter((file) => file.extension === "md");
      return options.reverseFiles ? list.reverse() : list;
    },
    getAbstractFileByPath: (p) => objects.get(p) || null,
    read: (file) => adapter.read(file.path),
    createFolder: (p) => adapter.mkdir(p),
    create: async (p, raw) => {
      if (files.has(p)) throw new Error("Exists");
      put(p, raw, true);
      writes.push(p);
      return objects.get(p);
    },
    process: async (file, edit) => {
      const raw = edit(files.get(file.path));
      put(file.path, raw, true);
      writes.push(file.path);
    },
    on: () => ({}),
  };

  const app = {
    vault,
    workspace: { trigger() {}, getLeavesOfType: () => [] },
    plugins: {
      plugins: {
        "orbit-identity": { api: { deviceId: () => DEVICE_ID } },
      },
    },
  };

  const plugin = {
    app,
    getActor: () => actor,
    validateNotePath(p) {
      if (!md.safePath(p) || p.startsWith("Notes/Restricted/")) throw new Error("Excluded");
      return p;
    },
    registerEvent() {},
    getMembers: () => [
      { id: "alice", label: "Alice A" },
      { id: "bob", label: "Bob B" },
      { id: "carol", label: "Carol C" },
    ],
    extension: {
      async ensureMemberFolders(login) {
        const tasksPath = memberPath(login);
        const memberFolder = tasksPath.slice(0, tasksPath.lastIndexOf("/"));
        await adapter.mkdir(memberFolder);
        return { memberFolder, tasksPath, weeklyFolder: `团队/进展汇报/周报/${login}`, boardPath: `${memberFolder}/看板.md` };
      },
    },
  };

  openTaskStore(app, { actor: () => actor });
  const service = new WorkspaceService(plugin);
  plugin.journal = new Journal({
    adapter,
    actor: () => actor,
    externalTask: (id) => Boolean(service.get(id)),
    team: () => teamSettings,
    checkIgnore: async () => false,
  });
  service.scope = md.validateScope({ version: 1, watchedFolders: ["Notes"], excludedFolders: [] });

  return {
    service,
    plugin,
    app,
    adapter,
    files,
    objects,
    folders,
    reads,
    writes,
    put,
    drop,
    parseYamlCalls: () => parseYamlCalls,
    resetParseYamlCalls: () => { parseYamlCalls = 0; },
    as: (login) => { actor = login; },
    setTeam: (next) => { teamSettings = next; },
  };
}

const frontmatterNote = (fm, body) => `---\n${JSON.stringify(fm, null, 2)}\n---\n${body}`;

test("PERF-02: batched cold scan parses YAML at most once per file, skips cold-start double scan, and orders live task notes first", async () => {
  const entries = {};
  for (let i = 0; i < 30; i++) {
    const n = String(i).padStart(2, "0");
    entries[`Notes/n${n}.md`] = frontmatterNote({ orbit_author: "alice" }, `- [ ] Note task ${n} @alice`);
  }
  const f = createServiceFixture(entries);
  await f.service.scan();
  assert.equal(f.service.list().length, 30);
  assert.equal(f.parseYamlCalls(), 30);
  assert.equal(f.service.taskFiles.repairTimer, null);

  f.resetParseYamlCalls();
  const readCountBefore = f.reads.length;
  await f.service.scan();
  assert.equal(f.parseYamlCalls(), 0);
  assert.equal(f.reads.length, readCountBefore);

  const parentId = newId();
  const childId = newId();
  const liveRaw = frontmatterNote(
    { orbit_kind: "personal-tasks", orbit_owner: "alice" },
    personal.appendTask("", {
      version: 1, id: parentId, owner: "alice", title: "Parent Task", status: "todo",
      assignees: ["alice"], editors: [], permission: "team", priority: "none",
    })
  );
  const rolledRaw = frontmatterNote(
    { orbit_kind: "personal-tasks", orbit_owner: "alice" },
    personal.appendTask("", {
      version: 1, id: childId, owner: "alice", title: "Rolled Child", status: "done",
      parentId, assignees: ["alice"], editors: [], permission: "team", priority: "none",
    })
  );
  const rev = createServiceFixture({
    [rolledPath("alice")]: rolledRaw,
    [memberPath("alice")]: liveRaw,
  }, { reverseFiles: true });
  await rev.service.scan();
  assert.equal(rev.service.quarantined().length, 0);
  assert.equal(rev.service.get(childId)?.values.parentId, parentId);
});

test("PERF-14: baseline writes are immediate when missing, debounced on edits, and flushed explicitly or on dispose", async () => {
  const f = createServiceFixture({ "Notes/a.md": "- [ ] Initial task @alice" });
  const baselinePath = f.service.observation.localIndexPath("alice");
  await f.service.scan();
  await f.service.quiet();
  assert.equal(f.files.has(baselinePath), true);
  const initialBaseline = f.files.get(baselinePath);
  const firstObservedAt = JSON.parse(initialBaseline).observedAt;

  f.writes.length = 0;
  f.put("Notes/b.md", "- [ ] Second task @alice", true);
  await f.service.scan();
  await f.service.observation.flushHistory();
  assert.equal(f.writes.filter((p) => p === baselinePath).length, 0);
  assert.equal(f.service.observation.persisted.items.length, 2);

  await f.service.observation.flushBaseline();
  assert.equal(f.writes.filter((p) => p === baselinePath).length, 1);
  const flushedSnapshot = JSON.parse(f.files.get(baselinePath));
  assert.equal(flushedSnapshot.items.length, 2);
  assert.ok(flushedSnapshot.observedAt > firstObservedAt);

  f.writes.length = 0;
  f.put("Notes/c.md", "- [ ] Third task @alice", true);
  await f.service.scan();
  await f.service.observation.flushHistory();
  assert.equal(f.writes.filter((p) => p === baselinePath).length, 0);
  f.service.dispose();
  await new Promise((resolve) => setTimeout(resolve, 25));
  const afterDispose = JSON.parse(f.files.get(baselinePath));
  assert.equal(afterDispose.items.length, 3);
});

test("V3-17: parsePersonalTasks masks code fences, syncComments normalizes CRLF hashes, and rollover returns full subtrees & heals duplicates", async () => {
  const id = newId();
  const commentId = newId();
  const baseBody = personal.appendTask("", {
    version: 1, id, owner: "alice", title: "Fence Safe", status: "todo",
    assignees: ["alice"], editors: [], permission: "team", priority: "none",
  }, [
    "```md",
    `- [ ] Fake task ^orbit-${id}`,
    `<!-- orbit-task:${JSON.stringify({ version: 1, id, owner: "alice", title: "Fake", status: "todo", assignees: [], editors: [], permission: "team", priority: "none" })} -->`,
    "## Fake <!-- orbit-status-section:todo -->",
    `<!-- orbit-comments:begin ${id} ${"f".repeat(64)} -->`,
    `<!-- orbit-task:end ${id} -->`,
    "```",
    "",
    "> ~~~txt",
    `> Nested blockquote fence ^orbit-${id}`,
    "> ~~~",
  ].join("\n"));

  const parsed = personal.parsePersonalTasks(baseBody);
  assert.equal(parsed.tasks.length, 1);
  assert.equal(parsed.tasks[0].data.id, id);

  const comments = [{
    id: commentId,
    values: { taskId: id, text: "Line one\nLine two", parentId: "", owner: "bob", deleted: false },
    conflicts: {},
    history: [{ id: newId(), at: "2026-11-10T08:00:00.000Z", parents: [] }],
  }];
  const withCommentsLf = personal.syncComments(baseBody, id, comments);
  const withCommentsCrlf = withCommentsLf.replace(/\r?\n/g, "\r\n");
  assert.equal(personal.syncComments(withCommentsCrlf, id, comments), withCommentsCrlf);
  assert.equal(personal.syncComments(withCommentsLf, id, comments), withCommentsLf);
  assert.throws(() => personal.syncComments(withCommentsCrlf.replace("Line one", "Tampered"), id, comments), /edited manually/);

  const parentId = newId();
  const childId = newId();
  const grandchildId = newId();
  const dupId = newId();

  const liveEmpty = frontmatterNote({ orbit_kind: "personal-tasks", orbit_owner: "alice" }, personal.appendTask("", {
    version: 1, id: dupId, owner: "alice", title: "Keep In Live", status: "todo",
    assignees: ["alice"], editors: [], permission: "team", priority: "none",
  }));

  let q1Body = "";
  q1Body = personal.appendTask(q1Body, { version: 1, id: dupId, owner: "alice", title: "Keep In Live", status: "todo", assignees: ["alice"], editors: [], permission: "team", priority: "none" });
  q1Body = personal.appendTask(q1Body, { version: 1, id: parentId, owner: "alice", title: "Parent Done", status: "done", assignees: ["alice"], editors: [], permission: "team", priority: "none" });
  q1Body = personal.appendTask(q1Body, { version: 1, id: childId, owner: "alice", title: "Child Done", status: "done", parentId, assignees: ["alice"], editors: [], permission: "team", priority: "none" });
  q1Body = personal.appendTask(q1Body, { version: 1, id: grandchildId, owner: "alice", title: "Grandchild Reopened", status: "todo", parentId: childId, assignees: ["alice"], editors: [], permission: "team", priority: "none" });

  let cleanQ1 = "";
  cleanQ1 = personal.appendTask(cleanQ1, { version: 1, id: parentId, owner: "alice", title: "Parent Done", status: "done", assignees: ["alice"], editors: [], permission: "team", priority: "none" });
  cleanQ1 = personal.appendTask(cleanQ1, { version: 1, id: childId, owner: "alice", title: "Child Done", status: "done", parentId, assignees: ["alice"], editors: [], permission: "team", priority: "none" });
  cleanQ1 = personal.appendTask(cleanQ1, { version: 1, id: grandchildId, owner: "alice", title: "Grandchild Reopened", status: "todo", parentId: childId, assignees: ["alice"], editors: [], permission: "team", priority: "none" });

  const treeFx = createServiceFixture({
    [memberPath("alice")]: liveEmpty,
    [rolledPath("alice")]: frontmatterNote({ orbit_kind: "personal-tasks", orbit_owner: "alice" }, cleanQ1),
  });
  await treeFx.service.scan();
  const plan = treeFx.service.taskFiles.returnPlan("alice", memberPath("alice"));
  assert.deepEqual(plan.get(rolledPath("alice")), [parentId, childId, grandchildId]);

  const dupFx = createServiceFixture({
    [rolledPath("alice")]: frontmatterNote({ orbit_kind: "personal-tasks", orbit_owner: "alice" }, q1Body),
    [memberPath("alice")]: liveEmpty,
  }, { reverseFiles: true });
  await dupFx.service.scan();
  const q = dupFx.service.quarantined();
  assert.equal(q.length, 1);
  assert.equal(q[0].path, rolledPath("alice"));
  assert.equal("stage" in q[0], false);
  assert.ok(dupFx.service.get(dupId));

  const tidy = await dupFx.service.taskFiles.tidyTaskFiles({ now: Date.parse("2026-11-14T12:00:00.000Z") });
  assert.equal(dupFx.service.quarantined().length, 0);
  assert.equal(tidy.returned, 3);
  assert.ok(dupFx.service.get(parentId)?.source.path === memberPath("alice"));
  assert.ok(dupFx.service.get(grandchildId)?.source.path === memberPath("alice"));
});

test("a finished task that was opened again moves back only while a settled Orbit Sync is held, and waits in its page when sync is paused, behind or cannot stop", async () => {
  const task = (title, id = newId()) => personal.appendTask("", { version: 1, id, owner: "alice", title, status: "todo", assignees: ["alice"], editors: [], permission: "team", priority: "none" });
  const page = body => frontmatterNote({ orbit_kind: "personal-tasks", orbit_owner: "alice" }, body), pages = { [memberPath("alice")]: page(task("Stays")), [rolledPath("alice")]: page(task("Opened again")) };
  for (const { status = {}, refuses = false, skipped = "", log = [] } of [
    { log: ["sync", "hold moving finished tasks", "write", "write", "release"] },
    { status: { state: "off" }, log: ["hold moving finished tasks", "write", "write", "release"] },
    { status: { paused: { until: 0 } }, skipped: "sync-paused" }, { status: { behind: 1 }, skipped: "sync-not-settled", log: ["sync"] }, { refuses: true, skipped: "sync-busy", log: ["sync"] },
  ]) {
    const f = createServiceFixture(pages), calls = [], { process } = f.app.vault, warned = [];
    f.app.vault.process = (...change) => { calls.push("write"); return process(...change); };
    f.service.warn = event => warned.push(event);
    f.app.plugins.plugins["orbit-sync"] = { api: {
      status: () => ({ state: "synced", behind: 0, paused: null, ...status }),
      syncNow: async () => { calls.push("sync"); },
      hold: async reason => {
        if (refuses) throw new Error("Orbit Sync could not stop first");
        calls.push(`hold ${reason}`);
        return { release: async () => { calls.push("release"); }, leave: () => { calls.push("leave"); } };
      },
    } };
    await f.service.scan();
    const tidy = await f.service.taskFiles.tidyTaskFiles();
    assert.deepEqual([tidy.skipped, tidy.returned, calls, warned], [skipped, skipped ? 0 : 1, log, []]);
    assert.equal(f.files.get(memberPath("alice")).includes("Opened again"), !skipped);
  }
});

test("V3-30: blockquote and callout Tasks API toggling strips/restores quote prefixes and rejects failures without leaking intent", async () => {
  const notePath = "Notes/quotes.md";
  const initial = [
    "> [!todo] Quoted Callout",
    "> - [ ] Inside callout @alice",
    "> > - [ ] Nested blockquote @alice",
  ].join("\n");
  const f = createServiceFixture({ [notePath]: initial });
  let failToggle = false;
  f.app.plugins.plugins["obsidian-tasks-plugin"] = {
    apiV1: {
      executeToggleTaskDoneCommand(line) {
        if (failToggle) return line;
        assert.equal(line.trimStart().startsWith(">"), false);
        return line.replace("- [ ]", "- [x]").replace(/( \^orbit-[\w-]+)?$/, " ✅ 2026-11-14$1");
      },
    },
  };

  await f.service.scan();
  const tasks = f.service.list().filter((r) => r.nativeKind === "todo");
  assert.equal(tasks.length, 2);

  failToggle = true;
  await assert.rejects(f.service.toggleTask(tasks[0].id, tasks[0].heads), /Tasks/);
  const historyFilesBefore = [...f.files.keys()].filter((p) => p.includes("/history/"));
  assert.equal(historyFilesBefore.length, 0);

  failToggle = false;
  const updated1 = await f.service.toggleTask(tasks[0].id, tasks[0].heads);
  assert.equal(updated1.values.status, "done");
  assert.ok(f.files.get(notePath).includes("> - [x] Inside callout @alice ✅ 2026-11-14"));

  const refreshedSecond = f.service.get(tasks[1].id);
  const updated2 = await f.service.toggleTask(refreshedSecond.id, refreshedSecond.heads);
  assert.equal(updated2.values.status, "done");
  assert.ok(f.files.get(notePath).includes("> > - [x] Nested blockquote @alice ✅ 2026-11-14"));
});

test("S4-02: personal task block-level optimistic lock ignores sibling edits and comment projections while catching same-task edits", async () => {
  const f = createServiceFixture();
  const a = await f.service.createTask({ title: "Task A", assignees: ["alice", "bob"] });
  const b = await f.service.createTask({ title: "Task B", assignees: ["alice", "bob"] });
  const headsA = [...a.heads];

  const filePath = memberPath("alice");
  let raw = f.files.get(filePath);
  raw = personal.updatePersonalTask(raw, b.id, { title: "Task B Edited on Disk" });
  raw = personal.syncComments(raw, a.id, [{
    id: newId(),
    values: { taskId: a.id, text: "Projected remark", parentId: "", owner: "bob", deleted: false },
    conflicts: {},
    history: [{ id: newId(), at: "2026-11-14T08:00:00.000Z", parents: [] }],
  }]);
  f.put(filePath, raw, true);

  const updatedA = await f.service.updateTask(a.id, { priority: "high" }, { expectedHeads: headsA });
  assert.equal(updatedA.values.priority, "high");
  assert.equal(f.service.get(b.id).values.title, "Task B Edited on Disk");

  const latestHeadsA = [...updatedA.heads];
  f.put(filePath, personal.updatePersonalTask(f.files.get(filePath), a.id, { title: "Task A Mutated Externally" }), true);
  await f.service.scan();
  await assert.rejects(f.service.updateTask(a.id, { priority: "urgent" }, { expectedHeads: latestHeadsA }), /Task changed after display/);
});

test("a relation is stored on the task that was edited, goes from both tasks where an earlier build stored it twice, and drops archived and deleted tasks", async () => {
  const f = createServiceFixture();
  const a = await f.service.createTask({ title: "Alice Task", assignees: ["alice"] });
  f.as("bob");
  const b = await f.service.createTask({ title: "Bob Team Task", assignees: ["bob"], permission: "team" });
  const bOwnerOnly = await f.service.createTask({ title: "Bob Private Task", assignees: ["bob"], permission: "owner" });
  f.as("alice");

  await f.service.updateTask(a.id, { related: [b.id] }, { expectedHeads: a.heads });
  assert.deepEqual(f.service.get(a.id).values.related, [b.id]);
  assert.deepEqual([f.service.get(b.id).values.related || [], f.service.get(b.id).relatedIds], [[], [a.id]]);

  await f.service.updateTask(b.id, { related: [a.id] }, { expectedHeads: f.service.get(b.id).heads });
  await f.service.updateTask(a.id, { related: [] }, { expectedHeads: f.service.get(a.id).heads });
  assert.deepEqual(f.service.get(a.id).values.related, []);
  assert.deepEqual(f.service.get(b.id).values.related, []);

  await f.service.updateTask(a.id, { related: [bOwnerOnly.id] }, { expectedHeads: f.service.get(a.id).heads });
  assert.deepEqual(f.service.get(a.id).values.related, [bOwnerOnly.id]);

  const archivedId = newId();
  const archivedNotePath = "Notes/doc-archived.md";
  f.put(archivedNotePath, frontmatterNote({
    orbit_kind: "document-task", orbit_document_id: archivedId, orbit_author: "alice", orbit_assignees: ["alice"], orbit_archived: true,
  }, "# Archived"));
  const gonePath = "Notes/gone.md";
  const goneId = newId();
  f.put(gonePath, frontmatterNote({
    orbit_kind: "document-task", orbit_document_id: goneId, orbit_author: "alice", orbit_assignees: ["alice"],
  }, "# Gone Soon"));
  await f.service.scan();

  await f.service.updateTask(a.id, { related: [bOwnerOnly.id, archivedId, goneId] }, { expectedHeads: f.service.get(a.id).heads });
  await f.service.quiet();
  await f.service.observation.flushHistory();
  f.plugin.lifecycle = { status: (p) => ({ state: p === gonePath ? "deleted" : "unknown" }) };
  f.drop(gonePath);
  await f.service.scan();
  await f.service.quiet();
  assert.deepEqual(f.service.get(a.id).relatedIds, [bOwnerOnly.id]);

  await f.service.taskFiles.repairRelations();
  assert.deepEqual(f.service.get(a.id).values.related, [bOwnerOnly.id]);
});

test("S4-04: retires bases-view.js, BASE export, tasks.base generation, and cleans untouched legacy tasks.base on moveStore", async () => {
  assert.equal(fs.existsSync(path.join(__dirname, "../bases-view.js")), false);
  assert.equal("tasksBase" in storePages, false);
  assert.equal(storePages.pageText(2, "records/tasks.base"), "");

  const legacyBase = [
    "filters:",
    "  and:",
    "    - 'file.inFolder(\"Agent/collaboration/tasks\")'",
    "    - 'orbit_kind == \"task\"'",
    "properties:",
    "  note.orbit_title:",
    "    displayName: Task",
    "  note.orbit_assignees:",
    "    displayName: Assigned to",
    "  note.orbit_status:",
    "    displayName: Status",
    "views:",
    "  - type: table",
    "    name: Tasks",
    "    order:",
    "      - orbit_title",
    "      - orbit_assignees",
    "      - orbit_status",
    "      - orbit_priority",
    "      - orbit_due",
    "      - orbit_project",
    "      - orbit_decision",
    "      - file.name",
    "  - type: orbit-board",
    "    name: Board",
    "",
  ].join("\n");
  assert.equal(storePages.generatedPage(1, "Agent/collaboration/tasks.base", legacyBase), true);

  const f = createServiceFixture();
  assert.equal("BASE" in loadLocal(path.join(__dirname, "../workspace.js"), { TFile, parseYaml: rawParseYaml, stringifyYaml: JSON.stringify }), false);
  await f.service.ensureStore();
  assert.equal([...f.files.keys()].some((p) => p.endsWith("tasks.base")), false);

  const moveFx = createServiceFixture({
    "Agent/collaboration/README.md": storePages.storeReadme(1, "Agent/collaboration", "Agent/collaboration"),
    "Agent/collaboration/tasks.base": legacyBase,
  });
  layout.setStoreRoot("Collaboration");
  layout.setLayout(1);
  const res = await moveStore(moveFx.app, { actor: "alice" });
  layout.setLayout(2);
  assert.equal(res.failed.length, 0);
  assert.equal(res.removed, 2);
  assert.equal(moveFx.files.has("Agent/collaboration/tasks.base"), false);
  assert.equal([...moveFx.files.keys()].some((p) => p.endsWith("tasks.base")), false);
});

test("S4-11: unrelated quarantined note does not block board GC, clock skew yields & advances monotonically, and task-graph separates related clusters and card heights", async () => {
  const t1 = newId();
  const t2 = newId();
  const deletedId = newId();

  const f = createServiceFixture({
    "Notes/broken.md": "---\n: bad: [yaml\n---\n- [ ] Broken @alice",
    "Notes/good.md": `- [ ] Live One @alice ^orbit-${t1}`,
  });
  await f.service.scan();
  assert.equal(f.service.quarantined().length, 1);
  assert.equal(f.service.hasQuarantinedTaskSource(), false);

  const boardFile = `${f.service.boards.boardFolder()}/${boardLayout.fileName("alice", DEVICE_ID)}`;
  f.put(boardFile, boardLayout.serialize([
    { id: t1, x: 100, y: 100, at: "2026-11-10T10:00:00.000Z" },
    { id: deletedId, x: 200, y: 200, at: "2026-11-10T10:00:00.000Z" },
  ]));
  await f.service.setBoardLayout({ nodes: [{ id: t1, x: 120, y: 120, at: "2026-11-11T10:00:00.000Z" }] });
  const savedAfterNoteQuarantine = new Map(boardLayout.parse(f.files.get(boardFile)).map((n) => [n.id, n]));
  assert.equal(savedAfterNoteQuarantine.has(deletedId), false);
  assert.equal(savedAfterNoteQuarantine.get(t1).x, 120);

  const keptPersistedId = newId();
  const personalQuarantineFx = createServiceFixture({
    [memberPath("alice")]: frontmatterNote(
      { orbit_kind: "personal-tasks", orbit_owner: "alice" },
      personal.appendTask("", {
        version: 1, id: keptPersistedId, owner: "alice", title: "Live Before Break", status: "todo",
        assignees: ["alice"], editors: [], permission: "team", priority: "none",
      })
    ),
  });
  await personalQuarantineFx.service.scan();
  personalQuarantineFx.put(memberPath("alice"), frontmatterNote({ orbit_kind: "personal-tasks", orbit_owner: "alice" }, "<!-- orbit-tasks:begin -->\nCorrupt delimiters"), true);
  await personalQuarantineFx.service.scan();
  assert.equal(personalQuarantineFx.service.hasQuarantinedTaskSource(), true);
  assert.equal(personalQuarantineFx.service.observation.knownIn(personalQuarantineFx.service.quarantine).has(keptPersistedId), true);

  const pBoardFile = `${personalQuarantineFx.service.boards.boardFolder()}/${boardLayout.fileName("alice", DEVICE_ID)}`;
  personalQuarantineFx.put(pBoardFile, boardLayout.serialize([
    { id: keptPersistedId, x: 10, y: 20, at: "2026-11-10T10:00:00.000Z" },
    { id: deletedId, x: 30, y: 40, at: "2026-11-10T10:00:00.000Z" },
  ]));
  await personalQuarantineFx.service.setBoardLayout({ nodes: [{ id: keptPersistedId, x: 50, y: 60, at: "2026-11-11T10:00:00.000Z" }] });
  const savedPersonalQuarantine = new Map(boardLayout.parse(personalQuarantineFx.files.get(pBoardFile)).map((n) => [n.id, n]));
  assert.equal(savedPersonalQuarantine.has(keptPersistedId), true);
  assert.equal(savedPersonalQuarantine.has(deletedId), true);

  const nowMs = Date.parse("2026-11-14T12:00:00.000Z");
  const skewedFutureAt = "2099-01-01T00:00:00.000Z";
  const plausibleAt = "2026-11-14T11:00:00.000Z";
  const folded = boardLayout.fold([
    [{ id: t1, x: 999, y: 999, at: skewedFutureAt }],
    [{ id: t1, x: 250, y: 300, at: plausibleAt }],
  ], { now: nowMs });
  assert.equal(folded[0].x, 250);

  const peerAt = "2026-11-14T13:00:00.000Z";
  const merged = boardLayout.merge(
    [],
    [{ id: t2, x: 400, y: 500, at: plausibleAt }],
    () => true,
    { peers: [{ id: t2, x: 10, y: 10, at: peerAt }] }
  );
  assert.ok(Date.parse(merged[0].at) > Date.parse(peerAt));

  const r1 = { id: t1, values: { parentId: "", blockedBy: [] }, relatedIds: [] };
  const r2 = { id: t2, values: { parentId: "", blockedBy: [] }, relatedIds: [] };
  const t3 = newId();
  const r3 = { id: t3, values: { parentId: t1, blockedBy: [] }, relatedIds: [] };
  const t4 = newId();
  const t5 = newId();
  const r4 = { id: t4, values: { parentId: "", blockedBy: [] }, relatedIds: [t5] };
  const r5 = { id: t5, values: { parentId: "", blockedBy: [] }, relatedIds: [t4] };
  const heights = new Map([[t1, 180], [t2, 96], [t3, 120], [t4, 150], [t5, 96]]);
  const laid = taskGraph.layered([r1, r2, r3, r4, r5], [t1, t2, t3, t4, t5], { heights });
  assert.notEqual(laid.get(t4).x, laid.get(t5).x);
  assert.ok(laid.get(t3).x > laid.get(t1).x);
  assert.ok(laid.get(t2).y - laid.get(t1).y >= 180);
});

test("S4-02 concurrent sibling writes: Promise.all updateTask and toggleTask preserve unrelated sibling blockHeads", async () => {
  const f = createServiceFixture();
  const a = await f.service.createTask({ title: "Sibling Alpha", assignees: ["alice", "bob"] });
  const b = await f.service.createTask({ title: "Sibling Beta", assignees: ["alice", "bob"] });
  const filePath = memberPath("alice");
  const fm = md.splitFrontmatter(f.files.get(filePath), rawParseYaml).properties;

  assert.deepEqual(a.heads, [a.source.blockHead]);
  assert.equal(a.source.blockHead, md.taskBlockHead(fm, a.source.text));

  const [updA, updB] = await Promise.all([
    f.service.updateTask(a.id, { priority: "high" }, { expectedHeads: a.heads }),
    f.service.updateTask(b.id, { priority: "low" }, { expectedHeads: b.heads }),
  ]);
  assert.equal(updA.values.priority, "high");
  assert.equal(updB.values.priority, "low");
  assert.notEqual(updA.heads[0], a.heads[0]);
  assert.notEqual(updB.heads[0], b.heads[0]);

  const [togA, togB] = await Promise.all([
    f.service.toggleTask(a.id, updA.heads),
    f.service.toggleTask(b.id, updB.heads),
  ]);
  assert.equal(togA.values.status, "done");
  assert.equal(togB.values.status, "done");
});

test("V3-06: WorkspaceService enforces plugin.access.ready() and plugin.access.can() across task/document mutations", async () => {
  const blockedNote = "Notes/Blocked/secret.md";
  const openNote = "Notes/Open/work.md";
  const peerNote = "Notes/Blocked/peer-task.md";
  const blockedMentionNote = "Notes/Blocked/mention.md";
  const peerTaskId = newId();
  const docTaskId = newId();
  const inlineText = frontmatterNote({ orbit_author: "alice" }, "- [ ] Blocked inline @alice\n");
  const f = createServiceFixture({
    [blockedNote]: inlineText,
    [blockedMentionNote]: frontmatterNote({ orbit_author: "alice" }, "Blocked mention for @alice"),
    [openNote]: frontmatterNote({ orbit_author: "alice", orbit_kind: "document-task", orbit_document_id: docTaskId }, "# Open work"),
    [peerNote]: frontmatterNote({ orbit_kind: "document-task", orbit_document_id: peerTaskId, orbit_author: "alice", orbit_assignees: ["alice"] }, "# Peer Task"),
  });
  await f.service.scan();

  let readyCalls = 0;
  const deniedFolders = new Set(["Notes/Blocked/"]);
  const canCalls = [];
  f.plugin.access = {
    async ready() { readyCalls++; },
    can(action, targetPath, opts = {}) {
      canCalls.push({ action, targetPath, actor: opts.actor, hasDoc: Boolean(opts.doc) });
      for (const prefix of deniedFolders) {
        if (targetPath.startsWith(prefix)) {
          return { ok: false, reason: "folder", owners: ["bob"], enforced: true };
        }
      }
      if (targetPath === openNote && opts.doc?.permission === "owner" && opts.doc?.owner !== opts.actor) {
        return { ok: false, reason: "document", owners: [opts.doc.owner], enforced: true };
      }
      return { ok: true, reason: "", owners: [], enforced: true };
    },
  };

  const blockedRec = f.service.list().find((r) => r.source.path === blockedNote);
  const blockedMention = f.service.list().find((r) => r.source.path === blockedMentionNote);
  assert.ok(blockedRec);
  assert.ok(blockedMention);

  await assert.rejects(f.service.updateTask(blockedRec.id, { title: "Hijacked" }), /Access rules restrict edit/);
  await assert.rejects(f.service.toggleTask(blockedRec.id, blockedRec.heads), /Access rules restrict edit/);
  await assert.rejects(f.service.pinTask(blockedRec.id), /Access rules restrict edit/);
  await assert.rejects(f.service.createDocument("Notes/Blocked/new-doc.md", "# Denied"), /Access rules restrict create/);
  assert.equal(f.files.has("Notes/Blocked/new-doc.md"), false);

  const promoteNotes = [];
  const promoted = await f.service.promote(blockedMention.id, {}, { notes: promoteNotes });
  assert.ok(promoted.source.personal);
  assert.equal(promoteNotes.some((msg) => /Access rules restrict/.test(msg)), true);

  const localTask = await f.service.createTask({ title: "Local task", assignees: ["alice"] });
  await f.service.updateTask(localTask.id, { related: [peerTaskId] }, { expectedHeads: localTask.heads });
  assert.deepEqual(f.service.get(localTask.id).values.related, [peerTaskId]);
  assert.deepEqual(f.service.get(peerTaskId).values.related || [], []);

  const openDocHash = md.digest(f.files.get(openNote));
  await f.service.updateDocument(openNote, { priority: "high" }, openDocHash);
  assert.equal(f.service.get(docTaskId).values.priority, "high");

  const aliceTasks = memberPath("alice");
  const movedTarget = rolledPath("alice", "2026 Q1");
  deniedFolders.add(movedTarget);
  await assert.rejects(f.service.taskFiles.moveTaskBlocks("alice", aliceTasks, movedTarget, [localTask.id], "tasks-rolled"), /Access rules restrict/);
  deniedFolders.delete(movedTarget);

  f.plugin.access.can = () => ({ ok: false, reason: "loading", owners: ["bob"], enforced: false });
  await assert.rejects(f.service.createTask({ title: "During loading" }), /Access rules restrict edit/);
  await assert.rejects(f.service.createTask({ title: "New file during loading", assignees: ["carol"] }), /Access rules restrict create/);
  assert.ok(readyCalls >= 7);
  assert.ok(canCalls.length >= 7);
});
