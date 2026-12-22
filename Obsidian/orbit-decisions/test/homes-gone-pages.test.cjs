"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { createMockObsidian, loadDecisionModule } = require("./helpers/mock-env.cjs");
const { DocumentLifecycle } = require("../../orbit-collab-core/document-lifecycle.js");
const { PathMoves } = require("../../orbit-collab-core/path-moves.js");

const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", BLOCK = `\`\`\`orbit-decision\n${JSON.stringify({ id: ID })}\n\`\`\`\n`;
const REFERENCE = `Agent/collaboration/decisions/${ID}.md`;

async function world(t, { scanned = true } = {}) {
  const obsidian = createMockObsidian(), files = new Map(), inGit = new Map();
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
    async fileLog(p) { return inGit.has(p) ? [{ sha: "1", path: p }] : []; }
    async blobs(specs) { return new Map(specs.map(s => [s, { text: inGit.get(s.slice(2)) }])); }
    dispose() {}
  }
  const { DecisionHomes } = loadDecisionModule("homes.js", obsidian, { "../../orbit-core/node/git-history": { GitHistory: Git, gitBinary: async () => "git" } });
  const homes = new DecisionHomes({ app });
  t.after(() => { homes.dispose(); lifecycle.dispose(); moves.dispose(); });
  if (scanned) await homes.scan();
  let n = 0;
  return {
    bound: () => Boolean(homes.bound(ID)),
    async add(p, { indexed = true } = {}) { const file = new obsidian.TFile(p); file.stat = { mtime: ++n, size: 1 }; files.set(p, { file, text: BLOCK }); if (indexed) await homes.index(file); },
    drop(p) { const { file } = files.get(p); files.delete(p); homes.remove(file); },
    async commit(...changes) {
      for (const c of changes) if (c.path) inGit.set(c.path, BLOCK);
      head = String(++n).padStart(40, "0");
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

  it("before the notes of this start have been read, a page that is not there yet keeps the vote open", async t => {
    const w = await world(t, { scanned: false });
    await w.add("Notes/A.md"); await w.add("Notes/C.md"); await w.commit({ status: "A", path: "Notes/A.md" }, { status: "A", path: "Notes/C.md" });
    w.drop("Notes/C.md"); await w.commit({ status: "D", oldPath: "Notes/C.md" });
    w.drop("Notes/A.md");
    assert.equal(w.bound(), false);
  });
});
