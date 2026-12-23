import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createClock } from "../../orbit-testkit/clock.mjs";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const { createSandbox } = require("./load.cjs");
const md = require("../markdown");
const { Journal } = require("../../orbit-core/collab/journal.js");
const { newId } = require("../../orbit-core/runtime/ids.js");
const personal = require("../personal-tasks");

const CHANGES_KEY = Symbol.for("orbit.changes.v1");
const BUS_KINDS = ["vault.content", "vault.metadata"];
const memberPath = login => `团队/成员与分工/${login === "bob" ? "Bob B" : "Alice A"} (@${login})/任务与待办.md`;
const parseYaml = text => {
  try { return JSON.parse(text); }
  catch {
    if (/^\s*:|\[[^\]\n]*$/m.test(text)) throw new Error("Malformed YAML frontmatter");
    return require("../properties").parse(`---\n${text}\n---\n`).frontmatter;
  }
};
const frontmatterNote = (fm, body) => `---\n${JSON.stringify(fm, null, 2)}\n---\n${body}`;
const turns = async (count = 60) => { for (let index = 0; index < count; index++) await new Promise(resolve => setImmediate(resolve)); };

class TFile {
  constructor(filePath, stat) {
    this.path = filePath;
    this.extension = filePath.split(".").at(-1);
    this.stat = stat;
  }
}
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
class TFolder {
  constructor(folderPath) { this.path = folderPath; this.children = []; }
}

function workspaceFixture(entries = {}, options = {}) {
  let actor = options.actor ?? "alice";
  let members = options.members ?? [{ id: "alice", label: "Alice A" }, { id: "bob", label: "Bob B" }];
  const files = options.files || new Map();
  const stats = options.stats || new Map();
  const restricted = options.restricted || [];
  let tick = Math.max(1000, ...[...stats.values()].map(stat => stat.mtime));
  const objects = new Map();
  const folders = new Set();
  const reads = [];
  const writes = [];
  const events = [];
  const published = [];
  const warnings = [];
  const vaultHandlers = new Map();
  const workspaceHandlers = new Map();
  const counts = { parses: new Map(), links: 0, exists: 0, lists: 0, comments: 0 };
  const failures = { read: new Map(), rename: 0, parse: null };
  const gates = new Map();

  const objectFor = (filePath, raw) => {
    if (!stats.has(filePath)) { const mtime = ++tick; stats.set(filePath, { size: Buffer.byteLength(raw, "utf8"), mtime, ctime: mtime }); }
    const file = new TFile(filePath, stats.get(filePath));
    objects.set(filePath, file);
    return file;
  };
  const put = (filePath, raw, { keepStat = false } = {}) => {
    files.set(filePath, raw);
    const object = objects.get(filePath);
    if (!object) { stats.delete(filePath); objectFor(filePath, raw); return; }
    if (keepStat) return;
    const mtime = ++tick;
    Object.assign(object.stat, { size: Buffer.byteLength(raw, "utf8"), mtime, ctime: mtime });
  };
  const drop = filePath => { files.delete(filePath); objects.delete(filePath); stats.delete(filePath); };
  for (const [filePath, raw] of files) objectFor(filePath, raw);
  for (const [filePath, raw] of Object.entries(entries)) put(filePath, raw);

  const adapter = {
    exists: async p => { counts.exists++; return files.has(p) || folders.has(p) || [...files.keys()].some(k => k.startsWith(`${p}/`)); },
    read: async p => {
      reads.push(p);
      if (gates.has(p)) await gates.get(p);
      const failure = failures.read.get(p);
      if (failure) throw failure;
      if (!files.has(p)) throw Object.assign(new Error(`ENOENT: no such file, open '${p}'`), { code: "ENOENT" });
      return files.get(p);
    },
    write: async (p, raw) => { files.set(p, raw); writes.push(p); if (objects.has(p) || /\.md$/.test(p)) put(p, raw); },
    remove: async p => { drop(p); },
    rename: async (from, to) => {
      if (failures.rename > 0) { failures.rename--; throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" }); }
      const raw = files.get(from);
      if (raw === undefined) throw new Error(`Missing rename source: ${from}`);
      files.delete(from);
      files.set(to, raw);
    },
    mkdir: async p => { let acc = ""; for (const part of p.split("/").filter(Boolean)) { acc = acc ? `${acc}/${part}` : part; folders.add(acc); } },
    list: async p => {
      counts.lists++;
      const prefix = p ? `${p.replace(/\/+$/, "")}/` : "";
      const outFiles = [], outFolders = new Set();
      for (const key of files.keys()) {
        if (!key.startsWith(prefix)) continue;
        const rest = key.slice(prefix.length);
        if (!rest.includes("/")) outFiles.push(key); else outFolders.add(`${prefix}${rest.split("/")[0]}`);
      }
      return { files: outFiles, folders: [...outFolders] };
    },
  };
  const host = { TFile, parseYaml, stringifyYaml: value => JSON.stringify(value, null, 2) };
  const markdown = require("../markdown");
  const countedMarkdown = {
    ...markdown,
    scanMarkdown: (filePath, ...rest) => {
      counts.parses.set(filePath, (counts.parses.get(filePath) || 0) + 1);
      if (failures.parse?.(filePath, rest[0])) throw new Error("A task block exceeds 64 KiB.");
      return markdown.scanMarkdown(filePath, ...rest);
    },
    linkChildren: records => { counts.links++; return markdown.linkChildren(records); },
  };
  const sandbox = createSandbox(host, { overrides: { "./markdown": countedMarkdown }, globals: options.clock?.globals() });
  const loaded = sandbox.require(path.join(__dirname, "../workspace.js"));
  const { place } = sandbox.require(path.join(__dirname, "../store-layout.js"));
  const vault = {
    adapter,
    configDir: ".obsidian",
    getMarkdownFiles: () => [...objects.values()].filter(file => file.extension === "md"),
    getAbstractFileByPath: p => objects.get(p) || null,
    read: file => adapter.read(file.path),
    createFolder: p => adapter.mkdir(p),
    create: async (p, raw) => { if (files.has(p)) throw new Error("Exists"); put(p, raw); writes.push(p); return objects.get(p); },
    process: async (file, edit) => { const raw = edit(files.get(file.path)); put(file.path, raw); writes.push(file.path); return raw; },
    on: (name, handler) => { if (!vaultHandlers.has(name)) vaultHandlers.set(name, []); vaultHandlers.get(name).push(handler); return { name, handler }; },
    getRoot: () => ({ children: [] }),
  };
  const app = {
    vault,
    workspace: {
      trigger(name, payload) {
        events.push({ name, payload, notesRead: reads.filter(p => p.startsWith("Notes/")).length });
        for (const handler of workspaceHandlers.get(name) || []) handler(payload);
      },
      on: (name, handler) => { if (!workspaceHandlers.has(name)) workspaceHandlers.set(name, []); workspaceHandlers.get(name).push(handler); return { name, handler }; },
      getLeavesOfType: () => options.leaves || [],
    },
    plugins: { plugins: { "orbit-identity": { api: { deviceId: () => "11111111-1111-4111-8111-111111111111" } }, ...(options.plugins || {}) } },
  };
  app[CHANGES_KEY] = Object.freeze({
    revision: 1,
    kinds: BUS_KINDS,
    publish: (kind, detail) => published.push({ kind, detail }),
    subscribe: () => () => {},
  });
  const plugin = {
    app,
    manifest: { id: "orbit-identity", dir: ".obsidian/plugins/orbit-identity", version: options.version ?? "0.1.0-dev.12" },
    suiteBuild: () => options.build ?? `${options.version ?? "0.1.0-dev.12"}+2026.11.22-dev.12`,
    logger: { warn: (event, data) => warnings.push({ event, data }), info() {}, span: () => ({ end() {} }) },
    getActor: () => actor,
    validateNotePath(p) { if (!md.safePath(p) || p.startsWith("Notes/Restricted/") || restricted.some(prefix => p.startsWith(prefix))) throw new Error("Excluded"); return p; },
    registerEvent() {},
    getMembers: () => members.map(member => ({ ...member })),
    extension: {
      async ensureMemberFolders(login) {
        const tasksPath = memberPath(login), memberFolder = tasksPath.slice(0, tasksPath.lastIndexOf("/"));
        await adapter.mkdir(memberFolder);
        return { memberFolder, tasksPath };
      },
    },
  };
  const service = new loaded.WorkspaceService(plugin);
  plugin.journal = new Journal({ adapter, actor: () => actor, externalTask: id => Boolean(service.get(id)), checkIgnore: async () => false });
  const listComments = plugin.journal.list.bind(plugin.journal);
  plugin.journal.list = kind => { if (kind === "comment") counts.comments++; return listComments(kind); };
  service.scope = md.validateScope({ version: 1, watchedFolders: options.watched ?? ["Notes"], excludedFolders: options.excluded ?? [] });
  const fire = (name, ...args) => { for (const handler of vaultHandlers.get(name) || []) handler(...args); };
  const fireWorkspace = (name, payload) => { for (const handler of workspaceHandlers.get(name) || []) handler(payload); };
  const changes = () => events.filter(event => event.name === "orbit-workspace:changed");
  return {
    service, plugin, app, adapter, files, stats, objects, folders, reads, writes, events, published, warnings, counts, failures, gates, put, drop, fire, fireWorkspace,
    changes, place, TFolder, load: file => sandbox.require(path.join(__dirname, file)),
    as: login => { actor = login; },
    setMembers: list => { members = list; },
    readsOf: prefix => reads.filter(p => p.startsWith(prefix)).length,
  };
}

const sortIds = list => [...list].sort();
async function pendingObservation(f, id) {
  const member = memberPath("alice");
  const edit = async title => { f.put(member, personal.updatePersonalTask(f.files.get(member), id, { title })); await f.service.scan(); await f.service.quiet(); };
  await edit("Typed in the editor once");
  await f.service.observation.flushHistory();
  await edit("Typed in the editor twice");
  assert.ok(f.service.observation.flushPlan, "an observation waits for its flush");
}

test("a history record that a compaction leaves out is written down as removed by Orbit", () => {
  const { service } = workspaceFixture(), local = new Map(), record = "Collaboration/log/history/2026-11/00000000-0000-4000-8000-000000000001.json";
  Object.assign(service.app, { loadLocalStorage: key => local.get(key) ?? null, saveLocalStorage: (key, value) => { local.set(key, value); } });
  service.historyStore.noteRemovals([[record, "{}\n"]]);
  assert.deepEqual(require("../../orbit-core/collab/store-removals.js").storeRemovals(service.app).noted([record]), [record]);
});

test("the first scan announces the whole index: the event's records and documents are null", async () => {
  const f = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n", "Notes/b.md": "Prose only\n" });
  await f.service.scan();
  const [first] = f.changes();
  assert.ok(first, "the first scan fires orbit-workspace:changed");
  assert.equal(first.payload.records, null);
  assert.equal(first.payload.documents, null);
  assert.equal(first.payload.revision, f.service.revision);
  assert.equal(first.payload.recordsRevision, f.service.recordsRevision);
  assert.equal(first.payload.documentsRevision, f.service.documentsRevision);
  assert.ok(Object.isFrozen(first.payload));
  assert.deepEqual(f.published.map(entry => [entry.kind, entry.detail.paths]), [["vault.content", null], ["vault.metadata", null]]);
});

test("a save that changes no record raises neither recordsRevision nor the event's records", async () => {
  const f = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n", "Notes/prose.md": "First words\n" });
  await f.service.scan();
  const { recordsRevision, documentsRevision, revision } = f.service;
  f.events.length = 0; f.published.length = 0;
  f.put("Notes/prose.md", "First words, and more\n");
  await f.service.scan();
  assert.equal(f.service.recordsRevision, recordsRevision);
  assert.equal(f.service.documentsRevision, documentsRevision + 1);
  assert.equal(f.service.revision, revision + 1);
  const [event] = f.changes();
  assert.deepEqual(event.payload.records, { changed: [], removed: [], headsOnly: [] });
  assert.deepEqual(event.payload.documents, { changed: ["Notes/prose.md"], removed: [] });
  assert.deepEqual(f.published.map(entry => [entry.kind, entry.detail.paths]), [["vault.metadata", ["Notes/prose.md"]]]);
});

test("a replacement file with the same timestamps and size is read and published even when its text is unchanged", async t => {
  const p = "Notes/plan.md", f = workspaceFixture({ [p]: "- [ ] Alpha @alice\n" });
  t.after(() => f.service.dispose());
  await f.service.scan();
  for (const title of ["Alpha", "Bravo"]) {
    const { documentsRevision } = f.service;
    f.objects.set(p, new TFile(p, f.stats.get(p)));
    f.put(p, `- [ ] ${title} @alice\n`, { keepStat: true });
    await f.service.scan();
    assert.ok(f.service.documents.get(p)?.file === f.objects.get(p), "the index publishes the current file");
    assert.equal(f.service.documentsRevision, documentsRevision + 1);
    assert.equal(f.service.list()[0].values.title.split(" ")[0], title);
  }
});

test("a save of a note without records does not rebuild the index", async () => {
  const f = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n", "Notes/prose.md": "First words\n" });
  await f.service.scan();
  const links = f.counts.links, parses = f.counts.parses.get("Notes/a.md");
  f.put("Notes/prose.md", "Other words\n");
  await f.service.scan();
  assert.equal(f.counts.links, links, "no cross-note relinking for a note that holds no record");
  assert.equal(f.counts.parses.get("Notes/a.md"), parses, "an unchanged note is not parsed again");
  assert.equal(f.counts.parses.get("Notes/prose.md"), 2);
  f.put("Notes/prose.md", "Other words\n- [ ] Now a task @alice\n");
  await f.service.scan();
  const [, event] = f.changes().slice(-2);
  assert.equal(event.payload.records.changed.length, 1, "a note that gains a record changes the records");
});

test("prose typed beside tasks reports those tasks as heads-only changes", async () => {
  const f = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n- [ ] Beta @alice\n" });
  await f.service.scan();
  const ids = sortIds(f.service.list().map(record => record.id));
  const recordsRevision = f.service.recordsRevision;
  f.events.length = 0; f.published.length = 0;
  f.put("Notes/a.md", "- [ ] Alpha @alice\n- [ ] Beta @alice\n\nA closing remark.\n");
  await f.service.scan();
  const [event] = f.changes();
  assert.deepEqual(event.payload.records.changed, []);
  assert.deepEqual(sortIds(event.payload.records.headsOnly), ids);
  assert.equal(f.service.recordsRevision, recordsRevision + 1);
  assert.deepEqual(f.published.find(entry => entry.kind === "vault.content").detail.paths, ["Notes/a.md"]);
});

test("an edited task is a changed record and a deleted task a removed record", async () => {
  const f = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n", "Notes/b.md": "- [ ] Beta @alice\n" });
  await f.service.scan();
  const beta = f.service.list().find(record => record.values.title.startsWith("Beta"));
  const alpha = f.service.list().find(record => record.values.title.startsWith("Alpha"));
  f.events.length = 0;
  f.put("Notes/a.md", "- [x] Alpha @alice\n");
  f.drop("Notes/b.md");
  f.fire("delete", { path: "Notes/b.md" });
  await f.service.scan();
  const merged = { changed: new Set(), removed: new Set() };
  for (const { payload } of f.changes()) {
    for (const id of payload.records?.changed || []) merged.changed.add(id);
    for (const id of payload.records?.removed || []) merged.removed.add(id);
  }
  assert.ok(merged.changed.has(alpha.id));
  assert.ok(merged.removed.has(beta.id));
  assert.ok(f.changes().every(({ payload }) => payload.records !== null), "every delta was named");
});

test("a scope change announces the whole index again", async () => {
  const f = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n", "Other/b.md": "- [ ] Beta @alice\n" });
  await f.service.scan();
  f.events.length = 0;
  f.files.set(f.place("scope"), JSON.stringify({ version: 1, watchedFolders: ["Notes", "Other"], excludedFolders: [] }));
  await f.service.loadScope();
  await f.service.scan();
  const last = f.changes().at(-1);
  assert.equal(last.payload.records, null);
  assert.equal(f.service.list().length, 2);
});

test("snapshot() shares one frozen view per record until that record changes", async () => {
  const f = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n", "Notes/b.md": "- [ ] Beta @alice\n" });
  await f.service.scan();
  const first = f.service.snapshot();
  assert.equal(f.service.snapshot(), first, "the same snapshot while the records stay");
  assert.equal(first.size, 2);
  assert.equal(first.revision, f.service.recordsRevision);
  assert.ok(Object.isFrozen(first.records));
  const alpha = first.records.find(record => record.values.title.startsWith("Alpha"));
  const beta = first.records.find(record => record.values.title.startsWith("Beta"));
  assert.ok(Object.isFrozen(alpha) && Object.isFrozen(alpha.values) && Object.isFrozen(alpha.source) && Object.isFrozen(alpha.heads));
  assert.equal(first.has(alpha.id), true);
  assert.equal(first.get(alpha.id), alpha);
  assert.throws(() => { "use strict"; alpha.values.title = "changed"; }, TypeError);
  f.put("Notes/a.md", "- [x] Alpha @alice\n");
  await f.service.scan();
  const second = f.service.snapshot();
  assert.notEqual(second, first);
  assert.equal(second.get(beta.id), beta, "an unchanged record keeps its frozen view");
  assert.notEqual(second.get(alpha.id), alpha);
  assert.deepEqual(second.changes(first.revision), { changed: [alpha.id], removed: [], headsOnly: [] });
  assert.deepEqual(second.changes(second.revision), { changed: [], removed: [], headsOnly: [] });
  assert.equal(second.changes(0), null, "a revision before the first named delta cannot be answered");
  assert.equal(f.service.size, 2);
  assert.equal(f.service.has(alpha.id), true);
});

test("a steady stream of note events still scans within the maximum wait", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  const f = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n" });
  await f.service.scan();
  let scans = 0;
  const scan = f.service.scan.bind(f.service);
  f.service.scan = () => { scans++; return scan(); };
  for (let elapsed = 0; elapsed < 2000; elapsed += 500) { f.service.schedule(); t.mock.timers.tick(500); await turns(3); }
  assert.equal(scans, 1, "the first scan runs at the latest 2 s after the first event");
  for (let elapsed = 0; elapsed < 8000; elapsed += 500) { f.service.schedule(); t.mock.timers.tick(500); await turns(3); }
  assert.ok(scans >= 4, `a stream of 8 s gives a scan every 2 s at the latest (${scans})`);
  f.service.dispose();
});

