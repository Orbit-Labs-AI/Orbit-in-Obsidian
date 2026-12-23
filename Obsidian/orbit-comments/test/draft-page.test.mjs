import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { commentsHost } from "./helpers-host.mjs";
import { createHistory } from "./helpers-service.mjs";

const A = "Notes/Plan.md", B = "Notes/Old plan.md", C = "Archive/Plan.md";
const GONE = "The page you wrote this for was moved, replaced or deleted. Nothing was sent; your text is kept.";
const rename = (from, to, text = "plan") => ["R", to, text, from], add = (path, text = "new plan") => ["A", path, text], remove = (path, text = "plan") => ["D", path, text];

async function desk(t, { files = { [A]: "plan" }, keys = {}, indexed = true } = {}) {
  const host = commentsHost(t, { files: { ...files, "Archive/": "" } }), { app, vault, box } = host;
  await host.start();
  const { DraftPages } = host.core("draft-page.js"), { digest } = box.source("orbit-core/markdown/markdown.js"), { PathMoves } = box.source("orbit-collab-core/path-moves.js");
  const history = createHistory(files), moves = new PathMoves({ app, git: history.git(), index: null }), state = { scans: 0, healthy: true };
  if (indexed) await moves.start();
  host.cleanup.push(() => moves.dispose());
  const read = file => vault.read(file), fileAt = path => vault.getAbstractFileByPath(path);
  let docs = [], bound = null;
  const scan = async () => { docs = await Promise.all(vault.getMarkdownFiles().map(async file => ({ path: file.path, documentHash: digest(await read(file)), documentKey: keys[file.path] || "" }))); };
  await scan();
  const comments = { documents: () => docs, document: path => docs.find(doc => doc.path === path) || null, healthy: () => state.healthy, refresh: () => { state.scans++; return scan(); } };
  const pages = new DraftPages({ comments, fileAt, moves: { ready: path => moves.isRead(path), trail: (path, seen) => moves.trail(path, seen), leftFrom: path => moves.leftFrom(path), current: () => moves.current() } });
  vault.on("rename", (file, from) => { if (bound) pages.follow(bound, from, file.path); });
  return {
    pages, keys, scan, state, DraftPages,
    put: (path, text) => { const file = vault.getFileByPath(path); return file ? vault.modify(file, text) : vault.create(path, text); },
    drop: path => vault.delete(vault.getFileByPath(path)),
    move: (from, to) => vault.rename(vault.getFileByPath(from), to),
    async commit(...changes) { history.commit(changes); await moves.refresh(); },
    async pull(...changes) {
      const { target, land } = history.fetch(changes);
      app.workspace.trigger("orbit-sync:pulling", { target });
      await moves.refresh();
      return async () => { land(); app.workspace.trigger("orbit-sync:pulled", { after: target }); await moves.refresh(); };
    },
    bind(path = A) { return (bound = pages.bind({ path, documentKey: keys[path] || "" }, "alice")); },
    find: (page, seen = "plan") => pages.find(page, digest(seen), read),
  };
}

