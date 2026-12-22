"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const { loadLocal } = require("./load.cjs");
const { Journal } = require("../../orbit-core/collab/journal");
const { newId } = require("../../orbit-core/runtime/ids");
const docMeta = require("../document-metadata");
const properties = require("../../orbit-core/collab/properties");
const access = require("../../orbit-core/collab/access");
const { renderSafeMarkdown, escapeHtmlOutsideCode } = require("../../orbit-core/markdown/safe-markdown");
const { EditingTracker } = require("../../orbit-sync/src/presence");
const { dispatchRequest } = loadLocal(
  path.resolve(__dirname, "../../orbit-identity/src/request-router.js"),
  {
    TFile: class {},
    TFolder: class {},
    Modal: class {},
    Notice: class {},
    Setting: class {},
    EditorSuggest: class {},
    Plugin: class {},
    PluginSettingTab: class {},
    Component: class {},
  },
);

class MemoryAdapter {
  constructor(files = new Map()) {
    this.files = new Map(files);
    this.dirs = new Set();
  }
  getBasePath() { return ""; }
  async exists(p) {
    if (this.files.has(p) || this.dirs.has(p)) return true;
    const prefix = `${p}/`;
    for (const k of this.files.keys()) if (k.startsWith(prefix)) return true;
    return false;
  }
  async list(p) {
    const prefix = p ? `${p}/` : "";
    const files = [];
    const folders = new Set();
    for (const k of this.files.keys()) {
      if (!k.startsWith(prefix)) continue;
      const rest = k.slice(prefix.length);
      const idx = rest.indexOf("/");
      if (idx < 0) files.push(k);
      else folders.add(`${prefix}${rest.slice(0, idx)}`);
    }
    return { files, folders: [...folders] };
  }
  async mkdir(p) { this.dirs.add(p); }
  async read(p) {
    if (!this.files.has(p)) throw new Error(`ENOENT: ${p}`);
    return this.files.get(p);
  }
  async write(p, text) { this.files.set(p, String(text)); }
  async rename(from, to) { this.files.set(to, this.files.get(from)); this.files.delete(from); }
  async remove(p) { this.files.delete(p); }
  async stat(p) {
    if (!this.files.has(p)) return null;
    const body = this.files.get(p);
    return { type: "file", size: Buffer.byteLength(body), mtime: 1700000000000, ctime: 1700000000000 };
  }
}

test("orbit-sync engine treats per-device anchor hint files under Collaboration/state/anchors as derived", () => {
  const { DERIVED } = loadLocal(path.resolve(__dirname, "../../orbit-sync/src/engine.js"), { Notice: class {} });
  assert.equal(typeof DERIVED, "function");
  assert.equal(DERIVED("Collaboration/state/anchors/7502138e--carol--cb7110e9.json"), true);
  assert.equal(DERIVED("collaboration/state/anchors/7502138e--carol--cb7110e9.json"), true);
  assert.equal(DERIVED("Agent/collaboration/anchors/7502138e--carol--cb7110e9.json"), true);
  assert.equal(DERIVED("Collaboration/state/anchors/README.md"), false);
  assert.equal(DERIVED("Collaboration/events/2026-11/7502138e.json"), false);
  assert.equal(DERIVED("Engineering/Spec.md"), false);
});

