"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { decisionHost, DECISION_ID, LOCKED, MINUTE } = require("./helpers/decision-host.cjs");

const KEY = `${DECISION_ID}--alice`;
const undoOf = async host => { await host.frame(); return host.undo(); };

const FIELDS = {
  context: { write(host, child, text) { if (child.contextEditor.hidden) host.click(child.contextButton); host.fill(child.rationaleInput.editor.input, text); }, read: child => (child.contextEditor.hidden ? null : child.rationaleInput.value) },
  question: { write(host, child, text) { host.click(child.editButton); host.fill(child.titleInput, text); }, read: child => (child.titleInput.hidden ? null : child.titleInput.value) },
  answer: { write(host, child, text) { host.click(child.optionElements.get("other").control); host.fill(child.otherInput.editor.input, text); }, read: child => (child.otherField.hidden ? null : child.otherInput.value) },
};

async function openVote(t, values = {}) {
  const host = await decisionHost(t);
  await host.decision(values);
  const modal = host.openDialog();
  return { host, modal, child: modal.child };
}

async function openForm(t, defaults = {}) {
  const host = await decisionHost(t), { CreateDecisionModal } = host.source("orbit-decisions/src/modals.js");
  host.plugin.saveReference = async () => "Notes/Ref.md";
  const modal = new CreateDecisionModal(host.plugin, null, "alice", defaults);
  modal.open();
  return { host, modal };
}

describe("closing a vote with unsaved words in it", () => {
  for (const [name, field] of Object.entries(FIELDS)) it(`offers to open it again with the unsaved ${name}, and saves nothing`, async t => {
    const { host, modal, child } = await openVote(t);
    field.write(host, child, "Two paragraphs");
    modal.close();
    await host.settle();
    const undo = await undoOf(host);
    assert.match(host.toast().textContent, /Closed without saving your draft\./);
    host.click(undo);
    await host.settle();
    assert.equal(field.read(host.onlyModal().child), "Two paragraphs");
    assert.equal(host.device.counts.mutate, 0);
  });

  it("gives them back to the account that wrote them only", async t => {
    const { host, modal, child } = await openVote(t);
    FIELDS.answer.write(host, child, "Private words");
    modal.close();
    await host.settle();
    host.device.as("bob");
    host.click(await undoOf(host));
    await host.settle();
    assert.equal(host.plugin.modals.size, 0);
    assert.match(host.notices().join(), /account that wrote them/);
    await host.advance(60000);
    host.device.as("alice");
    host.click(await undoOf(host));
    await host.settle();
    assert.equal(FIELDS.answer.read(host.onlyModal().child), "Private words", "the refusal has not used them up");
  });

  it("offers them to their author also when another account closes the vote, and never shows that account a word", async t => {
    const { host, modal, child } = await openVote(t);
    FIELDS.context.write(host, child, "Private words");
    await host.accountIs("bob");
    modal.close();
    await host.settle();
    host.click(await undoOf(host));
    await host.settle();
    assert.equal(host.plugin.modals.size, 0);
    host.device.as("alice");
    host.click(await undoOf(host));
    await host.settle();
    assert.equal(FIELDS.context.read(host.onlyModal().child), "Private words");
  });

  for (const outage of ["is not running", "has started again and not read the journal yet"]) it(`keeps them when the vote cannot be read at that moment because Orbit Identity ${outage}`, async t => {
    const { host, modal, child } = await openVote(t), slot = host.app.plugins.plugins["orbit-identity"], fresh = host.another();
    FIELDS.context.write(host, child, "Two paragraphs");
    slot.api = outage === "is not running" ? undefined : fresh.api;
    await host.changed("orbit-identity:changed");
    modal.close();
    await host.settle();
    const undo = await undoOf(host);
    assert.ok(undo);
    await fresh.journal.refresh();
    slot.api = fresh.api;
    host.click(undo);
    await host.settle();
    assert.equal(FIELDS.context.read(host.onlyModal().child), "Two paragraphs");
  });

  it("opens an older draft beside a newer one of the same vote and replaces neither", async t => {
    const { host, modal, child } = await openVote(t);
    FIELDS.context.write(host, child, "First version");
    modal.close();
    await host.settle();
    const newer = host.openDialog();
    FIELDS.context.write(host, newer.child, "Second version");
    host.click(await undoOf(host));
    await host.settle();
    assert.deepEqual([...host.plugin.modals].map(shown => FIELDS.context.read(shown.child)), ["Second version", "First version"]);
    assert.equal(host.device.counts.mutate, 0);
  });

  it("offers nothing when nothing is unsaved, when closing saves the ticks, and when the vote was deleted", async t => {
    const cases = {
      "only opened": () => {},
      "forms without a change": ({ host, child }) => { host.click(child.contextButton); host.click(child.editButton); },
      "ticks": ({ host, child }) => { for (const id of ["a", "b"]) host.click(child.optionElements.get(id).control); },
      "deleted": async ({ host, child }) => { FIELDS.context.write(host, child, "Gone with the vote"); await host.device.journal.purge("decision", DECISION_ID, { expectedHeads: host.api.get("decision", DECISION_ID).heads }); },
    };
    for (const [name, run] of Object.entries(cases)) {
      const vote = await openVote(t, { mode: "multiple" }), { host, modal } = vote;
      await run(vote);
      modal.close();
      await host.settle();
      assert.equal(await undoOf(host), null, name);
      if (name === "ticks") assert.deepEqual(host.api.get("ballot", KEY)?.values.choices, ["a", "b"]);
    }
  });

  it("offers the words of a save that fails only after the dialog is gone, and none once it has succeeded", async t => {
    for (const fails of [true, false]) {
      const { host, modal, child } = await openVote(t), gate = host.device.holdNextWrite();
      FIELDS.context.write(host, child, "Two paragraphs");
      host.click(child.contextSave);
      await host.settle();
      modal.close();
      await host.settle();
      assert.equal(await undoOf(host), null, "the save decides");
      if (fails) gate.reject(LOCKED()); else gate.resolve();
      await host.settle();
      assert.equal(Boolean(await undoOf(host)), fails);
      if (!fails) continue;
      host.click(await undoOf(host));
      assert.equal(FIELDS.context.read(host.onlyModal().child), "Two paragraphs");
    }
  });

  it("offers nothing while the plugin unloads", async t => {
    const { host, modal, child } = await openVote(t);
    FIELDS.question.write(host, child, "Two paragraphs");
    host.plugin.active = false;
    modal.close();
    await host.settle();
    assert.equal(await undoOf(host), null);
  });
});

