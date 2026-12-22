"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { voteTeam, MINUTE } = require("./helpers/vote-team.cjs");

const buttonsOf = section => [...section.querySelectorAll("button")];
const namesOf = section => buttonsOf(section).map(button => button.textContent.trim());
const press = (screen, section, name) => {
  const button = buttonsOf(section).find(entry => entry.textContent.trim() === name);
  assert.ok(button, `a button "${name}" among: ${namesOf(section).join(", ")}`);
  screen.host.click(button);
  return screen.host.settle(20);
};

describe("repairing a vote that two devices changed at once", () => {
  it("a result whose option was removed on another device is named, only standing options can be chosen, and after the repair every device votes on", async t => {
    const team = voteTeam(t, { format: 2 }), laptop = await team.device("alice"), desktop = await team.device("alice"), bob = await team.device("bob");
    const id = await laptop.decide();
    await team.sync();
    await bob.vote(id, ["b"]);
    await team.sync();
    team.pass(MINUTE);
    const one = await laptop.screen(), two = await desktop.screen();
    await one.request({ operation: "decision.end", id, expectedHeads: laptop.heads(id) });
    await two.request({ operation: "decision.edit", id, expectedHeads: desktop.heads(id), patch: { options: ["First approach", "Third approach"] } });
    await team.sync();
    for (const device of team.devices) assert.deepEqual(Object.keys(device.get(id)?.conflicts || { gone: true }), ["outcome"]);

    const modal = one.host.openDialog(id), step = modal.child.repairEl;
    await one.host.settle();
    assert.equal(step.hidden, false);
    assert.match(step.textContent, /“Second approach” is no longer among the options/);
    assert.equal(namesOf(step).includes("Unavailable option"), false, "a removed option is no choice");
    await press(one, step, "Closed");
    await press(one, step, "Third approach");
    await press(one, step, "Resolve conflicts");
    assert.deepEqual([laptop.get(id).conflicts, laptop.get(id).values.status, laptop.get(id).values.outcome], [{}, "closed", "option-1"]);
    modal.close();
    await team.sync();
    for (const device of team.devices) assert.equal(device.state(id).outcome, "option-1");
  });
});
