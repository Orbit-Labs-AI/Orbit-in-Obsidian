import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { requireWithObsidian } from "./helpers/obsidian.mjs";

const require = requireWithObsidian(import.meta.url);
const { historyVersionSource, snapshotsOf } = require("../plugins/orbit-personal/src/history-source.js");
const { GitSource } = require("../plugins/orbit-personal/src/history-git.js");
const { RecoverySource } = require("../plugins/orbit-personal/src/history-recovery.js");
const { SyncSource } = require("../plugins/orbit-personal/src/history-sync.js");
const { blobId } = require("../../orbit-core/collab/comment-origin.js");
const { digest } = require("../../orbit-core/markdown/markdown.js");
const { trackAnchor } = require("../../orbit-core/collab/anchor-track.js");
const { registerHistorySource, historySource } = require("../../orbit-core/collab/history-source.js");

const BASE = Date.UTC(2026, 11, 1);
const NOTE = "Notes/Plan.md";
const ORIGINAL = "# Plan\n\nThe quick brown fox jumps over the dog.\n\nEnd.\n";
const FIRST = "# Plan\n\nThe quick brown fox leaps over the sleepy dog.\n\nEnd.\n";
const SECOND = "# Plan\n\nA quick brown fox leaps over the sleepy old dog today.\n\nEnd.\n";

function change(base, head, at, editor) { return { path: NOTE, base, head, editor, at: new Date(BASE + at).toISOString() }; }

function fakeSession(changes, texts, calls) {
  return () => ({
    async history(path, { limit }) { calls.history.push({ path, limit }); return { changes, full: false }; },
    async versionTexts(requests) { calls.texts.push(requests.map(item => item.id)); return new Map(requests.map(item => [item.key, Object.hasOwn(texts, item.id) ? { text: texts[item.id] } : { missing: true }])); },
    dispose() { calls.disposed++; },
  });
}

const changes = [
  change("recovery:r1", "sync:s1", 2 * 3600000, "sync"),
  change("git:c0", "git:c1", 3600000, "git"),
  change("git:c1", "git:c2", 3 * 3600000, "git"),
  change("git:c2", "working:now", 4 * 3600000, "working"),
];
const texts = { "git:c0": ORIGINAL, "git:c1": ORIGINAL, "sync:s1": FIRST, "git:c2": SECOND, "recovery:r1": ORIGINAL };

