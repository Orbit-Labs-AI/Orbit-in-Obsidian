import assert from "node:assert/strict";
import { describe, test, type TestContext } from "node:test";
import { openItem, type PartCode } from "../../../src/contracts/detail.ts";
import { createMember } from "../../../src/contracts/identity-team.ts";
import { domHost } from "../../ui/dom-host.ts";
import { flowActions, flowBindings, flowExceptions, flowNotices, flowRules, flowTemplates, gateStateOf, evaluateGate, approveStep, bindTemplate, disableRule, grantException, recordNotice, saveTemplate, sendBackStep, setRule, templateKeyOf, type FlowStep, type GateFacts } from "../../../src/contracts/flow.ts";
import { matchSeats } from "../../../src/contracts/review.ts";
import { archiveProject, connectProject, createProject, projects, setPeople, updateProject, type ProjectKey } from "../../../src/contracts/project.ts";
import { publishNote } from "../../../src/contracts/forge-publish.ts";
import type { FileKey } from "../../../src/contracts/document.ts";
import { createTask, finishTask, tasks, type TaskKey } from "../../../src/contracts/task.ts";
import { switchModule, type Draw, type Line, type Lines } from "../../../src/kernel/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { World } from "../../kit/world/world.ts";
import { open, says, type Here } from "../project/fixture.ts";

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

async function flowWindow(t: TestContext, at: Here, person = at.person) {
  const { orbit, world } = at, env = domHost(), document = env.win.document;
  const end = new AbortController(), stay = orbit.stay(orbit.as({ person }, "window"), end.signal);
  const el = document.createElement("div");
  document.body.append(el);
  const gives = (await world.finish(orbit.part("flow").start())).handlers.gives!;
  let lines: readonly Line[] = [];
  const stop = (gives["flow.page"] as Lines)(stay, next => { lines = next; });
  let screen: AbortController | undefined;
  t.after(() => { screen?.abort(); stop?.(); end.abort(); el.remove(); env.dispose(); });
  const settle = async () => {
    await world.run();
    env.flushFrames();
    await world.run();
    assert.deepEqual(env.errors.map(String), []);
  };
  const show = async (draw: Draw, input: unknown) => {
    screen?.abort();
    const current = screen = new AbortController();
    await draw({ el, input, signal: current.signal, host: env.host, title() {}, close: () => current.abort(), pressed: () => orbit.press() }, stay);
    await settle();
  };
  const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find(one => (one.querySelector(".orbit-button-words") ?? one).textContent?.trim() === text);
  const click = async (label: string) => {
    const found = button(label);
    assert.ok(found, `Missing ${label}: ${el.textContent?.slice(0, 450)}`);
    found.click();
    await settle();
  };
  await settle();
  return {
    el, click, settle, button,
    async launch(id: string) {
      const row = lines.find(one => one.id === id);
      const action = row?.kind === "row" && row.control && "act" in row.control ? row.control.act : row?.kind === "item" ? row.acts?.[0] : undefined;
      assert.ok(action && "opens" in action, `${id} needs a form beside the list`);
      await show(gives[action.opens.id] as Draw, action.input);
    },
    async project(key: ProjectKey) {
      const row = lines.find(one => one.id === key);
      const action = row?.kind === "item" && row.acts?.[0];
      assert.ok(action && "by" in action && action.by === openItem);
      assert.deepEqual(action.name, { zh: "项目批准", en: "Project approvals" });
      assert.deepEqual(action.input, { item: key, at: "flow.project" });
      const part = gives["flow.project"] as PartCode;
      assert.ok(part.draw);
      await show(part.draw, action.input);
    },
    async addGuard(label: string) {
      const input = [...el.querySelectorAll("label")].find(one => one.textContent?.trim() === label)?.querySelector("input");
      assert.ok(input && !input.checked);
      input.click();
      await settle();
    },
    async type(label: string, text: string) {
      const name = [...el.querySelectorAll("label")].find(one => one.textContent?.trim() === label);
      const input = document.getElementById(name?.htmlFor ?? "") as HTMLInputElement | null;
      assert.ok(input, `Missing field ${label}`);
      input.value = text;
      input.dispatchEvent(new env.win.Event("input", { bubbles: true }));
      await settle();
    },
  };
}

