"use strict";

const { it } = require("node:test");
const assert = require("node:assert/strict");
const { voteTeam, MINUTE } = require("./helpers/vote-team.cjs");

const options = label => [{ id: "a", label }, { id: "b", label: "Nothing" }];
const old = "Spend 5,000", newer = "Spend 80,000", changed = /question|wording/i;

async function scene(t, values) {
  const team = voteTeam(t, { format: 2 }), owner = await team.device("alice");
  const id = await owner.decide({ title: "Which budget?", options: options(old), eligible: ["bob"], ...values });
  const bob = await team.device("bob"), { host, plugin } = await bob.screen();
  const edit = async patch => {
    team.pass(MINUTE);
    await owner.api.mutate("decision", id, patch);
    team.copyFiles(owner, bob);
  };
  const open = () => {
    const modal = host.openDialog(id);
    t.after(() => modal.close());
    return modal;
  };
  const saved = () => bob.api.get("ballot", id + "--bob");
  return { team, id, host, bob, plugin, edit, open, saved };
}

for (const when of ["before the click", "in the journal's read before writing"]) {
  it(`a new option label arriving ${when} is shown before a vote for it is accepted`, async t => {
    const { host, edit, open, saved } = await scene(t), { child } = open();
    const option = () => child.optionElements.get("a");
    const gate = when === "before the click" ? null : host.device.holdNextWrite();
    if (!gate) { await edit({ options: options(newer) }); await host.api.refresh(); }
    assert.equal(option().label.textContent, old);
    host.click(option().control);
    if (gate) { await host.settle(); await edit({ options: options(newer) }); gate.resolve(); }
    await host.settle(15);
    assert.ok(!saved(), "the old button cannot vote for the new price");
    assert.equal(option().label.textContent, newer);
    assert.equal(option().count.textContent, "0");
    assert.match(child.ballotStatus.textContent || host.counts.notices.at(-1) || "", changed);
    host.click(option().control);
    await host.settle();
    assert.deepEqual(saved()?.values.choices, ["a"]);
  });
}

it("a pending vote is never shown as a vote for a different price after a redraw", async t => {
  const { host, edit, open, saved } = await scene(t), { child } = open();
  const option = () => child.optionElements.get("a");
  const gate = host.device.holdNextWrite();
  host.click(option().control);
  await host.settle();
  assert.equal(option().count.textContent, "1");
  await edit({ options: options(newer) });
  await host.api.refresh();
  child.refresh();
  const displayed = [option().label.textContent, option().count.textContent];
  gate.resolve();
  await host.settle(15);
  assert.deepEqual(displayed, [newer, "0"]);
  assert.ok(!saved());
});

for (const close of [false, true]) {
  it(`choices ticked before a redraw need confirmation and are not sent by ${close ? "closing" : "leaving"} the ballot`, async t => {
    const { host, edit, open, saved } = await scene(t, { mode: "multiple" });
    const modal = open(), { child } = modal;
    for (const id of ["a", "b"]) host.click(child.optionElements.get(id).control);
    await edit({ title: "Which spending cut?" });
    await host.api.refresh();
    child.refresh();
    child.ballotEl.dispatchEvent(new host.FakeEvent("focusout"));
    await host.settle(15);
    assert.ok(!saved(), "nothing sent for a different question");
    assert.equal(child.titleEl.textContent, "Which spending cut?");
    assert.equal(child.saveAgainButton.hidden, false);
    assert.match(child.ballotSaved.textContent, /Not saved yet/);
    if (close) modal.close();
    else host.click(child.saveAgainButton);
    await host.settle(15);
    assert.deepEqual(saved()?.values.choices, close ? undefined : ["a", "b"]);
  });
}

it("ticking another box after a redraw does not silently accept a reworded earlier choice", async t => {
  const { host, open, edit, saved } = await scene(t, { mode: "multiple" }), { child } = open();
  host.click(child.optionElements.get("a").control);
  await edit({ options: options(newer) });
  await host.api.refresh();
  child.refresh();
  host.click(child.optionElements.get("b").control);
  child.ballotEl.dispatchEvent(new host.FakeEvent("focusout"));
  await host.settle();
  assert.ok(!saved());
  assert.equal(child.saveAgainButton.hidden, false);
  host.click(child.saveAgainButton);
  await host.settle();
  assert.deepEqual(saved()?.values.choices, ["a", "b"]);
});

