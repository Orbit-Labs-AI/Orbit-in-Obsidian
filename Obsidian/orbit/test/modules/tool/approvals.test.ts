import assert from "node:assert/strict";
import { test } from "node:test";
import { asksBecause, createApproval, deleteApproval, keepPlan, runSteps, undoSteps } from "../../../src/contracts/tool.ts";

const agent = "alphaino", operation = "task.create";

test("a reversible rewrite goes ahead without a standing grant; only permanent deletion asks", { tags: ["tool.rewrite-warning", "agent.approval"] }, () => {
  const step = {
    operation: "docmodel.patch", input: {}, says: { en: "Replace the heading", zh: "替换标题" },
    rewrites: { lost: 0.5, kept: 0.3 }, texts: { before: "Old", after: "New" }, because: [],
    question: null, shown: "seen", state: "next", why: null, act: null, out: null,
  };
  const valid = (because: string[]) => keepPlan.input.check({ plan: "plan:demo", as: {
    state: "working", agent: { id: agent, model: null, session: null }, steps: [{ ...step, because }],
    session: "here", until: "later", on: null, asked: [], question: null,
  } }).ok;
  assert.equal(valid([]), true);
  assert.equal(valid(["rewrites"]), false);
  assert.equal(valid(["link", "private", "deletes"]), true);
  assert.match(asksBecause.deletes.en, /permanently/);
  assert.equal(runSteps.input.check({ steps: [{ operation, input: {}, because: [] }] }).ok, false);
});

test("remembering an exception needs its scope; an agent can never request a blanket yes", { tags: ["tool.without-asking"] }, () => {
  const valid = (rule: object) => createApproval.input.check({ agent, rule }).ok;
  assert.equal(valid({ kind: "ask", operation }), true);
  assert.equal(valid({ kind: "private", conversation: "chat:one" }), true);
  assert.equal(valid({ kind: "rights", operation, place: "project:a" }), true);
  assert.equal(valid({ kind: "rights", operation }), false);
  assert.equal(valid({ kind: "private" }), false);
  assert.equal(valid({ kind: "allow" }), false);
  assert.equal(valid({ kind: "link", operation }), false);
  assert.equal(createApproval.input.check({ agent }).ok, false);
  assert.equal(deleteApproval.input.check({ approval: "approval:one" }).ok, true);
});

test("a program's changes without a request can be taken back by plan, never together with an unrelated request", { tags: ["alphaino.undo-run"] }, () => {
  assert.equal(undoSteps.input.check({ plan: "plan:one" }).ok, true);
  assert.equal(undoSteps.input.check({ request: "request:one", again: true }).ok, true);
  assert.equal(undoSteps.input.check({ plan: "plan:one", request: "request:two" }).ok, false);
});