test("reloading an unchanged scope lets a running scan finish, and only a changed scope tells the review list", async () => {
  const f = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n" });
  const scopeText = JSON.stringify({ version: 1, watchedFolders: ["Notes"], excludedFolders: [] });
  f.files.set(f.place("scope"), scopeText);
  await f.service.loadScope();
  await f.service.scan();
  const alpha = f.service.list()[0];
  const reviews = () => f.events.filter(event => event.name === "orbit-reviews:changed").length;
  const told = reviews();
  f.put("Notes/a.md", "- [x] Alpha @alice\n");
  const gate = deferred();
  f.gates.set("Notes/a.md", gate.promise);
  const scanning = f.service.scan();
  await turns(5);
  await f.service.loadScope();
  gate.resolve();
  await scanning;
  assert.deepEqual(f.service.diagnostics, []);
  assert.equal(f.service.get(alpha.id).values.status, "done");
  assert.equal(reviews(), told, "an unchanged scope does not tell the review list");
  f.files.set(f.place("scope"), JSON.stringify({ version: 1, watchedFolders: ["Notes", "Other"], excludedFolders: [] }));
  await f.service.loadScope();
  assert.equal(reviews(), told + 1);
});

test("a scan that starts while the first scope load is pending waits for it", async () => {
  const f = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n" });
  f.files.set(f.place("scope"), JSON.stringify({ version: 1, watchedFolders: ["Notes"], excludedFolders: [] }));
  const gate = deferred();
  f.gates.set(f.place("scope"), gate.promise);
  const loading = f.service.loadScope();
  const scanning = f.service.scan();
  await turns(5);
  gate.resolve();
  await loading;
  await scanning;
  assert.deepEqual(f.service.diagnostics, []);
  assert.equal(f.service.list().length, 1);
});

test("a note deleted on disk before Obsidian reports it is dropped, not quarantined, and scanned again", async () => {
  const f = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n", "Notes/b.md": "- [ ] Beta @alice\n" });
  await f.service.scan();
  f.files.delete("Notes/b.md");
  f.objects.get("Notes/b.md").stat.mtime += 1;
  await f.service.scan();
  assert.deepEqual(f.service.quarantined(), []);
  assert.equal(f.warnings.filter(warning => warning.event === "workspace.quarantined").length, 0);
  assert.deepEqual(f.service.list().map(record => record.values.title), ["Alpha"]);
  assert.ok(f.service.timer, "another scan is scheduled for the missing note");
  f.service.dispose();
});

test("a pull's named notes are read again at once, even when Obsidian's stat has not moved", async () => {
  const f = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n" });
  f.service.listen();
  await f.service.scan();
  const alpha = f.service.list()[0];
  f.put("Notes/a.md", "- [x] Alpha @alice\n", { keepStat: true });
  await f.service.scan();
  assert.equal(f.service.get(alpha.id).values.status, "todo", "the stat did not move, so the scan reused the parse");
  f.fireWorkspace("orbit-sync:pulled", { before: "1", after: "2", added: [], modified: ["Notes/a.md", "Notes/picture.png"], deleted: [] });
  await turns(10);
  await f.service.quiet();
  assert.equal(f.service.get(alpha.id).values.status, "done");
  assert.equal(f.service.timer ?? null, null, "the pull bypassed the scan debounce");
});

async function listedTaskHistory() {
  const f = workspaceFixture(), taskId = "task-pulled";
  f.service.listen();
  for (const action of ["task-update-intent", "task-update-completed"]) await f.service.observation.appendHistory("alice", { action, actor: "alice", taskId }, () => {});
  const listed = (await f.service.history(taskId, 500)).map(record => record.id).sort();
  return { f, taskId, listed };
}

function recordFromAnotherDevice(f, taskId) {
  const { recordAt } = f.load("../store-layout.js"), id = "6a8f0c1e-2b3d-4e5f-8a9b-0c1d2e3f4a5b", at = "2026-11-21T08:00:00.000Z", path = recordAt("history", id, at);
  f.files.set(path, `${JSON.stringify({ schema: 1, id, observedBy: "bob", at, action: "task-update-intent", actor: "bob", taskId, patch: { title: "From bob" } })}\n`);
  return { id, path };
}

for (const where of ["on the Board", "in the note"]) test(`a task ticked in its note, reopened ${where} and ticked in the note again keeps every step in its history, and its next reopening counts`, async t => {
  const NOTE = "Notes/Test.md", f = workspaceFixture({ [NOTE]: "- [ ] Test @alice ^orbit-472ba644-c1ef-4c67-a284-eb1e0718818d\n" }), { service } = f;
  t.after(() => service.dispose());
  const { taskStartsOf } = f.load("../restarts.js"), settled = async () => { await service.scan(); await service.quiet(); await service.observation.flushHistory(); await new Promise(resolve => setTimeout(resolve, 5)); };
  await settled();
  const { id } = service.list()[0];
  const inNote = async (from, to) => { f.put(NOTE, f.files.get(NOTE).replace(from, to)); await settled(); };
  const reopen = async () => {
    if (where === "in the note") return inNote("- [x]", "- [ ]");
    const task = service.get(id);
    await service.updateTask(id, { status: "todo" }, { expectedHash: task.source.hash, expectedHeads: task.heads });
    return settled();
  };
  await inNote("- [ ]", "- [x]");
  await reopen();
  await inNote("- [ ]", "- [x]");
  const steps = (await service.history(id)).reverse().map(record => record.after?.[0]?.values?.status || record.patch?.status).filter(Boolean);
  assert.deepEqual(steps, ["done", "todo", "done"]);
  const again = Date.now();
  await reopen();
  assert.ok(taskStartsOf(service.get(id), "alice", await service.history(id)).reopened >= again);
});

test("a history query right after a pull lists the records that the pull brought, before Obsidian reports the files", async () => {
  const { f, taskId, listed } = await listedTaskHistory();
  assert.equal(listed.length, 2);
  const pulled = recordFromAnotherDevice(f, taskId);
  f.fireWorkspace("orbit-sync:pulled", { before: "1", after: "2", added: [pulled.path], modified: [], deleted: [], changed: [pulled.path] });
  assert.deepEqual((await f.service.history(taskId, 500)).map(record => record.id).sort(), [...listed, pulled.id].sort());
  f.service.dispose();
});

test("a pull announced by the previous build of Orbit Sync, which names only the changed paths, outdates the history listing too", async () => {
  const { f, taskId, listed } = await listedTaskHistory();
  const pulled = recordFromAnotherDevice(f, taskId);
  f.fireWorkspace("orbit-sync:pulled", { changed: [pulled.path], before: "1", at: 1 });
  assert.deepEqual((await f.service.history(taskId, 500)).map(record => record.id).sort(), [...listed, pulled.id].sort());
  f.service.dispose();
});

test("a history query right after a pull that moved the task's records into packs lists them from the packs, before Obsidian reports the files", async () => {
  const { f, taskId, listed } = await listedTaskHistory();
  const historyFiles = () => new Set([...f.files.keys()].filter(file => file.startsWith(`${f.place("history")}/`) || file.startsWith(`${f.place("historyPacks")}/`)));
  const before = historyFiles();
  const { HistoryStore } = f.load("../history-store.js"), { compactHistory } = f.load("../history-compact.js");
  const compacted = await compactHistory(new HistoryStore(f.adapter), { ignored: async () => false });
  assert.equal(compacted.removed, 2);
  const after = historyFiles(), added = [...after].filter(file => !before.has(file)), deleted = [...before].filter(file => !after.has(file));
  f.fireWorkspace("orbit-sync:pulled", { before: "1", after: "2", added, modified: [], deleted, changed: [...added, ...deleted] });
  assert.deepEqual((await f.service.history(taskId, 500)).map(record => record.id).sort(), listed);
  f.service.dispose();
});

test("a modify that completes a previously unreadable history file makes the task history readable again", async t => {
  const { f, taskId, listed } = await listedTaskHistory();
  t.after(() => f.service.dispose());
  const { path } = recordFromAnotherDevice(f, taskId), record = f.files.get(path);
  f.files.set(path, "{");
  f.fire("create", { path });
  assert.equal((await f.service.history(taskId)).length, listed.length);
  f.files.set(path, record);
  f.fire("modify", { path });
  assert.equal((await f.service.history(taskId)).length, listed.length + 1);
  assert.equal(f.service.historyStore.problems.size, 0);
});

