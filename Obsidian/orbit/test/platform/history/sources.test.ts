import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import type { Version } from "../../../src/contracts/guard.ts";
import { sourceSays } from "../../../src/contracts/history.ts";
import { createNoteVersions, desktopBackups, fingerprint, keptSource, obsidianSyncSource, probeSyncPlugin, recoverySource } from "../../../src/platform/history/index.ts";
import type { Local } from "../../../src/platform/host/local.ts";
import { keepVersion } from "../../../src/platform/host/versions.ts";

const runFile = promisify(execFile);
const HOUR = 3_600_000;
const BASE = Date.UTC(2026, 10, 1);

function memoryLocal(): Local & { readonly data: Map<string, unknown>; reads: number; keyCalls: number } {
  const data = new Map<string, unknown>();
  const store = {
    data,
    reads: 0,
    keyCalls: 0,
    async read(keys: readonly string[]) {
      store.reads++;
      const out = new Map<string, unknown>();
      for (const key of keys) {
        if (data.has(key)) out.set(key, data.get(key));
      }
      return out;
    },
    async write(put: ReadonlyMap<string, unknown>, remove: readonly string[] = []) {
      for (const key of remove) data.delete(key);
      for (const [key, value] of put) data.set(key, value);
    },
    async keys(prefix: string) {
      store.keyCalls++;
      const out: string[] = [];
      for (const key of data.keys()) {
        if (key.startsWith(prefix)) out.push(key);
      }
      return out;
    },
  };
  return store;
}

function syncStub({
  pages = {},
  contents = {},
  remote = "vault-1" as string | null,
  missing = [] as string[],
}: {
  pages?: Record<string, unknown>;
  contents?: Record<string, string | ArrayBuffer | Uint8Array | Error | null>;
  remote?: string | null;
  missing?: string[];
} = {}) {
  const calls = { history: [] as [string, unknown][], content: [] as unknown[] };
  const sync: Record<string, unknown> = {
    getRemoteVaultId: () => remote,
    async getHistory(path: string, last: unknown) {
      calls.history.push([path, last]);
      const page = pages[`${path}|${last}`];
      if (page instanceof Error) throw page;
      return page ?? { items: [], more: false };
    },
    async getContentForVersion(uid: string | number) {
      calls.content.push(uid);
      const val = contents[String(uid)];
      if (val instanceof Error) throw val;
      if (typeof val === "string") return new TextEncoder().encode(val).buffer;
      return val ?? null;
    },
  };
  for (const name of missing) delete sync[name];
  return {
    sync,
    calls,
    app: { internalPlugins: { getEnabledPluginById: (id: string) => (id === "sync" ? sync : null) } },
  };
}

function recoveryStub(records: { path: string; ts: number; data: string }[], { cursor = true } = {}) {
  const reads = { gets: 0, cursors: 0 };
  const byPath = (path: string) => records.map((value, key) => ({ key, value })).filter(entry => entry.value.path === path);
  const index = {
    async getAll(path: string) { return byPath(path).map(entry => entry.value); },
    ...(cursor ? {
      async openCursor(path: string) {
        reads.cursors++;
        const list = byPath(path);
        let at = 0;
        const make = () => (at < list.length ? {
          primaryKey: list[at]!.key,
          value: list[at]!.value,
          async continue() { at++; return make(); },
        } : null);
        return make();
      },
    } : {}),
  };
  const db = {
    transaction: () => ({
      store: {
        index: () => index,
        async get(key: number) { reads.gets++; return records[key]; },
      },
    }),
  };
  return {
    reads,
    app: { internalPlugins: { getEnabledPluginById: (id: string) => (id === "file-recovery" ? { db } : null) } },
  };
}