test("the template and project controls save stages, pin a version, upgrade explicitly and restart a returned step", { tags: ["flow.template", "flow.gate"] }, async t => {
  const at = await open();
  const project = (await at.call(createProject, { name: "Guide" })).out.project;
  const ui = await flowWindow(t, at);
  await ui.launch("flow.templates");
  assert.ok(ui.button("Add stage"), "the template must not be limited to one step");
  await ui.type("Template name", "Release");
  await ui.type("Step name", "Proof");
  await ui.click("Add stage");
  await ui.type("Step name", "Publish");
  await ui.click("Save template");
  const first = [...at.me.all(flowTemplates)][0]!;
  assert.deepEqual(first.stages.map(stage => stage.map(step => step.name)), [["Proof"], ["Publish"]]);
  await ui.project(project);
  await ui.click("Use template");
  assert.equal(at.me.get(flowBindings, project)?.version, 1);
  assert.match(says(await at.show(project), "flow.project") ?? "", /Release.*1/u);
  await ui.launch(first.template);
  await ui.click("Edit");
  await ui.type("Step name", "Check links");
  await ui.click("Save template");
  const second = at.me.get(flowTemplates, templateKeyOf(first.template, 2))!;
  assert.equal(second.stages[0]![0]!.id, first.stages[0]![0]!.id);
  assert.notEqual(second.stages[1]![0]!.id, first.stages[1]![0]!.id);
  assert.equal(at.me.get(flowBindings, project)?.version, 1);
  await ui.project(project);
  await ui.click("Send back");
  assert.equal([...at.me.all(flowActions)][0]?.kind, "send-back");
  await ui.click("Approve");
  assert.equal([...at.me.all(flowActions)].find(action => action.kind === "approve")?.round, 2);
  await ui.click("Approve");
  assert.equal(gateStateOf(at.me, project, "task-done", at.world.now)?.status, "satisfied");
  await ui.click("Upgrade to version 2");
  assert.equal(at.me.get(flowBindings, project)?.version, 2);
  assert.equal(gateStateOf(at.me, project, "task-done", at.world.now)?.status, "blocked");
});

test("a maintainer can add a parallel step with another approver", { tags: ["flow.template"] }, async t => {
  const { at, templateId } = await bound();
  const [cy] = (await at.call(createMember, { members: [{ name: "Cy", username: "cy" }] })).out.added;
  const ui = await flowWindow(t, at);
  await ui.launch(templateId);
  await ui.click("Add parallel step");
  await ui.type("Step name", "Check links");
  ui.el.querySelector<HTMLButtonElement>(".orbit-picker-add")!.click();
  await ui.settle();
  const option = ui.el.ownerDocument.querySelector<HTMLElement>(`[role="option"][data-opt="${cy}"]`);
  assert.ok(option);
  option.click();
  await ui.settle();
  await ui.click("Save template");
  const second = at.me.get(flowTemplates, templateKeyOf(templateId, 2))!;
  assert.deepEqual(second.stages.map(stage => stage.length), [2]);
  assert.deepEqual(second.stages[0]![1]!.approvers, [cy]);
});

test("only the eligible reviewer sees the step actions and can grant a reasoned exception until its chosen date", { tags: ["flow.exception", "flow.gate"] }, async t => {
  const { at, project } = await bound();
  const ada = await flowWindow(t, at);
  await ada.project(project);
  assert.ok(!ada.button("Approve") && !ada.button("Send back") && !ada.button("Emergency exception"));
  const bob = await flowWindow(t, at, "bob");
  await bob.project(project);
  assert.ok(bob.button("Approve") && bob.button("Send back"));
  await bob.click("Emergency exception");
  await bob.click("Grant exception");
  assert.equal([...at.me.all(flowExceptions)].length, 0);
  await bob.type("Reason", "Restore service");
  await bob.click("Choose a date");
  await bob.click("Tomorrow");
  if (bob.button("Apply")) await bob.click("Apply");
  await bob.click("Grant exception");
  const exception = [...at.me.all(flowExceptions)][0]!;
  assert.equal(exception.reason, "Restore service");
  assert.ok(at.me.get(tasks, exception.followUp));
  assert.equal(gateStateOf(at.me, project, "task-done", at.world.now)?.status, "waived");
  await at.world.run(Date.parse(exception.expiresAt));
  assert.equal(gateStateOf(at.me, project, "task-done", at.world.now)?.status, "blocked");
});

test("a lead creates a project message rule beside the list and a single event posts exactly one message", { tags: ["flow.rule"] }, async t => {
  const at = await open({ team: true });
  const project = (await at.call(createProject, { name: "Guide" })).out.project;
  const ui = await flowWindow(t, at);
  await ui.launch("flow.rules");
  await ui.type("Message title", "New task");
  await ui.type("Message", "Check the draft.");
  await ui.click("Create rule");
  const rule = [...at.me.all(flowRules)][0]!;
  assert.equal(rule.project, project);
  assert.equal(rule.when, "task-created");
  await at.task("Write", { project });
  await at.world.run();
  assert.deepEqual([...at.me.all(flowNotices)].map(one => [one.rule, one.text]), [[rule.rule, "New task: Check the draft."]]);
});