describe("where the page is that a comment was begun on", () => {
  it("is where the team's commits took it, and not the page that has its name now", async t => {
    const d = await desk(t), bound = d.bind();
    await d.put(A, "new plan"); await d.put(B, "plan");
    await d.commit(rename(A, B));
    await d.commit(add(A));
    assert.deepEqual([d.pages.placeOf(bound), d.pages.isAt(bound, B), d.pages.isAt(bound, A)], [B, true, false]);
    assert.equal(d.pages.placeOf(d.bind()), A);
  });

  it("is nowhere for certain once it was deleted, also when another page has its name", async t => {
    const d = await desk(t), bound = d.bind();
    await d.put(A, "new plan");
    await d.commit(remove(A));
    await d.commit(add(A));
    assert.deepEqual([d.pages.placeOf(bound), d.pages.isAt(bound, A), d.pages.isAt(bound, B)], ["", null, false]);
    await assert.rejects(d.find(bound), { message: GONE });
  });

  it("is nowhere once it was moved and then deleted there, and not the page that took its last name", async t => {
    const d = await desk(t), bound = d.bind();
    await d.drop(A); await d.put(B, "plan");
    await d.commit(rename(A, B));
    await d.drop(B);
    await d.commit(remove(B));
    await d.put(B, "another page");
    await d.commit(add(B, "another page"));
    assert.deepEqual([d.pages.placeOf(bound), d.pages.isAt(bound, B), d.pages.isAt(bound, A)], ["", false, null]);
    await assert.rejects(d.find(bound), { message: GONE });
  });

  it("is its own name again once it was renamed and renamed back, although the file is a new one and its text has changed", async t => {
    const d = await desk(t), bound = d.bind();
    await d.drop(A); await d.put(B, "plan");
    await d.commit(rename(A, B));
    await d.drop(B); await d.put(A, "plan, edited");
    await d.commit(rename(B, A, "plan, edited"));
    assert.deepEqual([d.pages.placeOf(bound), d.pages.isAt(bound, A), (await d.find(bound)).raw], [A, true, "plan, edited"]);
  });

  it("is nowhere when a file was deleted and another one written at its name before anything was committed", async t => {
    const d = await desk(t), bound = d.bind();
    await d.drop(A); await d.put(A, "another page");
    assert.deepEqual([d.pages.placeOf(bound), d.pages.isAt(bound, A)], ["", null]);
    await assert.rejects(d.find(bound), { message: GONE });
  });

  it("does not go on with the next page of its name when that one is renamed in this app, also after a restart", async t => {
    const d = await desk(t), bound = d.bind();
    bound.file = null;
    await d.drop(A);
    await d.commit(remove(A));
    await d.put(A, "new plan");
    await d.commit(add(A, "new plan"));
    await d.move(A, C);
    assert.deepEqual([bound.path, d.pages.placeOf(bound), d.pages.isAt(bound, C)], [A, "", false]);
  });

  it("follows a rename in this app at once, and further when a colleague's commit takes the page on", async t => {
    const d = await desk(t), bound = d.bind();
    await d.move(A, B);
    await d.put(A, "new plan");
    assert.equal(d.pages.placeOf(bound), B);
    await d.commit(rename(A, B), add(A));
    assert.equal(d.pages.placeOf(bound), B);
    await d.drop(B); await d.put(C, "plan");
    await d.commit(rename(B, C));
    assert.equal(d.pages.placeOf(bound), C);
  });

  it("is not carried along when the page that took its name is renamed in this app", async t => {
    const d = await desk(t), bound = d.bind();
    await d.put(A, "new plan"); await d.put(B, "plan");
    await d.commit(rename(A, B));
    await d.commit(add(A));
    await d.move(A, C);
    assert.equal(d.pages.placeOf(bound), B);
  });

  it("is the page itself while nothing tells of moves: the same file, or a new one with the same bytes", async t => {
    const d = await desk(t, { indexed: false }), bound = d.bind();
    assert.equal(d.pages.placeOf(bound), A);
    await d.put(A, "edited"); await d.scan();
    assert.equal((await d.find(bound)).raw, "edited");
    await d.drop(A); await d.put(A, "plan");
    assert.equal(d.pages.isAt(bound, A), null);
    assert.equal((await d.find(bound)).path, A);
    await d.drop(A); await d.put(A, "another page");
    await assert.rejects(d.find(bound), { message: GONE });
  });

  it("is told by the ID alone where there is one: the one page that has it, the first of two copies, or none", async t => {
    const d = await desk(t, { files: { [A]: "plan" }, keys: { [A]: "id-1" } }), bound = d.bind();
    await d.put(B, "plan"); d.keys[B] = "id-1"; await d.scan();
    assert.deepEqual([d.pages.placeOf(bound), d.pages.isAt(bound, B)], [A, false]);
    d.keys[A] = "id-2"; await d.scan();
    assert.deepEqual([d.pages.placeOf(bound), d.pages.isAt(bound, A)], [B, false]);
    delete d.keys[B]; await d.scan();
    assert.deepEqual([d.pages.placeOf(bound), d.pages.isAt(bound, A), d.pages.isAt(bound, B)], ["", null, false]);
    await assert.rejects(d.find(bound), { message: GONE });
  });

  it("is looked up again after a scan when the note has changed on disk since the last one", async t => {
    const d = await desk(t, { files: { [A]: "plan" }, keys: { [A]: "id-1" } }), bound = d.bind();
    await d.put(A, "new plan"); await d.put(B, "plan");
    Object.assign(d.keys, { [A]: "id-2", [B]: "id-1" });
    assert.deepEqual([(await d.find(bound)).path, d.state.scans], [B, 1]);
  });

  it("is the same page under another Unicode spelling of its name", async t => {
    const composed = "Notes/Caf\u00e9.md", decomposed = "Notes/Cafe\u0301.md", d = await desk(t), bound = d.bind();
    await d.drop(A); await d.put(composed, "plan");
    await d.commit(rename(A, decomposed));
    assert.equal(d.pages.placeOf(bound), composed);
    const elsewhere = new d.DraftPages({ fileAt: path => (path === decomposed ? { path } : null) });
    assert.equal(elsewhere.placeOf({ path: composed, documentKey: "", file: null }), decomposed);
  });

  it("is not known while a pull that moves it is landing, so nothing goes to the page that takes its name; a page the pull leaves alone is not held up", async t => {
    const d = await desk(t, { files: { [A]: "plan", [C]: "other" } }), other = d.bind(C), bound = d.bind(A);
    const landed = await d.pull(rename(A, B), add(A));
    await d.put(A, "new plan"); await d.put(B, "plan"); await d.put(C, "other, edited");
    assert.deepEqual([d.pages.placeOf(bound), d.pages.isAt(bound, A), d.pages.placeOf(other)], ["", null, C]);
    await assert.rejects(d.find(bound), { message: GONE });
    assert.equal((await d.find(other, "other")).path, C);
    await landed();
    assert.equal((await d.find(bound)).path, B);
  });

  it("is not called gone while the comments cannot be read", async t => {
    const d = await desk(t, { keys: { [A]: "id-1" } }), bound = d.bind();
    delete d.keys[A]; await d.scan();
    d.state.healthy = false;
    await assert.rejects(d.find(bound), error => error.message === "");
  });
});