test("Obsidian Sync source probes off, not-here, and disconnected without calling Sync", {
  tags: ["history.sync-and-recovery-source", "obsidian-sync.versions"],
}, async () => {
  const signal = new AbortController().signal;
  assert.equal(probeSyncPlugin({}).state, "off");
  assert.equal(probeSyncPlugin({ internalPlugins: { getEnabledPluginById: () => null } }).state, "off");
  assert.equal(probeSyncPlugin(syncStub({ missing: ["getContentForVersion"] }).app).state, "not-here");
  assert.equal(probeSyncPlugin(syncStub({ remote: "" }).app).state, "off");
  const { app, calls } = syncStub({ remote: null });
  const src = obsidianSyncSource(app);
  const listed = await src.list("Plan.md", { most: 10, after: null, since: null }, signal);
  assert.equal(listed.state, "off");
  assert.deepEqual(calls.history, []);
  assert.ok(sourceSays["obsidian-sync"].off.en.length > 0 && sourceSays["obsidian-sync"]["not-here"].zh.length > 0);
  src.dispose();
});

test("Obsidian Sync source follows renames, keeps deleted versions as deleted (not empty text), and hides device metadata", {
  tags: ["history.sync-and-recovery-source", "obsidian-sync.versions"],
}, async () => {
  const signal = new AbortController().signal;
  const pages = {
    "Plan.md|null": {
      items: [
        { uid: "u5", ts: BASE + 9 * HOUR, path: "Plan.md", size: 10, device: "Laptop", username: "Somebody", email: "x@y" },
        { uid: "u4", ts: BASE + 8 * HOUR, path: "Plan.md", relatedpath: "Draft.md", size: 9 },
        { uid: "ignored-after-rename", ts: BASE + 7 * HOUR, path: "Plan.md", size: 9 },
      ],
      more: false,
    },
    "Draft.md|u4": {
      items: [
        { uid: "u3", ts: BASE + 3 * HOUR, path: "Draft.md", size: 9 },
        { uid: "u2", ts: BASE + 2 * HOUR, path: "Draft.md", deleted: true, size: 0 },
      ],
      more: true,
    },
    "Draft.md|u2": {
      items: [{ uid: "u1", ts: BASE, path: "Draft.md", size: 5 }],
      more: false,
    },
  };
  const { app, calls } = syncStub({
    pages,
    contents: { u5: "latest\r\n", u3: "before", u2: "", u1: "" },
  });
  const src = obsidianSyncSource(app);
  const listed = await src.list("Plan.md", { most: 10, after: null, since: "obsidian-sync:u3" }, signal);
  assert.deepEqual(calls.history, [["Plan.md", null], ["Draft.md", "u4"], ["Draft.md", "u2"]]);
  assert.equal(listed.state, "ready");
  assert.equal(listed.mark, "obsidian-sync:u5");
  assert.deepEqual(listed.versions.map(v => [v.id, v.path, v.isNew]), [
    ["obsidian-sync:u5", "Plan.md", true],
    ["obsidian-sync:u3", "Draft.md", false],
    ["obsidian-sync:u2", "Draft.md", false],
    ["obsidian-sync:u1", "Draft.md", false],
  ]);
  const serialized = JSON.stringify(listed);
  assert.equal(serialized.includes("Somebody") || serialized.includes("x@y") || serialized.includes("Laptop"), false);

  const texts = await src.read([
    { id: "obsidian-sync:u5", path: "Plan.md" },
    { id: "obsidian-sync:u2", path: "Draft.md" },
    { id: "obsidian-sync:u1", path: "Draft.md" },
  ], signal);
  assert.deepEqual(texts.get("obsidian-sync:u5"), { is: "text", text: "latest\n" });
  assert.deepEqual(texts.get("obsidian-sync:u2"), { is: "deleted" });
  assert.deepEqual(texts.get("obsidian-sync:u1"), { is: "text", text: "" });
  assert.equal(calls.content.includes("u2"), false);
  src.dispose();
  const reopened = obsidianSyncSource(app);
  const restored = await reopened.read([{ id: "obsidian-sync:u5", path: "Plan.md" }], signal);
  assert.deepEqual(restored.get("obsidian-sync:u5"), { is: "text", text: "latest\n" });
  reopened.dispose();
});

