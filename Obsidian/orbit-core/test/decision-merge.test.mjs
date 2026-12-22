import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { project } = require("../collab/core-constants.js");
const { decisionState, latestWith } = require("../collab/decisions-tally.js");

const ID = "11111111-1111-4111-8111-111111111111";
const eventId = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = minutes => new Date(Date.UTC(2026, 11, 1, 8, minutes)).toISOString();
const OPTIONS = [{ id: "a", label: "A" }, { id: "b", label: "B" }];
const event = (n, parents, patch, minutes = n) => ({ schema: 1, id: eventId(n), entity: "decision", entityId: ID, actor: "alice", at: at(minutes), parents: parents.map(eventId), patch });
const created = (values = {}) => event(1, [], {
  owner: "alice", title: "Which?", options: OPTIONS, mode: "single", allowOther: false, eligible: [], quorum: 1, closesAt: "", status: "open", outcome: "", rationale: "", taskId: "", ...values,
});
const close = (n, parents, outcome) => event(n, parents, { status: "closed", outcome });
const shuffled = events => [events, [...events].reverse(), [...events.slice(1), events[0]]];

describe("a decision changed on two devices at once", () => {
  it("a vote ended on one device while the winning option was removed on another stays readable, with its result in conflict, whatever arrives first", () => {
    const history = [created(), close(2, [1], "b"), event(3, [1], { options: [{ id: "a", label: "A" }, { id: "option-1", label: "C" }] })];
    for (const events of shuffled(history)) {
      const record = project("decision", ID, events);
      assert.deepEqual(record.conflicts, { outcome: [{ value: "b", event: eventId(2), actor: "alice", at: at(2) }] });
      assert.equal(Object.hasOwn(record.values, "outcome"), false);
      assert.deepEqual([record.values.status, record.values.options.map(option => option.id)], ["closed", ["a", "option-1"]]);
      assert.deepEqual(record.heads, [eventId(2), eventId(3)]);
      const state = decisionState(record, [], { now: Date.parse(at(60)) });
      assert.deepEqual([state.conflicted, state.waiting, state.outcome], [true, "owner", ""]);
    }
  });

  it("the same holds when Other was switched off while the result was Other, and when both devices recorded the lost result", () => {
    const other = project("decision", ID, [created({ allowOther: true }), close(2, [1], "other"), event(3, [1], { allowOther: false })]);
    assert.deepEqual(other.conflicts.outcome.map(version => version.value), ["other"]);
    const twice = project("decision", ID, [created(), close(2, [1], "b"), close(4, [1], "b"), event(3, [1], { options: [OPTIONS[0], { id: "option-1", label: "C" }] })]);
    assert.deepEqual(twice.conflicts.outcome.map(version => version.event), [eventId(2), eventId(4)]);
  });

  it("only the standing result counts: one that a later reopening or conclusion replaced is no conflict", () => {
    const options = [OPTIONS[0], { id: "option-1", label: "C" }];
    const reopened = project("decision", ID, [created(), close(2, [1], "b"), event(4, [2], { status: "open", outcome: "" }), event(3, [1], { options })]);
    assert.deepEqual([reopened.conflicts, reopened.values.outcome], [{}, ""]);
    const concluded = project("decision", ID, [created(), close(2, [1], "b"), close(4, [2], "a"), event(3, [1], { options })]);
    assert.deepEqual([concluded.conflicts, concluded.values.outcome], [{}, "a"]);
  });

  it("the owner's choice ends the conflict, and a build that refused the merged record reads it again", () => {
    const merged = [created(), close(2, [1], "b"), event(3, [1], { options: [OPTIONS[0], { id: "option-1", label: "C" }] })];
    for (const patch of [{ status: "closed", outcome: "a" }, { status: "open", outcome: "" }]) {
      const record = project("decision", ID, [...merged, event(5, [2, 3], patch)]);
      assert.deepEqual([record.conflicts, record.values.status, record.values.outcome], [{}, patch.status, patch.outcome]);
    }
  });

  it("the latest status is the one that no other status answers; of several the later in time, and at the same moment the same one on every device", () => {
    const reopened = (n, parents, minutes) => event(n, parents, { status: "open", outcome: "" }, minutes), edit = (n, parents) => event(n, parents, { priority: "high" });
    for (const [name, history, latest] of [
      ["a longer branch is not a later one", [created(), edit(2, [1]), edit(3, [2]), { ...close(4, [3], "a"), at: at(5) }, reopened(5, [1], 6)], 5],
      ["an answer counts whatever its clock says", [created(), close(2, [1], "a"), reopened(3, [2], 1)], 3],
      ["the same moment", [created(), close(2, [1], "a"), reopened(3, [1], 2)], 3],
    ]) for (const events of shuffled(history)) assert.equal(latestWith(project("decision", ID, events).history, "status").id, eventId(latest), name);
  });

  it("a decision created with a result that is no option, and any other invalid field, is still refused", () => {
    assert.throws(() => project("decision", ID, [created({ status: "closed", outcome: "z" })]), /Outcome is not an option/);
    assert.throws(() => project("decision", ID, [created(), event(2, [1], { quorum: -1 })]), /Invalid quorum/);
  });
});
