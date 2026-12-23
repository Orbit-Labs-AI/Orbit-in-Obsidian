"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { compose, createGitLab } = require("../../orbit-testkit/index.mjs");

const ID = "11111111-1111-4111-8111-111111111111", SECRET = "22222222-2222-4222-8222-222222222222";
const PAGE = "Notes/Plan.md", COPY = "Notes/Copy.md", ARCHIVED = "Archive/2026-12-01/Notes/Plan.md", PRIVATE = "Archive/Private/Plan.md";
const block = id => "```orbit-decision\n" + JSON.stringify({ id }) + "\n```\n";

async function desk(t, path = PAGE) {
  const host = await compose({ files: { [path]: block(ID) }, plugins: ["orbit-decisions"] }), { api } = host.app.plugins.plugins["orbit-decisions"], file = host.vault.getFileByPath(path);
  t.after(() => host.dispose());
  await host.clock.advance(100);
  return {
    host, holders: () => Object.entries(api.placements()).filter(([, ids]) => ids.includes(ID)).map(([holder]) => holder), found: async () => (await api.locate(ID))?.path,
    async move(to) {
      const folder = to.slice(0, to.lastIndexOf("/"));
      if (!host.vault.getAbstractFileByPath(folder)) await host.vault.createFolder(folder);
      await host.clock.until(host.fileManager.renameFile(file, to));
      await host.clock.advance(1000);
    },
    async write(text) { await host.clock.until(host.vault.modify(file, text)); await host.clock.advance(1000); },
  };
}

describe("a vote on a page that goes to the archive and comes back", () => {
  it("has its page again as soon as this device brings it back, and at no moment none", async t => {
    const { host, holders, found, move } = await desk(t), seen = [];
    await move(ARCHIVED);
    const told = host.app.workspace.on("orbit-collab:changed", () => seen.push(holders().length));
    await move(PAGE);
    host.app.workspace.offref(told);
    assert.deepEqual([holders(), await found(), seen.includes(0)], [[PAGE], PAGE, false]);
  });

  it("is found where the page was brought back to, also in another folder", async t => {
    const { found, move } = await desk(t);
    await move(ARCHIVED);
    await move("Team/Plan.md");
    assert.equal(await found(), "Team/Plan.md");
  });

  it("stands in the archived page as long as its block does, but is not opened there", async t => {
    const { holders, found, move, write } = await desk(t);
    await move(ARCHIVED);
    assert.deepEqual([holders(), await found()], [[ARCHIVED], undefined]);
    await write("The vote is over.");
    assert.deepEqual(holders(), []);
  });

  it("is found as soon as its page leaves a private folder, where Orbit does not read it", async t => {
    const { holders, found, move } = await desk(t, "Private/Plan.md");
    assert.deepEqual(holders(), []);
    await move(PAGE);
    assert.deepEqual([holders(), await found()], [[PAGE], PAGE]);
  });
});

async function joinedLate(t) {
  const lab = createGitLab(null, { files: { [PAGE]: block(ID), [COPY]: block(ID) + block(SECRET) } });
  lab.push("bob", { [PAGE]: null, [ARCHIVED]: block(ID), [PRIVATE]: block(SECRET) });
  const identity = { version: 1, workspace: { version: 1 }, getActor: () => "alice", refresh() {}, list: () => [], get: () => null, mutate() {}, errors: () => [] };
  const host = await compose({ git: lab, actor: "alice", plugins: [{ id: "orbit-identity", create: ({ Plugin }) => class extends Plugin { api = identity; } }, "orbit-decisions"] });
  const { source } = host.sandbox(), { PathMoves } = source("orbit-collab-core/path-moves.js"), { DocumentLifecycle } = source("orbit-collab-core/document-lifecycle.js");
  const moves = new PathMoves({ app: host.app, index: null }), lifecycle = new DocumentLifecycle({ app: host.app, moves }), decisions = () => host.app.plugins.plugins["orbit-decisions"];
  t.after(async () => { lifecycle.dispose(); moves.dispose(); await host.dispose(); lab.dispose(); });
  identity.documentLifecycle = { version: 1, status: (...asked) => lifecycle.status(...asked), deletedPaths: () => lifecycle.deletedPaths() };
  const archived = () => [ID, SECRET].map(id => Boolean(decisions().api.documentBound(id)));
  const started = async () => { await host.clock.advance(100); await host.clock.until(decisions().homes.scan()); await host.clock.until(decisions().homes.fromGit()); };
  await host.clock.until(moves.start());
  await started();
  return {
    archived,
    async remove(path) {
      await host.clock.until(host.vault.delete(host.vault.getFileByPath(path)));
      lab.git(host.disk.base, "commit", "-q", "-a", "-m", "Delete " + path);
      await host.clock.until(moves.refresh());
      await host.clock.until(decisions().homes.fromGit());
    },
    async restart() {
      await host.clock.until(host.unload("orbit-decisions"));
      await host.clock.until(host.load("orbit-decisions"));
      const atOnce = archived();
      await started();
      return atOnce;
    },
  };
}

describe("a vote on an archived page, on a device that joined after it was archived", () => {
  it("stays open when its other page is deleted, as everywhere, also after a restart, and is archived once the archived page is deleted too or nobody may read it", async t => {
    const device = await joinedLate(t);
    assert.deepEqual(device.archived(), [false, false]);
    await device.remove(COPY);
    assert.deepEqual(device.archived(), [false, true]);
    assert.deepEqual([await device.restart(), device.archived()], [[false, true], [false, true]]);
    await device.remove(ARCHIVED);
    assert.deepEqual(device.archived(), [true, true]);
  });
});
