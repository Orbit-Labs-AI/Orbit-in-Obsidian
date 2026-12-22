"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createSandbox } = require("./load.cjs");
const { host } = require("./comment-dom.cjs");

const OBSIDIAN = path.resolve(__dirname, "../..");
const FOLDER_NOTES = ["Archive/a.md", "Notes/archived/b.md", "归档/c.md", "Projects/私有/d.md", "private/e.md", "Team/私人/f.md"];

test("a second comment edition gives back the first one's folders after the last release", () => {
  const sandbox = createSandbox(host);
  const folders = sandbox.require(path.join(OBSIDIAN, "orbit-core/runtime/comment-edition.js"));
  const first = folders.useEdition({ store: "Notes" }), second = { store: "Orbit", archived: p => p === "old.md" };
  const a = folders.useEdition(second), b = folders.useEdition(second);
  a();
  a();
  assert.equal(folders.excludedIn("Orbit/data.md"), true);
  assert.equal(folders.archivedIn("old.md"), true);
  b();
  assert.equal(folders.excludedIn("Orbit/data.md"), false);
  assert.equal(folders.excludedIn("Notes/data.md"), true);
  first();
  assert.equal(folders.edition(), null);
});

function edition() {
  const sandbox = createSandbox(host), load = rel => sandbox.require(path.join(OBSIDIAN, rel));
  const anchors = load("orbit-core/collab/comment-anchor.js"), editions = load("orbit-core/comments/edition.js");
  const { documentStates } = load("orbit-core/collab/document-state.js");
  const app = { vault: { getAbstractFileByPath: file => ({ path: file }) }, plugins: { plugins: {} } };
  const commentable = note => { try { anchors.captureAnchor(note, "Hello there"); return true; } catch { return false; } };
  return { load, anchors, editions, commentable, stateOf: note => documentStates(app).stateOf(note).state };
}

test("the Team edition's answer refuses comments in archive and private folders at any depth and shows such a page as archived", () => {
  const f = edition(), { TEAM_ADAPTER } = f.load("orbit-comments/src/team-adapter.js");
  const release = f.editions.useEdition(TEAM_ADAPTER);
  assert.deepEqual(FOLDER_NOTES.filter(f.commentable), []);
  assert.equal(f.commentable("Notes/a.md"), true);
  assert.equal(f.anchors.excludedNote("Projects/私有/d.md"), true);
  assert.equal(f.anchors.archivedNote("Notes/archived/b.md"), true);
  assert.equal(f.stateOf("Archive/a.md"), "archived");
  assert.equal(f.stateOf("Notes/a.md"), "live");
  release();
});

test("an edition that names no excluded folder takes comments in archive and private folders and keeps only its store out", () => {
  const f = edition(), release = f.editions.useEdition({ edition: "personal", store: "Orbit" });
  assert.deepEqual(FOLDER_NOTES.filter(note => !f.commentable(note)), []);
  assert.equal(f.commentable("Orbit/data/comments.md"), false);
  assert.equal(f.commentable(".hidden/a.md"), false);
  assert.equal(f.anchors.excludedNote("Archive/a.md"), false);
  assert.equal(f.anchors.archivedNote("Archive/a.md"), false);
  assert.equal(f.stateOf("Archive/a.md"), "live");
  release();
  const bare = edition(), none = bare.editions.useEdition({ edition: "personal" });
  assert.deepEqual(FOLDER_NOTES.filter(note => !bare.commentable(note)), []);
  assert.equal(bare.commentable("Orbit/data/comments.md"), true);
  none();
});

test("a bundle without the comment interface keeps the Team's rule", () => {
  const f = edition();
  assert.equal(f.editions.edition(), null);
  assert.deepEqual(FOLDER_NOTES.filter(f.commentable), []);
  assert.equal(f.anchors.archivedNote("归档/c.md"), true);
  assert.equal(f.stateOf("归档/c.md"), "archived");
});
