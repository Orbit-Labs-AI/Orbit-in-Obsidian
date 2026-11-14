"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFile, execFileSync } = require("node:child_process");

const { loadLocal } = require("./load.cjs");
const core = require("../core");
const { place } = require("../store-layout");
const docMeta = require("../document-metadata");
const properties = require("../../orbit-core/collab/properties");
const access = require("../../orbit-core/collab/access");
const { renderSafeMarkdown, escapeHtmlOutsideCode } = require("../../orbit-core/markdown/safe-markdown");
const { createGit } = require("../../orbit-sync/src/git");
const trust = require("../../orbit-sync/src/trust");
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

const sha256 = buf => crypto.createHash("sha256").update(buf).digest("hex");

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
  async remove(p) { this.files.delete(p); }
  async stat(p) {
    if (!this.files.has(p)) return null;
    const body = this.files.get(p);
    return { type: "file", size: Buffer.byteLength(body), mtime: 1700000000000, ctime: 1700000000000 };
  }
}

test("orbit-sync engine treats per-device anchor hint files under Collaboration/state/anchors as derived", () => {
  // Load engine.js with a minimal obsidian stub and expose DERIVED for direct rule verification.
  const obsidianStub = { Notice: class {} };
  const exported = loadLocal(
    path.resolve(__dirname, "../../orbit-sync/src/engine.js"),
    obsidianStub,
    { append: "\nmodule.exports._DERIVED = DERIVED;\n" },
  );
  const DERIVED = exported._DERIVED;
  assert.equal(typeof DERIVED, "function");
  assert.equal(DERIVED("Collaboration/state/anchors/7502138e--theasong--cb7110e9.json"), true);
  assert.equal(DERIVED("collaboration/state/anchors/7502138e--theasong--cb7110e9.json"), true);
  assert.equal(DERIVED("Agent/collaboration/anchors/7502138e--theasong--cb7110e9.json"), true);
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

  // Verify plugin.request("sync.access", { paths }) forwards paths to engine.access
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

test("orbit-sync trust + ConfigSync cache eliminates steady-state git spawns while detecting worktree tamper and HEAD commits", async () => {
  const prevWindow = globalThis.window;
  globalThis.window = {
    setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; },
    clearTimeout: id => clearTimeout(id),
    addEventListener() {},
    removeEventListener() {},
  };
  let cfg = null;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-core-sync-dev9-"));
  try {
    const keyDir = path.join(tmpDir, "keys");
    const repoDir = path.join(tmpDir, "repo");
    fs.mkdirSync(keyDir, { recursive: true });
    fs.mkdirSync(repoDir, { recursive: true });
    const keyFile = path.join(keyDir, "id_ed25519");
    execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "12345+yhyfhgs@users.noreply.github.com", "-f", keyFile]);
    const pubKey = fs.readFileSync(`${keyFile}.pub`, "utf8").trim();

    const runGit = args => execFileSync("git", args, { cwd: repoDir, stdio: "pipe" }).toString("utf8").trim();
    runGit(["init", "-q", "-b", "collab"]);
    runGit(["config", "user.name", "yhyfhgs"]);
    runGit(["config", "user.email", "12345+yhyfhgs@users.noreply.github.com"]);
    runGit(["config", "gpg.format", "ssh"]);
    runGit(["config", "user.signingkey", keyFile]);

    const writeRepo = (rel, content) => {
      const full = path.join(repoDir, ...rel.split("/"));
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
    };

    const mainV1 = Buffer.from("// v1\nmodule.exports = class {};\n", "utf8");
    const manifestBuf = Buffer.from(JSON.stringify({ id: "orbit-tasks", name: "Orbit Tasks", version: "0.1.0-dev.9" }, null, 2) + "\n", "utf8");
    const stylesBuf = Buffer.from(".orbit-tasks {}\n", "utf8");

    writeRepo("Tools/obsidian/allowed_signers", `12345+yhyfhgs@users.noreply.github.com ${pubKey}\n`);
    writeRepo(".obsidian/community-plugins.json", JSON.stringify(["orbit-tasks"], null, 2) + "\n");
    writeRepo(".obsidian/app.json", JSON.stringify({ showLineNumber: true }, null, 2) + "\n");
    writeRepo(".obsidian/plugins/orbit-tasks/main.js", mainV1);
    writeRepo(".obsidian/plugins/orbit-tasks/manifest.json", manifestBuf);
    writeRepo(".obsidian/plugins/orbit-tasks/styles.css", stylesBuf);
    writeRepo("Tools/obsidian/plugins/orbit-tasks.json", JSON.stringify({ flag: 1 }, null, 2) + "\n");
    writeRepo("Tools/obsidian/collaboration-plugins.json", JSON.stringify({
      plugins: {
        "orbit-tasks": {
          version: "0.1.0-dev.9",
          assets: {
            "main.js": sha256(mainV1),
            "manifest.json": sha256(manifestBuf),
            "styles.css": sha256(stylesBuf),
          },
        },
      },
    }, null, 2) + "\n");
    writeRepo("Tools/obsidian/team-plugins.json", JSON.stringify({ plugins: {} }, null, 2) + "\n");
    writeRepo("Tools/obsidian/sync.json", JSON.stringify({
      schema: 1,
      maintainers: ["yhyfhgs"],
      plugins: { "orbit-tasks": { policy: "shared" } },
    }, null, 2) + "\n");

    runGit(["add", "-A"]);
    runGit(["commit", "-q", "-S", "-m", "Signed v1"]);

    let gitCalls = 0;
    const realGit = createGit({
      cwd: repoDir,
      execFile(bin, args, opts, cb) {
        gitCalls++;
        return execFile(bin, args, opts, cb);
      },
    });

    const adapter = {
      async exists(rel) { return fs.existsSync(path.join(repoDir, ...rel.split("/"))); },
      async read(rel) { return fs.readFileSync(path.join(repoDir, ...rel.split("/")), "utf8"); },
      async readBinary(rel) { return fs.readFileSync(path.join(repoDir, ...rel.split("/"))); },
      async write(rel, text) { writeRepo(rel, text); },
      async mkdir(rel) { fs.mkdirSync(path.join(repoDir, ...rel.split("/")), { recursive: true }); },
      async list(rel) {
        const dir = path.join(repoDir, ...rel.split("/"));
        if (!fs.existsSync(dir)) return { files: [], folders: [] };
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        return {
          files: entries.filter(e => e.isFile()).map(e => `${rel}/${e.name}`),
          folders: entries.filter(e => e.isDirectory()).map(e => `${rel}/${e.name}`),
        };
      },
    };

    const { ConfigSync } = loadLocal(
      path.resolve(__dirname, "../../orbit-sync/src/config-sync.js"),
      { Notice: class {} },
    );
    const app = {
      vault: { configDir: ".obsidian", adapter },
      plugins: {
        manifests: { "orbit-tasks": { id: "orbit-tasks", version: "0.1.0-dev.9", dir: ".obsidian/plugins/orbit-tasks" } },
        enabledPlugins: new Set(["orbit-tasks"]),
        plugins: { "orbit-tasks": {} },
        async enablePluginAndSave() {},
        async disablePluginAndSave() {},
      },
      internalPlugins: { plugins: {}, getPluginById() { return null; } },
      vaultConfig: {},
    };
    cfg = new ConfigSync({
      app,
      manifest: { id: "orbit-sync", dir: ".obsidian/plugins/orbit-sync" },
      engine: { git: realGit },
      local: { enabled: true },
      log: { info() {}, warn() {}, error() {} },
    });
    cfg.running = true;
    cfg.role = "member";
    cfg.login = "alice";
    cfg.state.maintainers = ["yhyfhgs"];
    await cfg.readSync();
    await cfg.applyAll({ startup: false });
    await cfg.checkBuilds();

    const callsAfterWarmup = gitCalls;
    await cfg.applyAll({ startup: false });
    await cfg.checkBuilds();
    assert.equal(gitCalls - callsAfterWarmup, 0, "Expected 0 git subprocesses on unchanged steady-state ConfigSync cycle");

    // Tamper with worktree main.js without changing HEAD -> must immediately fail verification!
    writeRepo(".obsidian/plugins/orbit-tasks/main.js", "// tampered worktree\n");
    const tamperedCheck = await cfg.verifyObsidian(".obsidian/plugins/orbit-tasks/main.js");
    assert.equal(tamperedCheck.trusted, false);
    assert.ok(["manifest-mismatch", "worktree-mismatch"].includes(tamperedCheck.reason), `Unexpected reason: ${tamperedCheck.reason}`);

    // Restore and commit a signed v2 -> readHeadOidSync detects new HEAD automatically and updates trust cache!
    const mainV2 = Buffer.from("// v2\nmodule.exports = class V2 {};\n", "utf8");
    writeRepo(".obsidian/plugins/orbit-tasks/main.js", mainV2);
    writeRepo("Tools/obsidian/collaboration-plugins.json", JSON.stringify({
      plugins: {
        "orbit-tasks": {
          version: "0.1.0-dev.9",
          assets: {
            "main.js": sha256(mainV2),
            "manifest.json": sha256(manifestBuf),
            "styles.css": sha256(stylesBuf),
          },
        },
      },
    }, null, 2) + "\n");
    runGit(["add", "-A"]);
    runGit(["commit", "-q", "-S", "-m", "Signed v2"]);
    const newHead = runGit(["rev-parse", "HEAD"]);
    assert.equal(trust.readHeadOidSync(repoDir), newHead);

    const v2Check = await cfg.verifyObsidian(".obsidian/plugins/orbit-tasks/main.js");
    assert.equal(v2Check.trusted, true);
    assert.equal(v2Check.sha, newHead);
  } finally {
    cfg?.stop();
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    trust.clearTrustCaches();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("orbit-identity request-router awaits remindersReady during startup race instead of failing with not-ready error", async () => {
  let resolveReady;
  const remindersReady = new Promise(resolve => { resolveReady = resolve; });
  const plugin = {
    disposed: false,
    assertActive() {},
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

  // Trigger concurrent list + ack while reminderService.start() is still warming up on startup
  const listPromise = dispatchRequest(plugin, { operation: "reminders.list" }, routerDeps);
  const ackPromise = dispatchRequest(plugin, { operation: "reminders.ack", id: "task:1" }, routerDeps);

  setTimeout(() => {
    plugin.reminderService.started = true;
    resolveReady();
  }, 15);

  const [listed, acked] = await Promise.all([listPromise, ackPromise]);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].id, "task:1");
  assert.deepEqual(acked, { id: "task:1", ok: true });
});

test("IndexedJournal secondary indexes match exact semantics and invalidate on mutate, purge, and admin change", async () => {
  let actor = "alice";
  let admins = new Set(["yhyfhgs"]);
  const adapter = new MemoryAdapter();
  const journal = new core.Journal({
    adapter,
    actor: () => actor,
    isAdmin: login => admins.has(login),
  });
  await journal.refresh();

  const dId = core.newId();
  await journal.mutate("decision", dId, {
    title: "Adopt indexed journal?",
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

  const rootComment = core.newId();
  const replyComment = core.newId();
  await journal.mutate("comment", rootComment, {
    taskId: "", decisionId: dId, documentId: "", parentId: "", text: "Root comment", deleted: false, resolved: false, anchor: null,
  });
  actor = "alice";
  await journal.mutate("comment", replyComment, {
    taskId: "", decisionId: dId, documentId: "", parentId: rootComment, text: "Reply comment", deleted: false, resolved: false, anchor: null,
  });
  await journal.mutate("reaction", `${rootComment}--alice`, { commentId: rootComment, value: "like" }, { expectedHeads: [] });

  assert.equal(journal.listByTopic(`decision:${dId}`).length, 2);
  assert.equal(journal.listByTarget(dId).length, 4);
  assert.equal(journal.listByTarget("decision", dId).length, 4);
  assert.equal(journal.query({ kind: "comment", decisionId: dId, parentId: "" }).length, 1);

  const commentPurge = journal.purgeTargets("comment", rootComment);
  assert.equal(commentPurge.length, 3, "Expected root comment + reply + reaction in purgeTargets");
  const decisionPurge = journal.purgeTargets("decision", dId);
  assert.equal(decisionPurge.length, 6, "Expected decision + 2 ballots + 2 comments + 1 reaction");

  // Purge by comment owner removes root comment + reply + reaction and invalidates secondary indexes
  actor = "bob";
  await journal.purge("comment", rootComment, { expectedHeads: journal.get("comment", rootComment).heads });
  assert.equal(journal.get("comment", rootComment), null);
  assert.equal(journal.get("comment", replyComment), null);
  assert.equal(journal.listByTopic(`decision:${dId}`).length, 0);

  // Verify dynamic isAdmin attribution invalidation on admin receipts without reload
  const tId = core.newId();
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
  // Once yhyfhgs is removed from admins dynamically, cached list()/get() snapshots drop `by` without reload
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
  const journal = new core.Journal({ adapter, actor: () => wsActor, adminOf: l => l === "yhyfhgs" });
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

  // Re-validating an already-loaded scope must NOT set a transient scopeError mid-read!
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

  // Defensive clone guarantee: mutating returned record must not corrupt indexed state
  aliceItems[0].values.title = "MUTATED";
  aliceItems[0].assignees.push("mallory");
  const aliceItemsAgain = ws.query({ member: "@me" });
  assert.notEqual(aliceItemsAgain[0].values.title, "MUTATED");
  assert.equal(aliceItemsAgain[0].assignees.includes("mallory"), false);

  // File edit invalidates scan & query caches cleanly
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
  // 1. document-metadata WeakMap invalidation on in-place frontmatter mutation
  const fm = { Author: ["Alice"], orbit_owner: "alice", orbit_permission: "owner", orbit_editors: ["bob"] };
  assert.deepEqual(docMeta.documentAuthors(fm), ["alice"]);
  assert.equal(docMeta.documentOwner(fm), "alice");
  fm.Author.push("Carol");
  fm.orbit_owner = "carol";
  assert.deepEqual(docMeta.documentAuthors(fm), ["alice", "carol"]);
  assert.equal(docMeta.documentOwner(fm), "carol");

  // 2. properties.parse returns independent mutable copies from LRU
  const rawNote = "---\nadded: 2026-11-14\nAuthor:\n  - alice\n---\nBody A\n";
  const p1 = properties.parse(rawNote);
  p1.frontmatter.Author.push("mutated");
  p1.entries[0].lines.push("extra");
  const p2 = properties.parse("---\nadded: 2026-11-14\nAuthor:\n  - alice\n---\nDifferent body same fm\n");
  assert.deepEqual(p2.frontmatter.Author, ["alice"]);
  assert.equal(p2.entries[0].lines.length, 1);

  // 3. safe-markdown plain-text fast path vs rich/unsafe fallback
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
  assert.equal(escapeHtmlOutsideCode("Keep `<b>` and escape <script>"), "Keep `<b>` and escape &lt;script>");

  // 4. access.js segment compilation + CJK + rulesRevision + in-place mutation invalidation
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

  // Mutate rules + bump rulesRevision -> bob gains edit access in Orbit/
  parsed.rules["产品与研发/Orbit/"].editors.push("bob");
  ctx.rulesRevision = 2;
  assert.equal(access.can(ctx, "bob", "edit", "产品与研发/Orbit/Spec.md").ok, true);

  // Direct effective() without rulesRevision also detects in-place mutation
  const eff1 = access.effective(parsed.rules, "产品与研发/Orbit/Spec.md");
  eff1.owners.push("tamper");
  assert.deepEqual(access.effective(parsed.rules, "产品与研发/Orbit/Spec.md").owners, ["yhyfhgs", "alice"]);
});