test("a new publishing decision does not inherit a human approval for checking page numbers", { tags: ["flow.gate", "flow.template"] }, async t => {
  const at = await open();
  const project = (await at.call(createProject, { name: "Handbook" })).out.project;
  const { template } = (await at.call(saveTemplate, {
    name: "Proof", guards: ["task-done"], stages: [[step("proof", { name: "Check page numbers", approvers: [at.person], humanOnly: true })]],
  })).out;
  const ui = await flowWindow(t, at);
  await ui.project(project);
  await ui.click("Use template");
  await ui.click("Send back");
  await ui.click("Approve");
  assert.equal(gateStateOf(at.me, project, "task-done", at.world.now)?.status, "satisfied");
  await ui.launch(template);
  await ui.type("Step name", "Authorize publication");
  await ui.addGuard("Note publish");
  await ui.click("Save template");
  assert.equal(gateStateOf(at.me, project, "note-publish", at.world.now), null);
  await ui.project(project);
  await ui.click("Upgrade to version 2");
  const gate = gateStateOf(at.me, project, "note-publish", at.world.now);
  assert.equal(gate?.stages[0]?.[0]?.name, "Authorize publication");
  assert.equal(gate?.status, "blocked");
});

test("adding a guarded action alone requires a fresh approval after upgrade", { tags: ["flow.gate", "flow.template"] }, async t => {
  const at = await open();
  const project = (await at.call(createProject, { name: "Handbook" })).out.project;
  const { template } = (await at.call(saveTemplate, {
    name: "Proof", guards: ["task-done"], stages: [[step("proof", { approvers: [at.person] })]],
  })).out;
  await at.call(bindTemplate, { project, template });
  await at.call(approveStep, { project, step: "proof" });
  const ui = await flowWindow(t, at);
  await ui.launch(template);
  await ui.addGuard("Note publish");
  await ui.click("Save template");
  await ui.project(project);
  await ui.click("Upgrade to version 2");
  assert.equal(gateStateOf(at.me, project, "note-publish", at.world.now)?.status, "blocked");
});

test("an upgrade cannot redirect a pending task exception to closing the project", { tags: ["flow.exception"] }, async t => {
  const { at, project, templateId } = await bound();
  const bob = await flowWindow(t, at, "bob");
  await bob.project(project);
  await bob.click("Emergency exception");
  await bob.type("Reason", "Finish one urgent task");
  await bob.click("Cancel");
  assert.equal([...at.me.all(flowExceptions)].length, 0);
  await bob.click("Emergency exception");
  assert.match(bob.el.textContent ?? "", /Task done/u);
  await bob.type("Reason", "Finish one urgent task");
  await bob.click("Choose a date");
  await bob.click("Tomorrow");
  if (bob.button("Apply")) await bob.click("Apply");
  await at.call(saveTemplate, {
    template: templateId, name: "Close only", guards: ["project-close"], stages: [[step("close")]], emergency: "bob",
  });
  await at.call(bindTemplate, { project, template: templateId, upgrade: true });
  await bob.settle();
  await bob.click("Grant exception");
  assert.deepEqual([...at.me.all(flowExceptions)].map(one => one.kind), []);
  assert.equal([...at.me.all(tasks)].length, 0);
  bob.el.querySelector<HTMLElement>('[role="combobox"]')!.click();
  await bob.settle();
  const close = bob.el.ownerDocument.querySelector<HTMLElement>('[role="option"][data-opt="project-close"]');
  assert.ok(close);
  close.click();
  await bob.settle();
  await bob.type("Reason", "Close after final handoff");
  await bob.click("Grant exception");
  assert.deepEqual([...at.me.all(flowExceptions)].map(one => one.kind), ["project-close"]);
});

test("a stale template editor cannot silently replace a newer mandatory approval", { tags: ["flow.template"] }, async t => {
  const { at, templateId } = await bound();
  const ui = await flowWindow(t, at);
  await ui.launch(templateId);
  await ui.type("Template name", "Updated release title");
  await at.call(saveTemplate, {
    template: templateId, name: "Release gate", guards: ["task-done"], stages: [[step("sign", { name: "Sign off", humanOnly: true })]],
  });
  await ui.settle();
  await ui.click("Save template");
  const latest = [...at.me.all(flowTemplates)].toSorted((a, b) => b.version - a.version)[0]!;
  assert.deepEqual(latest.stages.flat().map(one => one.name), ["Sign off"]);
  assert.match(ui.el.textContent ?? "", /template changed/i);
  assert.ok([...ui.el.querySelectorAll("input")].some(input => input.value === "Updated release title"));
});

