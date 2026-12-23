"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { fire } = require("./helpers/board-test-env.cjs");
const { realServiceFixture } = require("./helpers/real-service.cjs");

const path = "Notes/Plan.md";

async function properties(t, policy = null) {
  const frontmatter = { added: "2026-12-01", updated: "2026-12-01", Owner: "alice", Author: ["alice"], orbit_owner: "alice", orbit_priority: "none" };
  const f = await realServiceFixture({ notes: { [path]: "---\n" + JSON.stringify(frontmatter, null, 2) + "\n---\n\n@bob please read this.\n" } });
  t.after(() => f.cleanup());
  f.app.metadataCache.getFileCache = () => ({ frontmatter });
  const record = f.plugin.snapshot().tasks.find(r => r.nativeKind === "mention");
  const calls = [];
  if (policy) {
    f.plugin.register(f.moduleOf("orbit-core/runtime/shared.js").registerShared(f.app, "taskStore", { read: () => ({ ...policy }) }));
    f.service.updateDocument = async (target, patch, hash, { policyRevision } = {}) => {
      calls.push({ target, patch, hash, policyRevision });
      if (policyRevision !== policy.revision) throw new Error("Policy changed elsewhere");
      Object.assign(policy, patch, { revision: "saved-" + calls.length });
      return { path, documentHash: hash, policyRevision: policy.revision };
    };
  }
  const owner = f.plugin.addChild(new f.host.Component());
  const host = f.view.contentEl.appendChild(f.doc.createElement("div"));
  f.plugin.documentControls(host, record, { compact: true, owner });
  const [priority, permission] = [...host.querySelectorAll("select")];
  const choose = async (control, value) => { control.value = value; fire(control, "change"); await f.settle(); };
  const changed = () => f.app.workspace.trigger("orbit-documents:changed", { paths: [path] });
  return { f, owner, record, calls, priority, permission, choose, changed };
}

test("Two consecutive property changes on a legacy document use the hash returned by the first save", async t => {
  const { f, record, priority, permission, choose } = await properties(t);
  await choose(priority, "high");
  await choose(permission, "owner");
  assert.equal(f.stored(record.id).values.priority, "high");
  assert.equal(f.stored(record.id).values.permission, "owner");
});

test("A document popover advances only its own successful revision and refuses a stale permission without changing the note", async t => {
  const policy = { owner: "alice", priority: "low", permission: "team", state: "ready", revision: "initial" };
  const { priority, permission, calls, choose } = await properties(t, policy);
  assert.equal(priority.value, "low");
  await choose(priority, "high");
  assert.equal(calls[0]?.policyRevision, "initial");
  Object.assign(policy, { permission: "owner", revision: "another-window" });
  await choose(permission, "participants");
  assert.equal(calls[1]?.policyRevision, "saved-1");
  assert.equal(policy.permission, "owner");
  assert.equal(permission.value, "owner");
  assert.equal(priority.value, "high");
});

test("Document controls wait for permissions and stop following changes when their owner unloads", async t => {
  const policy = { owner: "alice", state: "loading", priority: "none", permission: "owner", revision: "" };
  const { priority, permission, changed, owner } = await properties(t, policy);
  assert.ok(priority.disabled && permission.disabled);
  Object.assign(policy, { state: "ready", priority: "low", permission: "team", revision: "loaded" });
  changed();
  assert.ok(!priority.disabled && !permission.disabled);
  assert.equal(priority.value, "low");
  owner.unload();
  policy.priority = "high";
  changed();
  assert.equal(priority.value, "low");
});
