import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { renderEnv } from "../../orbit-core/test/helpers/render-dom.mjs";

const require = requireWithObsidian(import.meta.url);
const { GitSource, locateOutput, vaultChange } = require("../plugins/orbit-personal/src/history-git.js");
const { SyncSource, syncPlugin, versionCommits } = require("../plugins/orbit-personal/src/history-sync.js");
const { RecoverySource, fingerprint } = require("../plugins/orbit-personal/src/history-recovery.js");
const { HistorySession, validChange, reasonsOf, notesOf, sourceLanes } = require("../plugins/orbit-personal/src/history-source.js");
const { TextCache } = require("../plugins/orbit-personal/src/history-cache.js");

const sha = index => index.toString(16).padStart(40, "0");
const HOUR = 3600000, BASE = Date.UTC(2026, 10, 1);

function fakeReader({ top = "/repo", prefix = "", shallow = false, head = sha(9), commits = [], blobs = {}, ignored = [], arrived = [], locate = null } = {}) {
  const calls = { run: [], reachable: [], noteLog: [], blobs: [], ignored: [], disposed: 0 };
  const reader = {
    calls,
    async run(args, options) {
      calls.run.push(args);
      if (locate) return locate(args, options);
      return { code: 0, stdout: Buffer.from(`${top}\n${prefix}\n${shallow}\n`) };
    },
    async head() { return head; },
    async ignored(path) { calls.ignored.push(path); return ignored.includes(path); },
    async reachable(base, to) { calls.reachable.push([base, to]); return new Set(arrived); },
    async noteLog(path, limit) { calls.noteLog.push({ path, limit }); return commits; },
    async blobs(specs) { calls.blobs.push([...specs]); return new Map(specs.map(spec => [spec, Object.hasOwn(blobs, spec) ? blobs[spec] : { missing: true }])); },
    dispose() { calls.disposed++; },
  };
  return reader;
}

function gitApp(base = "/repo") { return { vault: { adapter: { getBasePath: () => base } } }; }
function gitSource(reader, options = {}) {
  const made = [];
  const source = new GitSource(options.app || gitApp(), { createReader: config => { made.push(config); return reader; }, findGit: async () => "git", watch: () => () => {} });
  return { source, made };
}

