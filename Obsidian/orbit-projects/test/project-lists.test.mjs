import test from "node:test";
import assert from "node:assert/strict";
import { createViewEnv, shownRows } from "./helpers/view-env.mjs";
import { issue, pullRequest } from "./helpers/fake-github.mjs";
import { answer, projectSession, repo } from "./helpers/project-session.mjs";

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

test("Related to me counts comment-only reviewers after list and verdict refreshes without inventing approvals", async t => {
  const reviews = { 1: [{ id: 3, state: "COMMENTED", user: { login: "Alice" } }] };
  const h = await createViewEnv({ repos: { [repo]: { pulls: [pullRequest(repo, 1), pullRequest(repo, 2)], reviews } } });
  t.after(() => h.close());
  const count = () => h.view.countFor("pulls", h.view.current());
  assert.equal(count(), 0);
  h.view.openItem(1);
  await h.settle();
  const current = () => h.plugin.data.item({ repo, number: 1 });
  assert.equal(current().review.decision, null);
  h.view.closeDetail();
  await h.settle();
  assert.equal(count(), 1);
  assert.equal(shownRows(h.view).length, 1);
  assert.equal(h.plugin.reviewedByMe(repo, 1), true);
  await h.view.refresh(true);
  await h.settle();
  assert.equal(count(), 1);
  assert.equal(shownRows(h.view).length, 1);
  assert.equal(current().review.decision, null);
  h.plugin.reviewedThisSession.add(repo + "#2");
  h.view.invalidate();
  await h.settle();
  assert.equal(count(), 2);
  assert.equal(shownRows(h.view).length, 2);
});

test("Request review sends every distinct login or makes no change, including on partial GraphQL answers", async t => {
  const h = await projectSession(t, ({ body: { query, variables } }) => {
    if (query.includes("requestReviews")) return answer({ data: { requestReviews: { clientMutationId: null } } });
    const data = { viewer: { login: "alice" }, repository: { issueOrPullRequest: { id: "pr1", __typename: "PullRequest" } } };
    const errors = [];
    for (const [key, login] of Object.entries(variables)) if (/^u\d+$/.test(key)) {
      if (login === "missing") errors.push({ type: "NOT_FOUND", path: [key] });
      else data[key] = { id: login.toLowerCase() };
    }
    return answer({ data, errors });
  });
  h.plugin.afterOwnAction = () => {};
  const request = logins => h.plugin.runAction({ repo }, 1, "request-review", { logins, confirmed: true });
  await assert.rejects(request(["bob", "missing"]), /missing/);
  assert.equal(h.calls.length, 1);
  await assert.rejects(request(["bob", "bad!"]), /review|审阅/);
  const logins = Array.from({ length: 16 }, (_, n) => "user" + n);
  await assert.rejects(request(logins), /15/);
  assert.equal(h.calls.length, 1);
  assert.equal(await request(["@Bob", "bob", "carol"]), true);
  assert.equal(h.calls.length, 3);
  assert.deepEqual(h.calls.at(-1).body.variables.users, ["bob", "carol"]);
});