test("a failed history lookup postpones the observation instead of duplicating one from another device", async t => {
  const path = "Notes/a.md", f = workspaceFixture({ [path]: "- [ ] Alpha @alice\n" });
  t.after(() => f.service.dispose());
  await f.service.scan();
  await f.service.quiet();
  const baseline = f.service.observation.localIndexPath("alice"), before = f.files.get(baseline);
  f.put(path, "- [x] Alpha @alice\n");
  await f.service.scan();
  await f.service.observation.flushHistory();
  const files = new Map(f.files);
  files.set(baseline, before);
  const other = workspaceFixture({}, { files });
  t.after(() => other.service.dispose());
  const records = () => [...files.keys()].filter(p => p.startsWith(`${f.place("history")}/`) && p.endsWith(".json"));
  assert.equal(records().length, 1);
  await other.service.scan();
  await other.service.quiet();
  assert.ok(other.service.observation.flushPlan);
  other.failures.read.set(records()[0], Object.assign(new Error("busy"), { code: "EBUSY" }));
  await other.service.observation.flushHistory().catch(e => other.service.observation.historyFailed(e));
  assert.equal(records().length, 1);
  assert.ok(other.service.observation.persistRetryTimer);
  assert.equal(other.service.observation.persisted.items[0].values.status, "todo");
  other.failures.read.clear();
  await other.service.observation.schedulePersist();
  await other.service.observation.flushHistory();
  assert.equal(other.service.observation.persisted.items[0].values.status, "done");
  assert.equal(records().length, 1);
});

test("a Board edit and its scan never wait for history persistence", async () => {
  const f = workspaceFixture();
  const one = await f.service.createTask({ title: "Task one" });
  const two = await f.service.createTask({ title: "Task two" });
  await f.service.quiet();
  await pendingObservation(f, one.id);
  let asked = 0;
  const repeated = f.service.historyStore.repeated.bind(f.service.historyStore);
  f.service.historyStore.repeated = (...args) => { asked++; return repeated(...args); };
  const held = deferred();
  void f.service.historyStore.locked(() => held.promise);
  const flush = f.service.observation.flushHistory();
  const events = f.changes().length;
  const outcome = await Promise.race([
    f.service.updateTask(two.id, { title: "Task two edited on the Board" }, { expectedHeads: f.service.get(two.id).heads }).then(() => "updated"),
    turns(120).then(() => "stalled"),
  ]);
  assert.equal(outcome, "updated");
  assert.ok(f.changes().length > events, "the edit was announced while the history lock was held");
  assert.equal(asked, 1, "the flush was waiting for the history lock");
  held.resolve();
  await flush;
});

test("a persistent journal error warns on its retry schedule, not on every note scan", async t => {
  const clock = createClock(), path = "Notes/retry.md";
  const f = workspaceFixture({ [path]: "Before\n" }, { clock });
  t.after(() => { f.service.dispose(); clock.dispose(); });
  const scan = async () => { await f.service.scan(); await f.service.quiet(); };
  const warnings = () => f.warnings.filter(w => w.event === "workspace.persist-failed").map(w => w.data.error);
  await scan();
  const blocked = () => [{ message: "Unrecognized journal field" }];
  f.plugin.journal.errors = blocked;
  for (let i = 0; i < 20; i++) {
    f.put(path, "- [ ] Note " + i + "\n");
    await scan();
    await clock.advance(1000);
  }
  assert.equal(f.service.list()[0].values.title, "Note 19");
  assert.equal(warnings().length, 1);
  assert.match(warnings()[0], /journal diagnostics/);
  await clock.advance(9999);
  assert.equal(warnings().length, 1);
  await clock.advance(1);
  assert.equal(warnings().length, 2);
  await clock.advance(10000);
  f.plugin.settingsTrusted = false;
  await f.service.observation.schedulePersist();
  await f.service.observation.schedulePersist();
  assert.equal(warnings().length, 3);
  assert.match(warnings()[2], /Local exclusions/);
  assert.equal(f.changes().at(-1).payload.persistence, warnings()[2]);
  await clock.advance(49999);
  assert.equal(warnings().length, 3);
  await clock.advance(1);
  assert.equal(warnings().length, 4);
  f.plugin.settingsTrusted = true;
  f.plugin.journal.errors = () => [];
  await f.service.observation.schedulePersist();
  assert.equal(f.changes().at(-1).payload.persistence, "");
  assert.equal(f.service.observation.persistRetryTimer, null);
  f.plugin.journal.errors = blocked;
  await f.service.observation.schedulePersist();
  assert.equal(warnings().length, 5);
  await clock.advance(30000);
  assert.equal(warnings().length, 6);
});

test("a failed history write never blocks task edits; it is reported apart and retried", async () => {
  const f = workspaceFixture();
  const one = await f.service.createTask({ title: "Task one" });
  await f.service.quiet();
  await pendingObservation(f, one.id);
  f.failures.rename = 1;
  await f.service.observation.flushHistory().catch(error => f.service.observation.historyFailed(error));
  assert.deepEqual(f.service.diagnostics, []);
  assert.match(f.service.persistenceIssue, /EBUSY/);
  assert.match(f.changes().at(-1).payload.persistence, /EBUSY/);
  assert.ok(f.service.observation.persistRetryTimer, "the history write is retried");
  await f.service.scan();
  await f.service.quiet();
  assert.equal(f.service.persistenceIssue, "", "the next scan tries again too, although no note has changed");
  const edited = await f.service.updateTask(one.id, { priority: "high" }, { expectedHeads: f.service.get(one.id).heads });
  assert.equal(edited.values.priority, "high");
  f.service.dispose();
});

test("a restart publishes the previous index from the device cache before it reads any note", async () => {
  const files = new Map(), stats = new Map();
  const first = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n", "Notes/b.md": "- [ ] Beta @alice\n", "Notes/c.md": "Prose\n" }, { files, stats });
  await first.service.start();
  await first.service.quiet();
  await first.service.writeSourceCache();
  const titles = first.service.list().map(record => record.values.title).sort();
  first.service.dispose();
  await turns(5);

  const second = workspaceFixture({}, { files, stats });
  await second.service.start();
  const [restored, verified] = second.changes();
  assert.equal(restored.payload.restored, true);
  assert.equal(restored.payload.records, null);
  assert.equal(restored.notesRead, 0, "the restored index was published before any note was read");
  assert.deepEqual(second.service.list().map(record => record.values.title).sort(), titles);
  assert.equal(second.readsOf("Notes/"), 0, "unchanged notes are never read");
  assert.equal(verified.payload.restored, false, "the verifying scan announces that the index is verified");
  assert.deepEqual(verified.payload.records, { changed: [], removed: [], headsOnly: [] }, "and that nothing changed meanwhile");
  assert.equal(second.service.restored, false);
  assert.equal(second.changes().length, 2);
  await second.service.whenPublished();
});

test("after a restart only notes changed meanwhile are read, and they arrive as a delta", async () => {
  const files = new Map(), stats = new Map();
  const first = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n", "Notes/b.md": "- [ ] Beta @alice\n" }, { files, stats });
  await first.service.start();
  await first.service.writeSourceCache();
  const beta = first.service.list().find(record => record.values.title.startsWith("Beta"));
  first.service.dispose();
  await turns(5);
  const second = workspaceFixture({}, { files, stats });
  second.put("Notes/b.md", "- [x] Beta @alice\n");
  const gate = deferred();
  second.gates.set("Notes/b.md", gate.promise);
  const starting = second.service.start();
  await turns(10);
  assert.equal(second.service.restored, true);
  const writesBefore = second.writes.length;
  const update = second.service.updateTask(beta.id, { title: "Beta renamed @alice" }, { expectedHeads: beta.heads }).catch(error => error);
  await turns(10);
  assert.equal(second.writes.length, writesBefore, "a write waits for the first complete scan");
  gate.resolve();
  await starting;
  const delta = second.changes().at(-1).payload.records;
  assert.ok(delta && delta.changed.includes(beta.id));
  assert.equal(second.readsOf("Notes/a.md"), 0);
  const outcome = await update;
  assert.ok(outcome instanceof Error, "the write saw the verified index, where Beta had changed");
  assert.match(outcome.message, /Inline tasks support title|changed|Task changed after display|Refresh/);
});

test("restore() publishes the previous index before the journal and reads no note; a write waits for start(), which runs the first scan", async () => {
  const files = new Map(), stats = new Map();
  const first = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n", "Notes/b.md": "- [ ] Beta @alice\n" }, { files, stats });
  await first.service.start();
  await first.service.writeSourceCache();
  const beta = first.service.list().find(record => record.values.title.startsWith("Beta"));
  first.service.dispose();
  await turns(5);

  const second = workspaceFixture({}, { files, stats });
  assert.equal(await second.service.restore(), true);
  assert.equal(await second.service.restore(), true, "restore() runs once");
  const [restored] = second.changes();
  assert.equal(restored.payload.restored, true);
  assert.equal(second.readsOf("Notes/"), 0, "the restored index needs no note");
  assert.equal(second.changes().length, 1, "restore() publishes once and starts no scan");
  second.fireWorkspace("orbit-sync:pulled", { added: [], modified: ["Notes/a.md"], deleted: [] });
  await turns(10);
  assert.equal(second.readsOf("Notes/"), 0, "a pull before start() reads nothing: start() listens");
  await assert.rejects(second.service.updateTask(beta.id, { title: "Beta renamed @alice" }, { expectedHeads: beta.heads }), /has not finished reading the workspace/);
  assert.equal(second.writes.length, 0, "the refused write wrote nothing");
  await second.service.start();
  assert.equal(second.service.restored, false, "start() verified the restored index");
  await second.service.updateTask(beta.id, { title: "Beta renamed @alice" }, { expectedHeads: beta.heads });
  assert.ok(second.service.list().some(record => record.values.title.startsWith("Beta renamed")));
});

test("a damaged or foreign source cache is rebuilt from the notes", async () => {
  const files = new Map(), stats = new Map();
  const first = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n" }, { files, stats });
  await first.service.start();
  await first.service.writeSourceCache();
  const cachePath = first.service.sourceCachePath();
  first.service.dispose();
  await turns(5);
  const foreign = workspaceFixture({}, { files, stats, version: "0.1.0-dev.99" });
  await foreign.service.start();
  assert.equal(foreign.changes()[0].payload.restored, false, "another build's cache is not trusted");
  assert.equal(foreign.service.list().length, 1);
  files.set(cachePath, "{ not json");
  const damaged = workspaceFixture({}, { files, stats });
  await damaged.service.start();
  assert.deepEqual(damaged.service.diagnostics, []);
  assert.equal(damaged.service.list().length, 1);
});

test("a later build reads every note again instead of the parse cache an earlier build wrote, also when both carry the same manifest version", async () => {
  const files = new Map(), stats = new Map();
  const earlier = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n", "Notes/b.md": "- [ ] Beta @alice\n" }, { files, stats, build: "0.1.0-dev.12+2026.11.22-dev.11" });
  await earlier.service.start();
  await earlier.service.writeSourceCache();
  earlier.service.dispose();
  await turns(5);
  const later = workspaceFixture({}, { files, stats, build: "0.1.0-dev.12+2026.11.22-dev.12" });
  await later.service.start();
  assert.equal(later.changes()[0].payload.restored, false);
  assert.equal(later.readsOf("Notes/"), 2);
  assert.equal(later.service.list().length, 2);
});

test("forgetting the parse cache removes its file, and the next scan reads every note again", async () => {
  const f = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n", "Notes/b.md": "- [ ] Beta @alice\n" });
  await f.service.start();
  await f.service.writeSourceCache();
  const cachePath = f.service.sourceCachePath();
  assert.ok(f.files.has(cachePath));
  const reads = f.readsOf("Notes/");
  await f.service.forgetSourceCache();
  assert.equal(f.files.has(cachePath), false);
  await f.service.scan();
  await f.service.quiet();
  assert.equal(f.readsOf("Notes/") - reads, 2);
  assert.equal(f.service.list().length, 2);
});

test("a note excluded since the last session is not restored from the cache", async () => {
  const files = new Map(), stats = new Map();
  const first = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n", "Notes/secret.md": "- [ ] Secret @alice\n" }, { files, stats });
  await first.service.start();
  await first.service.writeSourceCache();
  first.service.dispose();
  await turns(5);
  const second = workspaceFixture({}, { files, stats, restricted: ["Notes/secret.md"] });
  await second.service.restoreSources();
  assert.deepEqual(second.service.list().map(record => record.values.title), ["Alpha"]);
});

test("a Board edit of a member task parses its note once", async () => {
  const f = workspaceFixture();
  const one = await f.service.createTask({ title: "Task one" });
  await f.service.createTask({ title: "Task two" });
  await f.service.quiet();
  const member = memberPath("alice"), before = f.counts.parses.get(member) || 0;
  await f.service.updateTask(one.id, { title: "Task one renamed" }, { expectedHeads: f.service.get(one.id).heads });
  assert.equal((f.counts.parses.get(member) || 0) - before, 1);
  assert.equal(f.service.get(one.id).values.title, "Task one renamed");
});

test("narrowing the shared scope never deletes a stored task relation", async () => {
  const docId = newId();
  const f = workspaceFixture({ "Notes/Project/doc.md": frontmatterNote({ orbit_kind: "document-task", orbit_document_id: docId, orbit_author: "alice", orbit_assignees: ["alice"] }, "# Doc\n") });
  const task = await f.service.createTask({ title: "Mine" });
  await f.service.updateTask(task.id, { related: [docId] }, { expectedHeads: f.service.get(task.id).heads });
  f.service.scope = md.validateScope({ version: 1, watchedFolders: ["Notes"], excludedFolders: ["Notes/Project"] });
  await f.service.scan();
  await f.service.taskFiles.repairRelations();
  const stored = personal.parsePersonalTasks(f.files.get(memberPath("alice"))).tasks.find(entry => entry.data.id === task.id).data.related;
  assert.deepEqual(stored, [docId]);
  assert.deepEqual(f.service.get(task.id).relatedIds, []);
});