describe("the Git source of a note's history", () => {
  it("reads the repository around the vault, also when the vault lies inside a larger repository", async () => {
    assert.deepEqual(locateOutput("/repo\nNotes/Vault/\ntrue\n"), { top: "/repo", prefix: "Notes/Vault/", shallow: true });
    const commits = [
      { sha: sha(1), parents: [], at: BASE, login: "someone", message: "add", paths: [{ status: "A", path: "Notes/Vault/Plan.md", oldPath: "" }] },
      { sha: sha(2), parents: [sha(1)], at: BASE + 2 * HOUR, login: "someone", message: "edit", paths: [{ status: "M", path: "Notes/Vault/Plan.md", oldPath: "Notes/Vault/Plan.md" }] },
    ];
    const reader = fakeReader({ prefix: "Notes/Vault/", commits, head: sha(2) });
    const { source, made } = gitSource(reader, { app: gitApp("/repo/Notes/Vault") });
    const found = await source.history("Plan.md", 100);
    assert.equal(found.state, "ok");
    assert.deepEqual(made.map(config => config.root), ["/repo/Notes/Vault", "/repo"]);
    assert.deepEqual(reader.calls.noteLog, [{ path: "Notes/Vault/Plan.md", limit: 100 }]);
    assert.deepEqual(reader.calls.ignored, ["Notes/Vault/Plan.md"]);
    assert.deepEqual(found.changes.map(change => [change.path, change.base, change.head, change.editor]), [
      ["Plan.md", `git:${sha(1)}`, `git:${sha(2)}`, "git"],
      ["Plan.md", "", `git:${sha(1)}`, "git"],
    ]);
    assert.ok(found.changes.every(change => !("login" in change) || change.login === undefined));
    const texts = await source.texts([{ key: "k", id: `git:${sha(2)}`, path: "Plan.md" }]);
    assert.deepEqual(reader.calls.blobs.at(-1), [`${sha(2)}:Notes/Vault/Plan.md`]);
    assert.deepEqual(texts.get("k"), { missing: true });
  });

  it("groups the versions of one sitting for the history page and lists each of them for the comments, from Git and from Obsidian Sync", async () => {
    const MINUTE = 60000, paths = [{ status: "M", path: "Plan.md", oldPath: "Plan.md" }], times = [0, 5, 10].map(minute => BASE + minute * MINUTE);
    const { source } = gitSource(fakeReader({ commits: times.map((at, index) => ({ sha: sha(index + 1), parents: index ? [sha(index)] : [], at, login: "someone", message: "auto", paths: index ? paths : [{ ...paths[0], status: "A" }] })), head: sha(3) }));
    const items = times.map((ts, index) => ({ uid: index + 1, ts, path: "Plan.md" })).reverse();
    const plugin = { getRemoteVaultId: () => "vault", getHistory: async (_path, last) => ({ items: last ? [] : items, more: false }), getContentForVersion: async () => null };
    const sync = new SyncSource({ internalPlugins: { getEnabledPluginById: () => plugin } });
    const heads = async options => (await Promise.all([source, sync].map(item => item.history("Plan.md", 100, options)))).map(found => found.changes.map(change => [change.base, change.head].join(" ")));
    assert.deepEqual(await heads(), [[` git:${sha(3)}`], [" sync:3"]]);
    assert.deepEqual(await heads({ apart: true }), [[`git:${sha(2)} git:${sha(3)}`, `git:${sha(1)} git:${sha(2)}`, ` git:${sha(1)}`], ["sync:2 sync:3", "sync:1 sync:2", " sync:1"]]);
  });

  it("starts the history of a note that entered the vault from elsewhere in the repository where it entered", () => {
    const change = vaultChange({ path: "Vault/Plan.md", oldPath: "Drafts/Plan.md", base: sha(3), head: sha(4), editor: "git", at: "x", firstAt: "x", commits: 1 }, "Vault/");
    assert.deepEqual([change.path, change.oldPath, change.base, change.head], ["Plan.md", "", "", `git:${sha(4)}`]);
    assert.equal(vaultChange({ path: "Other/Plan.md", oldPath: "", base: "", head: sha(5) }, "Vault/"), null);
  });

  it("names every case without Git history instead of failing", async () => {
    const notRepo = fakeReader({ locate: async () => ({ code: 128, stdout: Buffer.from("") }) });
    assert.equal((await gitSource(notRepo).source.history("Plan.md", 10)).state, "no-repository");
    const noGit = fakeReader({ locate: async () => { throw Object.assign(new Error("git rev-parse could not start Git."), { code: "ENOENT" }); } });
    assert.equal((await gitSource(noGit).source.history("Plan.md", 10)).state, "no-git");
    assert.equal((await new GitSource({ vault: { adapter: {} } }).history("Plan.md", 10)).state, "no-desktop");
    const ignored = fakeReader({ ignored: ["Plan.md"] });
    const ignoredFound = await gitSource(ignored).source.history("Plan.md", 10);
    assert.equal(ignoredFound.state, "ignored");
    assert.deepEqual(ignored.calls.noteLog, []);
    const empty = fakeReader({ head: null });
    assert.equal((await gitSource(empty).source.history("Plan.md", 10)).state, "no-commits");
    const untracked = fakeReader({ head: sha(7) });
    assert.equal((await gitSource(untracked).source.history("Plan.md", 10)).state, "untracked");
    const broken = fakeReader({ head: sha(7) });
    broken.noteLog = async () => { throw new Error("git log failed with exit code 128."); };
    assert.equal((await gitSource(broken).source.history("Plan.md", 10)).state, "failed");
  });

  it("adds the saved note as an entry Not committed when it differs from its version at HEAD, and only then", async () => {
    const file = { path: "Plan.md", stat: { mtime: BASE + 5 * HOUR } };
    const commits = [{ sha: sha(1), parents: [], at: BASE, login: "x", message: "", paths: [{ status: "A", path: "Plan.md", oldPath: "" }] }];
    const changed = fakeReader({ head: sha(1), commits, blobs: { [`${sha(1)}:Plan.md`]: { text: "one\r\n" } } });
    const found = await gitSource(changed).source.history("Plan.md", 10, { file, read: async () => "one\ntwo\n" });
    assert.deepEqual(found.changes.map(change => [change.editor, change.base, change.head]), [["working", `git:${sha(1)}`, `working:${BASE + 5 * HOUR}`], ["git", "", `git:${sha(1)}`]]);
    const same = fakeReader({ head: sha(1), commits, blobs: { [`${sha(1)}:Plan.md`]: { text: "one\r\n" } } });
    assert.deepEqual((await gitSource(same).source.history("Plan.md", 10, { file, read: async () => "one\n" })).changes.map(change => change.editor), ["git"]);
    const fresh = fakeReader({ head: null });
    const created = await gitSource(fresh).source.history("Plan.md", 10, { file, read: async () => "new\n" });
    assert.deepEqual(created.changes.map(change => [change.editor, change.base]), [["working", ""]]);
    assert.equal(created.state, "ok");
  });

  it("looks for the repository again after a try that failed, but not after an answer", async () => {
    let broken = true;
    const reader = fakeReader({ head: sha(1), locate: async () => { if (broken) throw new Error("git rev-parse timed out."); return { code: 0, stdout: Buffer.from("/repo\n\nfalse\n") }; } });
    const { source } = gitSource(reader);
    assert.equal((await source.history("Plan.md", 10)).state, "failed");
    broken = false;
    assert.equal((await source.history("Plan.md", 10)).state, "untracked");
    await source.history("Plan.md", 10);
    assert.equal(reader.calls.run.length, 2);
  });
});

