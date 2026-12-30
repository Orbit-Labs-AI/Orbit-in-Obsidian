import assert from "node:assert/strict";
import { test } from "node:test";
import { approveStep, bindTemplate, saveTemplate } from "../../../src/contracts/flow.ts";
import { createProject, type ProjectKey } from "../../../src/contracts/project.ts";
import { switchModule } from "../../../src/kernel/index.ts";
import { open, now, rows } from "./fixture.ts";

test("the project page says in one sentence what the gate is missing and who can give it", { tags: ["project.page", "flow.gate"] }, async () => {
  const at = await open({ team: true, person: "ada" });
  at.orbit.setRole("maintainer");
  const { template } = (await at.call(saveTemplate, {
    template: "ship", name: "Ship gate", guards: ["task-done", "project-close", "note-publish"],
    stages: [[{ id: "s1", name: "Sign-off", by: "approval", approvers: ["ada", "bob"], need: 1, separation: true, humanOnly: false }]],
  })).out;
  const project = (await at.call(createProject, { name: "Gated" })).out.project as ProjectKey;
  await at.call(bindTemplate, { project, template });
  const page = await at.show(project);
  await at.world.run();
  const blocked = now(page).lines.find(line => line.words.en.includes("blocks this"));
  assert.ok(blocked, JSON.stringify(now(page).lines));
  assert.equal(blocked.tone, "warn");
  assert.match(blocked.words.en, /Ship gate/u);
  assert.doesNotMatch(blocked.words.en, /Open Project approvals/u);
  assert.doesNotMatch(blocked.words.zh, /请打开“项目批准”/u);
  assert.equal(now(page).lines.filter(line => line.words.en.includes("blocks this")).length, 1);
  assert.match(blocked.words.en, /bob can approve/u);
  const bob = at.orbit.as({ person: "bob" }, "window");
  await at.world.finish(bob.call(approveStep, { project, step: "s1" }, { press: at.orbit.press() }));
  await at.world.run();
  assert.equal(now(page).lines.some(line => line.words.en.includes("blocks this")), false);
  assert.deepEqual(at.errors, []);
});

test("a project page opens when flow, review or decision is switched off", { tags: ["project.page", "flow.gate"] }, async () => {
  const noFlow = await open({ team: true, person: "ada", without: ["flow", "flow-gate"] });
  const plain = (await noFlow.call(createProject, { name: "Plain" })).out.project as ProjectKey;
  await noFlow.task("Write", { project: plain });
  const plainPage = await noFlow.show(plain);
  await noFlow.world.run();
  assert.equal(now(plainPage).item.title, "Plain");
  assert.equal(rows(plainPage, "task.of-project").length, 1);
  assert.deepEqual(noFlow.errors, []);

  const noReview = await open({ team: true, person: "ada" });
  noReview.orbit.setRole("maintainer");
  for (const module of ["review", "decision"]) await noReview.world.finish(noReview.orbit.me.call(switchModule, { module, on: false, for: "device" }, { press: noReview.orbit.press() }));
  const { template } = (await noReview.call(saveTemplate, {
    template: "ship", name: "Ship gate", guards: ["task-done"],
    stages: [[{ id: "s1", name: "Sign-off", by: "approval", approvers: ["ada", "bob"], need: 1, separation: true, humanOnly: false }]],
  })).out;
  const gated = (await noReview.call(createProject, { name: "Gated" })).out.project as ProjectKey;
  await noReview.call(bindTemplate, { project: gated, template });
  const gatedPage = await noReview.show(gated);
  await noReview.world.run();
  assert.equal(now(gatedPage).item.title, "Gated");
  assert.deepEqual(noReview.errors, []);
});