test("orbit-sync EditingTracker bounds remembered own session IDs and sync.access forwards paths", async () => {
  const tracker = new EditingTracker();
  let now = 1_000_000;
  for (let i = 0; i < 2500; i++) {
    tracker.edit(`Note-${i}.md`, "Section", now);
    tracker.end(`Note-${i}.md`, now + 10);
    tracker.ownSessions();
    tracker.committed([`Note-${i}.md`]);
    now += 20;
  }
  const own = tracker.ownSessions();
  assert.ok(own.size <= 2048, `Expected mine.size <= 2048, got ${own.size}`);

  const obsidianStub = {
    Plugin: class { constructor(app, manifest) { this.app = app; this.manifest = manifest; } },
    PluginSettingTab: class {},
    Modal: class {},
    Notice: class {},
    Setting: class {},
    setIcon() {},
  };
  const OrbitSyncPlugin = loadLocal(
    path.resolve(__dirname, "../../orbit-sync/src/plugin.js"),
    obsidianStub,
  );
  const instance = Object.create(OrbitSyncPlugin.prototype);
  let discardedPaths = null;
  instance.readAccess = async () => {};
  instance.statusInfo = () => ({ access: { enforce: true, problem: null }, heldAccess: [], heldTotal: 0, accessNotes: [], accessError: null, waitingMerge: [], crossed: [] });
  instance.engine = {
    state: { state: "idle" },
    heldEntry: p => ({ path: p, action: "edit" }),
  };
  instance.discardHeld = async paths => { discardedPaths = paths; return { discarded: paths }; };
  const res = await instance.request({ operation: "sync.access", action: "discard", paths: ["Engineering/Spec.md", "Product/Plan.md"] });
  assert.deepEqual(discardedPaths, ["Engineering/Spec.md", "Product/Plan.md"]);
  assert.deepEqual(res.result, { discarded: ["Engineering/Spec.md", "Product/Plan.md"] });
});

test("orbit-identity request-router awaits remindersReady once the layout is ready instead of failing with not-ready error", async () => {
  let resolveReady;
  const remindersReady = new Promise(resolve => { resolveReady = resolve; });
  const plugin = {
    disposed: false,
    assertActive() {},
    layoutStarted: true,
    remindersReady,
    reminderService: {
      started: false,
      keepAlive() {},
      list() {
        if (!this.started) throw new Error("Local reminders are not ready.");
        return [{ id: "task:1", category: "mention", title: "Ready" }];
      },
      async acknowledge(id) {
        if (!this.started) throw new Error("Local reminders are not ready.");
        return { id, ok: true };
      },
    },
    api: { isAdmin: () => false },
  };
  const routerDeps = { commentsProvider: () => null, liveComments: () => null, topicSpec: () => null };

  const listPromise = dispatchRequest(plugin, { operation: "reminders.list" }, routerDeps);
  const ackPromise = dispatchRequest(plugin, { operation: "reminders.ack", id: "task:1" }, routerDeps);

  await new Promise(resolve => setImmediate(resolve));
  plugin.reminderService.started = true;
  resolveReady();

  const [listed, acked] = await Promise.all([listPromise, ackPromise]);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].id, "task:1");
  assert.deepEqual(acked, { id: "task:1", ok: true });
});