function syncStub({ pages = {}, contents = {}, remote = "vault-1", missing = [] } = {}) {
  const calls = { history: [], content: [] };
  const sync = {
    getRemoteVaultId: () => remote,
    async getHistory(path, last) { calls.history.push([path, last]); const page = pages[`${path}|${last}`]; if (page instanceof Error) throw page; return page || { items: [], more: false }; },
    async getContentForVersion(uid) { calls.content.push(uid); const text = contents[uid]; if (text instanceof Error) throw text; return typeof text === "string" ? new TextEncoder().encode(text).buffer : text; },
  };
  for (const name of missing) delete sync[name];
  return { sync, calls, app: { internalPlugins: { getEnabledPluginById: id => (id === "sync" ? sync : null) } } };
}

describe("the Obsidian Sync source of a note's history", () => {
  it("is absent, unsupported or not connected without calling Sync", async () => {
    assert.equal(syncPlugin({}).state, "absent");
    assert.equal(syncPlugin({ internalPlugins: { getEnabledPluginById: () => null } }).state, "absent");
    assert.equal(syncPlugin(syncStub({ missing: ["getContentForVersion"] }).app).state, "unsupported");
    assert.equal(syncPlugin(syncStub({ remote: "" }).app).state, "not-connected");
    const { app, calls } = syncStub({ remote: null });
    assert.equal((await new SyncSource(app).history("Plan.md", 10)).state, "not-connected");
    assert.deepEqual(calls.history, []);
  });

  it("pages as Obsidian's version history does and follows a rename to the earlier path", async () => {
    const pages = {
      "Plan.md|null": { items: [
        { uid: "u5", ts: BASE + 9 * HOUR, path: "Plan.md", size: 10, device: "Laptop", username: "Somebody", email: "x@y" },
        { uid: "u4", ts: BASE + 8 * HOUR, path: "Plan.md", relatedpath: "Draft.md", size: 9 },
        { uid: "ignored-after-rename", ts: BASE + 7 * HOUR, path: "Plan.md", size: 9 },
      ], more: false },
      "Draft.md|u4": { items: [
        { uid: "u3", ts: BASE + 3 * HOUR, path: "Draft.md", size: 9 },
        { uid: "u2", ts: BASE + 2 * HOUR, path: "Draft.md", deleted: true, size: 0 },
      ], more: true },
      "Draft.md|u2": { items: [{ uid: "u1", ts: BASE, path: "Draft.md", size: 5 }], more: false },
    };
    const { app, calls } = syncStub({ pages });
    const found = await new SyncSource(app).history("Plan.md", 10);
    assert.deepEqual(calls.history, [["Plan.md", null], ["Draft.md", "u4"], ["Draft.md", "u2"]]);
    assert.equal(found.state, "ok");
    assert.deepEqual(found.changes.map(change => [change.path, change.oldPath, change.base, change.head, change.editor]), [
      ["Plan.md", "Draft.md", "sync:u3", "sync:u5", "sync"],
      ["Draft.md", "", "", "sync:u3", "sync"],
      ["Draft.md", "", "", "sync:u1", "sync"],
    ]);
    assert.equal(JSON.stringify(found).includes("Somebody") || JSON.stringify(found).includes("x@y") || JSON.stringify(found).includes("Laptop"), false);
  });

  it("groups versions of one session and starts again after a deletion", () => {
    const commits = versionCommits([
      { uid: 1, ts: BASE, path: "A.md" }, { uid: 2, ts: BASE + 60000, path: "A.md" }, { uid: 3, ts: BASE + 120000, path: "A.md", deleted: true }, { uid: 4, ts: BASE + 180000, path: "A.md" },
    ]);
    assert.deepEqual(commits.map(commit => [commit.sha, commit.parents, commit.paths[0].status]), [["sync:1", [], "A"], ["sync:2", ["sync:1"], "M"], ["sync:4", [], "A"]]);
  });

  it("reads a version's text once, refuses one over 1 MiB and reports a failed history as failed", async () => {
    const big = new Uint8Array(1048577).buffer;
    const { app, calls } = syncStub({ pages: { "A.md|null": { items: [{ uid: "b", ts: BASE + HOUR, path: "A.md" }, { uid: "a", ts: BASE, path: "A.md" }], more: false } }, contents: { a: "one\r\n", b: big } });
    const source = new SyncSource(app);
    await source.history("A.md", 10);
    assert.deepEqual(await source.text("sync:a"), { text: "one\n" });
    assert.deepEqual(await source.text("sync:a"), { text: "one\n" });
    assert.deepEqual(calls.content, ["a"]);
    const twice = await Promise.all([source.text("sync:b"), source.text("sync:b")]);
    assert.deepEqual(twice, [{ tooLarge: true }, { tooLarge: true }]);
    assert.deepEqual(calls.content, ["a", "b"]);
    assert.deepEqual(await source.text("sync:unknown"), { missing: true });
    const failing = syncStub({ pages: { "A.md|null": new Error("offline") } });
    assert.equal((await new SyncSource(failing.app).history("A.md", 10)).state, "failed");
  });
});

