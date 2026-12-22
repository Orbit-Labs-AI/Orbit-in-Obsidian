"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createBoardFixture } = require("./helpers/board-test-env.cjs");
const { dialogHost, DECISION_ID: ID } = require("../../orbit-decisions/test/helpers/dialogs-host.cjs");

const PAGE = "Notes/Plan.md", COPY = "Notes/Plan 1.md", OTHER = "Notes/Other.md";
const BLOCK = `\`\`\`orbit-decision\n${JSON.stringify({ id: ID })}\n\`\`\`\n`;

async function openBoard(t, { placed = [], deleted = [], inGit = {}, notes = {} }) {
  class Git {
    async available() { return true; }
    async blobs(specs) { return new Map(specs.map(spec => [spec, { text: inGit[spec.split("^:")[1]] }])); }
    dispose() {}
  }
  const h = await dialogHost({ overrides: { "orbit-core/node/git-history.js": { GitHistory: Git, gitBinary: async () => "git" } } });
  await h.decision();
  const f = await createBoardFixture({ language: "en" }), files = new Map(), readers = new Set(), jobs = new Map();
  t.after(() => f.cleanup());
  const put = (page, text) => files.set(page, Object.assign(new h.obsidian.TFile(), { path: page, extension: "md", stat: { mtime: 1, size: text.length }, text })).get(page);
  for (const [page, text] of Object.entries(notes)) put(page, text);
  Object.assign(f.app.vault, { getMarkdownFiles: () => [...files.values()], getAbstractFileByPath: page => files.get(page) || null, cachedRead: async file => file.text });
  f.app.vault.adapter.getBasePath = () => "/vault";
  Object.assign(f.app.metadataCache, { getFileCache: () => ({ sections: [{ type: "code" }] }), on: (_name, reader) => { readers.add(reader); return { off: () => readers.delete(reader) }; } });
  f.localStore.set("orbit-decisions-homes", { schema: 1, visibleOnly: true, paths: Object.fromEntries(placed.map(page => [page, [ID]])) });
  f.identityApi.documentLifecycle = {
    version: 1, deletedPaths: () => deleted,
    status: page => (deleted.includes(page) ? { state: "deleted", at: 1700000000000, by: "bob", commit: "c1" } : { state: "unknown" }),
  };
  const Decisions = h.load("orbit-decisions/src/plugin.js"), plugin = new Decisions(f.app, { id: "orbit-decisions" });
  Object.assign(plugin, {
    active: true, lifetime: new AbortController(), renderers: new Set(), modals: new Set(),
    startup: { schedule(job, { label }) { jobs.set(label, job); return Promise.resolve(); } },
  });
  plugin.watchHomes();
  t.after(() => plugin.homes.dispose());
  f.app.plugins.plugins["orbit-decisions"] = { api: { version: 1, documentBound: id => plugin.homes.bound(id) || null } };
  f.state.decisions = [h.api.get("decision", ID)];
  f.bumpRevision();
  f.view.selectTab("decisions", "");
  return {
    f,
    archived: () => Boolean(f.plugin.snapshot().decisions[0].archived),
    async readNotes() { await jobs.get("decisions:homes")({ signal: plugin.lifetime.signal }); await h.settle(); },
    async edit(page, text) { const file = put(page, text); for (const read of readers) read(file); await h.settle(); },
  };
}

test("a Board opened before the notes were read moves a vote to Archived once no page can hold it any more", async t => {
  const w = await openBoard(t, { placed: [PAGE, COPY], deleted: [PAGE], inGit: { [PAGE]: BLOCK } });
  assert.equal(w.archived(), false, "a page may still turn up");
  await w.readNotes();
  assert.equal(w.archived(), true);
});

test("a vote that only Git remembers in a deleted page moves to Archived on a Board that has heard of no change yet", async t => {
  const w = await openBoard(t, { deleted: [PAGE], inGit: { [PAGE]: BLOCK } });
  assert.equal(w.archived(), false);
  await w.readNotes();
  assert.equal(w.archived(), true);
});

test("taking a vote out of its last page archives it on the open Board, and putting it back opens it again", async t => {
  const w = await openBoard(t, { placed: [PAGE], deleted: [PAGE], inGit: { [PAGE]: BLOCK }, notes: { [OTHER]: BLOCK } });
  await w.readNotes();
  assert.equal(w.archived(), false);
  await w.edit(OTHER, "The vote is over.\n");
  assert.equal(w.archived(), true);
  await w.edit(OTHER, `Again:\n\n${BLOCK}`);
  assert.equal(w.archived(), false);
});

test("the discussion of a vote leaves the open Discussions tab together with the vote's last page", async t => {
  const w = await openBoard(t, { placed: [PAGE, COPY], deleted: [PAGE], inGit: { [PAGE]: BLOCK } }), { f } = w;
  const comment = { id: "c1", heads: ["hc1"], conflicts: {}, values: { owner: "bob", text: "Looks good", decisionId: ID }, history: [{ at: "2026-11-20T10:00:00.000Z", actor: "bob" }] };
  f.identityApi.comments.topics = () => [{ topicKind: "decision", kind: "decision", id: ID, title: "Which approach?", path: "", record: f.state.decisions[0], comments: [comment], roots: [{ id: "c1", owner: "bob", resolved: false }], resolved: false }];
  f.view.selectTab("posts", "");
  const groups = () => f.view.board.querySelectorAll(".orbit-ui-group").length;
  assert.equal(groups(), 1);
  await w.readNotes();
  f.view.renderData(false);
  assert.equal(groups(), 0);
});
