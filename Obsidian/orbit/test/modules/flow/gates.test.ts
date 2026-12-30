import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { flowActions, flowBindings, flowExceptions, flowNotices, flowRules, flowTemplates, gateStateOf, matchSeats, evaluateGate, approveStep, bindTemplate, grantException, saveTemplate, setRule, templateKeyOf, type FlowStep, type GateFacts } from "../../../src/contracts/flow.ts";
import { archiveProject, createProject, projects, type ProjectKey } from "../../../src/contracts/project.ts";
import { createTask, finishTask, tasks, type TaskKey } from "../../../src/contracts/task.ts";
import { switchModule } from "../../../src/kernel/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { World } from "../../kit/world/world.ts";
import { open, type Here } from "../project/fixture.ts";

const step = (id: string, over: Partial<FlowStep> = {}): FlowStep => ({ id, name: id[0]!.toUpperCase() + id.slice(1), by: "approval", approvers: ["ada", "bob", "cy"], need: 1, separation: false, humanOnly: false, ...over });
const template = (stages: readonly (readonly FlowStep[])[], over: { readonly emergency?: string | null } = {}) => ({
  template: "t", version: 1, guards: ["task-done"] as const, stages: stages as unknown as GateFacts["template"]["stages"], emergency: over.emergency ?? null,
});
const facts = (over: Partial<GateFacts>): GateFacts => ({
  kind: "task-done", project: "project:p", now: Date.UTC(2026, 11, 30), doers: [], template: template([["s1"].map(id => step(id))]), actions: [], exceptions: [], ...over,
});
const approve = (stepId: string, person: string, round = 1) => ({ action: `a:${stepId}:${person}:${round}`, project: "project:p", step: stepId, kind: "approve" as const, person, round, at: "2026-12-30T00:00:00.000Z", note: null });
const sendBack = (stepId: string, person: string, round = 1) => ({ ...approve(stepId, person, round), kind: "send-back" as const, action: `s:${stepId}:${person}:${round}` });

describe("the pure gate evaluation", () => {
  test("serial steps wait for the earlier step, parallel steps stand side by side", { tags: ["flow.gate", "flow.template"] }, () => {
    const serial = evaluateGate(facts({ template: template([[step("s1")], [step("s2")]]), actions: [approve("s1", "ada")] }));
    assert.equal(serial.status, "blocked");
    assert.deepEqual(serial.missing.map(one => one.id), ["s2"]);
    assert.match(serial.sentence.en, /S2/);
    const parallel = evaluateGate(facts({ template: template([[step("s1"), step("s2")]]), actions: [approve("s1", "ada")] }));
    assert.equal(parallel.status, "blocked");
    assert.deepEqual(parallel.missing.map(one => one.id), ["s2"]);
    const both = evaluateGate(facts({ template: template([[step("s1"), step("s2")]]), actions: [approve("s1", "ada"), approve("s2", "bob")] }));
    assert.equal(both.status, "satisfied");
  });

  test("k of n approvals is matched by seats, and whoever did it cannot approve a separated step", { tags: ["flow.gate"] }, () => {
    const k = evaluateGate(facts({ template: template([[step("s1", { need: 2 })]]), actions: [approve("s1", "ada")] }));
    assert.equal(k.status, "blocked");
    assert.equal(k.stages[0]![0]!.have, 1);
    const full = evaluateGate(facts({ template: template([[step("s1", { need: 2 })]]), actions: [approve("s1", "ada"), approve("s1", "bob")] }));
    assert.equal(full.status, "satisfied");
    const doers = evaluateGate(facts({ template: template([[step("s1", { need: 2, separation: true })]]), doers: ["ada"], actions: [approve("s1", "ada"), approve("s1", "bob")] }));
    assert.equal(doers.status, "blocked");
    assert.equal(doers.stages[0]![0]!.eligible.includes("ada"), false);
    assert.match(doers.sentence.en, /cy can approve/);
    const refused = matchSeats([{ id: "s1", count: 2, qualified: ["bob", "cy"] }], ["ada", "bob", "cy"]);
    assert.deepEqual([refused.filled, refused.complete], [2, true]);
  });

  test("a send-back starts a new round, so earlier approvals no longer count", { tags: ["flow.gate"] }, () => {
    const earlier = [approve("s1", "ada"), approve("s1", "bob", 1)];
    assert.equal(evaluateGate(facts({ actions: earlier })).status, "satisfied");
    const back = evaluateGate(facts({ actions: [...earlier, sendBack("s1", "ada", 1)] }));
    assert.equal(back.status, "blocked");
    assert.equal(back.stages[0]![0]!.round, 2);
    assert.equal(back.stages[0]![0]!.have, 0);
    assert.match(back.sentence.en, /sent back/);
    const again = evaluateGate(facts({ actions: [...earlier, sendBack("s1", "ada", 1), approve("s1", "ada", 2), approve("s1", "bob", 2)] }));
    assert.equal(again.status, "satisfied");
  });

  test("an expired exception stops waiving, an active one waives, and an open conflict forbids waiving", { tags: ["flow.exception", "flow.gate"] }, () => {
    const expired = { exception: "flow-exception:x", project: "project:p", kind: "task-done" as const, reason: "emergency", expiresAt: "2026-12-29T00:00:00.000Z", grantedBy: "ada", step: null, followUp: "task:f" };
    const state = evaluateGate(facts({ template: template([[step("s1")]], { emergency: "ada" }), exceptions: [expired] }));
    assert.equal(state.status, "blocked");
    assert.equal(state.expired, true);
    assert.match(state.sentence.en, /exception expired/);
    const active = evaluateGate(facts({ now: Date.UTC(2026, 11, 30), template: template([[step("s1")]], { emergency: "ada" }), exceptions: [{ ...expired, expiresAt: "2026-12-31T00:00:00.000Z" }] }));
    assert.equal(active.status, "waived");
    assert.equal(active.waived?.followUp, "task:f");
    const conflicted = evaluateGate(facts({ template: template([[step("s1")]], { emergency: "ada" }), exceptions: [{ ...expired, expiresAt: "2026-12-31T00:00:00.000Z" }], conflicts: ["decision:one"] }));
    assert.equal(conflicted.status, "blocked");
    assert.match(conflicted.sentence.en, /conflict/);
  });
});