describe("an update that wants to load Orbit Decisions again", () => {
  it("waits while words in a vote, in its closed dialog or in New decision are not saved, and not for a card or an empty form", async t => {
    const { host, modal, child } = await openVote(t), { plugin } = host;
    host.card(DECISION_ID, "Notes/Plan.md");
    const asks = () => plugin.hasUnsavedWork();
    assert.equal(asks(), false);
    host.click(child.contextButton);
    assert.equal(asks(), false);
    FIELDS.context.write(host, child, "Two paragraphs");
    assert.equal(asks(), true);
    modal.close();
    await host.settle();
    assert.equal(asks(), true, "Undo still holds them");
    host.click(await undoOf(host));
    await host.settle();
    FIELDS.context.write(host, host.onlyModal().child, "");
    host.onlyModal().close();
    await host.settle();
    assert.equal(asks(), false);
    const { CreateDecisionModal } = host.source("orbit-decisions/src/modals.js"), form = new CreateDecisionModal(plugin, null, "alice");
    form.open();
    assert.equal(asks(), false);
    host.fill(form.titleInput, "Which one?");
    assert.equal(asks(), true);
    form.close();
    await host.advance(11000);
    assert.equal(asks(), false, "nobody took the offer");
  });
});

describe("closing the New decision dialog", () => {
  it("by accident offers to open it again with every field as it was left", async t => {
    const { host, modal } = await openForm(t, { taskId: "" });
    host.fill(modal.titleInput, "Which database for the archive?");
    modal.optionsInput.value = "PostgreSQL, because of the extensions\nSQLite, because of the single file\nNeither";
    await host.unfold(modal.advanced);
    host.fill(modal.rationaleInput.editor.input, "Ten lines of background");
    host.choose(modal.modeInput, "multiple");
    host.pickDay(modal.deadlineInput, "2026-12-24");
    host.choose(modal.deadlineTime, "10:30");
    host.choose(modal.quorumInput, "2");
    host.choose(modal.priorityInput, "high");
    host.choose(modal.permissionInput, "owner");
    host.click(modal.otherInput);
    modal.eligible = ["alice", "bob"];
    const typed = modal.typed();
    modal.close();
    host.click(await undoOf(host));
    const again = host.onlyModal();
    assert.ok(again !== modal);
    assert.deepEqual(again.typed(), typed);
    assert.equal(again.advanced.open, true);
    again.submit(true);
    await host.settle();
    const [saved] = host.api.list("decision");
    assert.deepEqual([saved.values.title, saved.values.options.length, saved.values.rationale, saved.values.mode, saved.values.quorum], ["Which database for the archive?", 3, "Ten lines of background", "multiple", 2]);
    assert.deepEqual([saved.values.eligible, saved.values.allowOther, saved.values.priority, saved.values.permission], [["alice", "bob"], false, "high", "owner"]);
  });

  it("offers what came from the quick vote or from an earlier Undo also when nothing was added", async t => {
    const { host, modal } = await openForm(t, { title: "Typed in the quick vote", options: ["Tea", "Coffee"], typed: true });
    modal.close();
    host.click(await undoOf(host));
    const again = host.onlyModal();
    await host.advance(10000);
    again.close();
    host.click(await undoOf(host));
    assert.deepEqual([host.onlyModal().titleInput.value, host.onlyModal().optionsInput.value], ["Typed in the quick vote", "Tea\nCoffee"]);
  });

  it("offers nothing after Cancel, when nothing was typed, and once the decision exists", async t => {
    const cases = {
      "nothing typed": ({ modal }) => modal.close(),
      "Cancel": ({ host, modal }) => { host.fill(modal.titleInput, "Never mind"); host.click(host.button(modal.contentEl, "Cancel")); },
      "created": async ({ host, modal }) => { host.fill(modal.titleInput, "Which one?"); modal.submit(true); await host.settle(); },
    };
    for (const [name, run] of Object.entries(cases)) {
      const form = await openForm(t);
      await run(form);
      await form.host.settle();
      assert.equal(await undoOf(form.host), null, name);
      assert.equal(form.host.api.list("decision").length, name === "created" ? 1 : 0);
    }
  });

  it("during a save that then fails offers the fields once the save has failed", async t => {
    const { host, modal } = await openForm(t), gate = host.device.holdNextWrite();
    host.fill(modal.titleInput, "Which one?");
    modal.submit(true);
    await host.settle();
    modal.close();
    assert.equal(await undoOf(host), null, "the save decides");
    gate.reject(LOCKED());
    await host.settle();
    host.click(await undoOf(host));
    assert.equal(host.onlyModal().titleInput.value, "Which one?");
  });

  it("gives the fields back to the account that wrote them only", async t => {
    const { host, modal } = await openForm(t);
    host.fill(modal.titleInput, "Private words");
    modal.close();
    host.device.as("bob");
    host.click(await undoOf(host));
    await host.settle();
    assert.equal(host.plugin.modals.size, 0);
    assert.match(host.notices().join(), /account that wrote them/);
  });

  it("tells a task that asked for a proposal nothing until Undo has been used or has gone, and then what became of it", async t => {
    for (const undone of [true, false]) {
      const { host, modal: first } = await openForm(t, {}), answers = [];
      const { CreateDecisionModal } = host.source("orbit-decisions/src/modals.js");
      first.close();
      const modal = new CreateDecisionModal(host.plugin, null, "alice", { title: "Proposed" }, record => answers.push(record?.values.title ?? record));
      modal.open();
      host.fill(modal.titleInput, "Proposed by hand");
      modal.close();
      assert.deepEqual(answers, []);
      if (undone) {
        host.click(await undoOf(host));
        host.onlyModal().submit(true);
        await host.settle();
      } else await host.advance(11000);
      assert.deepEqual(answers, [undone ? "Proposed by hand" : null]);
    }
  });
});