async function linkedTask(t, pages, link) {
  const f = workspaceFixture(pages), note = memberPath("alice");
  t.after(() => f.service.dispose());
  f.app.metadataCache = { getFirstLinkpathDest(target, source) {
    const parts = target.startsWith("../") ? source.split("/").slice(0, -1) : [];
    for (const part of target.split("/")) if (part === "..") parts.pop(); else parts.push(part);
    const wanted = parts.join("/"), named = [...f.files.keys()].filter(p => p.split("/").at(-1) === wanted.split("/").at(-1));
    return f.objects.get(named.find(p => p === wanted) || named.find(p => p.endsWith(wanted))) || null;
  } };
  const { id } = await f.service.createTask({ title: "Read it", assignees: ["alice"], links: [link] });
  return Object.assign(f, {
    shown: () => f.service.get(id).values.links,
    stored: () => personal.parsePersonalTasks(f.files.get(note)).tasks[0].data.links,
    async settle() { f.service.vaultGeneration++; await f.service.scan(); await f.service.taskFiles.repairRelations(); },
    write: edit => f.put(note, edit(f.files.get(note))),
  });
}

const BUDGET = "Notes/Budget.md", LAST_YEAR = "Notes/Budget 2025.md", NEXT_YEAR = "Notes/Budget 2026.md";
const commitOf = (n, change, parents = n > 1 ? [n - 1] : []) => ({ sha: String(n).repeat(40), login: "bob", email: "", at: Date.parse("2026-01-10T08:00:00Z") + n * 6e4, changes: change ? [change] : [], parents: parents.map(p => String(p).repeat(40)) });
const written = (path, text) => ({ status: "A", path, newBlob: String(text).repeat(40) });
const removed = (oldPath, text) => ({ status: "D", oldPath, path: oldPath, oldBlob: String(text).repeat(40) });
const renamed = (oldPath, path) => ({ status: "R", oldPath, path });
function movesOf(t, f, history, index = null) {
  const { PathMoves } = require("../path-moves"), from = base => history.slice(history.findIndex(c => c.sha === base) + 1);
  const git = {
    ready: Promise.resolve(), available: async () => true, head: async () => history.at(-1).sha, isAncestor: async () => true, dispose() {},
    changes: async base => { await git.ready; return from(base).filter(c => c.changes.length); }, graph: async base => new Map(from(base).reverse().map(c => [c.sha, c.parents])),
  };
  const moves = f.plugin.moves = new PathMoves({ app: f.app, git, index });
  t.after(() => moves.dispose());
  return { git, moves };
}

test("a task keeps naming its page after the page is deleted, although an earlier page had the name and lives on under another", async t => {
  const f = await linkedTask(t, { [LAST_YEAR]: "Last year\n", [BUDGET]: "This year\n" }, BUDGET);
  await movesOf(t, f, [commitOf(1, renamed(BUDGET, LAST_YEAR)), commitOf(2, written(BUDGET, 3))]).moves.start();
  f.drop(BUDGET);
  await f.settle();
  assert.deepEqual([f.shown(), f.stored()], [[BUDGET], [BUDGET]]);
});

test("a task whose page was renamed and then deleted never goes on to the next page of that name", async t => {
  const f = await linkedTask(t, { "Notes/Idea.md": "An idea\n", [BUDGET]: "Another page\n" }, "Notes/Idea.md");
  const history = [commitOf(1, written("Notes/Idea.md", 1)), commitOf(2, renamed("Notes/Idea.md", BUDGET)), commitOf(3, removed(BUDGET, 1)), commitOf(4, written(BUDGET, 2))], { moves } = movesOf(t, f, history);
  f.drop("Notes/Idea.md");
  await moves.start();
  await f.settle();
  f.drop(BUDGET);
  f.put(NEXT_YEAR, "Another page\n");
  history.push(commitOf(5, renamed(BUDGET, NEXT_YEAR)));
  await moves.refresh();
  await f.settle();
  assert.deepEqual([f.shown(), f.stored()], [["Notes/Idea.md"], ["Notes/Idea.md"]]);
});

for (const when of ["while the newest commits are being read", "while Git does not answer"]) test(`the links of a task stay as they are ${when}, in the background and when the task is edited`, async t => {
  const f = await linkedTask(t, { [LAST_YEAR]: "Last year\n", [BUDGET]: "This year\n", "Notes/Plan.md": "Plan\n" }, BUDGET), index = { async read() { return this.model && { model: JSON.parse(this.model) }; }, write(model) { this.model = JSON.stringify(model); } };
  const history = [commitOf(1, written(BUDGET, 1)), commitOf(2, renamed(BUDGET, LAST_YEAR))], first = movesOf(t, f, history, index);
  await first.moves.start();
  history.push(commitOf(3, written(BUDGET, 2)), commitOf(4, removed(BUDGET, 2)));
  f.drop(BUDGET);
  const pending = deferred(), restarted = when.startsWith("while the newest"), { git, moves } = restarted ? movesOf(t, f, history, index) : first, { changes } = git;
  if (restarted) git.ready = pending.promise; else git.changes = async () => { throw new Error("git log timed out"); };
  const reading = restarted ? moves.start() : moves.refresh();
  const [{ id }] = f.service.list();
  await f.settle();
  await f.service.updateTask(id, { title: "Read it again" });
  assert.deepEqual(f.stored(), [BUDGET]);
  Object.assign(git, { changes, ready: Promise.resolve() });
  pending.resolve();
  await reading;
  await moves.refresh();
  await f.settle();
  assert.deepEqual([moves.resolve(BUDGET), f.shown(), f.stored()], [null, [BUDGET], [BUDGET]]);
});

test("a task keeps its link while a page stands at two names after two members renamed it at once, and follows it when one is left", async t => {
  const f = await linkedTask(t, { [BUDGET]: "Budget\n" }, BUDGET), history = [commitOf(1, written(BUDGET, 1)), commitOf(2, renamed(BUDGET, LAST_YEAR), [1]), commitOf(3, renamed(BUDGET, NEXT_YEAR), [1]), commitOf(4, null, [2, 3])], { moves } = movesOf(t, f, history);
  f.drop(BUDGET);
  for (const path of [LAST_YEAR, NEXT_YEAR]) f.put(path, "Budget\n");
  await moves.start();
  await f.settle();
  assert.deepEqual([[LAST_YEAR, NEXT_YEAR].includes(moves.resolve(BUDGET)), f.shown(), f.stored()], [true, [BUDGET], [BUDGET]]);
  f.drop(LAST_YEAR);
  history.push(commitOf(5, removed(LAST_YEAR, 1)));
  await moves.refresh();
  await f.settle();
  assert.deepEqual([f.shown(), f.stored()], [[NEXT_YEAR], [NEXT_YEAR]]);
});

test("a task keeps naming a page that is gone, never another page that only has the same file name", async t => {
  const f = await linkedTask(t, { "README.md": "Start here\n", "Projects/Orbit/README.md": "Orbit\n" }, "README.md");
  f.drop("README.md");
  await f.settle();
  assert.deepEqual([f.shown(), f.stored()], [["README.md"], ["README.md"]]);
});

const PLAN = "Notes/Plan.md", WORK = "Work/Plan.md";
for (const [fate, history] of [
  ["was deleted, while another page has its file name", [commitOf(1, written(PLAN, 1)), commitOf(2, removed(PLAN, 1)), commitOf(3, written(WORK, 2))]],
  ["moved and was deleted there, before another page was written at that place", [commitOf(1, written(PLAN, 1)), commitOf(2, renamed(PLAN, WORK)), commitOf(3, removed(WORK, 1)), commitOf(4, written(WORK, 2))]],
  ["had moved before it was ever committed and was deleted, before another page was written at that place", [commitOf(1, written(WORK, 1)), commitOf(2, removed(WORK, 1)), commitOf(3, written(WORK, 2))]],
]) test(`a link that was rewritten in the text of a task leads to no other page when the page ${fate}`, async t => {
  for (const change of [f => f.settle(), f => f.service.updateTask(f.service.list()[0].id, { title: "Read it again" })]) {
    const f = await linkedTask(t, { [PLAN]: "Plan\n" }, PLAN), { moves } = movesOf(t, f, history);
    f.drop(PLAN);
    f.put(WORK, "Another plan\n");
    f.write(raw => raw.replace("(../../../Notes/Plan.md)", "(../../../Work/Plan.md)"));
    await f.service.scan();
    assert.deepEqual(f.shown(), [PLAN], "nor while Git has not been read");
    await moves.start();
    f.service.vaultGeneration++;
    assert.deepEqual(f.shown(), [PLAN]);
    await change(f);
    assert.deepEqual([f.shown(), f.stored()], [[PLAN], [PLAN]]);
  }
});

async function mentionScene(t, pages, options) {
  const f = workspaceFixture(pages, options), { service } = f;
  t.after(() => service.dispose());
  await service.scan();
  const task = await service.createTask({ title: "Room", assignees: ["alice"] }), mentionIn = path => service.list().find(({ nativeKind, source }) => nativeKind === "mention" && source.path === path);
  return {
    f, service, task, mentionIn, linked: () => service.get(task.id).values.mentions || [],
    open: () => service.list().filter(({ id, nativeKind }) => nativeKind === "mention" && !(service.get(task.id).values.mentions || []).includes(id)).map(({ source }) => [source.path, source.line]),
    link: (id, notes = []) => service.linkMention(id, task.id, service.get(task.id).heads, true, { notes }).then(() => notes),
    async edit(path, change) { f.put(path, change(f.files.get(path))); await service.scan(); },
  };
}

