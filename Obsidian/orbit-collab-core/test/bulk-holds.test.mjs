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
    async hold(reason, { operationId = "" } = {}) {
      if (refuses) throw new Error("Orbit Sync could not stop first");
      log.push(`hold ${reason}${operationId ? ` as ${operationId}` : ""}`);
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

function workspaceWith(sync, compact, { prepares = false } = {}) {
  const workspace = Object.create(WorkspaceService.prototype);
  Object.defineProperty(workspace, "actor", { value: "alice" });
  Object.assign(workspace, {
    app: sync.app, historyStore: { locked: compact }, assertWrite() {}, assertActor() {}, quiet: async () => {}, ensureFolder: async () => {}, audit: async () => {}, warn() {},
  });
  if (prepares) Object.assign(workspace.historyStore, {
    locked: work => work(), refresh: async () => {}, packs: new Map(), loose: new Map([["a.json", {}]]), saveCacheSoon() {},
    readLooseSized: async () => ({ bytes: 9, raw: "{}", record: { schema: 1, id: "a", action: "task-created", at: "2026-11-02T08:00:00.000Z", observedBy: "alice", taskId: "t" } }),
    writePack: compact,
  });
  return workspace;
}

test("a history compaction that stops half way keeps sync waiting and the next one finishes it; one that never began lets sync go on", async () => {
  const hold = "hold compacting the task history as history-compaction", broken = async () => { throw new Error("The disk is full"); };
  const halfDone = /^Error: History compaction stopped before it finished: The disk is full\. Run the compaction again to finish it\. Sync stays paused until this is finished/;
  const untouched = syncStandIn();
  await assert.rejects(workspaceWith(untouched, broken).compactHistory(), /^Error: The disk is full$/);
  assert.deepEqual(untouched.log, [hold, "release"]);
  for (const [holds, options] of [[[{ operationId: "history-compaction", dead: true }], {}], [[], { prepares: true }]]) {
    const sync = syncStandIn({ holds });
    await assert.rejects(workspaceWith(sync, broken, options).compactHistory(), halfDone);
    assert.deepEqual(sync.log, [hold, "leave"]);
  }
  const whole = syncStandIn();
  assert.equal((await workspaceWith(whole, async () => ({ packs: [], removed: 0 })).compactHistory()).sync, "paused");
  assert.deepEqual(whole.log, [hold, "release"]);
});