describe("New decision while the account changes or a save runs", () => {
  const words = modal => modal.contentEl.textContent + [...modal.contentEl.querySelectorAll("input, textarea")].map(field => field.value).join("\n");

  for (const from of ["typed in the form", "brought from the quick vote"]) it(`hides what was ${from} from the next account and shows it again to its author`, async t => {
    const quick = from !== "typed in the form", given = { title: "Private question", options: ["Private tea", "Coffee"] };
    const { host, modal } = await openForm(t, quick ? { ...given, typed: true, expand: true } : { expand: true });
    if (!quick) { host.fill(modal.titleInput, given.title); modal.optionsInput.value = given.options.join("\n"); }
    host.fill(modal.rationaleInput.editor.input, "Private background");
    const typed = modal.typed();
    await host.accountIs(null);
    assert.match(words(modal), /Private question/, "an account that cannot be read for a moment changes nothing");
    await host.accountIs("bob");
    assert.doesNotMatch(words(modal), /Private/);
    assert.match(words(modal), /@alice started this dialog/);
    modal.submit(true);
    await host.accountIs(null);
    assert.doesNotMatch(words(modal), /Private/, "nor does it bring the words back");
    await host.accountIs("alice");
    assert.deepEqual(modal.typed(), typed);
    assert.equal(host.device.counts.mutate, 0);
    assert.deepEqual([modal.feedback.textContent, host.notices()], ["", []], "the key that the next account pressed says nothing to anybody");
    modal.submit(true);
    await host.settle();
    assert.deepEqual(host.api.list("decision").map(({ values }) => [values.title, values.owner, values.rationale]), [["Private question", "alice", "Private background"]]);
  });

  it("offers the hidden words to their author when the next account closes the dialog", async t => {
    const { host, modal } = await openForm(t);
    host.fill(modal.titleInput, "Private question");
    await host.accountIs("bob");
    modal.close();
    host.click(await undoOf(host));
    await host.settle();
    assert.equal(host.plugin.modals.size, 0);
    host.device.as("alice");
    host.click(await undoOf(host));
    await host.settle();
    assert.equal(host.onlyModal().titleInput.value, "Private question");
  });

  it("says what was created when its save ends under another account, and never offers the form again", async t => {
    const { host, modal } = await openForm(t);
    let fail;
    host.plugin.saveReference = () => new Promise((_, reject) => { fail = () => reject(new Error("The note is gone.")); });
    host.fill(modal.titleInput, "Which one?");
    modal.submit(true);
    await host.settle();
    await host.accountIs("bob");
    fail();
    await host.settle();
    await host.accountIs("alice");
    assert.deepEqual(host.api.list("decision").map(({ values }) => [values.title, values.owner]), [["Which one?", "alice"]]);
    assert.match(words(modal), /Decision created/);
    assert.equal(modal.contentEl.querySelectorAll("form").length, 0);
  });

  it("takes no typing while it saves, and goes on where it was when the save has failed", async t => {
    const { host, modal } = await openForm(t), gate = host.device.holdNextWrite();
    host.fill(modal.titleInput, "Which one?");
    modal.titleInput.focus();
    modal.submit(true);
    await host.settle();
    assert.ok(modal.titleInput.closest("[inert]"));
    assert.equal(modal.openButton.closest("[inert]"), null);
    await host.accountIs("bob");
    await host.accountIs("alice");
    assert.ok(modal.titleInput.closest("[inert]"), "also after the form was drawn again");
    modal.titleInput.focus();
    gate.reject(LOCKED());
    await host.settle();
    assert.equal(modal.titleInput.closest("[inert]"), null);
    host.fill(modal.titleInput, "Which of the two?");
    modal.submit(true);
    await host.settle();
    assert.deepEqual(host.api.list("decision").map(({ values }) => values.title), ["Which of the two?"]);
  });
});
