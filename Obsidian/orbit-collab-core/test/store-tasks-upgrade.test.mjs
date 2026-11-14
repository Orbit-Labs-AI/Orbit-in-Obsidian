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
const core = require("../core");
const layout = require("../store-layout");
const personal = require("../personal-tasks");
const boardLayout = require("../board-layout");
const taskGraph = require("../task-graph");
const storePages = require("../store-pages");
const { moveStore } = require("../store-move");
const { packIndex, packBody, settleTimes } = require("../../orbit-core/collab/pack.js");
const { captureAnchor } = require("../../orbit-core/collab/comment-anchor.js");
const tally = require("../../orbit-core/collab/decisions-tally.js");

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const DAY_MS = 86400000;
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

  const service = new WorkspaceService(plugin);
  plugin.journal = new core.Journal({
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

function createJournalFixture(initialActor = "alice", extra = {}) {
  let actor = initialActor;
  let teamSettings = extra.team ?? { schema: 1, tieBreaker: "", decisionFormat: 2, decisionFormatBy: "alice", decisionFormatAt: "2026-10-01T00:00:00.000Z" };
  const files = extra.files instanceof Map ? extra.files : new Map(Object.entries(extra.files || {}));
  const folders = extra.folders instanceof Set ? extra.folders : new Set();
  const stats = extra.stats instanceof Map ? extra.stats : new Map();
  let tick = 1000;

  const adapter = {
    exists: async (p) => files.has(p) || folders.has(p) || [...files.keys()].some((k) => k.startsWith(`${p}/`)),
    read: async (p) => {
      if (!files.has(p)) throw new Error(`Missing ${p}`);
      return files.get(p);
    },
    write: async (p, text) => {
      files.set(p, text);
      stats.set(p, { size: Buffer.byteLength(text, "utf8"), mtime: ++tick });
    },
    remove: async (p) => {
      files.delete(p);
      stats.delete(p);
    },
    rename: async (from, to) => {
      const text = files.get(from);
      files.delete(from);
      stats.delete(from);
      files.set(to, text);
      stats.set(to, { size: Buffer.byteLength(text, "utf8"), mtime: ++tick });
    },
    mkdir: async (p) => { folders.add(p); },
    stat: async (p) => stats.get(p) || (files.has(p) ? { size: Buffer.byteLength(files.get(p), "utf8"), mtime: 1000 } : null),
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

  layout.setStoreRoot("Collaboration");
  layout.setLayout(2);

  const journal = new core.Journal({
    adapter,
    actor: () => actor,
    team: () => teamSettings,
    checkIgnore: async () => false,
    externalTask: extra.externalTask || (() => null),
    externalDocument: extra.externalDocument || (() => null),
  });

  return {
    journal,
    files,
    folders,
    stats,
    adapter,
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
  // Cold scan parses each note once (not 3x per note).
  assert.equal(f.parseYamlCalls(), 30);
  assert.equal(f.service.repairTimer, null);

  f.resetParseYamlCalls();
  const readCountBefore = f.reads.length;
  await f.service.scan();
  // Unchanged files trigger zero disk reads and zero YAML parses.
  assert.equal(f.parseYamlCalls(), 0);
  assert.equal(f.reads.length, readCountBefore);

  // Ordering invariant: live 任务与待办.md scans before rolled period file even when vault listing is reversed.
  const parentId = core.newId();
  const childId = core.newId();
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
  const baselinePath = f.service.localIndexPath("alice");
  await f.service.scan();
  assert.equal(f.files.has(baselinePath), true);
  const initialBaseline = f.files.get(baselinePath);
  const firstObservedAt = JSON.parse(initialBaseline).observedAt;

  // Next scan with changed file updates in-memory persisted snapshot on history commit, while debouncing baseline disk write.
  f.writes.length = 0;
  f.put("Notes/b.md", "- [ ] Second task @alice", true);
  await f.service.scan();
  await f.service.flushHistory();
  assert.equal(f.writes.filter((p) => p === baselinePath).length, 0);
  assert.equal(f.service.persisted.items.length, 2);

  await f.service.flushBaseline();
  assert.equal(f.writes.filter((p) => p === baselinePath).length, 1);
  const flushedSnapshot = JSON.parse(f.files.get(baselinePath));
  assert.equal(flushedSnapshot.items.length, 2);
  assert.ok(flushedSnapshot.observedAt > firstObservedAt);

  // Dispose clears timers and flushes any pending baseline write without leaving lost updates.
  f.writes.length = 0;
  f.put("Notes/c.md", "- [ ] Third task @alice", true);
  await f.service.scan();
  await f.service.flushHistory();
  assert.equal(f.writes.filter((p) => p === baselinePath).length, 0);
  f.service.dispose();
  await new Promise((resolve) => setTimeout(resolve, 25));
  const afterDispose = JSON.parse(f.files.get(baselinePath));
  assert.equal(afterDispose.items.length, 3);
});

test("V2-ARCH-08: journal compacts historical prior-month settled topics across owners and removes loose files", async () => {
  const extTaskId = core.newId();
  const dClosed = core.newId();
  const dOpen = core.newId();
  const dDocComment = core.newId();
  const taskComment = core.newId();

  const octoberClosedAt = "2026-10-05T10:00:00.000Z";
  const octoberSettledAt = "2026-10-06T10:00:00.000Z";
  const novemberNow = Date.parse("2026-11-14T12:00:00.000Z");

  // Shorter settleTimes under V2-ARCH-08.
  assert.deepEqual(settleTimes(100, 50000), { days: 14, hiddenDays: 7, topics: 14 * DAY_MS, hidden: 7 * DAY_MS });

  const octEvents = {};
  const addOctEvent = (ev) => {
    octEvents[`Collaboration/log/events/2026-10/${ev.id}.json`] = `${JSON.stringify(ev, null, 2)}\n`;
  };
  const dClosedEv1 = {
    schema: 1, id: core.newId(), entity: "decision", entityId: dClosed, actor: "bob", at: octoberClosedAt, parents: [],
    patch: { owner: "bob", title: "Oct Decision", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], mode: "single", allowOther: false, eligible: [], quorum: 1, closesAt: "", status: "open", outcome: "", rationale: "", taskId: "" },
  };
  const dClosedEv2 = {
    schema: 1, id: core.newId(), entity: "decision", entityId: dClosed, actor: "bob", at: octoberSettledAt, parents: [dClosedEv1.id],
    patch: { status: "closed", outcome: "a" },
  };
  const dDocEv1 = {
    schema: 1, id: core.newId(), entity: "comment", entityId: dDocComment, actor: "bob", at: octoberClosedAt, parents: [],
    patch: {
      owner: "bob", taskId: "", decisionId: "", documentId: dDocComment, parentId: "",
      anchor: captureAnchor("Notes/doc.md", "Line\nBody", { from: 0, to: 4 }),
      text: "Resolved doc feedback", deleted: false, resolved: false,
    },
  };
  const dDocEv2 = {
    schema: 1, id: core.newId(), entity: "comment", entityId: dDocComment, actor: "bob", at: octoberSettledAt, parents: [dDocEv1.id],
    patch: { resolved: true },
  };
  const taskCommentEv = {
    schema: 1, id: core.newId(), entity: "comment", entityId: taskComment, actor: "alice", at: octoberClosedAt, parents: [],
    patch: { owner: "alice", taskId: extTaskId, decisionId: "", documentId: "", parentId: "", anchor: null, text: "Task thread stays loose", deleted: false, resolved: true },
  };
  for (const ev of [dClosedEv1, dClosedEv2, dDocEv1, dDocEv2, taskCommentEv]) addOctEvent(ev);

  const fTask = createJournalFixture("alice", {
    files: octEvents,
    externalTask: (id) => id === extTaskId ? { id: extTaskId, values: { owner: "alice", permission: "team" }, conflicts: {} } : null,
    externalDocument: () => ({ values: { owner: "bob", permission: "team" }, conflicts: {} }),
  });
  await fTask.journal.load();

  // Alice creates an open live decision today (must remain loose), and bob also votes in a live topic today (previously blocking retirement!).
  await fTask.journal.mutate("decision", dOpen, {
    title: "Live Vote", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
    mode: "single", allowOther: false, eligible: [], quorum: 1, closesAt: "", status: "open", outcome: "", rationale: "", taskId: "",
  });
  fTask.as("bob");
  await fTask.journal.mutate("ballot", `${dOpen}--bob`, { decisionId: dOpen, choices: ["a"], otherText: "", withdrawn: false });
  fTask.as("alice");

  const octFilesBefore = [...fTask.files.keys()].filter((p) => p.includes("/events/2026-10/"));
  assert.equal(octFilesBefore.length, 5);

  const summary = await fTask.journal.compact({ now: novemberNow });
  assert.ok(summary.packs.length >= 1);
  assert.equal(summary.removed, 4);

  // Only the task thread loose file stays in 2026-10; closed decision + resolved document thread moved cleanly to packs.
  const octFilesAfter = [...fTask.files.keys()].filter((p) => p.includes("/events/2026-10/"));
  assert.equal(octFilesAfter.length, 1);
  // Active session keeps visible records warm until restart; a fresh journal sees packed records as cold and thaws on demand.
  assert.equal(fTask.journal.isCold("decision", dClosed), false);
  const restarted = createJournalFixture("alice", {
    files: fTask.files,
    folders: fTask.folders,
    stats: fTask.stats,
    externalTask: (id) => id === extTaskId ? { id: extTaskId, values: { owner: "alice", permission: "team" }, conflicts: {} } : null,
    externalDocument: () => ({ values: { owner: "bob", permission: "team" }, conflicts: {} }),
  });
  await restarted.journal.load();
  assert.equal(restarted.journal.isCold("decision", dClosed), true);
  assert.equal(restarted.journal.isCold("decision", dOpen), false);
  await restarted.journal.thaw({ keys: [`decision/${dClosed}`] });
  assert.equal(restarted.journal.isCold("decision", dClosed), false);
  assert.equal(restarted.journal.get("decision", dClosed)?.values.outcome, "a");
  assert.equal(restarted.journal.get("decision", dOpen)?.values.status, "open");
});

test("V3-17: parsePersonalTasks masks code fences, syncComments normalizes CRLF hashes, and rollover returns full subtrees & heals duplicates", async () => {
  const id = core.newId();
  const commentId = core.newId();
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

  // Comment projection hash normalization across LF <-> CRLF.
  const comments = [{
    id: commentId,
    values: { taskId: id, text: "Line one\nLine two", parentId: "", owner: "bob", deleted: false },
    conflicts: {},
    history: [{ id: core.newId(), at: "2026-11-10T08:00:00.000Z", parents: [] }],
  }];
  const withCommentsLf = personal.syncComments(baseBody, id, comments);
  const withCommentsCrlf = withCommentsLf.replace(/\r?\n/g, "\r\n");
  // Re-syncing CRLF file with identical comments must not throw tampering error OR rewrite!
  assert.equal(personal.syncComments(withCommentsCrlf, id, comments), withCommentsCrlf);
  assert.equal(personal.syncComments(withCommentsLf, id, comments), withCommentsLf);
  // Genuine tampering inside projected comments still fails closed.
  assert.throws(() => personal.syncComments(withCommentsCrlf.replace("Line one", "Tampered"), id, comments), /edited manually/);

  // Rollover full connected subtree return + cross-file duplicate healing.
  const parentId = core.newId();
  const childId = core.newId();
  const grandchildId = core.newId();
  const dupId = core.newId();

  const liveEmpty = frontmatterNote({ orbit_kind: "personal-tasks", orbit_owner: "alice" }, personal.appendTask("", {
    version: 1, id: dupId, owner: "alice", title: "Keep In Live", status: "todo",
    assignees: ["alice"], editors: [], permission: "team", priority: "none",
  }));

  let q1Body = "";
  q1Body = personal.appendTask(q1Body, { version: 1, id: dupId, owner: "alice", title: "Keep In Live", status: "todo", assignees: ["alice"], editors: [], permission: "team", priority: "none" });
  q1Body = personal.appendTask(q1Body, { version: 1, id: parentId, owner: "alice", title: "Parent Done", status: "done", assignees: ["alice"], editors: [], permission: "team", priority: "none" });
  q1Body = personal.appendTask(q1Body, { version: 1, id: childId, owner: "alice", title: "Child Done", status: "done", parentId, assignees: ["alice"], editors: [], permission: "team", priority: "none" });
  q1Body = personal.appendTask(q1Body, { version: 1, id: grandchildId, owner: "alice", title: "Grandchild Reopened", status: "todo", parentId: childId, assignees: ["alice"], editors: [], permission: "team", priority: "none" });

  // Verify returnPlan even when duplicate is NOT present first.
  let cleanQ1 = "";
  cleanQ1 = personal.appendTask(cleanQ1, { version: 1, id: parentId, owner: "alice", title: "Parent Done", status: "done", assignees: ["alice"], editors: [], permission: "team", priority: "none" });
  cleanQ1 = personal.appendTask(cleanQ1, { version: 1, id: childId, owner: "alice", title: "Child Done", status: "done", parentId, assignees: ["alice"], editors: [], permission: "team", priority: "none" });
  cleanQ1 = personal.appendTask(cleanQ1, { version: 1, id: grandchildId, owner: "alice", title: "Grandchild Reopened", status: "todo", parentId: childId, assignees: ["alice"], editors: [], permission: "team", priority: "none" });

  const treeFx = createServiceFixture({
    [memberPath("alice")]: liveEmpty,
    [rolledPath("alice")]: frontmatterNote({ orbit_kind: "personal-tasks", orbit_owner: "alice" }, cleanQ1),
  });
  await treeFx.service.scan();
  const plan = treeFx.service.returnPlan("alice", memberPath("alice"));
  assert.deepEqual(plan.get(rolledPath("alice")), [parentId, childId, grandchildId]);

  // Duplicate across reversed scan order quarantines ONLY rolled file (exposing public shape without internal stage) and heals on tidyTaskFiles.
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

  const tidy = await dupFx.service.tidyTaskFiles({ now: Date.parse("2026-11-14T12:00:00.000Z") });
  assert.equal(dupFx.service.quarantined().length, 0);
  assert.equal(tidy.returned, 3);
  assert.ok(dupFx.service.get(parentId)?.source.path === memberPath("alice"));
  assert.ok(dupFx.service.get(grandchildId)?.source.path === memberPath("alice"));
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
  // Simulate obsidian-tasks-plugin API that strictly rejects lines starting with `>` unless prefix was stripped.
  f.app.plugins.plugins["obsidian-tasks-plugin"] = {
    apiV1: {
      executeToggleTaskDoneCommand(line) {
        if (failToggle) return line; // Ambiguous / unchanged -> must fail BEFORE intent write.
        assert.equal(line.trimStart().startsWith(">"), false);
        return line.replace("- [ ]", "- [x]").replace(/( \^orbit-[\w-]+)?$/, " ✅ 2026-11-14$1");
      },
    },
  };

  await f.service.scan();
  const tasks = f.service.list().filter((r) => r.nativeKind === "todo");
  assert.equal(tasks.length, 2);

  // Failing Tasks API call must leave ZERO tasks-api-toggle-intent records in audit history.
  failToggle = true;
  await assert.rejects(f.service.toggleTask(tasks[0].id, tasks[0].heads), /Tasks/);
  const historyFilesBefore = [...f.files.keys()].filter((p) => p.includes("/history/"));
  assert.equal(historyFilesBefore.length, 0);

  // Succeeding Tasks API toggle preserves `> ` and `> > ` prefixes and marks task done.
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

  // Edit sibling task B directly on disk AND sync comments inside Task A without updating A's user content.
  const filePath = memberPath("alice");
  let raw = f.files.get(filePath);
  raw = personal.updatePersonalTask(raw, b.id, { title: "Task B Edited on Disk" });
  raw = personal.syncComments(raw, a.id, [{
    id: core.newId(),
    values: { taskId: a.id, text: "Projected remark", parentId: "", owner: "bob", deleted: false },
    conflicts: {},
    history: [{ id: core.newId(), at: "2026-11-14T08:00:00.000Z", parents: [] }],
  }]);
  f.put(filePath, raw, true);

  // Updating A with pre-edit headsA succeeds!
  const updatedA = await f.service.updateTask(a.id, { priority: "high" }, { expectedHeads: headsA });
  assert.equal(updatedA.values.priority, "high");
  assert.equal(f.service.get(b.id).values.title, "Task B Edited on Disk");

  // Direct edit to Task A itself invalidates Task A's block head and rejects stale heads.
  const latestHeadsA = [...updatedA.heads];
  f.put(filePath, personal.updatePersonalTask(f.files.get(filePath), a.id, { title: "Task A Mutated Externally" }), true);
  await f.service.scan();
  await assert.rejects(f.service.updateTask(a.id, { priority: "urgent" }, { expectedHeads: latestHeadsA }), /Task changed after display/);
});

test("S4-03: bilateral related persistence across edits, owner/quarantined safety, and archived/deleted cleanup", async () => {
  const f = createServiceFixture();
  const a = await f.service.createTask({ title: "Alice Task", assignees: ["alice"] });
  f.as("bob");
  const b = await f.service.createTask({ title: "Bob Team Task", assignees: ["bob"], permission: "team" });
  const bOwnerOnly = await f.service.createTask({ title: "Bob Private Task", assignees: ["bob"], permission: "owner" });
  f.as("alice");

  // Linking B persists symmetrically on both A and B.
  await f.service.updateTask(a.id, { related: [b.id] }, { expectedHeads: a.heads });
  assert.deepEqual(f.service.get(a.id).values.related, [b.id]);
  assert.deepEqual(f.service.get(b.id).values.related, [a.id]);

  // Removing link on A removes from B too.
  await f.service.updateTask(a.id, { related: [] }, { expectedHeads: f.service.get(a.id).heads });
  assert.deepEqual(f.service.get(a.id).values.related, []);
  assert.deepEqual(f.service.get(b.id).values.related, []);

  // Linking owner-only peer B succeeds on Alice side even when Bob side rejects write.
  await f.service.updateTask(a.id, { related: [bOwnerOnly.id] }, { expectedHeads: f.service.get(a.id).heads });
  assert.deepEqual(f.service.get(a.id).values.related, [bOwnerOnly.id]);

  // Linking a deleted or archived task: create Note C, link it, then archive/delete it and run repairRelations.
  const archivedId = core.newId();
  const archivedNotePath = "Notes/doc-archived.md";
  f.put(archivedNotePath, frontmatterNote({
    orbit_kind: "document-task", orbit_document_id: archivedId, orbit_author: "alice", orbit_assignees: ["alice"], orbit_archived: true,
  }, "# Archived"));
  const gonePath = "Notes/gone.md";
  const goneId = core.newId();
  f.put(gonePath, frontmatterNote({
    orbit_kind: "document-task", orbit_document_id: goneId, orbit_author: "alice", orbit_assignees: ["alice"],
  }, "# Gone Soon"));
  await f.service.scan();

  await f.service.updateTask(a.id, { related: [bOwnerOnly.id, archivedId, goneId] }, { expectedHeads: f.service.get(a.id).heads });
  f.drop(gonePath);
  await f.service.scan();
  // Archived ID must stay excluded from computed relatedIds immediately.
  assert.deepEqual(f.service.get(a.id).relatedIds, [bOwnerOnly.id]);

  // repairRelations strips deleted/archived links while keeping valid un-quarantined/existing targets.
  await f.service.repairRelations();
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

  // moveStore removes untouched legacy Agent/collaboration/tasks.base instead of copying it into layout 2.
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

test("S4-05: persists Format 2 quorum extensions idempotently so late offline votes never void extension votes", async () => {
  const bobFiles = new Map();
  const bobFolders = new Set();
  const bobStats = new Map();

  const decisionId = core.newId();
  const nowMs = Date.now();
  const openedAt = new Date(nowMs - 2 * DAY_MS).toISOString();
  const t0Ms = nowMs - 5 * 60 * 1000;
  const closesAt = new Date(t0Ms).toISOString();
  const createdEvent = {
    schema: 1,
    id: core.newId(),
    entity: "decision",
    entityId: decisionId,
    actor: "alice",
    at: openedAt,
    parents: [],
    patch: {
      owner: "alice",
      title: "Deploy Window",
      options: [{ id: "a", label: "Morning" }, { id: "b", label: "Evening" }],
      mode: "single", allowOther: false, eligible: ["alice", "bob"], quorum: 1,
      closesAt, status: "open", outcome: "", rationale: "", taskId: "",
    },
  };
  const decisionPath = `Collaboration/log/events/${openedAt.slice(0, 7)}/${createdEvent.id}.json`;
  const aliceFx = createJournalFixture("alice", { files: { [decisionPath]: `${JSON.stringify(createdEvent, null, 2)}\n` } });
  await aliceFx.journal.load();

  // Sync decision only to Bob before Alice goes offline.
  for (const [k, v] of aliceFx.files) bobFiles.set(k, v);
  for (const k of aliceFx.folders) bobFolders.add(k);
  for (const [k, v] of aliceFx.stats) bobStats.set(k, v);

  // Offline Alice votes BEFORE T0 (at T0 - 30s).
  const aliceVoteAt = new Date(t0Ms - 30 * 1000).toISOString();
  const aliceBallotEvent = {
    schema: 1,
    id: core.newId(),
    entity: "ballot",
    entityId: `${decisionId}--alice`,
    actor: "alice",
    at: aliceVoteAt,
    parents: [],
    patch: { owner: "alice", decisionId, choices: ["a"], otherText: "", withdrawn: false },
  };
  aliceFx.files.set(`Collaboration/log/events/${aliceVoteAt.slice(0, 7)}/${aliceBallotEvent.id}.json`, `${JSON.stringify(aliceBallotEvent, null, 2)}\n`);
  await aliceFx.journal.load();

  // Online Bob sees 0 synced votes at nowMs (5m after T0, past 2m grace and inside extension 1), votes -> auto-persists extension flag!
  const bobFx = createJournalFixture("bob", { files: bobFiles, folders: bobFolders, stats: bobStats });
  await bobFx.journal.load();
  await bobFx.journal.mutate("ballot", `${decisionId}--bob`, {
    decisionId, choices: ["b"], otherText: "", withdrawn: false,
  });

  const extFlagsAfterFirst = [...bobFx.files.keys()].filter((p) => p.includes("/flags/"));
  assert.equal(extFlagsAfterFirst.length, 1);

  // Re-voting or calling persistExtension twice stays idempotent (zero duplicate extension flags).
  await bobFx.journal.mutate("ballot", `${decisionId}--bob`, {
    decisionId, choices: ["b"], otherText: "", withdrawn: false,
  }, { expectedHeads: bobFx.journal.get("ballot", `${decisionId}--bob`).heads });
  const extCall = await bobFx.journal.persistExtension(decisionId, { now: nowMs + 60 * 60 * 1000 });
  assert.equal(extCall.extended, false);
  assert.equal([...bobFx.files.keys()].filter((p) => p.includes("/flags/")).length, 1);

  // Merge offline Alice's ballot into Bob's journal -> BOTH votes remain valid!
  const mergedFiles = new Map([...bobFx.files, ...aliceFx.files]);
  const merged = createJournalFixture("alice", { files: mergedFiles });
  await merged.journal.load();

  const dRecord = merged.journal.get("decision", decisionId);
  const ballots = [
    merged.journal.get("ballot", `${decisionId}--alice`),
    merged.journal.get("ballot", `${decisionId}--bob`),
  ];
  const state = core.decisionState(dRecord, ballots, {
    team: { decisionFormat: 2 },
    now: nowMs + 4 * DAY_MS,
  });
  assert.equal(state.extensions, 1);
  assert.equal(state.deadline, new Date(t0Ms + 3 * DAY_MS).toISOString());
  assert.equal(state.tally.voters, 2);
  assert.equal(state.tally.void.length, 0);
  assert.deepEqual(state.result.tied, ["a", "b"]);
});

test("S4-06: Other winner resolves automatically when normalized text matches, waits only on differing answers, and supports manual Other outcome", async () => {
  const f = createJournalFixture("alice");
  const dUnanimous = core.newId();
  const dSplit = core.newId();
  const dTie = core.newId();
  const baseMs = Date.now();
  const openUntil = new Date(baseMs + 60000).toISOString();
  const afterCloseMs = baseMs + 300000;

  for (const id of [dUnanimous, dSplit, dTie]) {
    await f.journal.mutate("decision", id, {
      title: `Decision ${id.slice(0, 6)}`,
      options: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
      mode: "single", allowOther: true, eligible: [], quorum: 1,
      closesAt: openUntil, status: "open", outcome: "", rationale: "", taskId: "",
    });
  }

  // Case 1: Unanimous normalized Other text resolves automatically with outcome "other".
  await f.journal.mutate("ballot", `${dUnanimous}--alice`, { decisionId: dUnanimous, choices: ["other"], otherText: " Route   C ", withdrawn: false });
  f.as("bob");
  await f.journal.mutate("ballot", `${dUnanimous}--bob`, { decisionId: dUnanimous, choices: ["other"], otherText: "Route C", withdrawn: false });

  const stateUnanimous = core.decisionState(
    f.journal.get("decision", dUnanimous),
    [f.journal.get("ballot", `${dUnanimous}--alice`), f.journal.get("ballot", `${dUnanimous}--bob`)],
    { team: { decisionFormat: 2 }, now: afterCloseMs }
  );
  assert.equal(stateUnanimous.result.winner, "other");
  assert.equal(stateUnanimous.result.otherText, "Route C");
  assert.equal(stateUnanimous.result.other, undefined);
  assert.equal(stateUnanimous.outcome, "other");
  assert.equal(stateUnanimous.decidedBy, "votes");
  assert.equal(stateUnanimous.waiting, "");

  // Case 2: Differing Other answers wait for owner, and owner can close with outcome: "other".
  f.as("alice");
  await f.journal.mutate("ballot", `${dSplit}--alice`, { decisionId: dSplit, choices: ["other"], otherText: "Route C", withdrawn: false });
  f.as("bob");
  await f.journal.mutate("ballot", `${dSplit}--bob`, { decisionId: dSplit, choices: ["other"], otherText: "Route D", withdrawn: false });

  const stateSplit = core.decisionState(
    f.journal.get("decision", dSplit),
    [f.journal.get("ballot", `${dSplit}--alice`), f.journal.get("ballot", `${dSplit}--bob`)],
    { team: { decisionFormat: 2 }, now: afterCloseMs }
  );
  assert.equal(stateSplit.result.other, true);
  assert.equal(stateSplit.waiting, "owner");

  f.as("alice");
  const closed = await f.journal.mutate("decision", dSplit, { status: "closed", outcome: "other", rationale: "Pick C" });
  assert.equal(closed.values.outcome, "other");

  // Case 3: Tie between "a" and "other" returns tied: ["a", "other"], never conflated as waiting on differing Other.
  await f.journal.mutate("ballot", `${dTie}--alice`, { decisionId: dTie, choices: ["a"], otherText: "", withdrawn: false });
  f.as("bob");
  await f.journal.mutate("ballot", `${dTie}--bob`, { decisionId: dTie, choices: ["other"], otherText: "Alternative", withdrawn: false });

  const stateTie = core.decisionState(
    f.journal.get("decision", dTie),
    [f.journal.get("ballot", `${dTie}--alice`), f.journal.get("ballot", `${dTie}--bob`)],
    { team: { decisionFormat: 2 }, now: afterCloseMs }
  );
  assert.deepEqual(stateTie.result.tied, ["a", "other"]);
  assert.equal(stateTie.waiting, "tiebreak");
});

test("S4-11: unrelated quarantined note does not block board GC, clock skew yields & advances monotonically, and task-graph separates related clusters and card heights", async () => {
  const t1 = core.newId();
  const t2 = core.newId();
  const deletedId = core.newId();

  // Case 1: unrelated bad-YAML note quarantined alongside healthy tasks still allows board layout GC of deletedId.
  const f = createServiceFixture({
    "Notes/broken.md": "---\n: bad: [yaml\n---\n- [ ] Broken @alice",
    "Notes/good.md": `- [ ] Live One @alice ^orbit-${t1}`,
  });
  await f.service.scan();
  assert.equal(f.service.quarantined().length, 1);
  assert.equal(f.service.hasQuarantinedTaskSource(), false);

  const boardFile = `${f.service.boardFolder()}/${boardLayout.fileName("alice", DEVICE_ID)}`;
  f.put(boardFile, boardLayout.serialize([
    { id: t1, x: 100, y: 100, at: "2026-11-10T10:00:00.000Z" },
    { id: deletedId, x: 200, y: 200, at: "2026-11-10T10:00:00.000Z" },
  ]));
  await f.service.setBoardLayout({ nodes: [{ id: t1, x: 120, y: 120, at: "2026-11-11T10:00:00.000Z" }] });
  const savedAfterNoteQuarantine = new Map(boardLayout.parse(f.files.get(boardFile)).map((n) => [n.id, n]));
  assert.equal(savedAfterNoteQuarantine.has(deletedId), false);
  assert.equal(savedAfterNoteQuarantine.get(t1).x, 120);

  // Case 2: quarantined personal-tasks file preserves its last persisted task IDs and freezes GC.
  const keptPersistedId = core.newId();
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
  assert.equal(personalQuarantineFx.service.quarantinedPersistedIds().has(keptPersistedId), true);

  const pBoardFile = `${personalQuarantineFx.service.boardFolder()}/${boardLayout.fileName("alice", DEVICE_ID)}`;
  personalQuarantineFx.put(pBoardFile, boardLayout.serialize([
    { id: keptPersistedId, x: 10, y: 20, at: "2026-11-10T10:00:00.000Z" },
    { id: deletedId, x: 30, y: 40, at: "2026-11-10T10:00:00.000Z" },
  ]));
  await personalQuarantineFx.service.setBoardLayout({ nodes: [{ id: keptPersistedId, x: 50, y: 60, at: "2026-11-11T10:00:00.000Z" }] });
  const savedPersonalQuarantine = new Map(boardLayout.parse(personalQuarantineFx.files.get(pBoardFile)).map((n) => [n.id, n]));
  assert.equal(savedPersonalQuarantine.has(keptPersistedId), true);
  assert.equal(savedPersonalQuarantine.has(deletedId), true);

  // Case 3: clock skew downranking + advanceClockSkew in board-layout.
  const nowMs = Date.parse("2026-11-14T12:00:00.000Z");
  const skewedFutureAt = "2099-01-01T00:00:00.000Z";
  const plausibleAt = "2026-11-14T11:00:00.000Z";
  const folded = boardLayout.fold([
    [{ id: t1, x: 999, y: 999, at: skewedFutureAt }],
    [{ id: t1, x: 250, y: 300, at: plausibleAt }],
  ], { now: nowMs });
  assert.equal(folded[0].x, 250);

  // Slight forward peer skew within MAX_SKEW_MS advances local move timestamp past peer's time so local move wins.
  const peerAt = "2026-11-14T13:00:00.000Z"; // +1 hour ahead
  const merged = boardLayout.merge(
    [],
    [{ id: t2, x: 400, y: 500, at: plausibleAt }],
    () => true,
    { peers: [{ id: t2, x: 10, y: 10, at: peerAt }] }
  );
  assert.ok(Date.parse(merged[0].at) > Date.parse(peerAt));

  // Case 4: task-graph layered spreads pure related components horizontally and uses custom heights.
  const r1 = { id: t1, values: { parentId: "", blockedBy: [] }, relatedIds: [] };
  const r2 = { id: t2, values: { parentId: "", blockedBy: [] }, relatedIds: [] };
  const t3 = core.newId();
  const r3 = { id: t3, values: { parentId: t1, blockedBy: [] }, relatedIds: [] };
  const t4 = core.newId();
  const t5 = core.newId();
  const r4 = { id: t4, values: { parentId: "", blockedBy: [] }, relatedIds: [t5] };
  const r5 = { id: t5, values: { parentId: "", blockedBy: [] }, relatedIds: [t4] };
  const heights = new Map([[t1, 180], [t2, 96], [t3, 120], [t4, 150], [t5, 96]]);
  const laid = taskGraph.layered([r1, r2, r3, r4, r5], [t1, t2, t3, t4, t5], { heights });
  // Pure related pair (t4 <-> t5) spreads across columns horizontally instead of piling at x=0.
  assert.notEqual(laid.get(t4).x, laid.get(t5).x);
  // r3 has parent t1 so sits strictly to the right of t1.
  assert.ok(laid.get(t3).x > laid.get(t1).x);
  // Column y progression respects custom height of t1 (180 + gapY >= 180) rather than fixed 96.
  assert.ok(laid.get(t2).y - laid.get(t1).y >= 180);
});

test("V3-15: non-admin review decisions allow eligible close and editor reopen with deterministic ancestor validation", async () => {
  const reviewOptions = [{ id: "approve", label: "通过" }, { id: "revise", label: "需修改" }];
  const reviewId = core.newId();
  const teamRestrictedId = core.newId();
  const nonReviewId = core.newId();
  const fakeAllowOtherId = core.newId();

  const fx = createJournalFixture("alice");
  await fx.journal.load();

  await fx.journal.mutate("decision", reviewId, {
    title: "审阅：Architecture Spec", options: reviewOptions, mode: "single", allowOther: false,
    eligible: ["bob"], quorum: 1, closesAt: "", status: "open", outcome: "", rationale: "审阅 [[Notes/Spec|Spec]]",
    taskId: "", priority: "none", permission: "team", editors: [], links: [],
  });

  // Non-admin reviewer bob closes with approve, then team member carol reopens, then bob closes with revise.
  const headEvent = (record) => record.history.find((ev) => ev.id === record.heads[0]);
  fx.as("bob");
  await fx.journal.mutate("decision", reviewId, { status: "closed", outcome: "approve" }, { expectedHeads: fx.journal.get("decision", reviewId).heads });
  const closedByBob = fx.journal.get("decision", reviewId);
  assert.equal(closedByBob.values.owner, "alice");
  assert.equal(closedByBob.values.status, "closed");
  assert.equal(closedByBob.values.outcome, "approve");
  assert.equal(headEvent(closedByBob).actor, "bob");

  // Non-eligible team member cannot close a review decision.
  fx.as("carol");
  await fx.journal.mutate("decision", reviewId, { status: "open", outcome: "" }, { expectedHeads: closedByBob.heads });
  const reopenedByCarol = fx.journal.get("decision", reviewId);
  assert.equal(reopenedByCarol.values.owner, "alice");
  assert.equal(reopenedByCarol.values.status, "open");
  assert.equal(headEvent(reopenedByCarol).actor, "carol");
  await assert.rejects(() => fx.journal.mutate("decision", reviewId, { status: "closed", outcome: "approve" }), /edit only your own/i);

  // Eligible reviewer bob closes with revise and can also reopen with status-only patch (when outcome cleared or omitted per V3-15).
  fx.as("bob");
  await fx.journal.mutate("decision", reviewId, { status: "closed", outcome: "revise" });
  assert.equal(fx.journal.get("decision", reviewId).values.outcome, "revise");

  // Unauthorized fields, invalid outcomes, and non-open outcomes are rejected even for eligible reviewer.
  await assert.rejects(() => fx.journal.mutate("decision", reviewId, { status: "open", outcome: "approve" }), /edit only your own/i);
  await assert.rejects(() => fx.journal.mutate("decision", reviewId, { status: "closed", outcome: "other" }), /edit only your own/i);
  await assert.rejects(() => fx.journal.mutate("decision", reviewId, { status: "open", outcome: "", rationale: "hijack" }), /edit only your own/i);
  await assert.rejects(() => fx.journal.mutate("decision", reviewId, { eligible: ["bob", "carol"] }), /edit only your own/i);

  // No admin receipts were emitted for any non-admin review transition.
  assert.equal([...fx.files.keys()].filter((p) => p.includes("/admin/")).length, 0);

  // Permission enforcement on reopen: participants limits reopen to eligible/editors; owner limits reopen to eligible/owner.
  fx.as("alice");
  await fx.journal.mutate("decision", teamRestrictedId, {
    title: "审阅：Restricted", options: reviewOptions, mode: "single", allowOther: false,
    eligible: ["bob"], quorum: 1, closesAt: "", status: "closed", outcome: "approve", rationale: "",
    taskId: "", priority: "none", permission: "participants", editors: ["dave"], links: [],
  });
  fx.as("eve");
  await assert.rejects(() => fx.journal.mutate("decision", teamRestrictedId, { status: "open", outcome: "" }), /edit only your own/i);
  fx.as("dave");
  await fx.journal.mutate("decision", teamRestrictedId, { status: "open", outcome: "" });
  assert.equal(fx.journal.get("decision", teamRestrictedId).values.status, "open");
  fx.as("alice");
  await fx.journal.mutate("decision", teamRestrictedId, { permission: "owner", status: "closed", outcome: "approve" });
  fx.as("dave");
  await assert.rejects(() => fx.journal.mutate("decision", teamRestrictedId, { status: "open", outcome: "" }), /edit only your own/i);
  fx.as("bob");
  await fx.journal.mutate("decision", teamRestrictedId, { status: "open" });
  assert.equal(fx.journal.get("decision", teamRestrictedId).values.status, "open");

  // Regular (non-review) decisions and allowOther: true polls still block non-owner non-admin transitions.
  fx.as("alice");
  await fx.journal.mutate("decision", nonReviewId, {
    title: "Pick Release Date", options: [{ id: "a", label: "Monday" }, { id: "b", label: "Friday" }], mode: "single", allowOther: false,
    eligible: ["bob"], quorum: 1, closesAt: "", status: "open", outcome: "", rationale: "", taskId: "", priority: "none", permission: "team", editors: [], links: [],
  });
  await fx.journal.mutate("decision", fakeAllowOtherId, {
    title: "审阅：With Other", options: reviewOptions, mode: "single", allowOther: true,
    eligible: ["bob"], quorum: 1, closesAt: "", status: "open", outcome: "", rationale: "", taskId: "", priority: "none", permission: "team", editors: [], links: [],
  });
  fx.as("bob");
  await assert.rejects(() => fx.journal.mutate("decision", nonReviewId, { status: "closed", outcome: "a" }), /edit only your own/i);
  await assert.rejects(() => fx.journal.mutate("decision", fakeAllowOtherId, { status: "closed", outcome: "approve" }), /edit only your own/i);

  // Direct project() order-independence across concurrent branches using causal-ancestor snapshots.
  const dagId = core.newId();
  const rootEv = {
    schema: 1, id: core.newId(), entity: "decision", entityId: dagId, actor: "alice", at: "2026-11-14T10:00:00.000Z", parents: [],
    patch: {
      owner: "alice", title: "审阅：DAG Check", options: reviewOptions, mode: "single", allowOther: false,
      eligible: ["bob"], quorum: 1, closesAt: "", status: "open", outcome: "", rationale: "", taskId: "",
      priority: "none", permission: "team", editors: [], links: [],
    },
  };
  const closeEv = {
    schema: 1, id: core.newId(), entity: "decision", entityId: dagId, actor: "bob", at: "2026-11-14T10:01:00.000Z", parents: [rootEv.id],
    patch: { status: "closed", outcome: "approve" },
  };
  const restrictEv = {
    schema: 1, id: core.newId(), entity: "decision", entityId: dagId, actor: "alice", at: "2026-11-14T10:02:00.000Z", parents: [rootEv.id],
    patch: { permission: "owner" },
  };
  const reopenOnTeamEv = {
    schema: 1, id: core.newId(), entity: "decision", entityId: dagId, actor: "carol", at: "2026-11-14T10:03:00.000Z", parents: [closeEv.id],
    patch: { status: "open", outcome: "" },
  };
  const forward = core.project("decision", dagId, [rootEv, closeEv, restrictEv, reopenOnTeamEv]);
  const reversed = core.project("decision", dagId, [reopenOnTeamEv, restrictEv, closeEv, rootEv]);
  assert.equal(forward.values.permission, "owner");
  assert.equal(forward.values.status, "open");
  assert.deepEqual(reversed.values, forward.values);
  assert.deepEqual(reversed.heads, forward.heads);

  const badReopenAfterRestrictEv = {
    schema: 1, id: core.newId(), entity: "decision", entityId: dagId, actor: "carol", at: "2026-11-14T10:04:00.000Z", parents: [closeEv.id, restrictEv.id],
    patch: { status: "open", outcome: "" },
  };
  assert.throws(() => core.project("decision", dagId, [badReopenAfterRestrictEv, closeEv, restrictEv, rootEv]), /Only the owner may write decision history/);
  assert.throws(() => core.project("decision", dagId, [rootEv, restrictEv, closeEv, badReopenAfterRestrictEv]), /Only the owner may write decision history/);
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
  const peerTaskId = core.newId();
  const docTaskId = core.newId();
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

  // Blocked folder refuses updateTask, toggleTask, pinTask, createDocument, updateDocument, moveTaskBlocks.
  await assert.rejects(f.service.updateTask(blockedRec.id, { title: "Hijacked" }), /Access rules restrict edit/);
  await assert.rejects(f.service.toggleTask(blockedRec.id, blockedRec.heads), /Access rules restrict edit/);
  await assert.rejects(f.service.pinTask(blockedRec.id), /Access rules restrict edit/);
  await assert.rejects(f.service.createDocument("Notes/Blocked/new-doc.md", "# Denied"), /Access rules restrict create/);
  assert.equal(f.files.has("Notes/Blocked/new-doc.md"), false);

  // promote() catches pinTask denial in notes and still creates the task in member's editable task file.
  const promoteNotes = [];
  const promoted = await f.service.promote(blockedMention.id, {}, { notes: promoteNotes });
  assert.ok(promoted.source.personal);
  assert.equal(promoteNotes.some((msg) => /Access rules restrict/.test(msg)), true);

  // syncSymmetricRelated cleanly skips peer in denied folder without blocking local edit.
  const localTask = await f.service.createTask({ title: "Local task", assignees: ["alice"] });
  await f.service.updateTask(localTask.id, { related: [peerTaskId] }, { expectedHeads: localTask.heads });
  assert.deepEqual(f.service.get(localTask.id).values.related, [peerTaskId]);
  assert.deepEqual(f.service.get(peerTaskId).values.related || [], []);

  // Open note works for owner alice, then fails access check when denied folder added or permission restricted.
  const openDocHash = md.digest(f.files.get(openNote));
  await f.service.updateDocument(openNote, { priority: "high" }, openDocHash);
  assert.equal(f.service.get(docTaskId).values.priority, "high");

  const aliceTasks = memberPath("alice");
  const movedTarget = rolledPath("alice", "2026 Q1");
  deniedFolders.add(movedTarget);
  await assert.rejects(f.service.moveTaskBlocks("alice", aliceTasks, movedTarget, [localTask.id], "tasks-rolled"), /Access rules restrict/);
  deniedFolders.delete(movedTarget);

  // Loading/unknown access verdicts fail closed even when enforced is false.
  f.plugin.access.can = () => ({ ok: false, reason: "loading", owners: ["bob"], enforced: false });
  await assert.rejects(f.service.createTask({ title: "During loading" }), /Access rules restrict edit/);
  await assert.rejects(f.service.createTask({ title: "New file during loading", assignees: ["carol"] }), /Access rules restrict create/);
  assert.ok(readyCalls >= 7);
  assert.ok(canCalls.length >= 7);
});

test("V2-COMP-03: account-state deviceIdOf persists UUIDv4 and caches fallback when storage throws", () => {
  const { deviceIdOf } = require("../account-state.js");
  const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const store = new Map();
  const app1 = {
    loadLocalStorage: (k) => store.get(k) || null,
    saveLocalStorage: (k, v) => { store.set(k, v); },
  };
  const first = deviceIdOf(app1);
  assert.match(first, UUID_V4);
  assert.equal(store.get("orbit-identity-device"), first);
  assert.equal(deviceIdOf(app1), first);

  const throwingApp = {
    loadLocalStorage: () => { throw new Error("blocked"); },
    saveLocalStorage: () => { throw new Error("blocked"); },
  };
  const fallback1 = deviceIdOf(throwingApp);
  const fallback2 = deviceIdOf(throwingApp);
  assert.match(fallback1, UUID_V4);
  assert.equal(fallback2, fallback1);
});