it("confirming a ballot conflict checks the wording from before the checkbox refreshed the dialog", async t => {
  const { host, team, bob, id, open, edit, saved } = await scene(t);
  const laptop = await team.device("bob");
  await bob.vote(id, ["a"]);
  await laptop.vote(id, ["b"]);
  await team.sync();
  const { child } = open();
  host.click(child.optionElements.get("a").control);
  await host.settle();
  await edit({ options: options(newer) });
  await host.api.refresh();
  child.resolveCheck.checked = true;
  child.resolveCheck.dispatchEvent(new host.FakeEvent("change"));
  await host.settle(15);
  assert.ok(saved()?.conflicts.choices);
  assert.equal(child.optionElements.get("a").label.textContent, newer);
  host.click(child.optionElements.get("b").control);
  await host.settle();
  assert.deepEqual(saved()?.values.choices, ["b"]);
  assert.deepEqual(Object.keys(saved()?.conflicts), []);
});

it("a rewording while Save answer waits keeps the typed Other answer until it is confirmed", async t => {
  const { host, edit, open, saved } = await scene(t, { allowOther: true }), { child } = open();
  host.click(child.optionElements.get("other").control);
  host.type(child.otherInput.editor.input, "Ask for another quote");
  const gate = host.device.holdNextWrite();
  host.click(child.saveButton);
  await host.settle();
  await edit({ title: "How much should we cut?" });
  gate.resolve();
  await host.settle(15);
  assert.ok(!saved());
  assert.equal(child.otherInput.value, "Ask for another quote");
  assert.equal(child.titleEl.textContent, "How much should we cut?");
  host.click(child.saveButton);
  await host.settle();
  assert.equal(saved()?.values.otherText, "Ask for another quote");
});

it("Keep my choice confirms the wording on screen, never an unseen second edit", async t => {
  const { host, bob, id, edit, open, saved } = await scene(t);
  await bob.vote(id, ["a"]);
  await edit({ title: "Which annual budget?" });
  await host.api.refresh();
  const { child } = open();
  assert.equal(child.confirmButton.hidden, false);
  await edit({ title: "Which monthly budget?" });
  await host.api.refresh();
  host.click(child.confirmButton);
  await host.settle();
  assert.equal(saved().history.length, 1);
  assert.equal(child.titleEl.textContent, "Which monthly budget?");
  assert.equal(child.confirmButton.hidden, false);
  host.click(child.confirmButton);
  await host.settle();
  assert.equal(saved().history.length, 2);
  assert.equal(child.confirmButton.hidden, true);
});

it("the public vote action refuses old buttons for a changed question, choices, mode or Other but not a change of priority", async t => {
  const { host, id, edit, plugin, bob, saved } = await scene(t);
  for (const patch of [{ title: "Which annual budget?" }, { options: options(newer) }, { mode: "multiple" }, { allowOther: true }]) {
    const shown = bob.get(id).values;
    await edit(patch);
    await host.api.refresh();
    await assert.rejects(plugin.vote(id, ["a"], { shown }), changed);
    assert.ok(!saved());
  }
  const shown = bob.get(id).values;
  await edit({ priority: "high" });
  await plugin.vote(id, ["a"], { shown });
  assert.deepEqual(saved()?.values.choices, ["a"]);
});

it("the public vote action refuses in words for the member, so that the plugin that asked can show them", async t => {
  const { id, plugin } = await scene(t);
  const refused = await plugin.vote(id, ["unknown"]).then(() => null, error => error);
  assert.ok(refused.memberMessage && refused.memberMessage === refused.message && !refused.cause, refused.message);
});

it("a vote sent through the two-argument API still checks the wording at the write", async t => {
  const { host, id, edit, plugin, saved } = await scene(t);
  const gate = host.device.holdNextWrite();
  const cast = plugin.vote(id, ["a"]);
  await host.settle();
  await edit({ options: options(newer) });
  gate.resolve();
  await assert.rejects(cast, changed);
  assert.ok(!saved());
});
