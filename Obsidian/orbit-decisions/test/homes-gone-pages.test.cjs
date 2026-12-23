"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { createMockObsidian, loadDecisionModule } = require("./helpers/mock-env.cjs");
const { DocumentLifecycle } = require("../../orbit-collab-core/document-lifecycle.js");
const { PathMoves } = require("../../orbit-collab-core/path-moves.js");

const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", BLOCK = `\`\`\`orbit-decision\n${JSON.stringify({ id: ID })}\n\`\`\`\n`;
const REFERENCE = `Agent/collaboration/decisions/${ID}.md`;

async function world(t, { scanned = true } = {}) {
  const obsidian = createMockObsidian(), files = new Map(), tree = new Map(), parents = new Map();
  const api = { version: 1, workspace: { version: 1 }, getActor: () => "alice", refresh() {}, list: () => [{ id: ID }], get: () => null, mutate() {}, errors: () => [] };
  const app = {
    vault: { getMarkdownFiles: () => [...files.values()].map(f => f.file), getAbstractFileByPath: p => files.get(p)?.file || null, cachedRead: async f => files.get(f.path).text, adapter: { getBasePath: () => "/vault" } },
    metadataCache: { getFileCache: () => ({ sections: [{ type: "code" }] }) }, plugins: { plugins: { "orbit-identity": { api } } },
  };
  const commits = [];
  let head = "";
  const moves = new PathMoves({ app, index: null, git: { available: async () => true, head: async () => head, isAncestor: async () => true, changes: async () => commits.splice(0), blobs: async () => new Map(), dispose() {} } });
  const lifecycle = new DocumentLifecycle({ app, moves });
  api.documentLifecycle = { version: 1, status: p => lifecycle.status(p), deletedPaths: () => lifecycle.deletedPaths() };
  class Git {
    async available() { return true; }
    async blobs(specs) {
      return new Map(specs.map(spec => {
        const text = parents.get(spec.slice(0, 40)).get(spec.slice(42));
        return [spec, text === undefined ? { missing: true } : { text }];
      }));
    }
    dispose() {}
  }
  const { DecisionHomes } = loadDecisionModule("homes.js", obsidian, { "../../orbit-core/node/git-history": { GitHistory: Git, gitBinary: async () => "git" } });
  const homes = new DecisionHomes({ app });
  t.after(() => { homes.dispose(); lifecycle.dispose(); moves.dispose(); });
  if (scanned) await homes.scan();
  let n = 0;
  return {
    bound: () => Boolean(homes.bound(ID)),
    async add(p, { indexed = true, text = BLOCK } = {}) { const file = new obsidian.TFile(p); file.stat = { mtime: ++n, size: 1 }; files.set(p, { file, text }); if (indexed) await homes.index(file); },
    drop(p) { const { file } = files.get(p); files.delete(p); homes.remove(file); },
    places: () => homes.ids().get(ID) || [],
    forget() { for (const known of [homes.byPath, homes.stamps, homes.checked]) known.clear(); homes.byId = null; },
    move(from, to) { const entry = files.get(from); files.delete(from); entry.file.path = to; files.set(to, entry); homes.rename(entry.file, from); },
    async commit(...changes) {
      head = String(++n).padStart(40, "0");
      parents.set(head, new Map(tree));
      for (const c of changes) { tree.delete(c.oldPath); if (c.path) tree.set(c.path, c.text ?? files.get(c.path).text); }
      commits.push({ sha: head, login: "bob", email: "", at: n * 1000, changes });
      await moves.refresh();
      await homes.fromGit();
    },
  };
}