test("Obsidian Sync source returns partial on a failed subsequent page, caches reads, and refuses versions over 1 MiB", {
  tags: ["history.sync-and-recovery-source", "obsidian-sync.versions"],
}, async () => {
  const signal = new AbortController().signal;
  const partialStub = syncStub({
    pages: {
      "A.md|null": { items: [{ uid: 20, ts: BASE + HOUR, path: "A.md" }], more: true },
      "A.md|20": new Error("network down"),
    },
  });
  const partialSrc = obsidianSyncSource(partialStub.app);
  const partial = await partialSrc.list("A.md", { most: 10, after: null, since: null }, signal);
  assert.equal(partial.state, "partial");
  assert.deepEqual(partial.versions.map(v => v.id), ["obsidian-sync:20"]);
  assert.equal(partial.next, null);
  partialSrc.dispose();

  const failingFirst = syncStub({ pages: { "A.md|null": new Error("offline") } });
  const failSrc = obsidianSyncSource(failingFirst.app);
  assert.equal((await failSrc.list("A.md", { most: 10, after: null, since: null }, signal)).state, "unreadable");
  failSrc.dispose();

  const big = new Uint8Array(1_048_577).buffer;
  const { app, calls } = syncStub({
    pages: {
      "A.md|null": {
        items: [
          { uid: "b", ts: BASE + HOUR, path: "A.md" },
          { uid: "a", ts: BASE, path: "A.md" },
        ],
        more: false,
      },
    },
    contents: { a: "\uFEFFone\r\n", b: big },
  });
  const src = obsidianSyncSource(app);
  await src.list("A.md", { most: 10, after: null, since: null }, signal);
  assert.deepEqual((await src.read([{ id: "obsidian-sync:a", path: "A.md" }], signal)).get("obsidian-sync:a"), { is: "text", text: "one\n" });
  assert.deepEqual((await src.read([{ id: "obsidian-sync:a", path: "A.md" }], signal)).get("obsidian-sync:a"), { is: "text", text: "one\n" });
  assert.deepEqual(calls.content, ["a"]);
  const [r1, r2] = await Promise.all([
    src.read([{ id: "obsidian-sync:b", path: "A.md" }], signal),
    src.read([{ id: "obsidian-sync:b", path: "A.md" }], signal),
  ]);
  assert.deepEqual(r1.get("obsidian-sync:b"), { is: "too-large" });
  assert.deepEqual(r2.get("obsidian-sync:b"), { is: "too-large" });
  assert.deepEqual(calls.content, ["a", "b"]);
  assert.deepEqual((await src.read([{ id: "obsidian-sync:unknown", path: "A.md" }], signal)).get("obsidian-sync:unknown"), { is: "gone" });
  src.dispose();
});

