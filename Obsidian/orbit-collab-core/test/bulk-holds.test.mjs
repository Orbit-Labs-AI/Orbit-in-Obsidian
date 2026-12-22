import { test } from "node:test";
import assert from "node:assert/strict";

import loader from "../../orbit-testkit/loader.cjs";

const obsidian = {
  MarkdownView: class {}, Modal: class {}, Notice: class {}, EditorSuggest: class {}, FuzzySuggestModal: class {}, TFile: class {}, TFolder: class {},
  Setting: class {}, setIcon() {}, parseYaml: () => ({}), stringifyYaml: () => "",
};
const { source } = loader.createSandbox(obsidian);
const { IdentityExtension } = source("orbit-collab-core/identity-extension.js"), { WorkspaceService } = source("orbit-collab-core/workspace.js");

function syncStandIn({ refuses = false, holds = [] } = {}) {
  const log = [];
  const api = {
    status: () => ({ state: "synced", paused: null, holds }),
    pause: () => assert.fail("nothing but the member pauses sync"),
    resume: () => assert.fail("nothing but the member resumes sync"),
    async hold(reason, { operationId = "", keep = false } = {}) {
      if (refuses) throw new Error("Orbit Sync could not stop first");
      log.push(`hold ${reason}${operationId ? ` as ${operationId}` : ""}${keep ? ", keep" : ""}`);
      return { async release() { log.push("release"); }, leave() { log.push("leave"); } };
    },
  };
  return { log, app: { plugins: { enabledPlugins: new Set(), plugins: { "orbit-sync": { api } } }, workspace: { getLeavesOfType: () => [] } } };
}

test("normalizing all documents holds sync, reads the notes only then, and changes nothing when sync cannot stop", async () => {
  for (const refuses of [false, true]) {
    const { app, log } = syncStandIn({ refuses });
    app.vault = { getMarkdownFiles: () => { log.push("list"); return []; } };
    const extension = new IdentityExtension({ app, getActor: () => "alice", isAdmin: () => true, workspaceService: { assertWrite() {}, scope: {} }, setIssue() {} });
    const work = extension.normalizeAll({ dryRun: false });
    if (refuses) await assert.rejects(work, /could not stop first/); else await work;
    assert.deepEqual(log, refuses ? [] : ["hold normalizing document properties", "list", "release"]);
    assert.equal(extension.normalizing, false);
  }
});

function workspaceWith(sync, compact) {
  const workspace = Object.create(WorkspaceService.prototype);
  Object.defineProperty(workspace, "actor", { value: "alice" });
  Object.assign(workspace, {
    app: sync.app, historyStore: { locked: compact }, assertWrite() {}, assertActor() {}, quiet: async () => {}, ensureFolder: async () => {}, audit: async () => {}, warn() {},
  });
  return workspace;
}

test("a history compaction that stops half way keeps sync waiting and the next one finishes it; one that never began lets sync go on", async () => {
  const hold = "hold compacting the task history as history-compaction, keep", broken = async () => { throw new Error("The disk is full"); };
  const untouched = syncStandIn();
  await assert.rejects(workspaceWith(untouched, broken).compactHistory(), /^Error: The disk is full$/);
  assert.deepEqual(untouched.log, [hold, "release"]);
  const halfDone = syncStandIn({ holds: [{ operationId: "history-compaction", dead: true, keep: true }] });
  await assert.rejects(workspaceWith(halfDone, broken).compactHistory(), /Orbit Sync stays paused/);
  assert.deepEqual(halfDone.log, [hold, "leave"]);
  const whole = syncStandIn();
  assert.equal((await workspaceWith(whole, async () => ({ packs: [], removed: 0 })).compactHistory()).sync, "paused");
  assert.deepEqual(whole.log, [hold, "release"]);
});
