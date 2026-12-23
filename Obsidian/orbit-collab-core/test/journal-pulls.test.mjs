import { test } from "node:test";
import assert from "node:assert/strict";

import { comment, createCopy, decision, task } from "./helpers/journal-copy.mjs";

const DAY = 864e5;
const asked = (extra = {}) => decision({ options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }], eligible: ["bob"], ...extra });
const text = value => `${JSON.stringify(value, null, 2)}\n`;
const view = journal => JSON.parse(JSON.stringify(["task", "decision", "ballot", "comment", "member"].map(kind => journal.list(kind).sort((a, b) => a.id.localeCompare(b.id)))));

async function offlineReplies(t, { isThreadDeletedFirst = false } = {}) {
  const alice = createCopy(t, { options: { storeEvents: true } }), { journal, newId } = alice;
  const id = newId(), taskId = newId(), root = newId(), reply = newId(), child = newId();
  const post = parentId => comment("", { decisionId: id, parentId, text: "Discuss" });
  const question = await journal.mutate("decision", id, asked());
  await journal.mutate("task", taskId, task({ decisionId: id }));
  const remark = await journal.mutate("comment", root, post(""));
  const bob = alice.clone("bob");
  await bob.journal.refresh();
  if (isThreadDeletedFirst) await journal.purge("comment", root, { expectedHeads: remark.heads });
  await journal.purge("decision", id, { expectedHeads: question.heads });
  const receipts = journal.receiptList(), receipt = kind => receipts.find(item => item.entities[0].kind === kind).id;
  await bob.journal.mutate("ballot", `${id}--bob`, { decisionId: id, choices: ["yes"], otherText: "", withdrawn: false }, { expectedHeads: [] });
  await bob.journal.mutate("comment", reply, post(root));
  await bob.journal.mutate("comment", child, post(reply));
  await bob.journal.mutate("reaction", `${child}--bob`, { commentId: child, value: "like" }, { expectedHeads: [] });
  const known = alice.files(), late = Object.entries(bob.files()).filter(([path]) => !(path in known)).reverse();
  assert.equal(late.length, 4);
  const paths = alice.receive(Object.fromEntries(late));
  journal.storeChanged(paths);
  await journal.refresh({ paths });
  return { alice, journal, late, id, taskId, child, receipt };
}

test("deletion hides an offline vote, replies and reactions on pull and restart; restoring brings all of them back", async t => {
  const { alice, journal, late, id, taskId, child, receipt } = await offlineReplies(t);
  const counts = store => ["decision", "ballot", "comment", "reaction"].map(kind => store.list(kind).length);
  const check = store => {
    assert.deepEqual(counts(store), [0, 0, 0, 0]);
    assert.equal(store.decisionBallots(id).length, 0);
    assert.equal(store.hidden("reaction", `${child}--bob`)?.receipt, receipt("decision"));
    assert.equal(store.hiddenRecord("comment", child)?.values.text, "Discuss");
    assert.equal(store.get("task", taskId)?.values.decisionId, id);
    assert.equal(store.receiptList()[0].entities.length, 2);
  };
  const keeps = () => { for (const [path, body] of late) assert.equal(alice.disk.text(path), body); };
  check(journal);
  await assert.rejects(journal.mutate("comment", child, { text: "edit" }), /deleted/);
  assert.equal((await journal.compact({ now: alice.clock.now() + 30 * DAY, force: true })).topics, 1);
  keeps();
  const fresh = alice.open();
  await fresh.refresh();
  await fresh.thaw({ hidden: true });
  check(fresh);
  await fresh.restore(receipt("decision"));
  assert.deepEqual(counts(fresh), [1, 1, 3, 1]);
  keeps();
});

test("restoring a decision leaves its separately deleted thread and all late descendants hidden", async t => {
  const { journal, receipt, child } = await offlineReplies(t, { isThreadDeletedFirst: true });
  await journal.restore(receipt("decision"));
  assert.equal(journal.list("ballot").length, 1);
  assert.equal(journal.list("comment").length, 0);
  assert.equal(journal.hidden("reaction", `${child}--bob`)?.receipt, receipt("comment"));
  await journal.restore(receipt("comment"));
  assert.equal(journal.list("comment").length, 3);
  assert.equal(journal.list("reaction").length, 1);
});