test("File recovery source deduplicates without keeping bodies in memory, supports getAll fallback, and reports unavailable states", {
  tags: ["history.sync-and-recovery-source"],
}, async () => {
  const signal = new AbortController().signal;
  const { app, reads } = recoveryStub([
    { path: "A.md", ts: BASE, data: "one\r\n" },
    { path: "B.md", ts: BASE, data: "other\n" },
    { path: "A.md", ts: BASE + HOUR, data: "one\r\n" },
    { path: "A.md", ts: BASE + 2 * HOUR, data: "\uFEFFone\r\ntwo\r\n" },
  ]);
  const src = recoverySource(app);
  const page1 = await src.list("A.md", { most: 1, after: null, since: `recovery:${BASE}` }, signal);
  assert.equal(page1.state, "ready");
  assert.equal(reads.gets, 0);
  assert.deepEqual(page1.versions.map(v => [v.id, v.isNew]), [[`recovery:${BASE + 2 * HOUR}`, true]]);
  assert.ok(page1.next);
  const page2 = await src.list("A.md", { most: 5, after: page1.next, since: `recovery:${BASE}` }, signal);
  assert.deepEqual(page2.versions.map(v => [v.id, v.isNew]), [[`recovery:${BASE}`, false]]);
  assert.equal(page2.next, null);

  const read = await src.read([{ id: `recovery:${BASE + 2 * HOUR}`, path: "A.md" }], signal);
  assert.deepEqual(read.get(`recovery:${BASE + 2 * HOUR}`), { is: "text", text: "one\ntwo\n" });
  assert.equal(reads.gets, 1);
  assert.notEqual(fingerprint("one\n"), fingerprint("one\ntwo\n"));
  src.dispose();

  const noCursor = recoveryStub([{ path: "A.md", ts: BASE, data: "x" }], { cursor: false });
  const fallbackSrc = recoverySource(noCursor.app);
  assert.equal((await fallbackSrc.list("A.md", { most: 10, after: null, since: null }, signal)).versions.length, 1);
  assert.deepEqual((await fallbackSrc.read([{ id: `recovery:${BASE}`, path: "A.md" }], signal)).get(`recovery:${BASE}`), { is: "text", text: "x" });
  fallbackSrc.dispose();

  assert.equal((await recoverySource({}).list("A.md", { most: 10, after: null, since: null }, signal)).state, "off");
  assert.equal((await recoverySource({ internalPlugins: { getEnabledPluginById: () => ({ db: null }) } }).list("A.md", { most: 10, after: null, since: null }, signal)).state, "unreadable");
  assert.equal((await recoverySource({ internalPlugins: { getEnabledPluginById: () => ({ db: {} }) } }).list("A.md", { most: 10, after: null, since: null }, signal)).state, "not-here");
  const odd = { internalPlugins: { getEnabledPluginById: () => ({ db: { transaction: () => ({ store: { index: () => ({}) } }) } }) } };
  assert.equal((await recoverySource(odd).list("A.md", { most: 10, after: null, since: null }, signal)).state, "not-here");
});

test("Kept source reads 30-day versions, hides them as person-only from agents, and finds one note among 20,000 versions under 150 ms", {
  tags: ["history.sync-and-recovery-source"],
}, async () => {
  const signal = new AbortController().signal;
  const local = memoryLocal();
  let clock = BASE;
  await keepVersion(local, "Target.md", new TextEncoder().encode("first\r\n"), "module", clock);
  clock += HOUR;
  await keepVersion(local, "Target.md", new TextEncoder().encode("\uFEFFsecond\r\n"), "restore", clock);

  const src = keptSource(() => local, () => clock);
  const first = await src.list("Target.md", { most: 10, after: null, since: null }, signal);
  assert.equal(first.state, "ready");
  assert.equal(first.versions.length, 2);
  const oldestId = first.versions[1]!.id;
  const newestId = first.versions[0]!.id;
  const withSince = await src.list("Target.md", { most: 10, after: null, since: oldestId }, signal);
  assert.deepEqual(withSince.versions.map(v => v.isNew), [true, false]);

  const read = await src.read([
    { id: newestId, path: "Target.md" },
    { id: oldestId, path: "Target.md" },
    { id: "kept:missing", path: "Target.md" },
  ], signal);
  assert.deepEqual(read.get(newestId), { is: "text", text: "second\n" });
  assert.deepEqual(read.get(oldestId), { is: "text", text: "first\n" });
  assert.deepEqual(read.get("kept:missing"), { is: "gone" });

  const bulk = memoryLocal();
  const put = new Map<string, unknown>();
  const nowMs = BASE + 10 * HOUR;
  for (let i = 0; i < 20_000; i++) {
    const id = `${nowMs - (20_000 - i) * 1000}-${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`;
    const path = i % 2_000 === 0 ? "Needle.md" : `Folder/Note-${i % 500}.md`;
    const info: Version = { id, path, at: new Date(nowMs - (20_000 - i) * 1000).toISOString(), reason: "module", bytes: 12 };
    put.set("private/versions/" + id, info);
  }
  put.set("private/version-room", { used: 240_000, count: 20_000, oldest: nowMs - 20_000_000, last: nowMs });
  await bulk.write(put);

  const fast = keptSource(() => bulk, () => nowMs);
  const startCold = performance.now();
  const cold = await fast.list("Needle.md", { most: 50, after: null, since: null }, signal);
  const coldMs = performance.now() - startCold;
  assert.equal(cold.state, "ready");
  assert.equal(cold.versions.length, 10);
  assert.ok(coldMs < 150, `cold scan of 20,000 kept versions took ${coldMs.toFixed(1)} ms (>= 150 ms)`);

  const startWarm = performance.now();
  const warm = await fast.list("Needle.md", { most: 50, after: null, since: null }, signal);
  const warmMs = performance.now() - startWarm;
  assert.equal(warm.versions.length, 10);
  assert.ok(warmMs < 150, `warm scan took ${warmMs.toFixed(1)} ms`);
  src.dispose();
  fast.dispose();

  const offSrc = keptSource(() => undefined, () => nowMs);
  assert.equal((await offSrc.list("Needle.md", { most: 10, after: null, since: null }, signal)).state, "off");
  offSrc.dispose();
});

