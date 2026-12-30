import assert from "node:assert/strict";
import { test } from "node:test";
import { approvals, asksBecause, createApproval, deleteApproval, keepPlan, runSteps, undoSteps, type ApprovalRule } from "../../../src/contracts/tool.ts";
import { contract, implement, updateSettings, type Module } from "../../../src/kernel/index.ts";
import { approvalOperations, reasonsFor } from "../../../src/modules/tool/approvals.ts";
import { Device, World } from "../../kit/world/world.ts";

const agent = "alphaino", operation = "task.create";

test("a reversible rewrite goes ahead without a standing grant; only permanent deletion asks", { tags: ["tool.rewrite-warning", "agent.approval"] }, () => {
  const step = {
    operation: "docmodel.patch", input: {}, says: { en: "Replace the heading", zh: "替换标题" },
    rewrites: { lost: 0.5, kept: 0.3 }, texts: { before: "Old", after: "New" }, because: [],
    question: null, shown: "seen", state: "next", why: null, act: null, out: null,
  };
  const valid = (because: string[]) => keepPlan.input.check({ plan: "plan:demo", as: {
    state: "working", agent: { id: agent, model: null, session: null }, steps: [{ ...step, because }],
    session: "here", until: "later", on: null, chosen: [], asked: [], question: null,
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

async function open() {
  const of = contract({ id: "tool", name: { zh: "工具", en: "Tools" }, collections: [approvals], operations: { createApproval, deleteApproval } });
  const part: Module = { of, load: async () => ({ default: implement(of, () => ({ operations: approvalOperations })) }) };
  const world = new World(31), device = new Device(world, [part]), orbit = await device.open();
  const alter = (rule: ApprovalRule) => world.finish(orbit.me.call(createApproval, { agent, rule }, { press: orbit.press() }));
  await world.finish(orbit.part("tool").start());
  orbit.me.live(approvals, {}, () => {});
  await world.run();
  return { world, device, orbit, alter, reasonsFor, rows: () => [...orbit.me.all(approvals)] };
}

test("a personal exception is immediate, per agent and revocable; neither an agent nor config can create or remove it", { tags: ["tool.without-asking"] }, async () => {
  const { world, orbit, alter, reasonsFor, rows } = await open();
  const run = orbit.as({ person: orbit.me.by.person, agent: { id: agent } }, "tool");
  const rule = { kind: "ask", operation } as const;
  const why = (id = agent) => reasonsFor(orbit.me, { agent: id, operation }, []);
  assert.deepEqual(why(), []);
  await assert.rejects(world.finish(run.call(createApproval, { agent, rule }, { press: orbit.press() })), { code: "person-only" });
  await assert.rejects(world.finish(orbit.me.call(updateSettings, { for: "device", set: { "tool.approvals": true } }, { press: orbit.press() })));
  assert.deepEqual(rows(), []);
  await alter(rule);
  await alter(rule);
  assert.equal(rows().length, 1);
  assert.deepEqual([why(), why("other")], [["kind"], []]);
  const [entry] = rows(), input = { approval: entry!.approval }, expect = entry!.$.revision;
  await assert.rejects(world.finish(run.call(deleteApproval, input, { expect, press: orbit.press() })), { code: "person-only" });
  assert.deepEqual(why(), ["kind"]);
  await world.finish(orbit.me.call(deleteApproval, input, { expect, press: orbit.press() }));
  assert.deepEqual(why(), []);
});

test("a remembered yes applies only at its place or conversation; unconditional protections and a link still ask", { tags: ["tool.without-asking", "agent.approval"] }, async () => {
  const { orbit, alter, reasonsFor } = await open();
  const same = { agent, operation, place: "project:a", conversation: "chat:one" };
  await alter({ kind: "rights", operation, place: same.place });
  await alter({ kind: "private", conversation: same.conversation });
  assert.deepEqual(reasonsFor(orbit.me, same, ["private", "rights", "limits"]), ["limits"]);
  assert.deepEqual(reasonsFor(orbit.me, { ...same, place: "project:b", conversation: "chat:two" }, ["private", "rights"]), ["private", "rights"]);
  assert.deepEqual(reasonsFor(orbit.me, { ...same, operation: "task.put" }, ["rights"]), ["rights"]);
  assert.deepEqual(reasonsFor(orbit.me, { ...same, origin: "link" }, []), ["link"]);
  const must = ["kind", "leaves", "deletes", "irreversible", "file", "here"] as const;
  assert.deepEqual(reasonsFor(orbit.me, same, must), must);
  await assert.rejects(alter({ kind: "private", conversation: " " }), { code: "invalid" });
  await assert.rejects(alter({ kind: "limits", place: "", operation }), { code: "invalid" });
});