test("every place the installed build writes reads the same through named paths as through a full listing", async t => {
  const options = { isAdmin: login => login === "carol" }, store = createCopy(t, { options }), { disk, newId } = store;
  const event = fields => ({ schema: 1, id: newId(), parents: [], ...fields }), settled = [], named = [];
  const place = (path, value) => { disk.outside.write(path, text(value)); named.push(path); };
  for (const day of ["01", "02", "03"]) {
    const id = newId(), created = event({ entity: "decision", entityId: id, actor: "bob", at: `2026-09-${day}T10:00:00.000Z`, patch: { owner: "bob", ...asked({ eligible: [] }) } });
    const closed = event({ entity: "decision", entityId: id, actor: "bob", at: `2026-09-${day}T11:00:00.000Z`, parents: [created.id], patch: { status: "closed", outcome: "yes" } });
    for (const item of [created, closed]) disk.outside.write(`Collaboration/log/events/2026-09/${item.id}.json`, text(item));
    settled.push(id);
  }
  assert.equal((await store.open().compact({ now: Date.UTC(2026, 10, 20) })).topics, 3);
  const taskId = newId(), decisionId = newId(), commentId = newId(), hiddenId = newId(), receiptId = newId(), archivedId = newId();
  const taskCreated = event({ entity: "task", entityId: taskId, actor: "alice", at: "2026-10-02T10:00:00.000Z", patch: { owner: "alice", ...task() } });
  const onBehalf = event({ entity: "task", entityId: taskId, actor: "alice", at: "2026-10-03T10:00:00.000Z", parents: [taskCreated.id], patch: { editors: ["bob"] } });
  const open = event({ entity: "decision", entityId: decisionId, actor: "alice", at: "2026-10-04T10:00:00.000Z", patch: { owner: "alice", ...asked() } });
  const vote = event({ entity: "ballot", entityId: `${decisionId}--bob`, actor: "bob", at: "2026-10-05T10:00:00.000Z", patch: { owner: "bob", decisionId, choices: ["yes"], otherText: "", withdrawn: false } });
  const reply = event({ entity: "comment", entityId: commentId, actor: "bob", at: "2026-10-06T10:00:00.000Z", patch: { owner: "bob", ...comment(taskId) } });
  const hidden = event({ entity: "comment", entityId: hiddenId, actor: "bob", at: "2026-10-07T10:00:00.000Z", patch: { owner: "bob", ...comment(taskId) } });
  const member = event({ entity: "member", entityId: "bob", actor: "bob", at: "2026-10-08T10:00:00.000Z", patch: { owner: "bob", label: "Bob" } });
  for (const item of [taskCreated, onBehalf, open, vote, reply, hidden]) place(`Collaboration/log/events/2026-10/${item.id}.json`, item);
  place(`.orbit-collab/events/${member.id}.json`, member);
  place(`Collaboration/log/admin/2026-10/${onBehalf.id}.json`, { schema: 1, event: onBehalf.id, entity: "task", entityId: taskId, admin: "carol", owner: "alice", at: onBehalf.at });
  place(`Collaboration/log/purged/${receiptId}.json`, { schema: 1, id: receiptId, actor: "bob", at: "2026-10-09T10:00:00.000Z", entities: [["comment", hiddenId]] });
  place(`Collaboration/log/flags/${archivedId}.json`, { schema: 1, id: archivedId, actor: "alice", at: "2026-10-10T10:00:00.000Z", flag: "archived", entities: [["decision", decisionId]] });
  named.push(...disk.paths().filter(path => path.includes("/log/packs/")));

  const listed = store.open(), empty = createCopy(t, { options }), pathsOnly = empty.journal;
  await listed.refresh();
  await pathsOnly.refresh();
  for (const path of named) empty.disk.outside.write(path, disk.text(path));
  const before = empty.disk.log.length;
  await pathsOnly.refresh({ paths: named });
  assert.deepEqual(empty.disk.log.slice(before).filter(entry => entry.op === "readdir").map(entry => entry.label), [], "named paths need no listing");
  assert.deepEqual(view(pathsOnly), view(listed));
  for (const journal of [listed, pathsOnly]) assert.equal(journal.get("task", taskId).history.find(item => item.id === onBehalf.id).by, "carol");
  assert.equal(pathsOnly.archived("decision", decisionId).flag, archivedId);
  assert.equal(pathsOnly.hidden("comment", hiddenId).receipt, receiptId);
  assert.equal(pathsOnly.get("member", "bob").values.label, "Bob");
  assert.deepEqual(settled.map(id => pathsOnly.isCold("decision", id)), [true, true, true]);
  assert.deepEqual(pathsOnly.coldTopics({ kind: "decision" }), listed.coldTopics({ kind: "decision" }));
});