test("votes, comments and what a deletion takes along are found at once after a change, a deletion and a change of the admins", async () => {
  let actor = "alice";
  let admins = new Set(["yhyfhgs"]);
  const adapter = new MemoryAdapter();
  const journal = new Journal({
    adapter,
    actor: () => actor,
    isAdmin: login => admins.has(login),
  });
  await journal.refresh();

  const dId = newId();
  await journal.mutate("decision", dId, {
    title: "Adopt the shared log?",
    options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }],
    mode: "single",
    allowOther: false,
    eligible: ["alice", "bob"],
    quorum: 1,
    closesAt: "",
    status: "open",
    outcome: "",
    rationale: "",
    taskId: "",
  });

  await journal.mutate("ballot", `${dId}--alice`, { decisionId: dId, choices: ["yes"], otherText: "", withdrawn: false }, { expectedHeads: [] });
  actor = "bob";
  await journal.mutate("ballot", `${dId}--bob`, { decisionId: dId, choices: ["no"], otherText: "", withdrawn: false }, { expectedHeads: [] });

  assert.equal(journal.decisionBallots(dId).length, 2);

  const rootComment = newId();
  const replyComment = newId();
  await journal.mutate("comment", rootComment, {
    taskId: "", decisionId: dId, documentId: "", parentId: "", text: "Root comment", deleted: false, resolved: false, anchor: null,
  });
  actor = "alice";
  await journal.mutate("comment", replyComment, {
    taskId: "", decisionId: dId, documentId: "", parentId: rootComment, text: "Reply comment", deleted: false, resolved: false, anchor: null,
  });
  await journal.mutate("reaction", `${rootComment}--alice`, { commentId: rootComment, value: "like" }, { expectedHeads: [] });

  const decisionComments = () => journal.list("comment").filter(record => record.values.decisionId === dId);
  assert.equal(decisionComments().length, 2);
  assert.equal(journal.decisionBallots(dId).length + decisionComments().length, 4);
  assert.equal(decisionComments().filter(record => !record.values.parentId).length, 1);

  const commentPurge = journal.purgeTargets("comment", rootComment);
  assert.equal(commentPurge.length, 3, "Expected root comment + reply + reaction in purgeTargets");
  const decisionPurge = journal.purgeTargets("decision", dId);
  assert.equal(decisionPurge.length, 6, "Expected decision + 2 ballots + 2 comments + 1 reaction");

  actor = "bob";
  await journal.purge("comment", rootComment, { expectedHeads: journal.get("comment", rootComment).heads });
  assert.equal(journal.get("comment", rootComment), null);
  assert.equal(journal.get("comment", replyComment), null);
  assert.equal(decisionComments().length, 0);

  const tId = newId();
  actor = "alice";
  const created = await journal.mutate("task", tId, {
    title: "Owner task", description: "", status: "todo", assignee: "alice", priority: "low",
    labels: [], project: "", cycle: "", due: "", note: "", decisionId: "", blockedBy: [], rank: 1, archived: false,
    permission: "owner", editors: [],
  });
  actor = "yhyfhgs";
  await journal.mutate("task", tId, { editors: ["bob"] }, { expectedHeads: created.heads });
  await journal.refresh();
  assert.equal(journal.list("task").find(t => t.id === tId).history.find(e => e.parents.length > 0).by, "yhyfhgs");
  admins = new Set();
  assert.equal(journal.list("task").find(t => t.id === tId).history.find(e => e.parents.length > 0).by, undefined);
});

