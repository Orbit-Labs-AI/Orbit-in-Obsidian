import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { DraftPages, PAGE_GONE } = require("../../orbit-core/comments/draft-page.js");
const { digest } = require("../../orbit-core/markdown/markdown.js");
const { PathMoves } = require("../../orbit-collab-core/path-moves.js");

const A = "Notes/Plan.md", B = "Notes/Old plan.md", C = "Archive/Plan.md";
const rename = (from, to, text) => ["R", to, from, text], add = (path, text) => ["A", path, path, text], remove = (path, text) => ["D", path, path, text];

async function desk({ files = { [A]: "plan" }, keys = {}, indexed = true } = {}) {
  const vault = new Map(Object.entries(files).map(([path, text]) => [path, { path, text }])), commits = [], state = { scans: 0, healthy: true };
  const fileAt = path => vault.get(path) || null, shaOf = count => count.toString(16).padStart(40, "a");
  const blobOf = (text = "plan") => digest(text).slice(0, 40);
  const commit = (...changes) => commits.push({ sha: shaOf(commits.length + 1), login: "bob", email: "", at: 0, changes: changes.map(([status, path, oldPath = path, text]) => ({ status, path, oldPath, oldBlob: blobOf(text), newBlob: blobOf(text) })) });
  const at = sha => commits.findIndex(item => item.sha === sha);
  const git = { available: async () => true, head: async () => state.head || commits.at(-1).sha, isAncestor: async () => true, changes: async (base, head) => commits.slice(at(base) + 1, at(head) + 1), dispose() {} };
  commit(...Object.keys(files).map(add));
  const moves = new PathMoves({ app: { vault: { getAbstractFileByPath: fileAt } }, git, index: null });
  if (indexed) await moves.start();
  let docs = [];
  const scan = () => { docs = [...vault.values()].map(({ path, text }) => ({ path, documentHash: digest(text), documentKey: keys[path] || "" })); };
  scan();
  const comments = { documents: () => docs, document: path => docs.find(doc => doc.path === path) || null, healthy: () => state.healthy, refresh: async () => { state.scans++; scan(); } };
  const pages = new DraftPages({ comments, fileAt, moves: { ready: path => moves.isRead(path), trail: (path, seen) => moves.trail(path, seen), leftFrom: path => moves.leftFrom(path), current: () => moves.current() } });
  return {
    pages, moves, keys, scan, state,
    put: (path, text) => { const file = vault.get(path); if (file) file.text = text; else vault.set(path, { path, text }); },
    drop: path => vault.delete(path),
    move(from, to) { const file = vault.get(from); vault.delete(from); vault.set(to, Object.assign(file, { path: to })); moves.noteRename(from, to); pages.follow(this.bound, from, to); },
    async commit(...changes) { commit(...changes); await moves.refresh(); },
    async pull(...changes) {
      state.head = commits.at(-1).sha;
      commit(...changes);
      const target = commits.at(-1).sha;
      moves.pullBegins({ target });
      await moves.refresh();
      return async () => { state.head = ""; moves.pullEnds({ after: target }); await moves.refresh(); };
    },
    bind(path = A) { return (this.bound = pages.bind({ path, documentKey: keys[path] || "" }, "alice")); },
    find: (bound, seen = "plan") => pages.find(bound, digest(seen), async file => file.text),
  };
}

