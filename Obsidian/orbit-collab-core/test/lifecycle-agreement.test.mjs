import { describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { loadLocal } = require("./load.cjs");
const { host } = require("./comment-dom.cjs");
const states = loadLocal(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../orbit-core/collab/document-state.js"), host);
const { createRegistry, builtInProviders, graphOf } = require("../reference-providers.js");
const { scan } = require("../reference-graph.js");

const UUID = n => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);

describe("the lifecycle scan and the comments' page states agree on what is dangling", () => {
  it("a packed thread is dangling exactly when the comments call its page unknown, and archived or deleted when they do", () => {
    const pages = {
      live: "产品/活的页.md",
      archive: "Archive/2026-12-01-x/产品/归档的页.md",
      tombstone: "产品/归档前的页.md",
      gitDeleted: "产品/Git 删除的页.md",
      unknown: "产品/无迹的页.md",
    };
    const existing = new Set([pages.live, pages.archive]);
    const statuses = { [pages.gitDeleted]: { state: "deleted", path: pages.gitDeleted, at: NOW - 1000, by: "bob" } };
    const links = { [pages.tombstone]: "archived", [pages.gitDeleted]: "deleted" };
    const tombs = { [pages.tombstone]: { action: "archive", op: UUID(99), at: "2026-12-02T00:00:00.000Z", actor: "alice", to: "" } };
    const cold = Object.entries(pages).map(([, page], index) => ({ kind: "thread", id: UUID(index + 1), path: page, records: [] }));
    const context = {
      actor: "alice", admin: false, files: [...existing].map(file => ({ path: file })), native: [], journal: {}, reviews: [], links: [], boards: [], anchors: [], cold,
      exists: file => existing.has(file), archived: file => file.startsWith("Archive/"), resolve: file => file,
      status: file => statuses[file] || (existing.has(file) ? { state: "live" } : { state: "unknown" }),
      tombstone: file => tombs[file] || null, canEdit: () => true, personalTaskPath: () => false, taskNotePath: () => false, decisionHomes: () => [],
    };
    const graph = graphOf(context, createRegistry(builtInProviders()));
    const dangling = new Set(scan(graph).filter(finding => finding.type === "dangling").map(finding => finding.path));
    const app = {
      vault: { getAbstractFileByPath: file => (existing.has(file) ? { path: file } : null) },
      plugins: { plugins: { "orbit-identity": { api: {
        references: { version: 1, linkState: target => links[target] || "live", operations: () => [] },
        documentLifecycle: { version: 1, status: target => statuses[target] || { state: "unknown" }, history: () => [] },
      } } } },
    };
    const { stateOf } = states.documentStates(app, { now: NOW });
    const table = Object.entries(pages).map(([name, page]) => ({ name, ours: dangling.has(page) ? "dangling" : graph.docs.get([...graph.docs.keys()].find(key => graph.docs.get(key).path === page))?.state, theirs: stateOf(page).state }));
    for (const row of table) {
      assert.equal(row.ours === "dangling", row.theirs === "unknown", JSON.stringify(row));
      if (row.ours !== "dangling") assert.equal(row.ours, row.theirs === "restored" ? "live" : row.theirs, JSON.stringify(row));
    }
  });
});