test("WorkspaceService loadScope avoids transient scopeError on revalidation and query index preserves defensive clones + invalidates on edits", async () => {
  class TFile {
    constructor(p, size, mtime) {
      this.path = p;
      this.name = p.split("/").pop();
      this.basename = this.name.replace(/\.md$/i, "");
      this.extension = "md";
      this.stat = { size, mtime, ctime: mtime };
    }
  }
  const files = new Map();
  const tfiles = new Map();
  let clock = 1700000001000;
  const putNote = (p, body) => {
    const text = String(body);
    files.set(p, text);
    clock += 1000;
    const size = Buffer.byteLength(text, "utf8");
    const existing = tfiles.get(p);
    if (existing) {
      existing.stat = { size, mtime: clock, ctime: existing.stat.ctime };
    } else {
      tfiles.set(p, new TFile(p, size, clock));
    }
  };

  putNote("Engineering/Spec.md", [
    "---",
    "added: 2026-11-01",
    "updated: 2026-11-14",
    "Author:",
    "  - yhyfhgs",
    "orbit_owner: yhyfhgs",
    "---",
    "",
    "# Spec",
    "",
    "- [ ] Optimize sync trust cache @alice 📅 2026-11-20",
    "- [x] Baseline benchmark @bob",
    "",
    "Please review section 2 @alice.",
    "",
  ].join("\n"));

  const adapter = new MemoryAdapter(files);
  let readScopeHook = null;
  const origRead = adapter.read.bind(adapter);
  adapter.read = async p => {
    if (readScopeHook) readScopeHook(p);
    return origRead(p);
  };
  const scopeJson = JSON.stringify({
    version: 1,
    rosterSource: "",
    watchedFolders: [""],
    excludedFolders: ["Templates", "Attachments", "Tools", "Memory", "Guides", "Collaboration", "Agent"],
  }, null, 2) + "\n";
  adapter.files.set("Collaboration/settings.json", scopeJson);
  adapter.files.set("Agent/collaboration/settings.json", scopeJson);

  const obsidianStub = {
    TFile,
    parseYaml(yaml) { return properties.parse(`---\n${yaml}\n---\n`).frontmatter; },
    stringifyYaml(obj) {
      return properties.serialize(obj).replace(/^---\n|\n---\n$/g, "");
    },
  };
  const { WorkspaceService } = loadLocal(
    path.resolve(__dirname, "../workspace.js"),
    obsidianStub,
  );

  let wsActor = "alice";
  const journal = new Journal({ adapter, actor: () => wsActor, isAdmin: l => l === "yhyfhgs" });
  await journal.refresh();
  await journal.mutate("member", "alice", { label: "Alice", aliases: [] });
  wsActor = "bob";
  await journal.mutate("member", "bob", { label: "Bob", aliases: [] });
  wsActor = "yhyfhgs";
  await journal.mutate("member", "yhyfhgs", { label: "FHGS", aliases: [] });
  wsActor = "alice";

  const app = {
    vault: {
      configDir: ".obsidian",
      adapter,
      getMarkdownFiles: () => [...tfiles.values()],
      getAbstractFileByPath: p => tfiles.get(p) || null,
      read: async file => files.get(file.path),
      on: () => ({}),
      getRoot: () => ({ children: [] }),
    },
    metadataCache: { isUserIgnored: () => false },
    workspace: { trigger() {}, on: () => ({}) },
  };
  const ws = new WorkspaceService({
    app,
    journal,
    manifest: { id: "orbit-identity", dir: ".obsidian/plugins/orbit-identity" },
    getActor: () => "alice",
    isAdmin: l => l === "yhyfhgs",
    validateNotePath: () => {},
    registerEvent() {},
  });

  await ws.loadScope();
  assert.equal(ws.scopeLoaded, true);
  assert.equal(ws.scopeError, "");

  let midReadScopeError = null;
  readScopeHook = p => {
    if (p.endsWith("/settings.json")) midReadScopeError = ws.scopeError;
  };
  await ws.loadScope();
  readScopeHook = null;
  assert.equal(midReadScopeError, "", "Expected scopeError to remain empty while re-validating an already loaded scope");

  await ws.scan();
  const aliceItems = ws.query({ member: "@me" });
  assert.equal(aliceItems.length, 2);

  aliceItems[0].values.title = "MUTATED";
  aliceItems[0].assignees.push("mallory");
  const aliceItemsAgain = ws.query({ member: "@me" });
  assert.notEqual(aliceItemsAgain[0].values.title, "MUTATED");
  assert.equal(aliceItemsAgain[0].assignees.includes("mallory"), false);

  putNote("Engineering/Spec.md", [
    "---",
    "added: 2026-11-01",
    "updated: 2026-11-15",
    "Author:",
    "  - yhyfhgs",
    "orbit_owner: yhyfhgs",
    "---",
    "",
    "# Spec",
    "",
    "- [x] Optimize sync trust cache @alice 📅 2026-11-20",
    "- [x] Baseline benchmark @bob",
    "- [ ] New follow-up task @alice",
    "",
  ].join("\n"));
  await ws.scan();
  const openAlice = ws.query({ member: "alice", status: "todo" });
  assert.equal(openAlice.length, 1);
  assert.match(openAlice[0].values.title, /New follow-up task/);
});

