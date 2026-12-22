import test from "node:test";
import assert from "node:assert/strict";
import { createViewEnv, shownRows } from "./helpers/view-env.mjs";
import { issue, pullRequest } from "./helpers/fake-github.mjs";
import { repo } from "./helpers/project-session.mjs";

test("an explicit unlock restores replies while a partial refresh keeps the conversation locked", async t => {
  const row = { ...issue(repo, 1), locked: true, active_lock_reason: "resolved" };
  const h = await createViewEnv({ tab: "issues", repos: { [repo]: { issues: [row] } } });
  t.after(() => h.close());
  h.view.openItem(1);
  await h.settle();
  const current = () => h.view.item.detail().entity;
  assert.equal(current().lockReason, "resolved");
  delete row.locked;
  delete row.active_lock_reason;
  await h.view.refresh(true);
  await h.settle();
  assert.equal(current().locked, true);
  assert.ok(!h.view.item.composer);
  row.locked = false;
  await h.view.refresh(true);
  await h.settle();
  assert.equal(current().locked, false);
  assert.ok(!current().lockReason);
  assert.ok(h.view.item.composer);
});