const finish = async (at: Here, key: TaskKey) => at.call(finishTask, { tasks: [key] }, { expect: at.me.get(tasks, key)!.$.revision });

async function bound() {
  const at = await open({ team: true, person: "ada" });
  at.orbit.setRole("maintainer");
  const { template: templateId } = (await at.call(saveTemplate, {
    template: "release", name: "Release gate", guards: ["task-done", "project-close"], stages: [[step("s1", { approvers: ["ada", "bob"], need: 1, separation: true })]], emergency: "bob",
  })).out;
  const project = (await at.call(createProject, { name: "Guide" })).out.project as ProjectKey;
  await at.call(bindTemplate, { project, template: templateId });
  return { at, project, templateId };
}

test("without a template finishing a task works as before", { tags: ["flow.gate"] }, async () => {
  const at = await open({ team: true, person: "ada" });
  at.orbit.setRole("maintainer");
  const project = (await at.call(createProject, { name: "Plain" })).out.project as ProjectKey;
  const task = await at.task("Plain work", { project });
  await finish(at, task);
  assert.equal(at.me.get(tasks, task)?.status, "done");
});

test("a bound project blocks task done and project close, the doer cannot approve, and an approval lets them through", { tags: ["flow.gate", "flow.template"] }, async () => {
  const { at, project } = await bound();
  const task = await at.task("Publish", { project, assignees: [{ to: "person", person: "ada" }] });
  await assert.rejects(finish(at, task), (error: any) => error.code === "state.precondition" && /blocks this/.test(error.says.en));
  await assert.rejects(at.call(archiveProject, { project }), { code: "state.precondition" });
  assert.equal(at.me.get(tasks, task)?.status, "todo");
  await assert.rejects(at.call(approveStep, { project, step: "s1" }), { code: "separation" });
  const bob = at.orbit.as({ person: "bob" }, "window");
  await at.world.finish(bob.call(approveStep, { project, step: "s1" }, { press: at.orbit.press() }));
  const state = gateStateOf(at.orbit.me, project, "task-done", at.world.now);
  assert.equal(state?.status, "satisfied");
  await finish(at, task);
  assert.equal(at.me.get(tasks, task)?.status, "done");
  await assert.rejects(at.world.finish(bob.call(approveStep, { project, step: "s1" }, { press: at.orbit.press() })), { code: "already-approved" });
  await at.call(archiveProject, { project });
  assert.equal(at.me.get(projects, project)?.archived, true);
});