describe("where the page is that a comment was begun on", () => {
  it("is where the team's commits took it, and not the page that has its name now", async () => {
    const d = await desk(), bound = d.bind();
    d.put(A, "new plan"); d.put(B, "plan");
    await d.commit(rename(A, B));
    await d.commit(add(A));
    assert.deepEqual([d.pages.placeOf(bound), d.pages.isAt(bound, B), d.pages.isAt(bound, A)], [B, true, false]);
    assert.equal(d.pages.placeOf(d.bind()), A);
  });

  it("is nowhere for certain once it was deleted, also when another page has its name", async () => {
    const d = await desk(), bound = d.bind();
    d.put(A, "new plan");
    await d.commit(remove(A));
    await d.commit(add(A, "new plan"));
    assert.deepEqual([d.pages.placeOf(bound), d.pages.isAt(bound, A), d.pages.isAt(bound, B)], ["", null, false]);
    await assert.rejects(d.find(bound), { message: PAGE_GONE });
  });

  it("is nowhere once it was moved and then deleted there, and not the page that took its last name", async () => {
    const d = await desk(), bound = d.bind();
    d.drop(A); d.put(B, "plan");
    await d.commit(rename(A, B));
    d.drop(B);
    await d.commit(remove(B));
    d.put(B, "another page");
    await d.commit(add(B, "another page"));
    assert.deepEqual([d.pages.placeOf(bound), d.pages.isAt(bound, B), d.pages.isAt(bound, A)], ["", false, null]);
    await assert.rejects(d.find(bound), { message: PAGE_GONE });
  });

  it("is its own name again once it was renamed and renamed back, although the file is a new one and its text has changed", async () => {
    const d = await desk(), bound = d.bind();
    d.drop(A); d.put(B, "plan");
    await d.commit(rename(A, B));
    d.drop(B); d.put(A, "plan, edited");
    await d.commit(rename(B, A, "plan, edited"));
    assert.deepEqual([d.pages.placeOf(bound), d.pages.isAt(bound, A), (await d.find(bound)).raw], [A, true, "plan, edited"]);
  });

  it("is nowhere when a file was deleted and another one written at its name before anything was committed", async () => {
    const d = await desk(), bound = d.bind();
    d.drop(A); d.put(A, "another page");
    assert.deepEqual([d.pages.placeOf(bound), d.pages.isAt(bound, A)], ["", null]);
    await assert.rejects(d.find(bound), { message: PAGE_GONE });
  });

  it("does not go on with the next page of its name when that one is renamed in this app, also after a restart", async () => {
    const d = await desk(), bound = d.bind();
    bound.file = null;
    d.drop(A);
    await d.commit(remove(A));
    d.put(A, "new plan");
    await d.commit(add(A, "new plan"));
    d.move(A, C);
    assert.deepEqual([bound.path, d.pages.placeOf(bound), d.pages.isAt(bound, C)], [A, "", false]);
  });

  it("follows a rename in this app at once, and further when a colleague's commit takes the page on", async () => {
    const d = await desk(), bound = d.bind();
    d.move(A, B);
    d.put(A, "new plan");
    assert.equal(d.pages.placeOf(bound), B);
    await d.commit(rename(A, B), add(A));
    assert.equal(d.pages.placeOf(bound), B);
    d.drop(B); d.put(C, "plan");
    await d.commit(rename(B, C));
    assert.equal(d.pages.placeOf(bound), C);
  });

  it("is not carried along when the page that took its name is renamed in this app", async () => {
    const d = await desk(), bound = d.bind();
    d.put(A, "new plan"); d.put(B, "plan");
    await d.commit(rename(A, B));
    await d.commit(add(A));
    d.move(A, C);
    assert.equal(d.pages.placeOf(bound), B);
  });

  it("is the page itself while nothing tells of moves: the same file, or a new one with the same bytes", async () => {
    const d = await desk({ indexed: false }), bound = d.bind();
    assert.equal(d.pages.placeOf(bound), A);
    d.put(A, "edited"); d.scan();
    assert.equal((await d.find(bound)).raw, "edited");
    d.drop(A); d.put(A, "plan");
    assert.equal(d.pages.isAt(bound, A), null);
    assert.equal((await d.find(bound)).path, A);
    d.drop(A); d.put(A, "another page");
    await assert.rejects(d.find(bound), { message: PAGE_GONE });
  });

  it("is told by the ID alone where there is one: the one page that has it, the first of two copies, or none", async () => {
    const d = await desk({ files: { [A]: "plan" }, keys: { [A]: "id-1" } }), bound = d.bind();
    d.put(B, "plan"); d.keys[B] = "id-1"; d.scan();
    assert.deepEqual([d.pages.placeOf(bound), d.pages.isAt(bound, B)], [A, false]);
    d.keys[A] = "id-2"; d.scan();
    assert.deepEqual([d.pages.placeOf(bound), d.pages.isAt(bound, A)], [B, false]);
    delete d.keys[B]; d.scan();
    assert.deepEqual([d.pages.placeOf(bound), d.pages.isAt(bound, A), d.pages.isAt(bound, B)], ["", null, false]);
    await assert.rejects(d.find(bound), { message: PAGE_GONE });
  });

  it("is looked up again after a scan when the note has changed on disk since the last one", async () => {
    const d = await desk({ files: { [A]: "plan" }, keys: { [A]: "id-1" } }), bound = d.bind();
    d.put(A, "new plan"); d.put(B, "plan");
    Object.assign(d.keys, { [A]: "id-2", [B]: "id-1" });
    assert.deepEqual([(await d.find(bound)).path, d.state.scans], [B, 1]);
  });

  it("is the same page under another Unicode spelling of its name", async () => {
    const composed = "Notes/Caf\u00e9.md", bound = path => desk({ files: { [path]: "plan" } }).then(d => [d, d.bind(path)]);
    const [d, page] = await bound(composed);
    d.drop(composed); d.put("Notes/Cafe\u0301.md", "plan");
    assert.equal(d.pages.placeOf({ ...page, file: null }), "Notes/Cafe\u0301.md");
  });

  it("is not known while a pull that moves it is landing, so nothing goes to the page that takes its name; a page the pull leaves alone is not held up", async () => {
    const d = await desk({ files: { [A]: "plan", [C]: "other" } }), other = d.bind(C), bound = d.bind(A);
    const landed = await d.pull(rename(A, B), add(A));
    d.put(A, "new plan"); d.put(B, "plan"); d.put(C, "other, edited");
    assert.deepEqual([d.pages.placeOf(bound), d.pages.isAt(bound, A), d.pages.placeOf(other)], ["", null, C]);
    await assert.rejects(d.find(bound), { message: PAGE_GONE });
    assert.equal((await d.find(other, "other")).path, C);
    await landed();
    assert.equal((await d.find(bound)).path, B);
  });

  it("is not called gone while the comments cannot be read", async () => {
    const d = await desk({ keys: { [A]: "id-1" } }), bound = d.bind();
    delete d.keys[A]; d.scan();
    d.state.healthy = false;
    await assert.rejects(d.find(bound), error => error.message === "");
  });
});
