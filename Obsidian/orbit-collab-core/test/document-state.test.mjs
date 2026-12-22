import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createClock } from "../../orbit-testkit/clock.mjs";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

const DAY_MS = 86400000;
const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);
const ARCHIVED_PAGE = "Archive/2026-12-01-会议/会议/周会.md";

const failing = Object.fromEntries(["linkState", "operations", "status", "history"].map(name => [name, () => { throw new Error("boom"); }]));

async function pages(t, { files = [], links = {}, statuses = {}, history = {}, operations = [], identity } = {}) {
  const host = createObsidian({ files: Object.fromEntries(files.map(path => [path, ""])), clock: createClock({ now: NOW }) }), { app, clock, vault } = host;
  t.after(() => host.dispose());
  await clock.until(vault.load());
  app.plugins.plugins["orbit-identity"] = { api: identity ?? {
    references: { version: 1, linkState: target => links[target] || "live", operations: () => operations },
    documentLifecycle: { version: 1, status: target => statuses[target] || { state: "unknown" }, history: target => history[target] || [] },
  } };
  const states = host.sandbox().source("orbit-core/collab/document-state.js");
  return { ...states, ...states.documentStates(app), parent: host.dom.document.body.createDiv() };
}

const restore = (at, paths) => ({ action: "restore", state: "applied", at: new Date(at).toISOString(), actor: "maint", documents: paths.map(target => ({ path: target, to: "", documentId: "" })) });

describe("the lifecycle state of a document, the same on every surface", () => {
  it("a page in the archive is archived, a page gone with a deletion is deleted, a page brought back this week is restored, and an untouched page is live", async t => {
    const { stateOf } = await pages(t, {
      files: [ARCHIVED_PAGE, "产品/恢复的页.md", "产品/上月恢复.md", "产品/普通.md", "产品/从归档移回.md"],
      links: { "产品/删掉的页.md": "deleted", "产品/归档前的路径.md": "archived" },
      history: {
        "产品/上月恢复.md": [{ event: "restored", path: "产品/上月恢复.md", at: NOW - 30 * DAY_MS, by: "bob" }],
        "产品/从归档移回.md": [{ event: "moved", path: "Archive/2026-11-30-x/产品/从归档移回.md", to: "产品/从归档移回.md", at: NOW - 2 * DAY_MS, by: "carol" }],
      },
      operations: [restore(NOW - DAY_MS, ["产品/恢复的页.md"]), { ...restore(NOW - DAY_MS, ["产品/普通.md"]), state: "planned" }],
    });
    assert.equal(stateOf(ARCHIVED_PAGE).state, "archived");
    assert.equal(stateOf("产品/删掉的页.md").state, "deleted");
    assert.equal(stateOf("产品/归档前的路径.md").state, "archived");
    assert.deepEqual({ ...stateOf("产品/恢复的页.md") }, { state: "restored", path: "产品/恢复的页.md", at: NOW - DAY_MS, by: "maint" });
    assert.deepEqual({ ...stateOf("产品/从归档移回.md") }, { state: "restored", path: "产品/从归档移回.md", at: NOW - 2 * DAY_MS, by: "carol" });
    assert.equal(stateOf("产品/上月恢复.md").state, "live", "a restore older than a week is no longer news");
    assert.equal(stateOf("产品/普通.md").state, "live", "a restore that was only planned counts for nothing");
    assert.equal(stateOf("产品/从未存在.md").state, "unknown");
  });

  it("a renamed page is followed to its new place before its state is read, and a deletion that Git recorded counts without a lifecycle operation", async t => {
    const { stateOf } = await pages(t, {
      files: [ARCHIVED_PAGE],
      statuses: { "会议/周会.md": { state: "moved", path: ARCHIVED_PAGE }, "产品/旧.md": { state: "deleted", path: "产品/旧.md", at: NOW - 5000, by: "bob" } },
    });
    assert.deepEqual({ ...stateOf("会议/周会.md") }, { state: "archived", path: ARCHIVED_PAGE });
    assert.deepEqual({ ...stateOf("产品/旧.md") }, { state: "deleted", path: "产品/旧.md", at: NOW - 5000, by: "bob" });
  });

  it("a record with several documents takes the most alive one, and is unknown only when none of them is known", async t => {
    const { of } = await pages(t, { files: [ARCHIVED_PAGE, "产品/活的.md"], links: { "产品/删掉的页.md": "deleted" } });
    assert.equal(of([ARCHIVED_PAGE, "产品/活的.md"]).state, "live");
    assert.equal(of([ARCHIVED_PAGE, "产品/删掉的页.md"]).state, "archived");
    assert.equal(of(["产品/删掉的页.md", "产品/没有.md"]).state, "deleted");
    assert.equal(of(["产品/没有.md"]).state, "unknown");
    assert.equal(of([]).state, "unknown");
  });

  it("draws Archive, Deleted or Restored as one kit chip in the link chips' tones with the page in its accessible name, and nothing for a live or unknown page", async t => {
    const states = await pages(t), { parent } = states;
    const archived = states.documentStateChip(parent, { state: "archived", path: ARCHIVED_PAGE });
    assert.ok(archived.className.split(" ").includes("orbit-ui-chip") && archived.className.split(" ").includes(states.STATE_CLASS));
    assert.equal(archived.dataset.documentState, "archived");
    assert.equal(archived.dataset.tone, "gray");
    assert.equal(archived.textContent, "Archive");
    assert.equal(archived.getAttribute("role"), "img");
    assert.equal(archived.getAttribute("aria-label"), `Page archived: ${ARCHIVED_PAGE}`);
    assert.equal(states.documentStateChip(parent, { state: "deleted", path: "a.md" }).dataset.tone, "red");
    assert.equal(states.documentStateChip(parent, { state: "restored", path: "a.md" }).textContent, "Restored");
    assert.equal(states.documentStateChip(parent, { state: "live", path: "a.md" }), null);
    assert.equal(states.documentStateChip(parent, { state: "unknown", path: "a.md" }), null);
    assert.equal(states.documentStateKey({ state: "live", path: "a.md" }), "");
    assert.equal(states.documentStateKey({ state: "deleted", path: "a.md" }), "deleted:a.md");
  });

  it("without Orbit Identity's references or lifecycle, or when they throw, every page reads as live or unknown", async t => {
    const bare = await pages(t, { files: ["a.md"], identity: {} });
    assert.equal(bare.stateOf("a.md").state, "live");
    assert.equal(bare.stateOf("b.md").state, "unknown");
    const throwing = await pages(t, { identity: { references: { version: 1, ...failing }, documentLifecycle: { version: 1, ...failing } } });
    assert.equal(throwing.stateOf("b.md").state, "unknown");
    assert.equal(throwing.documentStates(null).stateOf("b.md").state, "unknown");
  });
});
