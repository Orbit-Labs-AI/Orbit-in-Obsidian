import { test } from "node:test";
import assert from "node:assert/strict";

import { ballot, createCopy, decision } from "./helpers/journal-copy.mjs";

const DAY = 864e5, NOVEMBER = Date.parse("2026-11-14T12:00:00.000Z"), TASK = "4e8f2130-d8fc-47ae-838a-1e17db5987aa";

test("what every member settled in an earlier month goes into packs, while open votes and the threads of tasks stay loose", async t => {
  const copy = createCopy(t, { options: {
    externalTask: id => (id === TASK ? { id, values: { owner: "alice", permission: "team" }, conflicts: {} } : null),
    externalDocument: () => ({ values: { owner: "bob", permission: "team" }, conflicts: {} }),
  } }), { journal, newId } = copy, { captureAnchor } = copy.source("orbit-core/collab/comment-anchor.js");
  const event = (entity, entityId, actor, day, parents, patch) => ({ schema: 1, id: newId(), entity, entityId, actor, at: `2026-10-0${day}T10:00:00.000Z`, parents: parents.map(parent => parent.id), patch });
  const closed = newId(), open = newId(), remark = newId(), onTask = newId();
  const asked = event("decision", closed, "bob", 5, [], { owner: "bob", ...decision() });
  const noted = event("comment", remark, "bob", 5, [], { owner: "bob", taskId: "", decisionId: "", documentId: remark, parentId: "", anchor: captureAnchor("Notes/doc.md", "Line\nBody", { from: 0, to: 4 }), text: "Resolved doc feedback", deleted: false, resolved: false });
  const october = [asked, event("decision", closed, "bob", 6, [asked], { status: "closed", outcome: "a" }), noted, event("comment", remark, "bob", 6, [noted], { resolved: true }),
    event("comment", onTask, "alice", 5, [], { owner: "alice", taskId: TASK, decisionId: "", documentId: "", parentId: "", anchor: null, text: "Task thread stays loose", deleted: false, resolved: true })];
  copy.receive(Object.fromEntries(october.map(item => [copy.placeOf("events", item.id, item.at), `${JSON.stringify(item, null, 2)}\n`])));
  const loose = () => Object.keys(copy.files()).filter(path => path.includes("/events/2026-10/"));
  await journal.load();
  await journal.mutate("decision", open, decision());
  copy.login = "bob";
  await journal.mutate("ballot", `${open}--bob`, ballot(open));
  copy.login = "alice";
  assert.equal(loose().length, 5);

  const summary = await journal.compact({ now: NOVEMBER });
  assert.ok(summary.packs.length >= 1);
  assert.equal(summary.removed, 4);
  assert.deepEqual(loose(), [copy.placeOf("events", october[4].id, october[4].at)]);
  assert.equal(journal.isCold("decision", closed), false);

  const restarted = copy.open();
  await restarted.load();
  assert.deepEqual([restarted.isCold("decision", closed), restarted.isCold("decision", open)], [true, false]);
  await restarted.thaw({ keys: [`decision/${closed}`] });
  assert.equal(restarted.isCold("decision", closed), false);
  assert.equal(restarted.get("decision", closed)?.values.outcome, "a");
  assert.equal(restarted.get("decision", open)?.values.status, "open");
});

test("a topic settles after 7 days and a deletion after 3, or after 3 days and 1 once the log holds 60 percent of what it can", t => {
  const { settleTimes } = createCopy(t).source("orbit-core/collab/pack.js");
  assert.deepEqual(settleTimes(100, 50000), { days: 7, hiddenDays: 3, topics: 7 * DAY, hidden: 3 * DAY });
  assert.deepEqual(settleTimes(30000, 50000), { days: 3, hiddenDays: 1, topics: 3 * DAY, hidden: DAY });
});
