import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createClock } from "../../orbit-testkit/clock.mjs";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

const UUID = n => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);

describe("the lifecycle scan and the comments' page states agree on what is dangling", () => {
  it("a packed thread is dangling exactly when the comments call its page unknown, and archived or deleted when they do", async t => {
    const pages = {
      live: "产品/活的页.md",
      archive: "Archive/2026-12-01-x/产品/归档的页.md",
      tombstone: "产品/归档前的页.md",
      gitDeleted: "产品/Git 删除的页.md",
      unknown: "产品/无迹的页.md",
    };
    const { app, clock, vault, sandbox, dispose } = createObsidian({ files: { [pages.live]: "", [pages.archive]: "" }, clock: createClock({ now: NOW }) }), { source } = sandbox();
    t.after(dispose);
    await clock.until(vault.load());
    const { createRegistry, builtInProviders, graphOf, scan } = source("orbit-collab-core/reference-providers.js"), exists = file => Boolean(vault.getAbstractFileByPath(file));
    const statuses = { [pages.gitDeleted]: { state: "deleted", path: pages.gitDeleted, at: NOW - 1000, by: "bob" } };
    const links = { [pages.tombstone]: "archived", [pages.gitDeleted]: "deleted" };
    const tombs = { [pages.tombstone]: { action: "archive", op: UUID(99), at: "2026-12-02T00:00:00.000Z", actor: "alice", to: "" } };
    const cold = Object.entries(pages).map(([, page], index) => ({ kind: "thread", id: UUID(index + 1), path: page, records: [] }));
    const context = {
      actor: "alice", admin: false, files: vault.getFiles(), native: [], journal: {}, reviews: [], links: [], boards: [], anchors: [], cold,
      exists, archived: file => file.startsWith("Archive/"), resolve: file => file,
      status: file => statuses[file] || (exists(file) ? { state: "live" } : { state: "unknown" }),
      tombstone: file => tombs[file] || null, canEdit: () => true, personalTaskPath: () => false, taskNotePath: () => false, decisionHomes: () => [],
    };
    const graph = graphOf(context, createRegistry(builtInProviders()));
    const dangling = new Set(scan(graph).filter(finding => finding.type === "dangling").map(finding => finding.path));
    app.plugins.plugins["orbit-identity"] = { api: {
      references: { version: 1, linkState: target => links[target] || "live", operations: () => [] },
      documentLifecycle: { version: 1, status: target => statuses[target] || { state: "unknown" }, history: () => [] },
    } };
    const { stateOf } = source("orbit-core/collab/document-state.js").documentStates(app);
    const table = Object.entries(pages).map(([name, page]) => ({ name, ours: dangling.has(page) ? "dangling" : graph.docs.get([...graph.docs.keys()].find(key => graph.docs.get(key).path === page))?.state, theirs: stateOf(page).state }));
    for (const row of table) {
      assert.equal(row.ours === "dangling", row.theirs === "unknown", JSON.stringify(row));
      if (row.ours !== "dangling") assert.equal(row.ours, row.theirs === "restored" ? "live" : row.theirs, JSON.stringify(row));
    }
  });
});
