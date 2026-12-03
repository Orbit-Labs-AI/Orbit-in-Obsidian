import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createOperation, operationText, parseOperation, withState, resolveFacts, pendingOn, validOperation } = require("../lifecycle-ops.js");

const ID = n => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const base = (n, extra = {}) => createOperation({
  id: ID(n), action: "archive", actor: "alice", device: "dev-a", at: "2026-12-03T10:0" + n + ":00.000Z",
  documents: [{ path: "Notes/A.md", to: "Archive/2026-12-03-a/Notes/A.md" }],
  items: [{ kind: "task", id: "t", choice: "archive", step: "fact", done: true }], ...extra,
});
const applied = (op, extra = {}) => ({ ...withState(op, "applied"), ...extra });

describe("lifecycle operation records", () => {
  it("round-trips through their text and rejects unknown keys, bad names and a restore without targets", () => {
    const op = base(1);
    const text = operationText(op);
    assert.equal(text.endsWith("\n"), true);
    assert.deepEqual(parseOperation(text, ID(1) + ".json"), op);
    assert.throws(() => parseOperation(text, "other.json"), /file name/);
    assert.throws(() => validOperation({ ...op, extra: 1 }), /unexpected keys/);
    assert.throws(() => createOperation({ id: ID(2), action: "restore", actor: "alice", device: "dev-a", at: op.at, documents: op.documents }), /restore/);
    assert.throws(() => createOperation({ id: ID(3), action: "archive", actor: "alice", device: "dev-a", at: op.at, documents: [] }), /at least one document/);
    assert.throws(() => createOperation({ id: ID(4), action: "archive", actor: "alice", device: "dev-a", at: op.at, documents: [{ path: "../x.md" }] }), /document path/);
  });

  it("keeps error text free of control characters and bounded", () => {
    const op = withState(base(1), "partial", [{ target: "Notes/A.md", error: "line\none" + "x".repeat(400) }]);
    assert.equal(op.errors[0].error.includes("\n"), false);
    assert.equal(op.errors[0].error.length, 300);
  });

  it("lets keep win between operations that did not see each other, and a later one supersede both", () => {
    const a = applied(base(1, { items: [{ kind: "task", id: "t", choice: "keep", step: "fact", done: true }] }));
    const b = applied(base(2, { device: "dev-b" }));
    const both = resolveFacts([a, b]);
    assert.equal(both.states.get("task:t").state, "kept");
    assert.equal(both.states.get("task:t").concurrent, true);
    assert.deepEqual([...both.kept], ["task:t"]);
    const c = applied(base(3, { supersedes: [ID(1), ID(2)] }));
    const later = resolveFacts([b, c, a]);
    assert.equal(later.states.get("task:t").state, "archived");
    assert.deepEqual([...later.archived], ["task:t"]);
    assert.deepEqual(resolveFacts([c, a, b]).states.get("task:t"), later.states.get("task:t"), "the order of arrival does not matter");
  });

  it("reverts an operation whose documents are all live again or that a restore names", () => {
    const op = applied(base(1));
    assert.equal(resolveFacts([op], { docLive: () => false }).archived.has("task:t"), true);
    assert.equal(resolveFacts([op], { docLive: path => path === "Notes/A.md" }).archived.has("task:t"), false);
    const restore = applied(createOperation({ id: ID(5), action: "restore", actor: "bob", device: "dev-b", at: "2026-12-03T11:00:00.000Z", documents: [{ path: "Notes/A.md" }], restores: [ID(1)] }));
    const facts = resolveFacts([op, restore]);
    assert.equal(facts.archived.has("task:t"), false);
    assert.equal(facts.tombstones.size, 0);
  });

  it("ignores another device's operation until it is applied, and counts this device's own planned one", () => {
    const planned = base(1);
    assert.equal(resolveFacts([planned], { device: "dev-b" }).archived.size, 0);
    assert.equal(resolveFacts([planned], { device: "dev-a" }).archived.size, 1);
    assert.deepEqual(pendingOn([planned, applied(base(2))], "dev-a").map(op => op.id), [ID(1)]);
  });

  it("keeps the newest tombstone of a document whatever the order", () => {
    const first = applied(base(1));
    const second = applied(base(2, { action: "delete", documents: [{ path: "Notes/A.md", to: "" }] }));
    for (const order of [[first, second], [second, first]]) {
      const tomb = resolveFacts(order).tombstones.get("Notes/A.md");
      assert.deepEqual([tomb.action, tomb.op], ["delete", ID(2)]);
    }
  });
});

describe("who completes the undo after a restore", () => {
  const { undoDue, UNDO_TAKEOVER_MS } = require("../lifecycle-ops.js");
  const archive = { id: "00000000-0000-4000-8000-000000000001", action: "archive", actor: "alice" };
  it("any device of the account that ran the operation completes it at once", () => {
    assert.equal(undoDue(archive, { actor: "alice", admin: false }).due, true);
  });
  it("another member's device never does", () => {
    assert.equal(undoDue(archive, { actor: "bob", admin: false }).due, false);
  });
  it("a maintainer's device takes over a day after it first saw the operation stop applying, and remembers when it first saw it", () => {
    const first = undoDue(archive, { actor: "maint", admin: true, now: 1000 });
    assert.deepEqual(first, { due: false, firstSeen: 1000 });
    assert.equal(undoDue(archive, { actor: "maint", admin: true, now: 1000 + UNDO_TAKEOVER_MS - 1, firstSeen: first.firstSeen }).due, false);
    assert.equal(undoDue(archive, { actor: "maint", admin: true, now: 1000 + UNDO_TAKEOVER_MS, firstSeen: first.firstSeen }).due, true);
  });
  it("a restore operation is never undone", () => {
    assert.equal(undoDue({ ...archive, action: "restore" }, { actor: "alice" }).due, false);
  });
});
