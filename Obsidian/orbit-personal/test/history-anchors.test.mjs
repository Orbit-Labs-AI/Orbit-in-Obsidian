import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { requireWithObsidian } from "./helpers/obsidian.mjs";

const require = requireWithObsidian(import.meta.url);
const { historyVersionSource, snapshotsOf } = require("../plugins/orbit-personal/src/history-source.js");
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
    const rest = await source.versions(NOTE, { blob: blobId(ORIGINAL) }, { base: first.base.id, after: "sync:s1", limit: 2 });
    assert.deepEqual([rest.start.id, rest.start.text], ["sync:s1", FIRST]);
    assert.equal(rest.base.text, undefined);
    assert.deepEqual(rest.versions.map(item => item.id), ["git:c2"]);
    assert.equal(rest.more, false);
    const none = await source.versions(NOTE, { blob: blobId(ORIGINAL) }, { base: first.base.id, after: "git:c2", limit: 0 });
    assert.deepEqual([none.versions.length, none.more], [0, false]);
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

  it("binds by the note's digest, else by the nearest version that holds the quote once, and answers null without a history", async () => {
    const calls = { history: [], texts: [], disposed: 0 };
    const source = historyVersionSource({}, { open: fakeSession(changes, texts, calls) });
    assert.equal((await source.versions(NOTE, { hash: digest(FIRST) })).base.id, "sync:s1");
    const near = await source.versions(NOTE, { hash: "unknown", at: BASE + 3600000 + 1, quote: "The quick brown fox jumps over the dog." });
    assert.equal(near.base.nearest, true);
    assert.equal(near.base.id, "git:c1");
    const empty = historyVersionSource({}, { open: fakeSession([], {}, calls) });
    assert.equal(await empty.versions(NOTE, { blob: blobId(ORIGINAL) }), null);
    assert.equal(await source.versions(NOTE, {}), null);
    assert.equal(calls.disposed, 3);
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
});