test("switching the flow interface off hides it but does not open a team gate", { tags: ["flow.gate"] }, async () => {
  const { at, project } = await bound();
  at.orbit.setRole("maintainer");
  await at.call(switchModule, { module: "flow", on: false, for: "team" });
  await at.world.run();
  const task = await at.task("After off", { project });
  await assert.rejects(finish(at, task), { code: "state.precondition" });
  assert.equal(at.orbit.part("flow-gate").on, true);
});

test("an emergency exception needs its named member, a reason, a future expiry, makes a follow-up task and expires", { tags: ["flow.exception"] }, async () => {
  const { at, project } = await bound();
  const task = await at.task("Urgent", { project });
  const until = new Date(at.world.now + 3_600_000).toISOString();
  await assert.rejects(at.call(grantException, { project, kind: "task-done", reason: "", expiresAt: until }), { code: "not-emergency" });
  const bob = at.orbit.as({ person: "bob" }, "window");
  await assert.rejects(at.world.finish(bob.call(grantException, { project, kind: "task-done", reason: " ", expiresAt: until }, { press: at.orbit.press() })), { code: "no-reason" });
  await assert.rejects(at.world.finish(bob.call(grantException, { project, kind: "task-done", reason: "outage", expiresAt: new Date(at.world.now - 1000).toISOString() }, { press: at.orbit.press() })), { code: "past" });
  const agent = at.orbit.as({ person: "bob", agent: { id: "alphaino" } }, "agent");
  await assert.rejects(at.world.finish(agent.call(grantException, { project, kind: "task-done", reason: "outage", expiresAt: until }, { press: at.orbit.press() })), { code: "person-only" });
  const { exception, followUp } = (await at.world.finish(bob.call(grantException, { project, kind: "task-done", reason: "outage", expiresAt: until }, { press: at.orbit.press() }))).out;
  assert.ok(at.me.get(flowExceptions, exception as never));
  assert.equal(at.me.get(tasks, followUp as TaskKey)?.status, "todo");
  assert.equal(gateStateOf(at.orbit.me, project, "task-done", at.world.now)?.status, "waived");
  await finish(at, task);
  await at.world.run(at.world.now + 3_700_000);
  const later = await at.task("Expired", { project });
  await assert.rejects(finish(at, later), (error: any) => error.code === "state.precondition" && /exception expired/.test(error.says.en));
});

test("a template marked human-only cannot be waived, and agents cannot approve", { tags: ["flow.exception", "flow.gate"] }, async () => {
  const at = await open({ team: true, person: "ada" });
  at.orbit.setRole("maintainer");
  const { template } = (await at.call(saveTemplate, { template: "safe", name: "Rights", guards: ["task-done"], stages: [[step("s1", { approvers: ["ada", "bob"], need: 1, humanOnly: true })]], emergency: "bob" })).out;
  const project = (await at.call(createProject, { name: "Rights" })).out.project as ProjectKey;
  await at.call(bindTemplate, { project, template });
  const bob = at.orbit.as({ person: "bob" }, "window");
  await assert.rejects(at.world.finish(bob.call(grantException, { project, kind: "task-done", reason: "x", expiresAt: new Date(at.world.now + 1000).toISOString() }, { press: at.orbit.press() })), { code: "not-waivable" });
  const agent = at.orbit.as({ person: "bob", agent: { id: "alphaino" } }, "agent");
  await assert.rejects(at.world.finish(agent.call(approveStep, { project, step: "s1" }, { press: at.orbit.press() })), { code: "person-only" });
});

test("two offline devices record their approvals and converge on the same derived gate state", { tags: ["flow.gate"] }, async () => {
  const world = new World(9), hub = new Hub(world);
  const ada = await open({ team: true, world, person: "ada" }), bob = await open({ team: true, world, person: "bob" });
  for (const device of [ada, bob]) device.orbit.setRole("maintainer");
  const { template } = (await ada.call(saveTemplate, { template: "pair", name: "Pair", guards: ["task-done"], stages: [[step("s1", { approvers: ["ada", "bob"], need: 2, separation: false })]] })).out;
  const project = (await ada.call(createProject, { name: "Shared" })).out.project as ProjectKey;
  await ada.call(bindTemplate, { project, template });
  for (let turn = 0; turn < 2; turn++) for (const device of [ada, bob]) { await world.finish(hub.meet(device.device, "git")); await world.run(); }
  await ada.call(approveStep, { project, step: "s1" });
  await bob.call(approveStep, { project, step: "s1" });
  assert.equal(ada.me.get(flowBindings, project)?.version, 1);
  assert.equal(bob.me.get(flowBindings, project)?.version, 1);
  for (let turn = 0; turn < 2; turn++) for (const device of [ada, bob]) { await world.finish(hub.meet(device.device, "git")); await world.run(); }
  const left = gateStateOf(ada.orbit.me, project, "task-done", world.now), right = gateStateOf(bob.orbit.me, project, "task-done", world.now);
  assert.equal(left?.status, "satisfied");
  assert.deepEqual(right, left);
});