describe("a vote whose page was deleted, with another place that no longer exists", () => {
  it("a copy of the page that was deleted before its first commit does not keep the vote open", async t => {
    const w = await world(t);
    await w.add("Notes/A.md"); await w.commit({ status: "A", path: "Notes/A.md" });
    await w.add("Notes/A 1.md"); w.drop("Notes/A 1.md");
    assert.equal(w.bound(), false);
    w.drop("Notes/A.md"); await w.commit({ status: "D", oldPath: "Notes/A.md" });
    assert.equal(w.bound(), true);
  });

  it("a deleted reference note does not keep the vote open", async t => {
    const w = await world(t);
    await w.add(REFERENCE); await w.add("Notes/A.md"); await w.commit({ status: "A", path: REFERENCE }, { status: "A", path: "Notes/A.md" });
    w.drop(REFERENCE); await w.commit({ status: "D", oldPath: REFERENCE });
    w.drop("Notes/A.md"); await w.commit({ status: "D", oldPath: "Notes/A.md" });
    assert.equal(w.bound(), true);
  });

  it("a page that another device archived and brought back into another folder archives its vote once it is deleted, and not before", async t => {
    const w = await world(t);
    await w.add("Notes/A.md"); await w.commit({ status: "A", path: "Notes/A.md" });
    w.drop("Notes/A.md"); await w.add("Archive/A.md"); await w.commit({ status: "R", oldPath: "Notes/A.md", path: "Archive/A.md" });
    assert.equal(w.bound(), false);
    w.drop("Archive/A.md"); await w.add("Team/A.md"); await w.commit({ status: "R", oldPath: "Archive/A.md", path: "Team/A.md" });
    assert.equal(w.bound(), false);
    w.drop("Team/A.md"); await w.commit({ status: "D", oldPath: "Team/A.md" });
    assert.equal(w.bound(), true);
  });

  it("a page that a pull renamed or archived keeps the vote open from the moment its new place exists, also before that place is indexed", async t => {
    for (const place of ["Notes/B.md", "Archive/B.md"]) {
      const w = await world(t);
      await w.add("Notes/A.md"); await w.add("Notes/C.md"); await w.commit({ status: "A", path: "Notes/A.md" }, { status: "A", path: "Notes/C.md" });
      w.drop("Notes/C.md"); await w.commit({ status: "D", oldPath: "Notes/C.md" });
      w.drop("Notes/A.md"); await w.add(place, { indexed: false }); await w.commit({ status: "R", oldPath: "Notes/A.md", path: place });
      assert.equal(w.bound(), false, place);
    }
  });

  it("a page that a pull is still moving keeps the vote open although its other page was deleted, until the page itself is deleted", async t => {
    const w = await world(t);
    await w.add("Notes/A.md"); await w.add("Notes/C.md"); await w.commit({ status: "A", path: "Notes/A.md" }, { status: "A", path: "Notes/C.md" });
    w.drop("Notes/C.md"); await w.commit({ status: "D", oldPath: "Notes/C.md" });
    w.drop("Notes/A.md");
    assert.equal(w.bound(), false, "the old name is gone, the commit is not read yet");
    await w.commit({ status: "R", oldPath: "Notes/A.md", path: "Notes/B.md", text: BLOCK });
    assert.equal(w.bound(), false, "the commit is read, the new name is not on this device yet");
    await w.add("Notes/B.md");
    assert.equal(w.bound(), false, "at its new name");
    w.drop("Notes/B.md"); await w.commit({ status: "D", oldPath: "Notes/B.md" });
    assert.equal(w.bound(), true);
  });

  it("a page that a pull renamed counts with the text at its new place, so a block that was taken out there keeps no vote open", async t => {
    const w = await world(t);
    await w.add("Notes/A.md"); await w.add("Notes/C.md"); await w.commit({ status: "A", path: "Notes/A.md" }, { status: "A", path: "Notes/C.md" });
    w.drop("Notes/A.md"); await w.add("Notes/B.md", { text: "The vote is over." }); await w.commit({ status: "R", oldPath: "Notes/A.md", path: "Notes/B.md" });
    assert.equal(w.bound(), false, "the other page still holds it");
    w.drop("Notes/C.md"); await w.commit({ status: "D", oldPath: "Notes/C.md" });
    assert.equal(w.bound(), true);
  });

  it("a page keeps its vote open in the archive, also on the device that put it there, and when it is brought back", async t => {
    const w = await world(t);
    await w.add("Notes/A.md"); await w.add("Notes/B.md"); await w.commit({ status: "A", path: "Notes/A.md" }, { status: "A", path: "Notes/B.md" });
    w.move("Notes/B.md", "Archive/B.md"); await w.commit({ status: "R", oldPath: "Notes/B.md", path: "Archive/B.md" });
    w.drop("Notes/A.md"); await w.commit({ status: "D", oldPath: "Notes/A.md" });
    assert.equal(w.bound(), false, "in the archive");
    w.forget();
    w.move("Archive/B.md", "Notes/B.md"); await new Promise(resolve => { setImmediate(resolve); });
    assert.equal(w.bound(), false, "back in its folder");
    assert.deepEqual(w.places(), ["Notes/B.md"]);
  });

  it("a deleted page counts with the text it was deleted with, not with that of a later page at the same path", async t => {
    const w = await world(t);
    await w.add("Notes/A.md"); await w.commit({ status: "A", path: "Notes/A.md" });
    w.drop("Notes/A.md"); await w.commit({ status: "R", oldPath: "Notes/A.md", path: "Notes/B.md", text: BLOCK }); await w.commit({ status: "D", oldPath: "Notes/B.md" });
    await w.commit({ status: "A", path: "Notes/B.md", text: "Another page." }); await w.commit({ status: "D", oldPath: "Notes/B.md" });
    w.forget();
    await w.commit({ status: "A", path: "Notes/C.md", text: "Anything." });
    assert.equal(w.bound(), true, "read again by a device that has never seen the page");
  });

  it("a page renamed to the old path of a deleted one holds its own votes, not those of the page that was there", async t => {
    const w = await world(t);
    await w.add("Notes/A.md"); await w.add("Notes/B.md"); await w.add("Notes/C.md", { text: "No vote here." });
    await w.commit(...["A", "B", "C"].map(name => ({ status: "A", path: `Notes/${name}.md` })));
    w.drop("Notes/A.md"); await w.commit({ status: "D", oldPath: "Notes/A.md" });
    w.drop("Notes/B.md"); await w.commit({ status: "D", oldPath: "Notes/B.md" });
    assert.equal(w.bound(), true);
    w.move("Notes/C.md", "Notes/A.md"); await w.commit({ status: "R", oldPath: "Notes/C.md", path: "Notes/A.md" });
    assert.equal(w.bound(), true);
  });

  it("a page that was renamed, edited and deleted while this device slept counts with its last text at its last place", async t => {
    for (const [text, archived] of [["The vote is over.", false], [BLOCK, true]]) {
      const w = await world(t);
      await w.add("Notes/A.md"); await w.commit({ status: "A", path: "Notes/A.md" });
      w.drop("Notes/A.md"); await w.commit({ status: "R", oldPath: "Notes/A.md", path: "Notes/B.md", text }); await w.commit({ status: "D", oldPath: "Notes/B.md" });
      assert.equal(w.bound(), archived);
    }
  });

  it("before the notes of this start have been read, a page that is not there yet keeps the vote open", async t => {
    const w = await world(t, { scanned: false });
    await w.add("Notes/A.md"); await w.add("Notes/C.md"); await w.commit({ status: "A", path: "Notes/A.md" }, { status: "A", path: "Notes/C.md" });
    w.drop("Notes/C.md"); await w.commit({ status: "D", oldPath: "Notes/C.md" });
    w.drop("Notes/A.md");
    assert.equal(w.bound(), false);
  });
});