test("a person alone cannot save a stage requiring two distinct people", { tags: ["flow.template"] }, async t => {
  const at = await open();
  const ui = await flowWindow(t, at);
  await ui.launch("flow.templates");
  await ui.type("Template name", "Solo release");
  await ui.type("Step name", "Proof");
  if (ui.button("Add parallel step")) {
    await ui.click("Add parallel step");
    await ui.type("Step name", "Publish");
    await ui.click("Save template");
  }
  assert.equal([...at.me.all(flowTemplates)].some(one => one.stages.some(stage => stage.length > 1)), false);
});

test("a rule requires a live project selection and ignores other projects and unassigned tasks", { tags: ["flow.rule"] }, async t => {
  const at = await open({ team: true });
  const make = async (name: string) => (await at.call(createProject, { name })).out.project;
  const old = await make("Archived"), first = await make("Alpha"), target = await make("Beta");
  const ui = await flowWindow(t, at);
  await ui.launch("flow.rules");
  await ui.type("Message title", "Beta only");
  await ui.type("Message", "Check the task.");
  const pick = async (key: ProjectKey) => {
    ui.el.querySelector<HTMLElement>('[role="combobox"]')!.click();
    await ui.settle();
    const option = ui.el.ownerDocument.querySelector<HTMLElement>(`[role="option"][data-opt="${key}"]`);
    assert.ok(option);
    option.click();
    await ui.settle();
  };
  await ui.click("Create rule");
  assert.equal([...at.me.all(flowRules)].length, 0);
  await pick(old);
  await at.call(archiveProject, { project: old });
  await ui.settle();
  await ui.click("Create rule");
  assert.equal([...at.me.all(flowRules)].length, 0);
  await pick(target);
  await ui.click("Create rule");
  assert.deepEqual([...at.me.all(flowRules)].map(one => one.project), [target]);
  await at.task("No project");
  await at.task("Other project", { project: first });
  await at.task("Matching task", { project: target });
  await at.world.run();
  assert.deepEqual([...at.me.all(flowNotices)].map(one => [one.project, one.text]), [[target, "Beta only: Check the task."]]);
});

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