test("createNoteVersions gives person kept versions, agent person-only, mobile not-here for Git, and lazy desktop Git", {
  tags: ["history.sync-and-recovery-source", "history.git-source"],
}, async t => {
  const signal = new AbortController().signal;
  const local = memoryLocal();
  await keepVersion(local, "Note.md", new TextEncoder().encode("saved\n"), "module", BASE);

  const mobile = createNoteVersions({ app: {}, desktop: false, versions: () => local, now: () => BASE });
  t.after(() => mobile.dispose());
  const mobilePerson = typeof mobile.provider === "object" && "for" in mobile.provider
    ? mobile.provider.for({ module: "history", by: { person: "ada" }, signal })
    : mobile.provider;
  const mobileAgent = typeof mobile.provider === "object" && "for" in mobile.provider
    ? mobile.provider.for({ module: "history", by: { person: "ada", agent: { id: "ao" } }, signal })
    : mobile.provider;

  const mobileGit = mobilePerson.sources.find(s => s.id === "git")!;
  assert.equal(mobileGit.authors, undefined);
  assert.equal((await mobileGit.list("Note.md", { most: 10, after: null, since: null }, signal)).state, "not-here");
  const agentKept = mobileAgent.sources.find(s => s.id === "kept")!;
  assert.equal((await agentKept.list("Note.md", { most: 10, after: null, since: null }, signal)).state, "person-only");
  const personKept = mobilePerson.sources.find(s => s.id === "kept")!;
  const personList = await personKept.list("Note.md", { most: 10, after: null, since: null }, signal);
  assert.equal(personList.state, "ready");
  assert.equal(personList.versions.length, 1);
  assert.deepEqual((await agentKept.read([{ id: personList.versions[0]!.id, path: "Note.md" }], signal)).get(personList.versions[0]!.id), { is: "gone" });

  const root = await mkdtemp(join(tmpdir(), "orbit-h2-git-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const env = { ...process.env, GIT_AUTHOR_NAME: "Ada", GIT_AUTHOR_EMAIL: "ada@example.org", GIT_COMMITTER_NAME: "Ada", GIT_COMMITTER_EMAIL: "ada@example.org" };
  await runFile("git", ["init", "-b", "main"], { cwd: root, env });
  await writeFile(join(root, "Note.md"), "hello git\n");
  await runFile("git", ["add", "Note.md"], { cwd: root, env });
  await runFile("git", ["commit", "-m", "init"], { cwd: root, env });

  const desktop = createNoteVersions({ app: {}, desktop: true, root, backupHistory: await desktopBackups(), versions: () => local, now: () => BASE });
  let checked = false;
  t.after(desktop.backupHistory!.bind(root, async () => { checked = true; return null; }));
  t.after(() => desktop.dispose());
  const desktopPerson = typeof desktop.provider === "object" && "for" in desktop.provider
    ? desktop.provider.for({ module: "history", by: { person: "ada" }, signal })
    : desktop.provider;
  const desktopGit = desktopPerson.sources.find(s => s.id === "git")!;
  const gitList = await desktopGit.list("Note.md", { most: 10, after: null, since: null }, signal);
  assert.equal(checked, true, "the lazy Git reader asks the same approval owner as the backup desk");
  assert.equal(gitList.state, "ready");
  assert.equal(gitList.versions.length, 1);
  assert.equal(typeof desktopGit.authors, "function");
});

test("history rejects private store paths and mismatched kept copies without hiding ordinary notes", {
  tags: ["history.sync-and-recovery-source"],
}, async t => {
  const local = memoryLocal(), path = "Notes/A.md", ask = { most: 10, after: null, since: null };
  const hidden = "Orbit-Ob/private/versions/A.md";
  const secret = await keepVersion(local, hidden, new TextEncoder().encode("private"), "module", BASE);
  await keepVersion(local, path, new Uint8Array(), "module", BASE);
  const source = keptSource(() => local, () => BASE);
  t.after(() => source.dispose());
  assert.equal((await source.list(hidden, ask, t.signal)).versions.length, 0);
  const listed = await source.list(path, ask, t.signal);
  const id = "kept:" + secret;
  const texts = await source.read([...listed.versions, { id, path }], t.signal);
  assert.deepEqual(texts.get(id), { is: "gone" });
  assert.deepEqual(texts.get(listed.versions[0]!.id), { is: "text", text: "" });
  const unavailable = keptSource(() => { throw new Error("not mounted"); }, () => BASE);
  assert.equal((await unavailable.list(path, ask, t.signal)).state, "unreadable");
  assert.deepEqual((await unavailable.read([{ id, path }], t.signal)).get(id), { is: "unreadable" });
});

test("Obsidian Sync source drops previous-path uploads at or after the rename boundary and keeps it across pages", {
  tags: ["history.sync-and-recovery-source", "obsidian-sync.versions"],
}, async t => {
  const pages = {
    "Moved.md|null": { items: [{ uid: 510, ts: BASE + 5 * HOUR, path: "Moved.md", relatedpath: "Old.md" }], more: false },
    "Old.md|510": {
      items: [
        { uid: 512, ts: BASE + 6 * HOUR, path: "Old.md" },
        { uid: 511, ts: BASE + 5.5 * HOUR, path: "Old.md" },
        { uid: 509, ts: BASE + 4 * HOUR, path: "Old.md" },
      ],
      more: true,
    },
    "Old.md|509": {
      items: [
        { uid: 513, ts: BASE + 7 * HOUR, path: "Old.md" },
        { uid: 508, ts: BASE + 3 * HOUR, path: "Old.md" },
      ],
      more: false,
    },
  };
  const { app } = syncStub({ pages, contents: { 509: "pre", 508: "base" } });
  const source = obsidianSyncSource(app);
  t.after(() => source.dispose());
  const first = await source.list("Moved.md", { most: 1, after: null, since: null }, t.signal);
  assert.equal(first.state, "ready");
  assert.deepEqual(first.versions.map(v => v.id), ["obsidian-sync:509"]);
  assert.ok(first.next);
  const second = await source.list("Moved.md", { most: 10, after: first.next, since: null }, t.signal);
  assert.equal(second.state, "ready");
  assert.deepEqual(second.versions.map(v => v.id), ["obsidian-sync:508"]);

  const textual = syncStub({
    pages: {
      "New.md|null": { items: [{ uid: "rename-r", ts: BASE + 5 * HOUR, path: "New.md", relatedpath: "Prev.md" }], more: false },
      "Prev.md|rename-r": {
        items: [
          { uid: "late-b", ts: BASE + 6 * HOUR, path: "Prev.md" },
          { uid: "older-a", ts: BASE + 4 * HOUR, path: "Prev.md" },
        ],
        more: false,
      },
    },
  });
  const other = obsidianSyncSource(textual.app);
  t.after(() => other.dispose());
  const listed = await other.list("New.md", { most: 10, after: null, since: null }, t.signal);
  assert.deepEqual(listed.versions.map(v => v.id), ["obsidian-sync:older-a"]);
});

test("Sync keeps a valid page but never follows a rename into private storage or a local path", {
  tags: ["history.sync-and-recovery-source", "obsidian-sync.versions"],
}, async t => {
  for (const target of ["Orbit-Ob/PRIVATE/old.md", "Orbit/private/old.md", "Orbit-Ob/kept/old.md", "/Users/other/old.md", "C:\\Docs\\old.md"]) {
    const { app, calls } = syncStub({ pages: {
      "A.md|null": { items: [{ uid: 2, ts: BASE, path: "A.md" }, { uid: 1, ts: BASE, path: "A.md", relatedpath: target }] },
    }, contents: { 2: "" } });
    const source = obsidianSyncSource(app);
    const page = await source.list("A.md", { most: 10, after: null, since: null }, t.signal);
    assert.deepEqual(calls.history, [["A.md", null]]);
    assert.equal(page.state, "partial");
    assert.deepEqual((await source.read(page.versions, t.signal)).get("obsidian-sync:2"), { is: "text", text: "" });
    assert.deepEqual((await source.read([{ id: "obsidian-sync:2", path: target }], t.signal)).get("obsidian-sync:2"), { is: "gone" });
    source.dispose();
  }
});

test("recovery isolates same-time snapshots by path and keeps the readable part of a failed cursor", {
  tags: ["history.sync-and-recovery-source"],
}, async t => {
  const { app } = recoveryStub([{ path: "A.md", ts: BASE, data: "" }, { path: "B.md", ts: BASE, data: "other" }]);
  const source = recoverySource(app), ask = { most: 10, after: null, since: null };
  const page = await source.list("A.md", ask, t.signal);
  await source.list("B.md", ask, t.signal);
  assert.deepEqual((await source.read(page.versions, t.signal)).get("recovery:" + BASE), { is: "text", text: "" });
  const db = { transaction: () => ({ store: { index: () => ({
    async openCursor() {
      return { primaryKey: 1, value: { path: "A.md", ts: BASE, data: "first" }, async continue() { throw new Error("closed"); } };
    },
  }) } }) };
  const broken = recoverySource({ internalPlugins: { getEnabledPluginById: () => ({ db }) } });
  const partial = await broken.list("A.md", ask, t.signal);
  assert.equal(partial.state, "partial");
  assert.deepEqual(partial.versions.map(v => v.id), ["recovery:" + BASE]);
  assert.equal(partial.mark, null);
});

test("cold Sync reads distinguish unavailable history from a confirmed missing version", {
  tags: ["history.sync-and-recovery-source", "obsidian-sync.versions"],
}, async t => {
  const requested = { id: "obsidian-sync:1", path: "A.md" };
  for (const app of [{}, syncStub({ remote: null }).app, syncStub({ pages: { "A.md|null": new Error("offline") } }).app]) {
    const source = obsidianSyncSource(app);
    assert.deepEqual((await source.read([requested], t.signal)).get(requested.id), { is: "unreadable" });
    source.dispose();
  }
  const { app } = syncStub({
    pages: {
      "A.md|null": { items: [{ uid: 2, ts: BASE, path: "A.md" }], more: true },
      "A.md|2": new Error("disconnected"),
      "B.md|null": { items: [], more: false },
    },
    contents: { 2: "available" },
  });
  const source = obsidianSyncSource(app);
  const results = await source.read([requested, { id: "obsidian-sync:2", path: "A.md" }, { id: "obsidian-sync:3", path: "B.md" }], t.signal);
  assert.deepEqual(results.get(requested.id), { is: "unreadable" });
  assert.deepEqual(results.get("obsidian-sync:2"), { is: "text", text: "available" });
  assert.deepEqual(results.get("obsidian-sync:3"), { is: "gone" });
  source.dispose();
});
