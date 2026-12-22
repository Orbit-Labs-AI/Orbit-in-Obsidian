import assert from "node:assert/strict";

export const capabilityCases = {
  "a competing registration fails atomically; the old release cannot remove a replacement"({ orbit, register }) {
    assert.equal(orbit.mode, "standalone");
    assert.equal(orbit.capability("member"), null);
    const first = register({ providerId: "identity", mode: "collab", capabilities: { member: { value: 1 } } });
    const before = orbit.capabilities;
    assert.ok(Object.isFrozen(before));
    assert.ok(Object.isFrozen(before.member));
    assert.throws(() => register({ providerId: "other", capabilities: { new: true, member: true } }));
    assert.equal(orbit.has("new"), false);
    const second = register({ providerId: "identity", mode: "collab", capabilities: { member: { value: 2 } } });
    first();
    assert.equal(orbit.mode, "collab");
    assert.equal(orbit.ownerOf("member"), "identity");
    assert.equal(orbit.capability("member").value, 2);
    assert.equal(before.member.value, 1);
    second();
    second();
    assert.equal(orbit.mode, "standalone");
    assert.deepEqual(orbit.list(), []);
  },
  "a different provider cannot replace the mode while its owner is active"({ orbit, register }) {
    const off = register({ providerId: "host", mode: "collab" });
    assert.throws(() => register({ providerId: "other", mode: "personal" }));
    assert.ok(orbit.isCollab());
    off();
    assert.ok(orbit.isStandalone());
  },
};

export const journalCases = {
  async "a member edit publishes a frozen snapshot; a later edit leaves the old one intact"(journal) {
    assert.equal(journal.get("member", "alice"), null);
    await journal.mutate("member", "alice", { label: "Alice" });
    const first = journal.get("member", "alice");
    assert.ok(Object.isFrozen(first.values));
    assert.equal(first.values.label, "Alice");
    await journal.mutate("member", "alice", { label: "Al" });
    await journal.refresh();
    assert.equal(first.values.label, "Alice");
    assert.deepEqual(journal.list("member").map(item => [item.id, item.values.label]), [["alice", "Al"]]);
  },
  async "a rejected mutation does not poison the queue or let another member be edited"(journal) {
    await assert.rejects(journal.mutate("member", "bob", { label: "unauthorized" }));
    assert.equal(journal.get("member", "bob"), null);
    await journal.mutate("member", "alice", { label: "Alice" });
    assert.equal(journal.get("member", "alice").values.label, "Alice");
    await assert.rejects(journal.refresh({ paths: 1 }));
  },
};
