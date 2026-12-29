import assert from "node:assert/strict";
import { test } from "node:test";
import { canDeliver } from "../../../src/contracts/agent.ts";
import { OWN_MODEL } from "../../../src/contracts/crew.ts";
import { programChoices } from "../../../src/modules/mention/program-choices.ts";

test("only connected programs offer their own models locally; a phone can address a program on my computer but not a colleague's", { tags: ["agent.programs", "agent.offer", "delivery.send"] }, () => {
  const ready = {
    agent: "pi", name: "Pi", status: "ready", connected: true, provider: null,
    models: [{ model: OWN_MODEL, name: "default", levels: ["low"], blocked: null }, { model: "chosen", name: "Chosen", levels: ["high"], blocked: null }],
  } as const;
  const choices = programChoices([ready, { ...ready, agent: "codex", connected: false }, { ...ready, agent: "agy", status: "missing" }]);
  assert.deepEqual(choices.map(one => one.agent), ["pi"]);
  assert.deepEqual(choices[0]!.models.map(({ model, levels }) => [model, levels]), [[OWN_MODEL, ["low"]], ["chosen", ["high"]]]);
  assert.equal(canDeliver("pi", true), true);
  assert.equal(canDeliver("pi", false), false);
  assert.equal(canDeliver("other", true), false);
  assert.equal(canDeliver("alphaino", false), true);
});