test("a rule fires once per event, a deadline only reminds, and a three-step chain switches the rule off with a notice", { tags: ["flow.rule"] }, async () => {
  const at = await open({ team: true, person: "ada" });
  at.orbit.setRole("maintainer");
  const project = (await at.call(createProject, { name: "Rules" })).out.project as ProjectKey;
  const bob = at.orbit.as({ person: "bob" }, "window");
  await assert.rejects(at.world.finish(bob.call(setRule, { project, when: "task-done", action: "post", title: "Done", words: "A task is done." }, { press: at.orbit.press() })), { code: "not-lead" });
  await at.call(setRule, { project, when: "task-done", action: "post", title: "Done", words: "A task is done." });
  await at.call(setRule, { project, when: "notice-posted", action: "post", title: "Echo", words: "Echo." });
  const task = await at.task("Fire", { project });
  await finish(at, task);
  await at.world.run(at.world.now + 5_000);
  const notices = [...at.me.all(flowNotices)];
  assert.equal(notices.filter(one => one.why === "post" && one.text.includes("A task is done.")).length, 1);
  const rules = [...at.me.all(flowRules)];
  const echo = rules.find(one => one.title === "Echo")!;
  assert.equal(echo.disabled?.why, "loop");
  assert.ok(notices.some(one => one.why === "loop" && one.rule === echo.rule));

  const gated = (await at.call(saveTemplate, { template: "deadline", name: "Deadline", guards: ["task-done"], stages: [[step("s1", { approvers: ["ada", "bob"], need: 1, separation: true })]] })).out;
  const old = (await at.call(createProject, { name: "Timed" })).out.project as ProjectKey;
  await at.call(bindTemplate, { project: old, template: gated.template });
  await at.call(setRule, { project: old, when: "task-done", action: "post", title: "Timed", words: "Check the gate.", deadline: new Date(at.world.now + 60_000).toISOString() });
  const actionsBefore = [...at.me.all(flowActions)].length, exceptionsBefore = [...at.me.all(flowExceptions)].length;
  await at.world.run(at.world.now + 120_000);
  assert.ok([...at.me.all(flowNotices)].some(one => one.why === "deadline" && one.text.includes("Check the gate.")));
  assert.equal([...at.me.all(flowActions)].length, actionsBefore);
  assert.equal([...at.me.all(flowExceptions)].length, exceptionsBefore);
  assert.equal(gateStateOf(at.orbit.me, old, "task-done", at.world.now)?.status, "blocked");
});

test("a template keeps its version for bound projects and updates only for new ones or on upgrade", { tags: ["flow.template", "flow.gate"] }, async () => {
  const at = await open({ team: true, person: "ada" });
  at.orbit.setRole("maintainer");
  const first = (await at.call(saveTemplate, { template: "v", name: "V1", guards: ["task-done"], stages: [[step("s1")]] })).out;
  const project = (await at.call(createProject, { name: "Old" })).out.project as ProjectKey;
  await at.call(bindTemplate, { project, template: "v" });
  const second = (await at.call(saveTemplate, { template: "v", name: "V2", guards: ["task-done"], stages: [[step("s1", { need: 2 })]] })).out;
  assert.equal(first.version, 1);
  assert.equal(second.version, 2);
  assert.equal(at.me.get(flowBindings, project)?.version, 1);
  const fresh = (await at.call(createProject, { name: "New" })).out.project as ProjectKey;
  await at.call(bindTemplate, { project: fresh, template: "v" });
  assert.equal(at.me.get(flowBindings, fresh)?.version, 2);
  await assert.rejects(at.call(bindTemplate, { project, template: "v" }), { code: "already-bound" });
  await at.call(bindTemplate, { project, template: "v", upgrade: true });
  assert.equal(at.me.get(flowBindings, project)?.version, 2);
  assert.ok(at.me.get(flowTemplates, templateKeyOf("v", 1) as never));
});
