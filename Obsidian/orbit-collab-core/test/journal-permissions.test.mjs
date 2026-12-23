import { test } from "node:test";
import assert from "node:assert/strict";

import { comment, createCopy, decision, task } from "./helpers/journal-copy.mjs";

const assigned = (extra = {}) => task({ assignee: "bob", ...extra });
const asked = (extra = {}) => decision({ eligible: ["bob"], ...extra });

test("old journal bytes remain valid while optional fields receive read-time defaults", async t => {
  const copy = createCopy(t), { journal } = copy, id = copy.newId(), remark = copy.newId();
  await journal.mutate("task", id, assigned());
  await journal.mutate("comment", remark, comment(id));
  await journal.mutate("member", "alice", { label: "Alice" });
  const before = copy.files();
  await journal.refresh();
  assert.deepEqual(copy.files(), before);
  assert.equal(journal.get("task", id).values.permission, "team");
  assert.equal(journal.get("comment", remark).values.parentId, "");
  assert.deepEqual(journal.get("member", "alice").values.aliases, []);
  await journal.mutate("comment", remark, { decisionId: "", parentId: "", text: "Updated" });
  for (const [path, text] of Object.entries(before)) assert.equal(copy.disk.text(path), text);
});

test("task permissions distinguish team, participants and owner and protect permission changes", async t => {
  const copy = createCopy(t), { journal } = copy, id = copy.newId();
  await journal.mutate("task", id, assigned({ permission: "participants" }));
  copy.login = "bob";
  await journal.mutate("task", id, { status: "in-progress" });
  await assert.rejects(journal.mutate("task", id, { permission: "team" }), /Only the owner/);
  copy.login = "charlie";
  await assert.rejects(journal.mutate("task", id, { status: "done" }), /permission/);
  copy.login = "alice";
  await journal.mutate("task", id, { permission: "owner" });
  copy.login = "bob";
  await assert.rejects(journal.mutate("comment", copy.newId(), comment(id)), /permission/);
  copy.login = "alice";
  await journal.mutate("task", id, { permission: "team" });
  copy.login = "charlie";
  await journal.mutate("task", id, { status: "done" });
});

test("decision priority and discussion permissions are mutable only by owner, not definitions", async t => {
  const copy = createCopy(t), { journal } = copy, id = copy.newId();
  await journal.mutate("decision", id, asked());
  await journal.mutate("decision", id, { priority: "urgent", permission: "participants" });
  copy.login = "bob";
  await assert.rejects(journal.mutate("decision", id, { priority: "low" }), /own record/);
  await journal.mutate("comment", copy.newId(), comment("", { decisionId: id, parentId: "" }));
  copy.login = "charlie";
  await assert.rejects(journal.mutate("comment", copy.newId(), comment("", { decisionId: id })), /permission/);
  copy.login = "alice";
  await assert.rejects(journal.mutate("decision", id, { title: "Changed question" }), /not switched on/);
});

test("nested replies keep one immutable topic and parent, with owner-only comment edits", async t => {
  const copy = createCopy(t), { journal, newId } = copy, onTask = newId(), onDecision = newId(), parent = newId(), child = newId(), cycle = newId();
  await journal.mutate("task", onTask, assigned());
  await journal.mutate("decision", onDecision, asked());
  await journal.mutate("comment", parent, comment(onTask));
  copy.login = "bob";
  await journal.mutate("comment", child, comment(onTask, { parentId: parent, decisionId: "" }));
  await assert.rejects(journal.mutate("comment", newId(), comment("", { decisionId: onDecision, parentId: parent })), /same topic/);
  await assert.rejects(journal.mutate("comment", child, { parentId: "" }), /immutable/);
  await assert.rejects(journal.mutate("comment", child, { taskId: "", decisionId: onDecision }), /immutable/);
  await assert.rejects(journal.mutate("comment", newId(), comment(onTask, { decisionId: onDecision })), /exactly one/);
  await assert.rejects(journal.mutate("comment", newId(), comment(onTask, { parentId: newId() })), /missing/);
  await assert.rejects(journal.mutate("comment", cycle, comment(onTask, { parentId: cycle })), /cycle/);
  copy.login = "alice";
  await assert.rejects(journal.mutate("comment", child, { text: "Not mine" }), /own record/);
  await journal.mutate("comment", parent, { deleted: true });
  assert.equal(journal.get("comment", child).values.parentId, parent);
});

test("subtask parent cycles and missing parents are rejected without writing an event", async t => {
  const copy = createCopy(t), { journal } = copy, first = copy.newId(), second = copy.newId();
  await journal.mutate("task", first, assigned());
  await journal.mutate("task", second, assigned({ parentId: first }));
  const before = copy.files();
  await assert.rejects(journal.mutate("task", first, { parentId: second }), /cycle/);
  await assert.rejects(journal.mutate("task", first, { parentId: copy.newId() }), /missing/);
  assert.deepEqual(copy.files(), before);
});

test("historical aliases retain identity and reject other members' login/alias collisions", async t => {
  const copy = createCopy(t), { journal } = copy;
  await journal.mutate("member", "alice", { label: "艾丽", aliases: ["Alice"] });
  copy.login = "bob";
  await assert.rejects(journal.mutate("member", "bob", { label: "Ａｌｉｃｅ" }), /another member/);
  await journal.mutate("member", "bob", { label: "Bobby" });
  copy.login = "alice";
  await assert.rejects(journal.mutate("member", "alice", { label: "bob" }), /another member/);
  await journal.mutate("member", "alice", { label: "艾丽新名", aliases: ["Alice", "艾丽"] });
  assert.equal(journal.get("member", "alice").values.owner, "alice");
});

test("a comment is refused when its task is closed to the writer between the written draft and its publication", async t => {
  const id = "4e8f2130-d8fc-47ae-838a-1e17db5987aa", target = { id, values: { owner: "bob", permission: "team" }, conflicts: {} };
  const copy = createCopy(t, { options: { externalTask: key => (key === id ? target : null) } });
  copy.disk.faults.after("writeFile", { path: /\/staging\// }, () => { target.values.permission = "owner"; });
  await assert.rejects(copy.journal.mutate("comment", copy.newId(), comment(id)), /permission/);
  assert.deepEqual(copy.files(), {}, "neither the comment nor its draft stays");
});
