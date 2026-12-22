import { test } from "node:test";
import assert from "node:assert/strict";
import { TASK_PAGE, taskId, taskPages } from "./helpers/task-pages.mjs";

const AT = "2026-12-01T00:00:00Z", tasks = [1, 2].map(id => ({ id, at: AT }));
const comment = (n, task, text) => ({ id: taskId(n), heads: [`h${n}`], conflicts: {}, history: [{ at: AT }], values: { taskId: taskId(task), text, owner: "bob", parentId: "", deleted: false } });

async function discussions(t, comments) {
  const f = await taskPages(t, { now: "2026-12-23T00:00:00Z", pages: { [TASK_PAGE]: tasks } }), journal = { rev: 1, listed: 0 };
  f.workspace.journal = { revision: () => journal.rev, get: () => null, list: () => { journal.listed++; return comments; } };
  const { DiscussionProjection } = f.source("orbit-collab-core/discussion-projection.js");
  return { ...f, journal, comments, talk: new DiscussionProjection(f.workspace), page: () => f.disk.text(TASK_PAGE) };
}

test("the comments of a task are copied into its page once, and nothing is read again while neither comments nor tasks change", async t => {
  const f = await discussions(t, [comment(11, 1, "First remark"), comment(12, 2, "Second remark")]);
  await f.talk.syncDiscussionProjections();
  const page = f.page();
  assert.deepEqual(["First remark", "Second remark"].map(text => page.split(text).length - 1), [1, 1]);
  await f.talk.syncDiscussionProjections();
  const { listed } = f.journal;
  await f.talk.syncDiscussionProjections();
  assert.deepEqual([f.journal.listed, f.page()], [listed, page]);
  f.comments[0] = { ...comment(11, 1, "First remark, corrected"), heads: ["h11b"] };
  f.journal.rev++;
  await f.talk.syncDiscussionProjections();
  const withoutMarks = text => text.replace(/(orbit-comments:begin \S+ )[0-9a-f]{64}/g, "$1");
  assert.equal(withoutMarks(f.page()), withoutMarks(page.replace("First remark", "First remark, corrected")));
});

test("a task whose copy cannot be written keeps no other task back, and the next pass tries it again", async t => {
  const f = await discussions(t, [comment(11, 1, "First remark"), comment(12, 2, "Second remark")]), { assertEditDoc } = f.workspace;
  let refused = 0;
  f.workspace.assertEditDoc = () => { if (!refused++) throw new Error("The rules of this page are still loading."); };
  await f.talk.syncDiscussionProjections();
  assert.deepEqual(["First remark", "Second remark"].map(text => f.page().includes(text)), [false, true]);
  f.workspace.assertEditDoc = assertEditDoc;
  await f.talk.syncDiscussionProjections();
  assert.ok(f.page().includes("First remark"));
});

test("a page that changed since it was indexed is read again first, so that what somebody typed stays", async t => {
  const f = await discussions(t, [comment(11, 1, "First remark")]);
  await f.vault.process(f.workspace.fileAt(TASK_PAGE), text => text + "\nTyped a moment ago.\n");
  await f.talk.syncTaskComments(taskId(1));
  assert.ok(f.page().includes("First remark") && f.page().endsWith("\nTyped a moment ago.\n"));
});

test("after a failed write of one comment a pass looks at all tasks again, although nothing has changed", async t => {
  const f = await discussions(t, [comment(11, 1, "First remark")]);
  await f.talk.syncDiscussionProjections();
  await f.talk.syncDiscussionProjections();
  const { listed } = f.journal;
  f.talk.again();
  await f.talk.syncDiscussionProjections();
  assert.equal(f.journal.listed, listed + 1);
});