function recoveryStub(records, { cursor = true } = {}) {
  const reads = { gets: 0, cursors: 0 };
  const byPath = path => records.map((value, key) => ({ key, value })).filter(entry => entry.value.path === path);
  const index = {
    async getAll(path) { return byPath(path).map(entry => entry.value); },
    ...(cursor ? { async openCursor(path) {
      reads.cursors++;
      const list = byPath(path); let at = 0;
      const make = () => (at < list.length ? { primaryKey: list[at].key, value: list[at].value, async continue() { at++; return make(); } } : null);
      return make();
    } } : {}),
  };
  const db = { transaction: () => ({ store: { index: () => index, async get(key) { reads.gets++; return records[key]; } } }) };
  return { reads, app: { internalPlugins: { getEnabledPluginById: id => (id === "file-recovery" ? { db } : null) } } };
}

describe("the File recovery source of a note's history", () => {
  it("lists this device's snapshots without keeping their text and reads one only when the view asks", async () => {
    const { app, reads } = recoveryStub([
      { path: "A.md", ts: BASE, data: "one\n" },
      { path: "B.md", ts: BASE, data: "other\n" },
      { path: "A.md", ts: BASE + HOUR, data: "one\n" },
      { path: "A.md", ts: BASE + 2 * HOUR, data: "one\ntwo\n" },
    ]);
    const source = new RecoverySource(app);
    const found = await source.history("A.md", 10);
    assert.equal(found.state, "ok");
    assert.deepEqual(found.changes.map(change => [change.base, change.head, change.editor]), [[`recovery:${BASE}`, `recovery:${BASE + 2 * HOUR}`, "recovery"], ["", `recovery:${BASE}`, "recovery"]]);
    assert.equal(reads.gets, 0);
    assert.deepEqual(await source.text(`recovery:${BASE + 2 * HOUR}`), { text: "one\ntwo\n" });
    assert.equal(reads.gets, 1);
    assert.equal(fingerprint("one\n") === fingerprint("one\ntwo\n"), false);
  });

  it("reads through getAll where no cursor exists, and names each unavailable state", async () => {
    const { app } = recoveryStub([{ path: "A.md", ts: BASE, data: "x" }], { cursor: false });
    const source = new RecoverySource(app);
    assert.equal((await source.history("A.md", 10)).changes.length, 1);
    assert.deepEqual(await source.text(`recovery:${BASE}`), { text: "x" });
    assert.equal((await new RecoverySource({}).history("A.md", 10)).state, "absent");
    assert.equal((await new RecoverySource({ internalPlugins: { getEnabledPluginById: () => ({ db: null }) } }).history("A.md", 10)).state, "unavailable");
    assert.equal((await new RecoverySource({ internalPlugins: { getEnabledPluginById: () => ({ db: {} }) } }).history("A.md", 10)).state, "unsupported");
    const odd = { internalPlugins: { getEnabledPluginById: () => ({ db: { transaction: () => ({ store: { index: () => ({}) } }) } }) } };
    assert.equal((await new RecoverySource(odd).history("A.md", 10)).state, "unsupported");
  });
});

