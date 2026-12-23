"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { compose } = require("../../orbit-testkit/index.mjs");

const ID = "11111111-1111-4111-8111-111111111111", PAGE = "Notes/Plan.md", ARCHIVED = "Archive/2026-12-01/Notes/Plan.md";
const block = "```orbit-decision\n" + JSON.stringify({ id: ID }) + "\n```\n";

async function desk(t) {
  const host = await compose({ files: { [PAGE]: block }, plugins: ["orbit-decisions"] }), { api } = host.app.plugins.plugins["orbit-decisions"], file = host.vault.getFileByPath(PAGE);
  t.after(() => host.dispose());
  await host.clock.advance(100);
  return {
    host, api, holders: () => Object.entries(api.placements()).filter(([, ids]) => ids.includes(ID)).map(([path]) => path),
    async move(to) {
      const folder = to.slice(0, to.lastIndexOf("/"));
      if (!host.vault.getAbstractFileByPath(folder)) await host.vault.createFolder(folder);
      await host.clock.until(host.fileManager.renameFile(file, to));
      await host.clock.advance(1000);
    },
  };
}

describe("a vote on a page that was in the archive", () => {
  it("has its page again as soon as this device brings it back, and at no moment none", async t => {
    const { host, api, holders, move } = await desk(t), seen = [];
    await move(ARCHIVED);
    const told = host.app.workspace.on("orbit-collab:changed", () => seen.push(holders().join()));
    await move(PAGE);
    host.app.workspace.offref(told);
    assert.deepEqual([holders(), (await api.locate(ID))?.path, seen.filter(paths => paths !== PAGE)], [[PAGE], PAGE, []]);
  });

  it("is found where the page was brought back to, also in another folder", async t => {
    const { api, move } = await desk(t);
    await move(ARCHIVED);
    await move("Team/Plan.md");
    assert.equal((await api.locate(ID))?.path, "Team/Plan.md");
  });
});