test("document-metadata, properties.parse, safe-markdown, and access caches respect mutations and security invariants", async () => {
  const fm = { Author: ["Alice"], orbit_owner: "alice", orbit_permission: "owner", orbit_editors: ["bob"] };
  assert.deepEqual(docMeta.documentAuthors(fm), ["alice"]);
  assert.equal(docMeta.documentOwner(fm), "alice");
  fm.Author.push("Carol");
  fm.orbit_owner = "carol";
  assert.deepEqual(docMeta.documentAuthors(fm), ["alice", "carol"]);
  assert.equal(docMeta.documentOwner(fm), "carol");

  const rawNote = "---\nadded: 2026-11-14\nAuthor:\n  - alice\n---\nBody A\n";
  const p1 = properties.parse(rawNote);
  p1.frontmatter.Author.push("mutated");
  p1.entries[0].lines.push("extra");
  const p2 = properties.parse("---\nadded: 2026-11-14\nAuthor:\n  - alice\n---\nDifferent body same fm\n");
  assert.deepEqual(p2.frontmatter.Author, ["alice"]);
  assert.equal(p2.entries[0].lines.length, 1);

  function makeElem(tag, doc) {
    return {
      tagName: tag.toUpperCase(),
      ownerDocument: doc,
      attributes: [],
      children: [],
      childNodes: [],
      parentNode: null,
      textContent: "",
      remove() {
        if (this.parentNode) {
          this.parentNode.children = this.parentNode.children.filter(c => c !== this);
          this.parentNode.childNodes = this.parentNode.children;
          this.parentNode = null;
        }
      },
      removeAttribute(n) { this.attributes = this.attributes.filter(a => a.name !== n); },
      replaceChildren(...nodes) {
        for (const n of nodes) n.parentNode = this;
        this.children = [...nodes];
        this.childNodes = this.children;
      },
      querySelectorAll() {
        const out = [];
        const walk = el => { for (const c of el.children) { out.push(c); walk(c); } };
        walk(this);
        return out;
      },
    };
  }
  const doc = { createElement: tag => makeElem(tag, doc) };
  const container = doc.createElement("div");

  await renderSafeMarkdown({}, "Plain single paragraph.\n\nSecond paragraph.", container);
  assert.equal(container.children.length, 2);
  assert.equal(container.children[0].tagName, "P");
  assert.equal(container.children[0].textContent, "Plain single paragraph.");
  assert.equal(container.children[1].textContent, "Second paragraph.");

  assert.equal(escapeHtmlOutsideCode("Fast <img src=x onerror=1> plain"), "Fast &lt;img src=x onerror=1> plain");
  assert.equal(escapeHtmlOutsideCode("Keep `<b>` and escape <script>").replaceAll("\u2060", ""), "Keep `<b>` and escape &lt;script>");

  const parsed = access.parseAccess(JSON.stringify({
    schema: 1,
    enforce: true,
    rules: {
      "产品与研发/": { owners: ["yhyfhgs"], editors: ["alice", "bob"], duty: "R&D" },
      "产品与研发/Orbit/": { owners: ["alice"], editors: ["alice"], duty: "Orbit" },
    },
  }));
  const ctx = {
    enforce: true,
    managed: true,
    admins: ["yhyfhgs"],
    rules: parsed.rules,
    rulesRevision: 1,
    protection: { paths: ["Memory/"], allow: ["Memory/Members/{login}.md"] },
  };
  assert.equal(access.can(ctx, "bob", "edit", "产品与研发/General.md").ok, true);
  assert.equal(access.can(ctx, "bob", "edit", "产品与研发/Orbit/Spec.md").ok, false);
  assert.equal(access.can(ctx, "bob", "edit", "Memory/Members/bob.md").ok, true);
  assert.equal(access.can(ctx, "bob", "edit", "Memory/Members/alice.md").ok, false);

  parsed.rules["产品与研发/Orbit/"].editors.push("bob");
  ctx.rulesRevision = 2;
  assert.equal(access.can(ctx, "bob", "edit", "产品与研发/Orbit/Spec.md").ok, true);

  const eff1 = access.effective(parsed.rules, "产品与研发/Orbit/Spec.md");
  eff1.owners.push("tamper");
  assert.deepEqual(access.effective(parsed.rules, "产品与研发/Orbit/Spec.md").owners, ["yhyfhgs", "alice"]);
});