describe("one timeline of a note's history", () => {
  const stubSource = (changes, texts = {}, state = "ok") => ({
    async history() { return { changes, full: false, revision: changes.map(change => change.head).join(","), state }; },
    async texts(requests) { return new Map(requests.map(request => [request.key, Object.hasOwn(texts, request.id) ? { text: texts[request.id] } : { missing: true }])); },
    async text(id) { return Object.hasOwn(texts, id) ? { text: texts[id] } : { missing: true }; },
    follow() {}, dispose() {},
  });
  const app = { vault: { getAbstractFileByPath: () => null, on: () => ({}), offref() {} } };

  it("merges the sources newest first and reads a range across sources from both", async () => {
    const git = stubSource([{ path: "A.md", oldPath: "", base: "", head: "git:a", editor: "git", at: new Date(BASE).toISOString(), firstAt: new Date(BASE).toISOString(), commits: 1 }], { "git:a": "one\n" });
    const sync = stubSource([{ path: "A.md", oldPath: "A.md", base: "sync:1", head: "sync:2", editor: "sync", at: new Date(BASE + HOUR).toISOString(), firstAt: new Date(BASE + HOUR).toISOString(), commits: 1 }], { "sync:1": "one\n", "sync:2": "one\ntwo\n" });
    const recovery = stubSource([], {}, "absent");
    const session = new HistorySession(app, { git, sync, recovery });
    const found = await session.history("A.md", { limit: 100 });
    assert.deepEqual(found.changes.map(change => change.head), ["sync:2", "git:a"]);
    assert.deepEqual(found.state, { git: "ok", sync: "ok", recovery: "absent", shallow: false });
    const net = { path: "A.md", oldPath: "", base: "", head: "sync:2", editor: "sync", at: found.changes[0].at };
    assert.deepEqual(await session.read(net), { before: "", after: "one\ntwo\n", oldPath: "A.md" });
    const pairs = await session.texts(found.changes);
    assert.deepEqual([...pairs.values()], [{ before: "one\n", after: "one\ntwo\n" }, { before: "", after: "one\n" }]);
    await assert.rejects(session.read({ path: "A.md", base: "", head: "nope" }), /unavailable/);
    session.dispose();
  });

  it("counts a commit as new that was made before the last look but arrived after it, for example from another device that was offline", async () => {
    const commit = (n, at, parents) => ({ sha: sha(n), parents: parents.map(sha), at, login: "x", message: "", paths: [{ status: parents.length ? "M" : "A", path: "A.md", oldPath: parents.length ? "A.md" : "" }] });
    const stored = new Map(), device = { ...app, loadLocalStorage: key => stored.get(key) ?? null, saveLocalStorage: (key, value) => stored.set(key, value), vault: { ...app.vault, adapter: { getBasePath: () => "/repo" } } };
    const none = stubSource([], {}, "absent");
    const look = async reader => {
      const session = new HistorySession(device, { git: gitSource(reader, { app: device }).source, sync: none, recovery: none });
      try { return (await session.history("A.md", { limit: 100 })).changes.map(change => [change.head, change.afterLook]); } finally { session.dispose(); }
    };
    const first = commit(1, BASE, []), offline = commit(2, BASE + HOUR, [1]);
    await look(fakeReader({ head: sha(1), commits: [first] }));
    const later = fakeReader({ head: sha(3), commits: [first, offline], arrived: [sha(2), sha(3)] });
    assert.deepEqual(await look(later), [[`git:${sha(2)}`, true], [`git:${sha(1)}`, false]]);
    assert.deepEqual(later.calls.reachable, [[sha(1), sha(3)]]);
    assert.deepEqual(await look(fakeReader({ head: sha(3), commits: [first, offline] })), [[`git:${sha(2)}`, false], [`git:${sha(1)}`, false]]);
  });

  it("says that a saved note over 1 MiB is not compared, instead of showing its text as added or removed", async () => {
    const file = { path: "A.md", stat: { mtime: BASE } }, large = { ...app, vault: { ...app.vault, getAbstractFileByPath: () => file, cachedRead: async () => "汉".repeat(400000) } };
    const git = stubSource([], { "git:a": "one\n" }), session = new HistorySession(large, { git, sync: stubSource([]), recovery: stubSource([]) });
    const change = { path: "A.md", oldPath: "A.md", base: "git:a", head: `working:${BASE}`, editor: "working", at: new Date(BASE).toISOString() };
    await assert.rejects(session.read(change), /over 1 MiB/);
    assert.equal((await session.texts([change])).size, 0);
    session.dispose();
  });

  it("says where a history of many versions stops once the page has read as much as it shows", async () => {
    const changes = Array.from({ length: 301 }, (_, i) => ({ path: "A.md", oldPath: "A.md", base: `sync:${i}`, head: `sync:${i + 1}`, editor: "sync", at: new Date(BASE + i * HOUR).toISOString() }));
    const session = new HistorySession(app, { git: stubSource([], {}, "absent"), sync: stubSource(changes), recovery: stubSource([], {}, "absent") });
    const stops = async limit => (await session.history("A.md", { limit })).notes.filter(note => note.includes("newest"));
    assert.deepEqual([await stops(100), await stops(300)], [[], ["The history shows the newest 300 versions. Older changes may be missing."]]);
    session.dispose();
  });

  it("explains an empty history by what would give the note one, and notes what limits a shown history", () => {
    const reasons = reasonsOf({ git: "no-repository", sync: "absent", recovery: "absent" });
    assert.equal(reasons.length, 3);
    assert.ok(reasons[0].includes("Git"));
    assert.deepEqual(reasonsOf({ git: "ok", sync: "ok", recovery: "ok" }), []);
    assert.equal(reasonsOf({ sync: "unsupported" })[0], "Sync's version history is not available in this version of Obsidian.");
    assert.ok(notesOf({ git: "ok", shallow: true }).some(note => note.includes("shallow")));
    assert.ok(notesOf({ sync: "partial" }).length === 1);
  });

  it("validates changes by their version IDs and names each source with its own lane", () => {
    assert.equal(validChange({ path: "A.md", base: "", head: "sync:2" }), true);
    assert.equal(validChange({ path: "A.md", base: "git:abc", head: "working:5" }), true);
    assert.equal(validChange({ path: "A.md", base: "", head: sha(1) }), false);
    assert.equal(validChange({ path: "", base: "", head: "sync:2" }), false);
    const lanes = sourceLanes();
    assert.equal(lanes.name("sync"), "Sync");
    assert.equal(lanes.name("git"), "Git");
    assert.notEqual(lanes.hue("git"), lanes.hue("sync"));
    const { doc } = renderEnv(), written = agent => { const head = doc.createElement("div"); lanes.author(head, { agent }); return head.textContent; };
    assert.match(written({ harness: "Claude Code", model: "Opus 5.5" }), /Claude Code\/Opus 5\.5/, "a comment by an agent names its agent on the version it was written on");
    assert.equal(written(null), "", "the person's own comment names nobody");
  });

  it("keeps at most its byte limit of texts, oldest first out", () => {
    const cache = new TextCache(20);
    cache.set("a", { text: "12345" }); cache.set("b", { text: "12345" }); cache.get("a"); cache.set("c", { text: "12345" });
    assert.deepEqual([...cache.entries.keys()], ["a", "c"]);
    cache.set("huge", { text: "x".repeat(50) });
    assert.equal(cache.has("huge"), false);
  });
});