describe("Personal history versions for comment anchors", () => {
  it("lists one snapshot per version of Git, Obsidian Sync and File recovery in time order and leaves out the working copy", () => {
    assert.deepEqual(snapshotsOf(changes).map(item => item.id), ["git:c0", "git:c1", "sync:s1", "git:c2"]);
  });

  it("binds the comment's version by its Git blob and answers every later version in time order", async () => {
    const calls = { history: [], texts: [], disposed: 0 };
    const source = historyVersionSource({}, { open: fakeSession(changes, texts, calls) });
    const history = await source.versions(NOTE, { blob: blobId(ORIGINAL) });
    assert.equal(history.base.text, ORIGINAL);
    assert.equal(history.base.nearest, false);
    assert.equal(history.start, null);
    assert.deepEqual(history.versions.map(item => item.id), ["git:c1", "sync:s1", "git:c2"]);
    assert.deepEqual([history.more, history.total], [false, 3]);
    assert.equal(calls.disposed, 1);
  });

  it("reads the later versions in chunks after a checkpoint, as the shared follower asks", async () => {
    const source = historyVersionSource({}, { open: fakeSession(changes, texts, { history: [], texts: [], disposed: 0 }) });
    const first = await source.versions(NOTE, { blob: blobId(ORIGINAL) }, { limit: 2 });
    assert.deepEqual(first.versions.map(item => item.id), ["git:c1", "sync:s1"]);
    assert.deepEqual([first.more, first.total], [true, 3]);
    assert.equal(first.versions[1].blob, blobId(FIRST), "a version names its text, so the follower sees when a merge gave it another one");
    const rest = await source.versions(NOTE, { blob: blobId(ORIGINAL) }, { base: first.base.id, after: "sync:s1", limit: 2 });
    assert.deepEqual([rest.start.id, rest.start.text], ["sync:s1", FIRST]);
    assert.equal(rest.base.text, undefined);
    assert.deepEqual(rest.versions.map(item => item.id), ["git:c2"]);
    assert.equal(rest.more, false);
    const none = await source.versions(NOTE, { blob: blobId(ORIGINAL) }, { base: first.base.id, after: "git:c2", limit: 0 });
    assert.deepEqual([none.versions.length, none.more], [0, false]);
  });

  it("reports no more work when only unreadable snapshots follow a saved checkpoint", async () => {
    const source = historyVersionSource({}, { open: fakeSession(changes, { ...texts, "git:c2": null }, { history: [], texts: [], disposed: 0 }) });
    const checkpoint = { base: "git:c0", after: "sync:s1" };
    for (const limit of [0, 1, 128]) {
      const result = await source.versions(NOTE, { blob: blobId(ORIGINAL) }, { ...checkpoint, limit });
      assert.equal(result.start.text, FIRST);
      assert.deepEqual(result.versions, []);
      assert.equal(result.more, false);
    }
  });

  it("pages across unreadable snapshots and preserves an empty but readable version", async () => {
    const history = [], bodies = { "git:v0": ORIGINAL, "git:v33": "", "git:v35": SECOND };
    for (let i = 1; i <= 36; i++) history.push(change(`git:v${i - 1}`, `git:v${i}`, i * 60000, "git"));
    const source = historyVersionSource({}, { open: fakeSession(history, bodies, { history: [], texts: [], disposed: 0 }) });
    const page = (after, limit) => source.versions(NOTE, { blob: blobId(ORIGINAL) }, { base: "git:v0", after, limit });
    assert.equal((await page("git:v0", 0)).more, true);
    const first = await page("git:v0", 1);
    assert.deepEqual(first.versions.map(v => [v.id, v.text]), [["git:v33", ""]]);
    assert.equal(first.more, true);
    const last = await page("git:v33", 1);
    assert.deepEqual(last.versions.map(v => v.id), ["git:v35"]);
    assert.equal(last.more, false);
    assert.equal((await page("git:v35", 0)).more, false);
  });

  it("keeps an early base and every readable version when the requested history exceeds the text cache", async () => {
    const history = [], bodies = { "git:v0": ORIGINAL };
    for (let i = 1; i <= 275; i++) {
      history.push(change(`git:v${i - 1}`, `git:v${i}`, i * 60000, "git"));
      bodies[`git:v${i}`] = String(i);
    }
    const source = historyVersionSource({}, { open: fakeSession(history, bodies, { history: [], texts: [], disposed: 0 }) });
    const page = await source.versions(NOTE, { blob: blobId(ORIGINAL) });
    assert.equal(page.base.text, ORIGINAL);
    assert.deepEqual(page.versions.map(v => v.text), Object.values(bodies).slice(1));
    assert.equal(page.more, false);
  });

  it("finds the newest version where the follower's locate places the passage, and has no ceiling of versions", async () => {
    const source = historyVersionSource({}, { open: fakeSession(changes, texts, { history: [], texts: [], disposed: 0 }) });
    const located = await source.versions(NOTE, { locate: text => { const at = text.indexOf("sleepy dog"); return at === -1 ? null : { from: at, to: at + 10 }; } });
    assert.deepEqual([located.base.id, located.base.from, located.base.to], ["sync:s1", FIRST.indexOf("sleepy dog"), FIRST.indexOf("sleepy dog") + 10]);
    const many = [], bodies = { "git:v0": ORIGINAL };
    for (let index = 1; index <= 150; index += 1) { many.push(change(`git:v${index - 1}`, `git:v${index}`, index * 60000, "git")); bodies[`git:v${index}`] = `${ORIGINAL}\nLine ${index}.\n`; }
    const long = historyVersionSource({}, { open: fakeSession(many, bodies, { history: [], texts: [], disposed: 0 }) });
    const chunk = await long.versions(NOTE, { blob: blobId(ORIGINAL) }, { limit: 32 });
    assert.deepEqual([chunk.versions.length, chunk.more, chunk.total], [32, true, 150]);
  });

  it("binds by the note's digest, else by the version nearest in time that the follower's locate accepts, and answers null without a history", async () => {
    const calls = { history: [], texts: [], disposed: 0 };
    const source = historyVersionSource({}, { open: fakeSession(changes, texts, calls) });
    assert.equal((await source.versions(NOTE, { hash: digest(FIRST) })).base.id, "sync:s1");
    const asked = [], locate = (text, when) => { asked.push(when); const at = text.indexOf("quick brown fox"); return at === -1 ? null : { from: at, to: at + 15, proof: 2 }; };
    const near = await source.versions(NOTE, { hash: "unknown", at: BASE + 3600000 + 1, locate });
    assert.deepEqual([near.base.id, near.base.nearest, near.base.from], ["git:c1", true, ORIGINAL.indexOf("quick brown fox")], "the version of the comment's time, not the newest one");
    assert.deepEqual(asked, ["earlier", "later", "later"], "the follower says how much proof the time of a version asks for");
    const empty = historyVersionSource({}, { open: fakeSession([], {}, calls) });
    assert.equal(await empty.versions(NOTE, { blob: blobId(ORIGINAL) }), null);
    assert.equal(await source.versions(NOTE, {}), null);
    assert.equal(calls.disposed, 3);
  });

  it("goes on from the last version it followed when the first one is no longer kept", async () => {
    const source = historyVersionSource({}, { open: fakeSession(changes.slice(2), texts, { history: [], texts: [], disposed: 0 }) });
    const rest = await source.versions(NOTE, { blob: "gone" }, { base: "recovery:r0", after: "git:c1", limit: 8 });
    assert.deepEqual([rest.start.id, rest.start.text, rest.versions.map(item => item.id), rest.more], ["git:c1", ORIGINAL, ["git:c2"], false]);
  });

  it("asks again for a history that could not answer: once soon after the start, when a source appears, and at most every five minutes", async () => {
    let clock = BASE, wake = null, sync = null;
    const events = [], calls = { history: [], texts: [], disposed: 0 }, found = [];
    const app = { workspace: { trigger: name => events.push(name) }, internalPlugins: { getEnabledPluginById: id => (id === "sync" ? sync : null) } };
    const source = historyVersionSource(app, { open: fakeSession(found, texts, calls), now: () => clock, setTimer: (fn, ms) => { wake = { fn, ms }; return 1; }, clearTimer() { wake = null; } });
    const first = source.revision();
    assert.equal(await source.versions(NOTE, { blob: blobId(ORIGINAL) }), null);
    assert.equal(source.revision(), first, "the same question is not asked at once again");
    assert.equal(wake.ms, 30000);
    clock += wake.ms;
    found.push(...changes);
    wake.fn();
    assert.deepEqual(events, ["orbit-history-source:changed"]);
    const second = source.revision();
    assert.notEqual(second, first);
    assert.equal((await source.versions(NOTE, { blob: blobId(ORIGINAL) })).base.id, "git:c0");
    clock += 86400000;
    assert.equal(source.revision(), second, "an answer that was found is not asked for again");
    sync = { getRemoteVaultId: () => "vault", getHistory() {}, getContentForVersion() {} };
    const third = source.revision();
    assert.notEqual(third, second, "Obsidian Sync connected");
    assert.equal(await source.versions(NOTE, { blob: "unknown" }), null);
    clock += 299999;
    assert.equal(source.revision(), third);
    clock += 1;
    assert.notEqual(source.revision(), third);
    source.dispose();
    assert.equal(await source.versions(NOTE, { blob: blobId(ORIGINAL) }), null);
  });

  it("does not search a history again for a passage that no version holds, until the note has a new version", async () => {
    const found = [...changes];
    let clock = BASE, searched = 0;
    const source = historyVersionSource({}, { open: fakeSession(found, texts, { history: [], texts: [], disposed: 0 }), now: () => clock });
    const ask = async () => { clock += 60000; searched = 0; assert.equal(await source.versions(NOTE, { hash: "never saved", locate: () => { searched++; return null; }, binding: "one comment" }), null); return searched; };
    assert.deepEqual([await ask(), await ask()], [4, 0]);
    found.push(change("git:c1", "git:c0", 5 * 3600000, "git"), change("git:c0", "sync:s2", 6 * 3600000, "sync"));
    texts["sync:s2"] = "Nothing alike.\n";
    assert.equal(await ask(), 5);
    delete texts["sync:s2"];
    source.dispose();
  });

  it("reads a version again that could not be read once, for example while Obsidian Sync was offline", async () => {
    let offline = true;
    const open = () => ({
      history: async () => ({ changes, full: false }),
      versionTexts: async requests => new Map(requests.map(item => [item.key, offline ? { missing: true } : { text: texts[item.id] }])),
      dispose() {},
    });
    const source = historyVersionSource({}, { open });
    assert.equal(await source.versions(NOTE, { blob: blobId(ORIGINAL) }), null);
    offline = false;
    assert.equal((await source.versions(NOTE, { blob: blobId(ORIGINAL) })).base.id, "git:c0");
    source.dispose();
  });

  it("a comment on a paragraph that is rewritten across two history versions stays on it and says that it changed", async () => {
    const source = historyVersionSource({}, { open: fakeSession(changes, texts, { history: [], texts: [], disposed: 0 }) });
    const history = await source.versions(NOTE, { blob: blobId(ORIGINAL) });
    const from = ORIGINAL.indexOf("The quick"), to = ORIGINAL.indexOf("\n\nEnd.");
    const tracked = trackAnchor({ base: { id: history.base.id, text: history.base.text, from, to }, versions: history.versions, kind: "paragraph", mode: "structure" });
    assert.equal(tracked.state, "followed");
    assert.equal(tracked.changed, true);
    assert.equal(SECOND.slice(tracked.from, tracked.to), "A quick brown fox leaps over the sleepy old dog today.");
  });

  it("the plugin's source is the one the shared seam finds, and unloading removes it", () => {
    const app = {}, source = historyVersionSource(app, { open: fakeSession([], {}, { history: [], texts: [], disposed: 0 }) });
    const unregister = registerHistorySource(app, source);
    assert.equal(historySource(app), source);
    unregister();
    assert.equal(historySource(app), null);
  });

  it("isolates history text cache across notes sharing the same commit SHA (BUG-280)", async () => {
    const NOTE_A = "Notes/A.md", NOTE_B = "Notes/B.md";
    const textA = "# A\n\nAlpha content.\n", textB = "# B\n\nBeta content.\n";
    const open = () => ({
      async history(path) {
        return { changes: [{ path, base: "git:c0", head: "git:c1", editor: "git", at: new Date(BASE + 1000).toISOString() }], full: false };
      },
      async versionTexts(reqs) {
        return new Map(reqs.map(r => [r.key, { text: r.path === NOTE_A ? textA : textB }]));
      },
      dispose() {},
    });
    const source = historyVersionSource({}, { open });
    const resA = await source.versions(NOTE_A, { blob: blobId(textA) });
    const resB = await source.versions(NOTE_B, { blob: blobId(textB) });
    assert.equal(resA.base.text, textA);
    assert.equal(resB.base.text, textB);
  });

  it("GitSource.follow() locates the repo before starting HEAD watcher (BUG-281)", async () => {
    const watched = [];
    const fakeApp = { vault: { adapter: { getBasePath: () => "/tmp/fake-vault" } } };
    const createReader = () => ({
      async run() { return { code: 0, stdout: Buffer.from("/tmp/fake-repo\nVault/\nfalse\n") }; },
      dispose() {},
    });
    const src = new GitSource(fakeApp, {
      createReader,
      findGit: async () => "git",
      watch: ({ root, onChange }) => { watched.push({ root, onChange }); return () => {}; },
    });
    src.follow(() => {});
    await src.locate();
    await new Promise(r => setImmediate(r));
    assert.equal(watched.length, 1);
    assert.equal(watched[0].root, "/tmp/fake-repo");
    src.dispose();
  });

  it("RecoverySource checks UTF-8 bytes and SyncSource breaks cyclic relatedpath chains (BUG-300)", async () => {
    const cjkLarge = "汉".repeat(400000);
    const recApp = {
      internalPlugins: {
        getEnabledPluginById: id => id === "file-recovery" ? {
          db: {
            transaction: () => ({
              store: {
                index: () => ({ getAll: async () => [{ path: NOTE, ts: BASE, data: cjkLarge }] }),
              },
            }),
          },
        } : null,
      },
    };
    const rec = new RecoverySource(recApp);
    const hist = await rec.history(NOTE, 10);
    assert.equal(hist.changes.length, 1);
    const fetched = await rec.text(hist.changes[0].head);
    assert.deepEqual(fetched, { tooLarge: true });
    rec.dispose();

    let calls = 0;
    const syncApp = {
      internalPlugins: {
        getEnabledPluginById: id => id === "sync" ? {
          getRemoteVaultId: () => "vault-1",
          getContentForVersion: async () => new Uint8Array(),
          getHistory: async p => {
            calls++;
            return p === "A.md"
              ? { items: [{ uid: `u${calls}`, ts: BASE + calls, path: "A.md", relatedpath: "B.md" }], more: true }
              : { items: [{ uid: `u${calls}`, ts: BASE + calls, path: "B.md", relatedpath: "A.md" }], more: true };
          },
        } : null,
      },
    };
    const sync = new SyncSource(syncApp);
    await sync.history("A.md", 50);
    assert.equal(calls, 2);
    sync.dispose();
  });
});