test("a mention that is linked to a task gets a lasting ID in its page first, so the link holds when the line or the path changes, and a new line with the same words is open", async t => {
  const page = "Notes/week.md", scene = await mentionScene(t, { [page]: "# Monday\n\nPlease check teh room, @bob\n" }), { id } = scene.mentionIn(page);
  assert.deepEqual([await scene.link(id), scene.linked(), scene.open()], [[], [id], []]);
  assert.match(scene.f.files.get(page), /^# Monday\n\nPlease check teh room, @bob \^orbit-[0-9a-f-]{36}\n$/);
  await scene.edit(page, raw => `# Tuesday\n\nPlease check teh room, @bob\n\n${raw.replace("Please check teh room, @bob ^", "Please check the room, @bob ^")}`);
  assert.deepEqual([scene.linked(), scene.open()], [[id], [[page, 2]]]);
  const moved = "Notes/last week.md";
  scene.f.put(moved, scene.f.files.get(page));
  scene.f.drop(page);
  await scene.service.scan();
  assert.deepEqual([scene.linked(), scene.open(), scene.service.get(id).source.path], [[id], [[moved, 2]], moved]);
});

test("a mention in the text that a member wrote into the note of the task itself is linked with its ID too", async t => {
  const scene = await mentionScene(t, {}), note = memberPath("alice");
  await scene.edit(note, raw => `${raw}\nAsk @bob for the key\n`);
  const { id } = scene.mentionIn(note);
  assert.deepEqual([await scene.link(id), scene.linked()], [[], [id]]);
  assert.match(scene.f.files.get(note), /Ask @bob for the key \^orbit-/);
});

test("a mention whose page cannot take an ID is linked all the same, and the reason is handed back; a refused link writes nothing into the page", async t => {
  const page = "Notes/week.md", raw = "Ask @bob about the room\n", leaves = [], scene = await mentionScene(t, { [page]: raw }, { leaves }), { id } = scene.mentionIn(page);
  await assert.rejects(scene.service.linkMention(id, scene.task.id, ["an older version"]), /changed/i);
  assert.equal(scene.f.files.get(page), raw);
  leaves.push({ view: { file: { path: page }, editor: { getValue: () => `${raw}More, not saved yet` } } });
  const notes = await scene.link(id);
  assert.deepEqual([notes.length, scene.linked(), scene.f.files.get(page)], [1, [id], raw]);
  assert.match(notes[0], /unsaved or newer text/);
});

test("what a save of one task changes in other tasks is written for the member who saved it, and not at all once another account is there", async t => {
  const f = workspaceFixture({}), { service } = f, create = (title, values = {}) => service.createTask({ title, assignees: ["alice"], ...values });
  t.after(() => service.dispose());
  await service.scan();
  const first = await create("First"), second = await create("Second"), task = await create("Launch", { related: [first.id, second.id] });
  for (const { id } of [first, second]) await service.updateTask(id, { related: [task.id] });
  const { process } = f.app.vault, relationsOf = () => [task, first, second].map(({ id }) => service.get(id).values.related.length);
  let writes = 0;
  f.app.vault.process = async (...args) => { const raw = await process(...args); if (++writes === 2) f.as("bob"); return raw; };
  await service.updateTask(task.id, { related: [] });
  assert.deepEqual(relationsOf(), [0, 0, 1]);
  Object.assign(f.app.vault, { process });
  f.as("alice");
  const waiting = Promise.withResolvers(), saved = create("Trip", { children: [{ id: second.id }, { title: "Book" }] });
  void service.enqueue(() => waiting.promise);
  for (let turn = 0; turn < 500 && !service.list().some(({ values }) => values.title === "Trip"); turn++) await new Promise(resolve => setImmediate(resolve));
  f.as("bob");
  waiting.resolve();
  const { children } = await saved;
  assert.deepEqual([children.map(({ ok }) => ok), service.get(second.id).values.parentId, service.list().some(({ values }) => values.title === "Book")], [[false, false], "", false]);
});

test("a page that only the rewritten link of a task names stays linked when the member changes the other links", async t => {
  for (const change of [links => [...links, BUDGET], links => [...links].reverse()]) {
    const f = await linkedTask(t, { [PLAN]: "Plan\n", [BUDGET]: "Budget\n", [LAST_YEAR]: "Last year\n" }, PLAN), [{ id }] = f.service.list();
    await f.service.updateTask(id, { links: [PLAN, LAST_YEAR] });
    f.drop(PLAN);
    f.put(WORK, "Plan\n");
    f.write(raw => raw.replace("(../../../Notes/Plan.md)", "(../../../Work/Plan.md)"));
    await f.service.scan();
    const { values: { links }, movedLinks, heads } = f.service.get(id);
    assert.deepEqual([links, movedLinks], [[WORK, LAST_YEAR], { [WORK]: [PLAN] }]);
    await f.service.updateTask(id, { links: change(links) }, { expectedHeads: heads, movedLinks });
    assert.deepEqual([f.shown(), f.stored()], [change(links), change(links)]);
  }
});

test("a link that was rewritten in the text of a task leads nowhere while a pull brings another page to the place that it names", async t => {
  const f = await linkedTask(t, { [PLAN]: "Plan\n" }, PLAN), history = [commitOf(1, written(WORK, 1))], { moves } = movesOf(t, f, history), head = history[0].sha;
  f.drop(PLAN);
  f.put(WORK, "Plan\n");
  f.write(raw => raw.replace("(../../../Notes/Plan.md)", "(../../../Work/Plan.md)"));
  await moves.start();
  await f.service.scan();
  assert.deepEqual(f.shown(), [WORK], "Git has never seen the page at its old place, and one page alone at the new one");
  history.push(commitOf(2, removed(WORK, 1)), commitOf(3, written(WORK, 2)));
  moves.git.head = async () => head;
  f.fireWorkspace("orbit-sync:pulling", { before: head, target: history[2].sha });
  await moves.refresh();
  assert.deepEqual(f.shown(), [PLAN]);
  moves.git.head = async () => history[2].sha;
  f.fireWorkspace("orbit-sync:pulled", { before: head, after: history[2].sha });
  await moves.refresh();
  await f.settle();
  assert.deepEqual([f.shown(), f.stored()], [[PLAN], [PLAN]]);
});

test("while a pull lands, a task shows and stores the link that it was given when the pull touches the page, and every other page at its new place", async t => {
  const f = workspaceFixture({ [LAST_YEAR]: "Last year\n", [BUDGET]: "This year\n", [PLAN]: "Plan\n" }), history = [commitOf(1, written(BUDGET, 1)), commitOf(2, renamed(BUDGET, LAST_YEAR)), commitOf(3, renamed(PLAN, WORK))];
  t.after(() => f.service.dispose());
  const [budget, plan] = [await f.service.createTask({ title: "Read the budget", links: [BUDGET] }), await f.service.createTask({ title: "Read the plan", links: [PLAN] })];
  const shown = () => [budget, plan].map(({ id }) => f.service.get(id).values.links[0]), stored = () => personal.parsePersonalTasks(f.files.get(memberPath("alice"))).tasks.map(task => task.data.links[0]).sort();
  for (const path of [BUDGET, PLAN]) f.drop(path);
  f.put(WORK, "Plan\n");
  const { moves } = movesOf(t, f, history);
  await moves.start();
  f.service.vaultGeneration++;
  assert.deepEqual(shown(), [LAST_YEAR, WORK]);
  history.push(commitOf(4, written(BUDGET, 2)), commitOf(5, removed(BUDGET, 2)));
  const head = moves.git.head;
  moves.git.head = async () => commitOf(3).sha;
  f.fireWorkspace("orbit-sync:pulling", { before: commitOf(3).sha, target: commitOf(5).sha });
  assert.deepEqual(shown(), [BUDGET, PLAN], "until the commits of the pull have been read");
  await moves.refresh();
  assert.deepEqual(shown(), [BUDGET, WORK]);
  await f.service.updateTask(budget.id, { title: "Read this year's budget" });
  await f.service.taskFiles.repairRelations();
  assert.deepEqual(stored(), [BUDGET, PLAN], "nothing is stored while the files land");
  moves.git.head = head;
  f.fireWorkspace("orbit-sync:pulled", { before: commitOf(3).sha, after: commitOf(5).sha });
  await moves.refresh();
  await f.service.taskFiles.repairRelations();
  assert.deepEqual([shown(), stored()], [[BUDGET, WORK], [BUDGET, WORK]]);
});

test("the new place of a page that a colleague moved is stored seconds after the pull, and a repair that falls into the next pull is made up for", async t => {
  const f = await linkedTask(t, { [PLAN]: "Plan\n" }, PLAN), history = [commitOf(1, written(PLAN, 1))], { git, moves } = movesOf(t, f, history);
  let head = commitOf(1).sha;
  Object.assign(git, { head: async () => head });
  moves.onChange = () => f.fireWorkspace("orbit-moves:changed");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pass = async ms => { for (let left = ms; left > 0; left -= 100) { t.mock.timers.tick(100); await turns(6); } };
  const pull = async (change, ms) => {
    history.push(commitOf(history.length + 1, change));
    const before = head, { sha: after } = history.at(-1);
    f.fireWorkspace("orbit-sync:pulling", { before, target: after });
    await pass(ms);
    head = after;
    f.fireWorkspace("orbit-sync:pulled", { before, after });
  };
  f.service.listen();
  await moves.start();
  f.drop(PLAN);
  f.put(WORK, "Plan\n");
  await pull(renamed(PLAN, WORK), 100);
  await pass(2000);
  assert.deepEqual([f.shown(), f.stored()], [[WORK], [PLAN]]);
  await pull(written(BUDGET, 3), 1000);
  assert.deepEqual(f.stored(), [PLAN], "nothing is stored while files land");
  await pass(3000);
  assert.deepEqual(f.stored(), [WORK]);
});

test("a task follows the link in its note that Obsidian rewrote when the page moved, when Git has never seen the page", async t => {
  for (const [link, history] of [["../../../Work/Plan.md", null], ["Work/Plan.md", null], ["Work/Plan.md", [commitOf(1, written(BUDGET, 1))]]]) {
    const f = await linkedTask(t, { "Notes/Plan.md": "Plan\n" }, "Notes/Plan.md");
    if (history) await movesOf(t, f, history).moves.start();
    f.drop("Notes/Plan.md");
    f.put("Work/Plan.md", "Plan\n");
    f.write(raw => raw.replace("(../../../Notes/Plan.md)", `(${link})`));
    await f.settle();
    assert.deepEqual([f.shown(), f.stored()], [["Work/Plan.md"], ["Work/Plan.md"]], link);
  }
});

async function parentAndChild(t) {
  const f = workspaceFixture({}, { actor: "alice" }), [A, B] = [memberPath("alice"), memberPath("bob")];
  const parent = (await f.service.createTask({ title: "Launch", assignees: ["alice"] })).id;
  f.as("bob");
  const child = (await f.service.createTask({ title: "Write the text", assignees: ["bob"], parentId: parent })).id;
  const own = (await f.service.createTask({ title: "Bob's own work", assignees: ["bob"] })).id;
  t.after(() => f.service.dispose());
  const place = (service, id) => { const { depth, childIds, progress, values } = service.get(id); return [depth, childIds, progress.total, values.parentId]; };
  return Object.assign(f, {
    A, B, parent, child, own, place: id => place(f.service, id),
    look: async edit => { edit?.(); await f.service.scan(); await f.service.quiet(); assert.deepEqual(f.service.quarantined().map(q => q.path).filter(p => p === B), [], "bob's note is not set aside"); },
    async restarted() {
      const again = workspaceFixture(Object.fromEntries(f.files), { actor: "bob" });
      t.after(() => again.service.dispose());
      await again.service.scan();
      return { service: again.service, place: id => place(again.service, id) };
    },
  });
}

test("a member's note stays editable when a colleague removes the parent of one of its tasks", async t => {
  const f = await parentAndChild(t), note = f.files.get(f.B);
  assert.deepEqual([f.place(f.parent), f.place(f.child)], [[0, [f.child], 1, ""], [1, [], 0, f.parent]]);
  const whole = f.files.get(f.A);
  await f.look(() => f.put(f.A, personal.removeBlocks(whole, [f.parent]).raw));
  assert.deepEqual(f.place(f.child), [0, [], 0, f.parent], "the subtask stands at the top and keeps its stored parent");
  await f.service.taskFiles.repairRelations();
  await f.look(() => f.put(f.A, whole));
  assert.deepEqual([f.place(f.parent), f.place(f.child)], [[0, [f.child], 1, ""], [1, [], 0, f.parent]], "it hangs under its parent again");
  assert.ok(f.files.get(f.B) === note, "nothing was written into bob's note meanwhile");
  await f.look(() => f.put(f.A, personal.removeBlocks(whole, [f.parent]).raw));
  await f.service.updateTask(f.own, { status: "in-progress" });
  await f.service.updateTask(f.child, { title: "Write a better text" });
  assert.equal(f.place(f.child)[3], f.parent, "an edit of the subtask keeps its stored parent");
  await f.service.updateTask(f.child, { parentId: "" });
  const next = await f.service.createTask({ title: "Bob's next task", assignees: ["bob"] });
  assert.deepEqual([f.service.get(f.own).values.status, f.service.get(f.child).values.title, f.place(f.child)[3], f.service.has(next.id)], ["in-progress", "Write a better text", "", true]);
});

test("a member keeps all tasks after a restart while the note with a parent of one of them is damaged", async t => {
  const f = await parentAndChild(t);
  f.put(f.A, f.files.get(f.A).replace('"version":1}', '"ver[Plan](../Plan.md)'));
  const { service, place } = await f.restarted();
  assert.deepEqual(service.quarantined().map(q => q.path), [f.A], "only the damaged note is set aside");
  assert.deepEqual([service.has(f.own), place(f.child)], [true, [0, [], 0, f.parent]]);
});

test("two members who make each other's task a subtask at once both keep their notes, and every device cuts the loop at the same task", async t => {
  const f = await parentAndChild(t), loop = f.files.get(f.A);
  await f.look(() => f.put(f.A, personal.updatePersonalTask(loop, f.parent, { parentId: f.child })));
  const [top, below] = [f.parent, f.child].sort(), expected = [[0, [below], 1], [1, [], 0]], { place } = await f.restarted();
  for (const of of [f.place, place]) assert.deepEqual([top, below].map(id => of(id).slice(0, 3)), expected);
  await f.service.updateTask(f.child, { parentId: "" });
  assert.deepEqual([f.place(f.child), f.place(f.parent)], [[0, [f.parent], 1, ""], [1, [], 0, f.child]], "one of the two edges is taken away by hand");
});

test("a loop of subtasks within one note does not lock the note", async t => {
  const f = await parentAndChild(t), [top, below] = [f.child, f.own].sort();
  await f.look(() => f.put(f.B, personal.updatePersonalTask(personal.updatePersonalTask(f.files.get(f.B), f.child, { parentId: f.own }), f.own, { parentId: f.child })));
  assert.deepEqual([f.place(top).slice(0, 2), f.place(below).slice(0, 2)], [[0, [below]], [1, []]]);
  await f.service.updateTask(f.own, { parentId: "" });
  assert.deepEqual([f.place(f.own).slice(0, 2), f.place(f.child).slice(0, 2)], [[0, [f.child]], [1, []]]);
});

test("a page that is a task hangs below its parent again when the note with the parent returns, and its own to-dos below it", async t => {
  const f = await parentAndChild(t), whole = f.files.get(f.A), page = newId(), path = "Notes/Launch text.md";
  const front = { orbit_kind: "document-task", orbit_document_id: page, orbit_author: "alice", orbit_assignees: ["alice"], orbit_parent_id: f.parent };
  await f.look(() => f.put(path, frontmatterNote(front, "# The text\n\n- [ ] Read it aloud\n")));
  const todo = f.service.list().find(r => r.source.path === path && r.nativeKind === "todo").id, places = () => [f.parent, page, todo].map(id => f.place(id).slice(0, 3));
  const hung = [[0, [f.child, page], 2], [1, [todo], 1], [2, [], 0]];
  assert.deepEqual(places(), hung);
  await f.look(() => f.put(f.A, personal.removeBlocks(whole, [f.parent]).raw));
  assert.deepEqual([f.place(page)[0], f.place(page)[3]], [0, f.parent], "it stands at the top and keeps its stored parent");
  await f.look(() => f.put(f.A, whole));
  assert.deepEqual(places(), hung);
});

test("the store folders are verified once per layout until something under the store is removed", async () => {
  const f = workspaceFixture();
  f.service.listen();
  await f.service.ensureStore();
  const checked = f.counts.exists;
  await f.service.ensureStore();
  assert.equal(f.counts.exists, checked);
  f.fire("delete", new TFolder(f.place("history")));
  await f.service.ensureStore();
  assert.ok(f.counts.exists > checked);
});

test("a history record renamed from its temporary name causes no repair, no relinking and no announcement", async () => {
  const f = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n" });
  f.service.listen();
  await f.service.scan();
  const generation = f.service.vaultGeneration, events = f.changes().length;
  const record = `${f.place("history")}/2026-11/11111111-1111-4111-8111-111111111111.json`;
  f.service.historyStore.stale = false;
  f.fire("create", { path: `${record}.tmp`, extension: "tmp" });
  f.fire("rename", { path: record, extension: "json" }, `${record}.tmp`);
  assert.equal(f.service.historyStore.stale, true, "an event in the history folders makes the reader list them again");
  assert.equal(f.service.vaultGeneration, generation);
  assert.equal(f.service.taskFiles.repairTimer, null);
  assert.equal(f.changes().length, events);
});

test("vault events, each scan and the end of the service reach the parts that own the whiteboard and the task pages", async () => {
  const clock = createClock(), done = { version: 1, id: newId(), owner: "alice", title: "Finished", status: "done", assignees: ["alice"], editors: [], permission: "team", priority: "none" };
  const f = workspaceFixture({ [memberPath("alice")]: frontmatterNote({ Owner: "alice", orbit_kind: "personal-tasks" }, personal.appendTask("", done, "")) }, { clock }), { boards, taskFiles } = f.service;
  f.service.listen();
  await f.service.scan();
  assert.ok(taskFiles.repairTimer, "the first scan found a finished task in the member's page");
  const peer = boards.boardFolder() + "/bob--22222222-2222-4222-8222-222222222222.jsonl", told = () => f.events.filter(event => event.name === "orbit-board-layout:changed").length;
  for (const [index, kind] of ["create", "modify"].entries()) {
    f.put(peer, JSON.stringify({ id: done.id, x: index, y: 1, at: "2026-11-21T10:00:00.000Z" }) + "\n");
    f.fire(kind, f.objects.get(peer));
    await clock.advance(300);
    assert.equal(told(), index + 1, kind);
  }
  f.fire("modify", f.objects.get(peer));
  f.service.dispose();
  assert.deepEqual([boards.boardTimer, taskFiles.repairTimer], [null, null]);
});

test("the tasks of a page that is moved into an archive count as archived at once, and no longer when the page is back", async () => {
  const f = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n" });
  f.service.listen();
  await f.service.scan();
  const [{ id }] = f.service.list(), raw = f.files.get("Notes/a.md"), known = () => [f.service.has(id), f.service.archivedIds.has(id)];
  f.drop("Notes/a.md");
  f.put("Archive/a.md", raw);
  f.fire("rename", f.objects.get("Archive/a.md"), "Notes/a.md");
  assert.deepEqual(known(), [false, true]);
  f.drop("Archive/a.md");
  f.put("Notes/a.md", raw);
  await f.service.scan();
  assert.deepEqual(known(), [true, false]);
  f.service.dispose();
});

test("a task page that cannot be read since the start keeps its card's place and its relations: the last session knew it", async () => {
  const id = newId(), path = "Notes/launch.md", at = "2026-11-21T10:00:00.000Z", before = workspaceFixture({ [path]: frontmatterNote({ Owner: "alice", orbit_kind: "document-task", orbit_document_id: id }, "# Launch\n") });
  await before.service.scan();
  const task = await before.service.createTask({ title: "Beside it", related: [id] });
  await before.service.setBoardLayout({ nodes: [{ id, x: 40, y: 40, at }] });
  await before.service.quiet();
  await before.service.observation.flushHistory();
  await before.service.observation.flushBaseline();
  before.service.dispose();
  const f = workspaceFixture({}, { files: before.files, stats: before.stats });
  f.put(path, f.files.get(path) + "\n<<<<<<< HEAD\none\n=======\ntwo\n>>>>>>> theirs\n");
  await f.service.scan();
  await f.service.quiet();
  await f.service.scan();
  assert.deepEqual([f.service.quarantined().map(entry => entry.path), f.service.has(id)], [[path], false]);
  assert.deepEqual(f.service.get(task.id).relatedIds, [id]);
  await f.service.setBoardLayout({ nodes: [] });
  assert.deepEqual((await f.service.boardLayout()).nodes.map(node => node.id), [id]);
  f.service.dispose();
});

test("discussion projections list the comments again only after the journal or the records changed", async () => {
  const f = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n" });
  await f.service.scan();
  await f.service.syncDiscussionProjections();
  const listed = f.counts.comments;
  await f.service.syncDiscussionProjections();
  assert.equal(f.counts.comments, listed);
  f.service.projectDiscussionsAgain();
  await f.service.syncDiscussionProjections();
  assert.equal(f.counts.comments, listed + 1, "Identity's reset after a failed projection still forces a pass");
});

test("the first scan never waits for the history read of archived items", async () => {
  const f = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n" });
  f.service.historyStore.removedItems = () => new Promise(() => {});
  await f.service.start();
  assert.equal(f.service.list().length, 1);
});

test("the workspace publishes to the app's change bus only when one exists, and never creates it", async () => {
  const f = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n" });
  delete f.app[CHANGES_KEY];
  await f.service.scan();
  f.put("Notes/a.md", "- [x] Alpha @alice\n");
  await f.service.scan();
  assert.equal(f.app[CHANGES_KEY], undefined);
  assert.equal(f.changes().length, 2, "the workspace event still carries every change");
});

test("a roster change parses again only the notes that name people, and reads no other note", async () => {
  const f = workspaceFixture({ "Notes/plain.md": "- [ ] Plain task\n", "Notes/named.md": "- [ ] Named task @{Carol C}\n" });
  await f.service.scan();
  const task = f.service.list().find(record => record.source.path === "Notes/named.md");
  assert.deepEqual(task.assignees, []);
  const reads = f.readsOf("Notes/"), plain = f.counts.parses.get("Notes/plain.md"), named = f.counts.parses.get("Notes/named.md");
  f.setMembers([{ id: "alice", label: "Alice A" }, { id: "bob", label: "Bob B" }, { id: "carol", label: "Carol C" }]);
  await f.service.scan();
  assert.equal(f.counts.parses.get("Notes/plain.md"), plain, "a note that names nobody keeps its parse");
  assert.equal(f.counts.parses.get("Notes/named.md"), named + 1, "a note that names people is parsed with the new roster");
  assert.equal(f.readsOf("Notes/"), reads + 1, "only that note is read");
  assert.deepEqual(f.service.get(task.id).assignees, ["carol"]);
  assert.deepEqual(f.changes().at(-1).payload.records, { changed: [task.id], removed: [], headsOnly: [] }, "a roster change still names its delta");
});

test("a restart with another roster restores every note and verifies only those that name people", async () => {
  const files = new Map(), stats = new Map();
  const first = workspaceFixture({ "Notes/plain.md": "- [ ] Plain task\n", "Notes/named.md": "- [ ] Named task @bob\n" }, { files, stats });
  await first.service.start();
  await first.service.writeSourceCache();
  first.service.dispose();
  await turns(5);
  const second = workspaceFixture({}, { files, stats, members: [{ id: "alice", label: "Alice A" }] });
  await second.service.start();
  assert.equal(second.changes()[0].payload.restored, true);
  assert.equal(second.readsOf("Notes/plain.md"), 0);
  assert.equal(second.readsOf("Notes/named.md"), 1);
});

test("a note renamed to a name that is not Markdown leaves the index", async () => {
  const f = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n", "Notes/b.md": "- [ ] Beta @alice\n" });
  f.service.listen();
  await f.service.scan();
  const raw = f.files.get("Notes/b.md");
  f.drop("Notes/b.md");
  f.put("Notes/b.txt", raw);
  const generation = f.service.vaultGeneration;
  f.fire("rename", f.objects.get("Notes/b.txt"), "Notes/b.md");
  assert.ok(f.service.vaultGeneration > generation, "a Markdown rename dates what follow() found");
  assert.deepEqual(f.service.list().map(record => record.values.title), ["Alpha"]);
  assert.deepEqual(f.changes().at(-1).payload.records.removed.length, 1);
  f.service.dispose();
});

test("a whiteboard save cannot change accounts in the queue or while creating the layout folder", async t => {
  const f = workspaceFixture();
  t.after(() => f.service.dispose());
  const nodes = [{ id: newId(), x: 32, y: 96, at: new Date().toISOString() }];
  const gate = deferred();
  f.service.boards.boardQueue = gate.promise;
  const write = f.service.setBoardLayout({ nodes });
  f.as("bob");
  gate.resolve();
  await assert.rejects(write, /Identity changed/);
  assert.equal(f.writes.length, 0);
  f.as("alice");
  const ensure = f.service.ensureFolder.bind(f.service);
  f.service.ensureFolder = async p => { await ensure(p); f.as("bob"); };
  await assert.rejects(f.service.setBoardLayout({ nodes }), /Identity changed/);
  assert.equal(f.writes.length, 0);
});

test("a whiteboard move waits for an unreadable device instead of treating it as an empty layout", async t => {
  const f = workspaceFixture();
  t.after(() => f.service.dispose());
  const peer = f.service.boards.boardFolder() + "/bob--22222222-2222-4222-8222-222222222222.jsonl";
  const id = newId(), at = new Date().toISOString();
  f.put(peer, JSON.stringify({ id, x: 88, y: 96, at }));
  f.failures.read.set(peer, new Error("Busy layout"));
  const nodes = [{ id, x: 200, y: 96, at, base: null }];
  await assert.rejects(f.service.setBoardLayout({ nodes }), /Busy layout/);
  assert.equal(f.writes.length, 0);
  f.failures.read.delete(peer);
  const result = await f.service.setBoardLayout({ nodes });
  assert.equal(result.changed, false);
  assert.equal(result.conflicts[0].current.x, 88);
});

test("a whiteboard save checks the team's positions after preparing the layout folder", async t => {
  const f = workspaceFixture();
  t.after(() => f.service.dispose());
  const peer = f.service.boards.boardFolder() + "/bob--22222222-2222-4222-8222-222222222222.jsonl";
  const id = newId(), at = new Date().toISOString();
  const ensure = f.service.ensureFolder.bind(f.service);
  f.service.ensureFolder = async p => {
    await ensure(p);
    f.put(peer, JSON.stringify({ id, x: 88, y: 96, at }));
    f.service.boards.boardFileChanged(peer);
  };
  await f.service.setBoardLayout({ nodes: [{ id, x: 200, y: 96, at, base: null }] });
  assert.equal(f.writes.length, 0);
  assert.equal((await f.service.boardLayout()).nodes[0].x, 88);
});

test("the whiteboard layout reads each device file once until it changes, and a save folds without reading the peers again", async () => {
  const boardLayout = require("../board-layout");
  const f = workspaceFixture();
  f.service.listen();
  const folder = `${f.place("boards")}/default`, bob = `${folder}/${boardLayout.fileName("bob", "22222222-2222-4222-8222-222222222222")}`;
  const taskA = newId(), taskB = newId();
  f.put(bob, boardLayout.serialize([{ id: taskA, x: 1, y: 2, at: "2026-11-20T10:00:00.000Z" }]));
  f.put(`${folder}/carol--33333333-3333-4333-8333-333333333333.jsonl`, boardLayout.serialize([{ id: taskB, x: 5, y: 6, at: "2026-11-20T10:00:00.000Z" }]));
  const boardReads = () => f.reads.filter(p => p.startsWith(folder)).length;
  const first = await f.service.boardLayout();
  assert.equal(first.nodes.length, 2);
  const afterFirst = boardReads();
  const again = await f.service.boardLayout();
  assert.equal(boardReads(), afterFirst, "an unchanged fold reads no device file");
  assert.equal(again.revision, first.revision);
  await f.service.setBoardLayout({ nodes: [{ id: taskA, x: 9, y: 9, at: "2026-11-21T10:00:00.000Z" }] });
  assert.equal(boardReads(), afterFirst, "a save reads no peer file again");
  const moved = await f.service.boardLayout();
  assert.equal(moved.nodes.find(entry => entry.id === taskA).x, 9);
  assert.ok(moved.revision > first.revision);
  f.put(bob, boardLayout.serialize([{ id: taskA, x: 3, y: 3, at: "2026-11-22T10:00:00.000Z" }]));
  f.fire("modify", f.objects.get(bob));
  const synced = await f.service.boardLayout();
  assert.equal(boardReads(), afterFirst + 1, "only the device file that changed is read again");
  assert.equal(synced.nodes.find(entry => entry.id === taskA).x, 3);
  f.failures.read.set(bob, Object.assign(new Error("ENOENT"), { code: "ENOENT" }));
  f.fire("modify", f.objects.get(bob));
  const gone = await f.service.boardLayout();
  assert.equal(gone.nodes.some(entry => entry.id === taskB), true, "a device file that went away mid-sync is skipped");
  f.failures.read.delete(bob);
  const back = await f.service.boardLayout();
  assert.equal(back.nodes.find(entry => entry.id === taskA).x, 3, "and counts again at the next fold");
  f.service.dispose();
});

test("after a history flush the next change compares projections without rebuilding the baseline's", async () => {
  const entries = {};
  for (let index = 0; index < 20; index++) entries[`Notes/n${String(index).padStart(2, "0")}.md`] = `- [ ] Task ${index} @alice\n`;
  const f = workspaceFixture(entries);
  await f.service.scan();
  await f.service.quiet();
  f.put("Notes/n00.md", "- [x] Task 0 @alice\n");
  await f.service.scan();
  await f.service.quiet();
  await f.service.observation.flushHistory();
  let rebuilt = 0;
  const projection = f.service.observation.projection.bind(f.service.observation);
  f.service.observation.projection = record => { if (!f.service.observation.projections.has(record)) rebuilt++; return projection(record); };
  f.put("Notes/n01.md", "- [x] Task 1 @alice\n");
  await f.service.scan();
  await f.service.quiet();
  assert.ok(f.service.observation.flushPlan, "the change waits for a flush");
  assert.ok(rebuilt <= 2, `only the changed item is projected again (${rebuilt})`);
});

test("a member task note is validated, identities and block limits included, before it is written", async () => {
  const f = workspaceFixture();
  await f.service.createTask({ title: "Kept" });
  const member = memberPath("alice"), before = f.files.get(member);
  f.failures.parse = (filePath, raw) => filePath === member && raw.includes("Too large");
  await assert.rejects(f.service.createTask({ title: "Too large" }), /exceeds 64 KiB/);
  assert.equal(f.files.get(member), before, "nothing was written");
});

test("a pending history flush never keeps a Node process alive", async () => {
  const f = workspaceFixture();
  const one = await f.service.createTask({ title: "Task one" });
  await f.service.quiet();
  await pendingObservation(f, one.id);
  assert.equal(f.service.observation.flushPlan.timer.hasRef(), false);
  f.service.dispose();
});

test("invalid task fields are refused with catalog messages", async () => {
  const f = workspaceFixture();
  const catalog = require("../../orbit-core/locales/collab/store.js");
  for (const [values, message] of [[{ title: "x", labels: "not a list" }, "Invalid labels."], [{ title: "x", due: 5 }, "Invalid due."], [{ title: "x", blockedBy: [5] }, "Invalid blockedBy."]]) {
    await assert.rejects(f.service.createTask(values), error => error.message === message && typeof catalog[message] === "string");
  }
});

test("every reason why the store refuses to change a task has a Chinese sentence in the tables that the Board loads", () => {
  const known = Object.assign({}, ...["collab/task-refusals", "collab/board-tasks", "collab/board-links", "collab/board-view", "collab/common", "shared/tasks"].map(name => require(`../../orbit-core/locales/${name}.js`)));
  const steps = [
    "assertWrite", "assertActor", "assertEditorClean", "assertSourceEditor", "indexReady", "refreshSource", "validateRelations",
    "_updateTask", "writeManaged", "updateDocument", "_toggleTask", "computeTasksApiToggle",
  ];
  const prototype = Object.getPrototypeOf(workspaceFixture().service);
  const reasons = [...new Set(steps.flatMap(name => {
    assert.equal(typeof prototype[name], "function", name);
    return [...String(prototype[name]).matchAll(/(?:(?:fail|memberError)\((?:t\()?|Msg: |requireFile\([^"]+, |refreshSource\(rec, )"((?:[^"\\]|\\.)+)"/g)].map(match => match[1]);
  }))];
  assert.ok(reasons.length > 35, String(reasons.length));
  assert.deepEqual(reasons.filter(reason => !/[\u3400-\u9fff]/.test(known[reason] || "")), []);
});

test("the source cache is written after edits pause, and at the latest ten minutes after the first unsaved change", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  const f = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n" });
  await f.service.scan();
  const cachePath = f.service.sourceCachePath(), written = () => f.writes.filter(p => p === cachePath).length;
  t.mock.timers.tick(30000); await turns(5);
  assert.equal(written(), 1, "a pause of 30 s writes the cache");
  for (let second = 0; second < 600; second += 20) {
    f.put("Notes/a.md", `- [ ] Alpha ${second} @alice\n`);
    await f.service.scan();
    t.mock.timers.tick(20000); await turns(5);
  }
  assert.equal(written(), 2, "steady edits write the cache once in ten minutes");
  f.service.dispose();
});

test("views re-read a record after a move only when the move changed where one of its documents is", async () => {
  const f = workspaceFixture({ "Notes/old.md": "# Old\n" });
  f.service.listen();
  const linked = await f.service.createTask({ title: "Linked" });
  const plain = await f.service.createTask({ title: "Plain" });
  await f.service.updateTask(linked.id, { links: ["Notes/old.md"] }, { expectedHeads: f.service.get(linked.id).heads });
  await f.service.quiet();
  f.put("Notes/new.md", "# Old\n");
  f.plugin.moves = { whereabouts: p => (p === "Notes/old.md" ? { state: "moved", at: "Notes/new.md" } : { state: "gone", at: null }) };
  f.events.length = 0;
  f.fireWorkspace("orbit-moves:changed");
  const [event] = f.changes();
  assert.deepEqual(event.payload.records, { changed: [linked.id], removed: [], headsOnly: [] });
  assert.ok(!event.payload.records.changed.includes(plain.id));
  assert.deepEqual(f.service.get(linked.id).values.links, ["Notes/new.md"]);
  f.events.length = 0;
  f.fireWorkspace("orbit-moves:changed");
  assert.equal(f.changes().length, 0, "a move that changes no document path tells no view");
  f.service.dispose();
});

test("archived items that the history names after the first scan are announced once", async () => {
  const f = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n" });
  const gone = newId();
  const removed = deferred();
  f.service.historyStore.removedItems = () => removed.promise;
  await f.service.start();
  const events = f.changes().length;
  removed.resolve({ archived: new Set([gone]), deleted: new Set() });
  await turns(10);
  const last = f.changes().at(-1);
  assert.equal(f.changes().length, events + 1);
  assert.equal(last.payload.archived, true);
  assert.ok(f.service.archivedIds.has(gone));
});

test("a quarantined note is read and parsed again on every scan, so its message stays exact", async () => {
  const f = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n", "Notes/bad.md": "---\norbit_document_id: not-an-id\n---\nBody\n" });
  await f.service.scan();
  assert.deepEqual(f.service.quarantined().map(entry => entry.path), ["Notes/bad.md"]);
  const reads = f.readsOf("Notes/bad.md");
  await f.service.scan();
  assert.equal(f.readsOf("Notes/bad.md"), reads + 1);
  assert.equal(f.readsOf("Notes/a.md"), 1, "a note that indexed cleanly is not read again");
});

test("a member task list whose task data line is damaged is set aside with that line, keeps its last tasks, and is read again on a recheck", async () => {
  const f = workspaceFixture();
  const task = await f.service.createTask({ title: "Task one" });
  await f.service.quiet();
  const member = memberPath("alice"), good = f.files.get(member), lines = good.split("\n");
  const marker = lines.findIndex(line => line.startsWith("<!-- orbit-task:{"));
  f.files.set(member, lines.map((line, index) => (index === marker ? `${line.slice(0, 40)}[2026-10-24](../../Notes/a.md)` : line)).join("\n"));
  f.objects.get(member).stat.mtime += 1;
  await f.service.scan();
  const [held] = f.service.setAside();
  assert.deepEqual(f.service.quarantined().map(entry => entry.path), [member]);
  assert.deepEqual([held.path, held.stage, held.line], [member, "parse", marker + 1]);
  assert.match(held.message, /metadata delimiter/);
  assert.equal(f.service.get(task.id)?.values.title, "Task one", "the tasks read last stay");
  f.files.set(member, good);
  await f.service.recheck();
  assert.deepEqual(f.service.quarantined(), []);
});

test("the clean-up of a task that a merge left in two notes removes a copy only when no word people wrote would go with it", async () => {
  const live = memberPath("alice"), page = live.replace("任务与待办.md", "已完成任务 2026 Q3.md"), id = "00000001-0000-4000-8000-000000000001", at = "2026-08-01T00:00:00.000Z";
  const data = { version: 1, id, owner: "alice", title: "Collect the numbers", status: "done", assignees: ["alice"], editors: [], permission: "team", priority: "none", createdAt: at, updatedAt: at };
  const note = description => frontmatterNote({ Owner: "alice", orbit_kind: "personal-tasks" }, personal.appendTask("", data, description));
  for (const [inPage, kept] of [["Numbers of the first week.\n\nResult: 412 sign-ups.", true], ["Numbers of the first week.", false]]) {
    const f = workspaceFixture({ [live]: note("Numbers of the first week."), [page]: note(inPage) });
    await f.service.scan();
    await f.service.taskFiles.tidyTaskFiles({ now: Date.parse("2026-12-22T00:00:00Z") });
    assert.equal(f.files.get(page).includes(id), kept, inPage);
    assert.equal(f.files.get(page).includes("412 sign-ups"), kept, inPage);
    assert.ok(f.files.get(live).includes(id));
    assert.deepEqual(f.service.setAside().map(entry => [entry.path, entry.stage]), kept ? [[page, "duplicate-id"]] : [], "a page that keeps its copy stays set aside and is named");
    f.service.dispose();
  }
});

test("a flush whose plan a later scan replaced does nothing", async () => {
  const f = workspaceFixture();
  const one = await f.service.createTask({ title: "Task one" });
  await f.service.quiet();
  await pendingObservation(f, one.id);
  const superseded = f.service.observation.flushPlan;
  const member = memberPath("alice");
  f.put(member, personal.updatePersonalTask(f.files.get(member), one.id, { title: "Typed a third time" }));
  await f.service.scan();
  await f.service.quiet();
  const current = f.service.observation.flushPlan;
  assert.notEqual(current, superseded);
  const writes = f.writes.length;
  await f.service.observation.flushHistory({ plan: superseded });
  assert.equal(f.service.observation.flushPlan, current);
  assert.equal(f.writes.length, writes);
  f.service.dispose();
});

test("qa-18: a task field that fails validation is refused as INVALID_ARGUMENT, so the bridge reports the code its reference documents", async () => {
  const f = workspaceFixture();
  for (const values of [{ title: "x".repeat(301) }, { title: "two\nlines" }, { title: "Task", status: "someday" }, { title: "Task", due: "2026-13-40" }]) {
    await assert.rejects(f.service.createTask(values), error => error.code === "INVALID_ARGUMENT", JSON.stringify(values).slice(0, 60));
  }
  const task = await f.service.createTask({ title: "Task one" });
  assert.ok(task.id);
  f.service.dispose();
});

test("the whiteboard drops a position only for a task known to be gone on this device: never while the journal holds anything, never for a held or an archived task", async () => {
  const f = workspaceFixture({ "Notes/a.md": "- [ ] Alpha @alice\n" });
  const deleted = newId(), archived = newId(), held = newId(), at = "2026-11-21T10:00:00.000Z";
  await f.service.setBoardLayout({ nodes: [deleted, archived, held].map((id, index) => ({ id, x: index, y: index, at })) });
  await f.service.scan();
  f.service.archivedIds.add(archived);
  const journal = f.service.plugin.journal, ownHeld = journal.held.bind(journal), ownRecord = journal.heldRecord.bind(journal);
  const heldEntry = { key: "task/" + held, kind: "task", id: held, hold: "newer", reason: "A newer Orbit build wrote this change." };
  journal.heldRecord = (kind, id) => kind === "task" && id === held ? heldEntry : ownRecord(kind, id);
  journal.held = () => ({ records: [heldEntry], files: [], ignored: [] });
  await f.service.setBoardLayout({ nodes: [] });
  const ids = async () => (await f.service.boardLayout()).nodes.map(node => node.id).sort();
  assert.deepEqual(await ids(), [archived, deleted, held].sort(), "while the journal holds a record no position goes");
  journal.held = ownHeld;
  await f.service.setBoardLayout({ nodes: [] });
  assert.deepEqual(await ids(), [archived, held].sort(), "the deleted task's position goes; the held and the archived task keep theirs");
  f.service.dispose();
});

const BOBS = memberPath("bob"), CALL = "00000001-0000-4000-8000-000000000001", ROOM = "00000002-0000-4000-8000-000000000002";
const bobsNote = (over = {}) => frontmatterNote({ Owner: "bob" }, [[CALL, "Call the printer"], [ROOM, "Book the room"]].reduce((raw, [id, title]) => personal.appendTask(raw, {
  version: 1, id, owner: "bob", title, status: "todo", assignees: ["bob"], editors: [], permission: "team", priority: "none",
  createdAt: "2026-12-01T08:00:00.000Z", createdBy: "bob", updatedAt: "2026-12-01T08:00:00.000Z", updatedBy: "bob", ...(id === CALL ? over : {}),
}), ""));
const tick = raw => raw.replace("- [ ] Call the printer", "- [x] Call the printer");
const taskIn = (raw, id = CALL) => { const task = personal.parsePersonalTasks(raw).tasks.find(entry => entry.data.id === id); return [task.data.status, task.checkbox, task.section, task.data.updatedBy]; };

async function taskDevice(login, { sync = "synced", ...options } = {}) {
  const f = workspaceFixture(options.files ? {} : { [BOBS]: bobsNote() }, {
    actor: login, members: [{ id: "alice" }, { id: "bob" }, { id: "carol" }], ...options,
    plugins: sync ? { "orbit-sync": { api: { pause() {}, resume() {}, status: () => ({ state: sync, paused: null }) } } } : {},
  });
  f.service.listen();
  const settled = async () => { await turns(120); await f.service.quiet(); };
  const pull = async (raw, { failed = false } = {}) => {
    const lists = { added: [], modified: [BOBS], deleted: [] };
    f.fireWorkspace("orbit-sync:pulling", { before: "1", target: "2", ...lists });
    if (!failed) f.put(BOBS, raw);
    f.fireWorkspace("orbit-sync:pulled", failed ? { before: "1", after: "1", added: [], modified: [], deleted: [], changed: [] } : { before: "1", after: "2", ...lists, changed: [BOBS] });
    await settled();
  };
  if (!options.files) await f.service.scan();
  await settled();
  return { ...f, pull, settled, note: () => f.files.get(BOBS), task: id => taskIn(f.files.get(BOBS), id) };
}
const minutes = async (t, count, ...devices) => { for (let step = 0; step < count * 4; step++) { t.mock.timers.tick(15000); for (const device of devices) await device.settled(); } };
const clockAt = (t, at) => t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse(at) });

test("a box ticked by hand is brought into the task by the device it was ticked on; the devices that pull the note write nothing into it", async t => {
  clockAt(t, "2026-12-22T09:00:00Z");
  const [bob, alice, carol] = [await taskDevice("bob"), await taskDevice("alice"), await taskDevice("carol")], ticked = tick(bob.note());
  bob.put(BOBS, ticked);
  for (const device of [alice, carol]) await device.pull(ticked);
  await bob.service.scan();
  assert.deepEqual(bob.task(), ["done", "x", "done", "bob"]);
  await minutes(t, 10, alice, carol);
  for (const device of [alice, carol]) {
    assert.equal(device.note(), ticked, "the note as it arrived");
    assert.deepEqual(device.service.setAside(), []);
    await device.service.updateTask(ROOM, { status: "in-progress" });
    assert.deepEqual([device.task(ROOM).slice(0, 3), device.task().slice(0, 3)], [["in-progress", " ", "in-progress"], ["todo", "x", "todo"]], "other tasks of the note stay editable, and the tick stays");
    await device.pull(bob.note());
    assert.equal(device.note(), bob.note());
    assert.equal(device.service.get(CALL).values.status, "done");
    device.service.dispose();
  }
  bob.service.dispose();
});

test("two boxes ticked in a colleague's note are finished by the member who ticked them, not by the owner who pulled them", async () => {
  const alice = await taskDevice("alice"), bob = await taskDevice("bob");
  const ticked = tick(alice.note()).replace("- [ ] Book the room", "- [x] Book the room，周五前");
  alice.put(BOBS, ticked);
  await bob.pull(ticked);
  await alice.service.scan();
  assert.deepEqual([alice.task(), alice.task(ROOM)], [["done", "x", "done", "alice"], ["done", "x", "done", "alice"]]);
  assert.equal(bob.note(), ticked);
  await bob.pull(alice.note());
  assert.equal(bob.note(), alice.note());
  await bob.service.updateTask(ROOM, { title: "Book room 2" });
  await alice.pull(bob.note());
  assert.match(alice.note(), /^- \[x\] Book room 2，周五前 \^orbit-/m);
  alice.service.dispose();
  bob.service.dispose();
});

test("a tick whose own device never finishes it is finished by the note owner's device after two minutes, and by no other", async t => {
  clockAt(t, "2026-12-22T09:00:00Z");
  const [late, early, alice] = [await taskDevice("bob"), await taskDevice("bob"), await taskDevice("alice")], ticked = tick(late.note());
  for (const device of [late, early, alice]) await device.pull(ticked);
  await minutes(t, 1.5, late, early, alice);
  assert.equal(late.note(), ticked, "the device that was ticked on has two minutes");
  const finished = personal.updatePersonalTask(ticked, CALL, { status: "done", updatedBy: "alice" });
  await early.pull(finished);
  await minutes(t, 5, late, early, alice);
  assert.deepEqual(late.task(), ["done", "x", "done", "bob"]);
  assert.equal(early.note(), finished, "nothing is left to do once the finished task has arrived");
  assert.equal(alice.note(), ticked);
  for (const device of [late, early, alice]) device.service.dispose();
});

test("without a running Orbit Sync, which tells a pull from an edit, only the note's owner brings a tick into the task", async () => {
  for (const sync of [null, "off"]) for (const [login, expected] of [["bob", ["done", "x", "done", "bob"]], ["alice", ["todo", "x", "todo", "bob"]]]) {
    const device = await taskDevice(login, { sync });
    device.put(BOBS, tick(device.note()));
    await device.service.scan();
    assert.deepEqual(device.task(), expected, `${login}, Orbit Sync ${sync}`);
    device.service.dispose();
  }
});

test("a member who ticks a box and types on keeps every word and an editable note; the tick follows once the text is saved", async () => {
  const leaves = [], bob = await taskDevice("bob", { leaves }), ticked = tick(bob.note());
  bob.put(BOBS, ticked);
  leaves.push({ view: { file: bob.objects.get(BOBS), editor: { getValue: () => `${ticked}and more` } } });
  const announced = bob.changes().length;
  for (let scan = 0; scan < 4; scan++) await bob.service.scan();
  assert.deepEqual(bob.service.setAside(), []);
  assert.equal(bob.note(), ticked, "nothing is written under the text being typed");
  assert.ok(bob.changes().length <= announced + 1, "waiting scans announce nothing new");
  bob.put(BOBS, `${ticked}and more`);
  leaves.length = 0;
  await bob.service.scan();
  assert.deepEqual(bob.task(), ["done", "x", "done", "bob"]);
  assert.ok(bob.note().endsWith("and more"));
  await bob.service.updateTask(ROOM, { status: "done" });
  assert.deepEqual(bob.task(ROOM), ["done", "x", "done", "bob"]);
  bob.service.dispose();
});

test("a tick that waits for a passing problem is brought into the task when the problem is over, without another change to the note", async t => {
  clockAt(t, "2026-12-22T09:00:00Z");
  const bob = await taskDevice("bob"), { journal } = bob.plugin, errors = journal.errors.bind(journal);
  journal.errors = () => ["A journal file cannot be read."];
  bob.put(BOBS, tick(bob.note()));
  await bob.service.scan();
  await minutes(t, 3, bob);
  assert.deepEqual([bob.task(), bob.service.setAside()], [["todo", "x", "todo", "bob"], []]);
  journal.errors = errors;
  await minutes(t, 5, bob);
  assert.deepEqual(bob.task(), ["done", "x", "done", "bob"]);
  bob.service.dispose();
});

test("a write that never reaches the note is tried a few times and then left alone", async t => {
  clockAt(t, "2026-12-22T09:00:00Z");
  const bob = await taskDevice("bob"), intents = () => bob.writes.filter(p => p.startsWith(bob.place("history")) && p.endsWith(".tmp")).length;
  for (const broken of [() => { throw Object.assign(new Error("EPERM: operation not permitted"), { code: "EPERM" }); }, () => ""]) {
    const before = intents(), process = bob.app.vault.process;
    bob.app.vault.process = async (file, edit) => { edit(bob.files.get(file.path)); broken(); };
    bob.put(BOBS, tick(bob.note()));
    await bob.service.scan();
    await minutes(t, 30, bob);
    assert.ok(intents() > before, "it was tried");
    assert.ok(intents() - before <= 20, `${intents() - before} history records`);
    assert.deepEqual(bob.service.setAside(), []);
    bob.app.vault.process = process;
    bob.put(BOBS, bobsNote());
    await bob.service.scan();
  }
  bob.service.dispose();
});

test("a tick that Obsidian quit on is brought into the task after the next start", async t => {
  clockAt(t, "2026-12-22T09:00:00Z");
  const leaves = [], before = await taskDevice("bob", { leaves }), ticked = tick(before.note());
  before.put(BOBS, ticked);
  leaves.push({ view: { file: before.objects.get(BOBS), editor: { getValue: () => `${ticked}and more` } } });
  await before.service.scan();
  before.service.dispose();
  await before.settled();
  const after = await taskDevice("bob", { files: before.files, stats: before.stats });
  await after.service.start();
  assert.equal(after.note(), ticked);
  await minutes(t, 3, after);
  assert.deepEqual(after.task(), ["done", "x", "done", "bob"]);
  after.service.dispose();
});

test("two changes to one task that arrive in one pull never set the note aside", async () => {
  const alice = await taskDevice("alice"), started = personal.updatePersonalTask(alice.note(), CALL, { status: "in-progress" });
  await alice.pull(tick(started));
  assert.deepEqual([alice.service.setAside(), alice.task().slice(0, 3)], [[], ["in-progress", "x", "in-progress"]]);
  await alice.pull(tick(bobsNote()).replace('"status":"todo"', '"status":"in-review"'));
  assert.deepEqual(alice.service.setAside(), []);
  await alice.service.updateTask(ROOM, { status: "done" });
  alice.service.dispose();
});

test("a pull that failed brought nothing: a box ticked meanwhile is brought into the task at once; a file of an earlier pull that lands late did arrive", async () => {
  const [ticking, waiting] = [await taskDevice("alice"), await taskDevice("alice")], ticked = tick(ticking.note());
  await ticking.pull("", { failed: true });
  ticking.put(BOBS, ticked);
  await ticking.service.scan();
  assert.deepEqual(ticking.task(), ["done", "x", "done", "alice"]);
  waiting.put(BOBS, ticked);
  waiting.fireWorkspace("orbit-sync:pulled", { before: "2", after: "2", added: [], modified: [BOBS], deleted: [], changed: [BOBS] });
  await waiting.settled();
  assert.equal(waiting.note(), ticked);
  for (const device of [ticking, waiting]) device.service.dispose();
});

test("words typed into a task's line stay when its box is ticked; the date that the Tasks plugin adds to a ticked line goes", async () => {
  for (const [line, expected] of [["Call the printer after lunch", "Call the printer after lunch"], ["Call the printer ✅ 2026-12-22", "Call the printer"], ["Call him first ✅ 2026-12-22", "Call him first"]]) {
    const bob = await taskDevice("bob");
    bob.put(BOBS, bob.note().replace("- [ ] Call the printer", `- [x] ${line}`));
    await bob.service.scan();
    assert.ok(bob.note().includes(`\n- [x] ${expected} ^orbit-${CALL}\n`), line);
    assert.deepEqual(bob.task(), ["done", "x", "done", "bob"]);
    bob.service.dispose();
  }
});

test("a new title or another status changes only its own part of a task's line", () => {
  const change = (raw, patch) => /^- \[.\] .*(?= \^orbit-00000001)/m.exec(personal.updatePersonalTask(raw, CALL, patch))[0], ticked = tick(bobsNote());
  assert.equal(change(ticked, { title: "Call the new printer" }), "- [x] Call the new printer", "a box ticked by hand stays");
  assert.equal(change(ticked, { status: "in-progress" }), "- [ ] Call the printer");
  assert.equal(change(bobsNote({ title: "Checked ✅ 2026-11-30" }), { status: "done" }), "- [x] Checked ✅ 2026-11-30", "a date in the title is the title's");
});

test("checking an empty checkbox checks that item and leaves the item inside it as it was", async t => {
  const NOTE = "Notes/parent.md", f = workspaceFixture({ [NOTE]: "- [ ] \n  - [ ] Deliver\n" });
  t.after(() => f.service.dispose());
  await f.service.scan();
  const [parent, child] = f.service.list().sort((a, b) => a.source.line - b.source.line), updated = await f.service.updateTask(parent.id, { status: "done" }, { expectedHeads: parent.heads });
  assert.deepEqual([updated.id, updated.source.line, updated.values.status], [parent.id, 0, "done"]);
  assert.deepEqual([f.service.get(child.id)?.source.line, f.service.get(child.id)?.values.status], [1, "todo"]);
  assert.equal(f.files.get(NOTE), `- [x] ^orbit-${parent.id}\n  - [ ] Deliver\n`);
});

test("an item that cannot get an ID of its own is neither linked nor changed: the note stays as it is and Orbit still reads it", async t => {
  const NOTE = "Notes/example.md";
  for (const [text, reason] of [["- [ ] ~~~\n  work in progress\n", /still open/], ["- [ ] Ship\n  - [ ] Count\n  ^numbers\n", null]]) {
    const f = workspaceFixture({ [NOTE]: text });
    t.after(() => f.service.dispose());
    await f.service.scan();
    const [item] = f.service.list().sort((a, b) => a.source.line - b.source.line);
    for (const change of [() => f.service.pinTask(item.id, { expectedHeads: item.heads }), () => f.service.updateTask(item.id, { status: "done" })]) {
      const failure = await change().then(result => (result.source.stable ? null : new Error("reported as done without an ID")), error => error);
      if (reason) assert.match(String(failure?.message), reason);
      if (failure) assert.equal(f.files.get(NOTE), text);
      await f.service.scan();
      assert.deepEqual([f.service.quarantined(), f.service.list().length], [[], text.split("- [ ]").length - 1]);
      if (!failure) break;
    }
  }
});

test("a note open in Reading view takes a task edit after a pull changed it, and refuses one while newer text waits to be saved", async () => {
  const leaves = [], bob = await taskDevice("bob", { leaves }), pulled = bob.note().replace("Book the room", "Book the big room");
  const view = { file: bob.objects.get(BOBS), shown: bob.note(), getMode: () => "preview", getViewData: () => view.shown, editor: { getValue: () => bobsNote() } };
  leaves.push({ view });
  view.shown = pulled;
  await bob.pull(pulled);
  await bob.service.updateTask(CALL, { status: "done" });
  assert.deepEqual(bob.task(), ["done", "x", "done", "bob"]);
  view.shown = `${bob.note()}typed`;
  await assert.rejects(bob.service.updateTask(CALL, { status: "todo" }), /unsaved or newer text/);
  bob.service.dispose();
});

test("a note that another one of the same size and time replaced while Obsidian was closed is read again at the start", async () => {
  const files = new Map(), stats = new Map(), note = "Notes/a.md";
  const first = workspaceFixture({ [note]: "- [ ] Alpha @alice\n" }, { files, stats });
  await first.service.start();
  await first.service.writeSourceCache();
  first.service.dispose();
  await turns(5);
  files.set(note, "- [ ] Gamma @alice\n");
  stats.set(note, { ...stats.get(note), ctime: stats.get(note).ctime + 1 });
  const second = workspaceFixture({}, { files, stats });
  await second.service.start();
  assert.deepEqual(second.service.list().map(record => record.values.title), ["Gamma"]);
});