test("switching the flow interface off hides it but does not open a team gate", { tags: ["flow.gate", "flow-gate.enforce"] }, async () => {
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

test("a rule fires once per event, a deadline only reminds, and a three-step chain switches the rule off with a message", { tags: ["flow.rule"] }, async () => {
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

test("parallel seats are matched across the whole stage so one person cannot fill two seats alone", { tags: ["flow.gate"] }, () => {
  const stage = [
    step("s1", { approvers: ["alpha", "bob"], need: 1 }),
    step("s2", { approvers: ["alpha", "cy"], need: 1 }),
  ];
  const onlyAlpha = evaluateGate(facts({ template: template([stage]), actions: [approve("s1", "alpha"), approve("s2", "alpha")] }));
  assert.equal(onlyAlpha.status, "blocked");
  assert.equal(onlyAlpha.stages[0]!.filter(one => one.satisfied).length, 1);
  const matched = evaluateGate(facts({ template: template([stage]), actions: [approve("s1", "alpha"), approve("s2", "alpha"), approve("s1", "bob")] }));
  assert.equal(matched.status, "satisfied");
});

test("a send-back in stage 0 starts a new round in stage 0 and in every later stage", { tags: ["flow.gate"] }, () => {
  const stages = template([[step("s1")], [step("s2")]]);
  const base = [approve("s1", "ada"), approve("s2", "bob")];
  const sent = evaluateGate(facts({ template: stages, actions: [...base, sendBack("s1", "ada", 1)] }));
  assert.equal(sent.stages[0]![0]!.round, 2);
  assert.equal(sent.stages[1]![0]!.round, 2);
  assert.equal(sent.stages[1]![0]!.satisfied, false);
  const firstAgain = evaluateGate(facts({ template: stages, actions: [...base, sendBack("s1", "ada", 1), approve("s1", "ada", 2)] }));
  assert.equal(firstAgain.status, "blocked");
  assert.deepEqual(firstAgain.missing.map(one => one.id), ["s2"]);
  const bothAgain = evaluateGate(facts({ template: stages, actions: [...base, sendBack("s1", "ada", 1), approve("s1", "ada", 2), approve("s2", "bob", 2)] }));
  assert.equal(bothAgain.status, "satisfied");
  const twice = evaluateGate(facts({ template: stages, actions: [...base, sendBack("s1", "ada", 1), approve("s1", "ada", 2), sendBack("s1", "bob", 2)] }));
  assert.equal(twice.stages[1]![0]!.round, 3);
});

test("human-only and non-approval steps are never waived by an active exception", { tags: ["flow.exception", "flow.gate"] }, () => {
  const activeException = { exception: "flow-exception:live", project: "project:p", kind: "task-done" as const, reason: "urgent", expiresAt: "2026-12-31T00:00:00.000Z", grantedBy: "ada", step: null, followUp: "task:follow" };
  const human = evaluateGate(facts({ template: template([[step("s1", { humanOnly: true })]], { emergency: "ada" }), exceptions: [activeException] }));
  assert.equal(human.status, "blocked");
  assert.equal(human.waived, null);
  const reviewStep = evaluateGate(facts({ template: template([[step("s1", { by: "review" })]], { emergency: "ada" }), exceptions: [activeException] }));
  assert.equal(reviewStep.status, "blocked");
});

test("upgrading a bound project to a human-only template invalidates its earlier exception", { tags: ["flow.exception", "flow.gate"] }, async () => {
  const at = await open({ team: true, person: "ada" });
  at.orbit.setRole("maintainer");
  const first = (await at.call(saveTemplate, {
    template: "upgrade-safe", name: "Safe v1", guards: ["task-done"], emergency: "bob",
    stages: [[step("s1", { approvers: ["ada", "bob"], need: 1, separation: false })]],
  })).out;
  const project = (await at.call(createProject, { name: "Upgraded" })).out.project as ProjectKey;
  await at.call(bindTemplate, { project, template: first.template });
  const task = await at.task("Guarded after upgrade", { project });
  const bob = at.orbit.as({ person: "bob" }, "window");
  await at.world.finish(bob.call(grantException, { project, kind: "task-done", reason: "outage", expiresAt: new Date(at.world.now + 3_600_000).toISOString() }, { press: at.orbit.press() }));
  assert.equal(gateStateOf(at.orbit.me, project, "task-done", at.world.now)?.status, "waived");
  const second = (await at.call(saveTemplate, {
    template: "upgrade-safe", name: "Safe v2", guards: ["task-done"], emergency: "bob",
    stages: [[step("s1", { approvers: ["ada", "bob"], need: 1, separation: false, humanOnly: true })]],
  })).out;
  assert.equal(second.version, 2);
  await at.call(bindTemplate, { project, template: first.template, version: second.version, upgrade: true });
  assert.equal(gateStateOf(at.orbit.me, project, "task-done", at.world.now)?.status, "blocked");
  await assert.rejects(finish(at, task), { code: "state.precondition" });
});

test("an open conflict on the project or a file-linked project decision forbids waiving the gate", { tags: ["flow.exception", "flow.gate"] }, async () => {
  const at = await open({ team: true, person: "ada" });
  at.orbit.setRole("maintainer");
  await at.call(saveTemplate, {
    template: "conflict-gate", name: "Conflict gate", guards: ["task-done"], emergency: "bob",
    stages: [[step("s1", { approvers: ["ada", "bob"], need: 1, separation: false })]],
  });
  const project = (await at.call(createProject, { name: "Clashing" })).out.project as ProjectKey;
  await at.call(bindTemplate, { project, template: "conflict-gate" });
  const fileD = "file:linked-spec" as FileKey;
  const projectD = (await at.call(createProject, { name: "File decision conflict" })).out.project as ProjectKey;
  await at.call(updateProject, { project: projectD, set: { files: { add: [fileD] } } });
  await at.call(bindTemplate, { project: projectD, template: "conflict-gate" });
  const { createDecision, decisions } = await import("../../../src/contracts/decision.ts");
  const decision = (await at.call(createDecision, { question: "Which file version?", related: [fileD] })).out.decisions[0]!;
  await at.world.run();

  const until = new Date(at.world.now + 3_600_000).toISOString();
  const bobSpeaker = at.orbit.as({ person: "bob" }, "window");
  const bobGrant = (target: ProjectKey) => at.world.finish(bobSpeaker.call(grantException, { project: target, kind: "task-done", reason: "outage", expiresAt: until }, { press: at.orbit.press() }));

  for (const name of ["Ada name", "Other name"]) {
    await at.world.finish(at.orbit.store.commit({ by: { person: "ada" }, via: "window", op: "project.update", do: [{ in: projects.id, id: project, seen: [], set: { name } }] }));
  }
  assert.ok(at.me.get(projects, project)!.$.open.length > 0);
  await assert.rejects(bobGrant(project), { code: "conflict" });
  assert.equal(gateStateOf(at.orbit.me, project, "task-done", at.world.now)?.status, "blocked");

  for (const question of ["Ada question", "Other question"]) {
    await at.world.finish(at.orbit.store.commit({ by: { person: "ada" }, via: "window", op: "decision.update", do: [{ in: decisions.id, id: decision, seen: [], set: { question } }] }));
  }
  assert.ok(at.me.get(decisions, decision)!.$.open.length > 0);
  await assert.rejects(bobGrant(projectD), { code: "conflict" });
  assert.ok(gateStateOf(at.orbit.me, projectD, "task-done", at.world.now)?.conflicts.includes(decision));
});

test("creating a done subtask under a gated project is refused and needs gate approval", { tags: ["flow.gate", "flow.template"] }, async () => {
  const { at, project } = await bound();
  const parent = await at.task("Parent work", { project });
  await assert.rejects(at.call(createTask, { title: "Done child", parent, status: "done" }), { code: "state.precondition" });
  await assert.rejects(at.call(createTask, { title: "Direct done", project, status: "done" }), { code: "state.precondition" });
  assert.equal([...at.me.all(tasks)].some(task => task.title === "Done child"), false);
  const bob = at.orbit.as({ person: "bob" }, "window");
  await at.world.finish(bob.call(approveStep, { project, step: "s1" }, { press: at.orbit.press() }));
  const child = (await at.call(createTask, { title: "Done child after", parent, status: "done" })).out.tasks[0]!;
  assert.equal(at.me.get(tasks, child)?.status, "done");
});

test("forge.publish-note gate resolves folders, file memberships, sole repository and root folder", { tags: ["flow.gate", "flow.template"] }, async () => {
  const at = await open({ team: true, person: "ada", notes: { "Docs/": 1, "Docs/guide.md": 1 } });
  at.orbit.setRole("maintainer");
  await at.call(saveTemplate, {
    template: "pub-gate", name: "Publish gate", guards: ["note-publish"],
    stages: [[step("pub-step", { approvers: ["ada", "bob"], need: 1, separation: false })]],
  });
  const p1 = (await at.call(createProject, { name: "Foldered" })).out.project as ProjectKey;
  await at.call(connectProject, { project: p1, folders: { add: ["Docs"] } });
  const specFile = "file:spec-outside" as FileKey;
  await at.call(updateProject, { project: p1, set: { files: { add: [specFile] } } });
  await at.call(bindTemplate, { project: p1, template: "pub-gate" });
  const guard = at.orbit.part("flow-gate").living!.guard!;
  const mayPublish = async (path: string, file = "file:unlisted") =>
    guard.may({ operation: publishNote, by: at.orbit.me.by, via: "window", input: { path, file } });
  assert.equal((await mayPublish("Unrelated/notes.md")).yes, true);
  for (const [path, file] of [["docs/guide.md", "file:guide"], ["/Docs/guide.md", "file:guide2"], ["Outside/spec.md", specFile]] as const) {
    const answer = await mayPublish(path, file);
    assert.equal(answer.yes, false, path);
    assert.equal(answer.yes === false ? answer.code : "", "state.precondition", path);
  }

  const pRepo = (await at.call(createProject, { name: "Repo only" })).out.project as ProjectKey;
  await at.call(updateProject, { project: pRepo, set: { repositories: { add: ["acme/docs"] } } });
  await at.call(bindTemplate, { project: pRepo, template: "pub-gate" });
  const soleRepo = await mayPublish("NoFolder/elsewhere.md", "file:elsewhere");
  assert.equal(soleRepo.yes, false);
  assert.equal(soleRepo.yes === false ? soleRepo.code : "", "state.precondition");

  await at.world.finish(at.orbit.as({ person: "bob" }, "window").call(approveStep, { project: pRepo, step: "pub-step" }, { press: at.orbit.press() }));
  assert.equal((await mayPublish("NoFolder/elsewhere.md", "file:elsewhere")).yes, true);

  const solo = await open({ team: false, person: "ada" });
  await solo.call(saveTemplate, {
    template: "root-pub", name: "Root publish", guards: ["note-publish"],
    stages: [[step("root-step", { approvers: ["ada"], need: 1, separation: false })]],
  });
  const rootProject = (await solo.call(createProject, { name: "Whole vault" })).out.project as ProjectKey;
  await solo.call(connectProject, { project: rootProject, folders: { add: [""] } });
  await solo.call(bindTemplate, { project: rootProject, template: "root-pub" });
  const rootGuard = solo.orbit.part("flow-gate").living!.guard!;
  const rootAnswer = await rootGuard.may({ operation: publishNote, by: solo.orbit.me.by, via: "window", input: { path: "Anywhere/note.md", file: "file:root-note" } });
  assert.equal(rootAnswer.yes, false);
  assert.equal(rootAnswer.yes === false ? rootAnswer.code : "", "state.precondition");
});

test("send-back on an unopened stage refuses cleanly, cascading resets later stages, and every guard supplies doers", { tags: ["flow.gate", "flow.template"] }, async () => {
  const at = await open({ team: true, person: "ada" });
  at.orbit.setRole("maintainer");
  const { template } = (await at.call(saveTemplate, {
    template: "cascade", name: "Cascade", guards: ["note-publish", "task-done"],
    stages: [
      [step("s1", { approvers: ["ada", "bob", "cy"], need: 1, separation: true })],
      [step("s2", { approvers: ["ada", "bob"], need: 1, separation: false })],
    ],
  })).out;
  const project = (await at.call(createProject, { name: "Cascade project" })).out.project as ProjectKey;
  await at.call(bindTemplate, { project, template });
  await at.task("Work done by cy", { project, assignees: [{ to: "person", person: "cy" }] });
  const bob = at.orbit.as({ person: "bob" }, "window"), cy = at.orbit.as({ person: "cy" }, "window");
  const bobDo = (op: typeof sendBackStep | typeof approveStep, stepId: string) =>
    at.world.finish(bob.call(op, { project, step: stepId }, { press: at.orbit.press() }));
  const cyDo = (op: typeof sendBackStep | typeof approveStep, stepId: string) =>
    at.world.finish(cy.call(op, { project, step: stepId }, { press: at.orbit.press() }));
  const adaDo = (op: typeof sendBackStep | typeof approveStep, stepId: string) =>
    at.world.finish(at.orbit.me.call(op, { project, step: stepId }, { press: at.orbit.press() }));
  const problemsBefore = at.orbit.problems.length;

  await assert.rejects(bobDo(sendBackStep, "s2"), { code: "not-open" });
  assert.equal(at.orbit.problems.length, problemsBefore);
  await assert.rejects(cyDo(approveStep, "s1"), { code: "separation" });
  await assert.rejects(cyDo(sendBackStep, "s1"), { code: "separation" });

  await bobDo(approveStep, "s1");
  await adaDo(approveStep, "s2");
  assert.equal(gateStateOf(at.orbit.me, project, "task-done", at.world.now)?.status, "satisfied");

  await bobDo(sendBackStep, "s1");
  const afterBack = gateStateOf(at.orbit.me, project, "task-done", at.world.now)!;
  assert.equal(afterBack.stages[1]![0]!.satisfied, false);
  await bobDo(approveStep, "s1");
  assert.equal(gateStateOf(at.orbit.me, project, "task-done", at.world.now)?.status, "blocked");
  await adaDo(approveStep, "s2");
  assert.equal(gateStateOf(at.orbit.me, project, "task-done", at.world.now)?.status, "satisfied");
});

test("agents and non-leads cannot disable rules or forge rule messages, and record rules guard all six flow collections", { tags: ["flow.rule", "flow.gate"] }, async () => {
  const at = await open({ team: true, person: "ada" });
  at.orbit.setRole("maintainer");
  const project = (await at.call(createProject, { name: "Rule rights" })).out.project as ProjectKey;
  const rule = (await at.call(setRule, { project, when: "task-created", action: "post", title: "TeamRule", words: "Team rule notice" })).out.rule;
  const atTime = new Date(at.world.now).toISOString();
  const agent = at.orbit.as({ person: "charlie", agent: { id: "alphaino" } }, "agent"), charlie = at.orbit.as({ person: "charlie" }, "window");

  await assert.rejects(at.world.finish(agent.call(disableRule, { rule, why: "loop", at: atTime })), { code: "not-trusted" });
  await assert.rejects(at.world.finish(charlie.call(disableRule, { rule, why: "loop", at: atTime }, { press: at.orbit.press() })), { code: "not-trusted" });
  assert.ok(!at.me.get(flowRules, rule)?.disabled);

  for (const caller of [agent, charlie]) {
    const notice = "flow-notice:forged-" + caller.via as never;
    await assert.rejects(at.world.finish(caller.call(recordNotice, { notice, rule, project, why: "post", at: atTime, text: "Forged notice" }, caller.via === "window" ? { press: at.orbit.press() } : {})), { code: "not-trusted" });
  }
  assert.equal([...at.me.all(flowNotices)].length, 0);

  const accessGuard = at.orbit.part("access").living!.guard!;
  const cases = [
    { of: flowTemplates, op: saveTemplate, id: "flow-template:rogue", set: { template: "rogue", version: 1, name: "Rogue", guards: ["task-done"], stages: [[step("x")]] }, goodBy: { person: "ada" }, badBy: { person: "charlie" } },
    { of: flowBindings, op: bindTemplate, id: project, set: { template: "pub", version: 1 }, goodBy: { person: "ada" }, badBy: { person: "charlie" } },
    { of: flowActions, op: approveStep, id: "flow-action:rogue", set: { project, step: "s1", kind: "approve", person: "ada", round: 1, at: atTime }, goodBy: { person: "ada" }, badBy: { person: "charlie" } },
    { of: flowExceptions, op: grantException, id: "flow-exception:rogue", set: { project, kind: "task-done", reason: "x", expiresAt: atTime, grantedBy: "ada", followUp: "task:none", at: atTime }, goodBy: { person: "ada" }, badBy: { person: "charlie" } },
    { of: flowRules, op: setRule, id: "flow-rule:rogue", set: { project, when: "task-done", action: "post", title: "Rogue", words: "Rogue", setBy: "ada" }, goodBy: { person: "ada" }, badBy: { person: "charlie" } },
    { of: flowNotices, op: recordNotice, id: "flow-notice:rogue", set: { rule, project, why: "post", at: atTime, text: "Notice" }, goodBy: { person: "ada" }, badBy: { person: "charlie" }, badSet: { rule: "flow-rule:missing" } },
  ];
  for (const one of cases) {
    const good = await accessGuard.may({ operation: one.op, by: one.goodBy, via: "window", input: {}, changes: [{ in: one.of.id, id: one.id, seen: [], made: true, set: one.set }] });
    assert.equal(good.yes, true, one.of.id + " allow");
    const badSet = "badSet" in one ? { ...one.set, ...one.badSet } : one.set;
    const bad = await accessGuard.may({ operation: one.op, by: one.badBy, via: "window", input: {}, changes: [{ in: one.of.id, id: one.id, seen: [], made: true, set: badSet }] });
    assert.equal(bad.yes, false, one.of.id + " deny");
  }
  const deleteAction = await accessGuard.may({
    operation: approveStep, by: { person: "ada" }, via: "window", input: {},
    changes: [{ in: flowActions.id, id: "flow-action:rogue", seen: [], set: { $gone: true } }],
  });
  assert.equal(deleteAction.yes, false);
});

test("a rule stops firing when its setter loses lead rights, and disabled or stale deadline rules never post", { tags: ["flow.rule"] }, async () => {
  const at = await open({ team: true, person: "ada" });
  at.orbit.setRole("maintainer");
  const bobWindow = at.orbit.as({ person: "bob" }, "window");
  const bobProject = (await at.world.finish(bobWindow.call(createProject, { name: "Bob owned" }, { press: at.orbit.press() }))).out.project as ProjectKey;
  const deadlineAt = new Date(at.world.now + 86_400_000).toISOString();
  const bobRule = (await at.world.finish(bobWindow.call(setRule, {
    project: bobProject, when: "task-done", action: "post", title: "BobRule", words: "Bob rule fired", deadline: deadlineAt,
  }, { press: at.orbit.press() }))).out.rule;
  const loopRuleId = (await at.call(setRule, {
    when: "notice-posted", action: "post", title: "LoopTimer", words: "Loop timer fired", deadline: deadlineAt,
  })).out.rule;
  const keepRuleId = (await at.call(setRule, {
    when: "subtasks-done", action: "post", title: "KeepTimer", words: "Keep timer fired", deadline: deadlineAt,
  })).out.rule;

  const first = await at.task("Bob task one", { project: bobProject });
  await finish(at, first);
  await at.world.run(at.world.now + 5_000);
  const countBob = () => [...at.me.all(flowNotices)].filter(one => one.rule === bobRule && one.why === "post").length;
  assert.equal(countBob(), 1);
  assert.equal(at.me.get(flowRules, loopRuleId)?.disabled?.why, "loop");

  await at.call(setPeople, { project: bobProject, set: { lead: null } });
  const second = await at.task("Bob task two", { project: bobProject });
  await finish(at, second);
  await at.world.run(Date.parse(deadlineAt) + 60_000);
  assert.equal(countBob(), 1);
  assert.ok(!at.me.get(flowRules, bobRule)?.disabled);
  const deadlineRules = [...at.me.all(flowNotices)].filter(one => one.why === "deadline").map(one => one.rule);
  assert.ok(!deadlineRules.includes(bobRule));
  assert.ok(!deadlineRules.includes(loopRuleId));
  assert.ok(deadlineRules.includes(keepRuleId));
});
