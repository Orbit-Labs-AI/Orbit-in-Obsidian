import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { basename } from "node:path";

const { createSandbox } = createRequire(import.meta.url)("./load.cjs");
const box = createSandbox(undefined, { onModule: file => assert.notEqual(basename(file), "lifecycle-service.js") });
const { createOperation, withState } = box.source("orbit-collab-core/lifecycle-records.js");
const { resolveFacts, unfinished } = box.source("orbit-collab-core/lifecycle-facts.js");
const { ownRecord, STEP_UNDO } = box.source("orbit-collab-core/lifecycle-items.js");
const { movesOfOperations, forwarder } = box.source("orbit-collab-core/lifecycle-registries.js");
const { electDevice, AWAY_MS } = box.source("orbit-collab-core/lifecycle-monitor.js");

const id = n => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");

test("a returned page forwards its links while its decision still needs a restore receipt", () => {
  const item = { kind: "decision", id: id(3), step: "flag" }, path = "Plan.md";
  const archive = withState(createOperation({
    id: id(1), action: "archive", actor: "alice", device: "laptop", at: "2026-12-01T10:00:00Z",
    documents: [{ path, to: "Archive/Plan.md" }], items: [{ ...item, choice: "archive", done: true }],
  }), "applied");
  const restore = done => withState(createOperation({
    id: id(2), action: "restore", restores: [archive.id], actor: "alice", device: "desktop", at: "2026-12-02T10:00:00Z",
    documents: [{ path, to: "Back.md" }], items: [{ ...item, choice: "restore", done }],
  }), done ? "applied" : "partial");
  const partial = restore(false), history = [partial, archive], view = { docLive: p => p === "Back.md" };
  const facts = resolveFacts(history, view);
  assert.equal(forwarder(movesOfOperations(history))(path), "Back.md");
  assert.equal(facts.reverted.has(archive.id), true);
  assert.deepEqual([...facts.pending.get(archive.id).get(partial.id).keys], ["decision:" + item.id]);
  assert.equal(unfinished(partial, facts), true);
  assert.equal(unfinished(partial, resolveFacts([restore(true), archive], view)), false);
});

test("a flag set by a later archive is not removed when undoing the first archive", async () => {
  const item = { kind: "decision", id: id(3), step: "flag" };
  const first = ownRecord({ id: id(1) }, item), later = ownRecord({ id: id(2) }, item);
  const removed = [], api = { unarchive: async (kind, key, { flag }) => removed.push([kind, key, flag]) };
  for (const ref of [later, first]) await STEP_UNDO.flag(api, { ...item, ref }, flag => flag === first);
  assert.deepEqual(removed, [["decision", item.id, first]]);
});

test("the newer maintainer device is eligible through the last millisecond of its presence window", () => {
  const now = Date.parse("2026-12-03T10:00:00Z");
  const devices = [
    { login: "alice", device: "new", build: "0.1.1" },
    { login: "alice", device: "old", build: "0.1.0", at: new Date(now).toISOString() },
    { login: "bob", device: "member", build: "0.1.2", at: new Date(now).toISOString() },
  ];
  const elect = age => electDevice(devices, { admins: ["alice"], now, seen: new Map([["new", now - age]]) });
  assert.equal(elect(AWAY_MS).device, "new");
  assert.equal(elect(AWAY_MS + 1).device, "old");
  assert.deepEqual(elect(AWAY_MS + 1).away, ["new"]);
});
