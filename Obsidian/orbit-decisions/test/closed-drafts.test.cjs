"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { dialogHost, identity, DECISION_ID } = require("./helpers/dialogs-host.cjs");

const KEY = `${DECISION_ID}--alice`;
const undoOf = host => { host.env.flushFrames(); return host.doc.body.querySelector(".orbit-ui-toast:not(.is-leaving) [data-action=\"toast-action\"]"); };
const accountIs = async (host, login) => { host.device.as(login); host.app.workspace.trigger("orbit-identity:changed"); host.env.flushFrames(); await host.settle(); };
const LOCKED = () => new Error("EBUSY: resource busy or locked, rename");
const onlyModal = host => { const all = [...host.plugin.modals]; assert.equal(all.length, 1); return all[0]; };

const FIELDS = {
  context: { write(host, child, text) { host.click(child.contextButton); host.type(child.rationaleInput.editor.input, text); }, read: child => (child.contextEditor.hidden ? null : child.rationaleInput.value) },
  question: { write(host, child, text) { host.click(child.editButton); host.type(child.titleInput, text); }, read: child => (child.titleInput.hidden ? null : child.titleInput.value) },
  answer: { write(host, child, text) { host.click(child.optionElements.get("other").control); host.type(child.otherInput.editor.input, text); }, read: child => (child.otherField.hidden ? null : child.otherInput.value) },
};

async function openVote(t, values = {}) {
  const host = await dialogHost();
  await host.decision(values);
  t.after(() => { for (const modal of [...host.plugin.modals]) modal.close(); });
  const modal = host.openDialog();
  return { host, modal, child: modal.child };
}

async function openForm(t, defaults = {}) {
  const host = await dialogHost(), { CreateDecisionModal } = host.load("orbit-decisions/src/modals.js");
  host.plugin.saveReference = async () => "Notes/Ref.md";
  t.after(() => { for (const modal of [...host.plugin.modals]) modal.close(); });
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
    const undo = undoOf(host);
    assert.match(host.doc.querySelector(".orbit-ui-toast").textContent, /Closed without saving your draft\./);
    host.click(undo);
    await host.settle();
    assert.equal(field.read(onlyModal(host).child), "Two paragraphs");
    assert.equal(host.device.counts.mutate, 0);
  });

  it("gives them back to the account that wrote them only", async t => {
    const { host, modal, child } = await openVote(t);
    FIELDS.answer.write(host, child, "Private words");
    modal.close();
    await host.settle();
    host.device.as("bob");
    host.click(undoOf(host));
    await host.settle();
    assert.equal(host.plugin.modals.size, 0);
    assert.match(host.counts.notices.join(), /account that wrote them/);
    host.env.tick(60000);
    host.device.as("alice");
    host.click(undoOf(host));
    await host.settle();
    assert.equal(FIELDS.answer.read(onlyModal(host).child), "Private words", "the refusal has not used them up");
  });

  it("offers them to their author also when another account closes the vote, and never shows that account a word", async t => {
    const { host, modal, child } = await openVote(t);
    FIELDS.context.write(host, child, "Private words");
    await accountIs(host, "bob");
    modal.close();
    await host.settle();
    host.click(undoOf(host));
    await host.settle();
    assert.equal(host.plugin.modals.size, 0);
    host.device.as("alice");
    host.click(undoOf(host));
    await host.settle();
    assert.equal(FIELDS.context.read(onlyModal(host).child), "Private words");
  });

  for (const outage of ["is not running", "has started again and not read the journal yet"]) it(`keeps them when the vote cannot be read at that moment because Orbit Identity ${outage}`, async t => {
    const { host, modal, child } = await openVote(t), slot = host.app.plugins.plugins["orbit-identity"], fresh = identity(host.store);
    FIELDS.context.write(host, child, "Two paragraphs");
    slot.api = outage === "is not running" ? undefined : fresh.api;
    host.app.workspace.trigger("orbit-identity:changed");
    host.env.flushFrames();
    modal.close();
    await host.settle();
    const undo = undoOf(host);
    assert.ok(undo);
    await fresh.journal.refresh();
    slot.api = fresh.api;
    host.click(undo);
    await host.settle();
    assert.equal(FIELDS.context.read(onlyModal(host).child), "Two paragraphs");
  });

  it("opens an older draft beside a newer one of the same vote and replaces neither", async t => {
    const { host, modal, child } = await openVote(t);
    FIELDS.context.write(host, child, "First version");
    modal.close();
    await host.settle();
    const newer = host.openDialog();
    FIELDS.context.write(host, newer.child, "Second version");
    host.click(undoOf(host));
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
      await host.settle(20);
      assert.equal(undoOf(host), null, name);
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
      assert.equal(undoOf(host), null, "the save decides");
      if (fails) gate.reject(LOCKED()); else gate.resolve();
      await host.settle(20);
      assert.equal(Boolean(undoOf(host)), fails);
      if (!fails) continue;
      host.click(undoOf(host));
      assert.equal(FIELDS.context.read(onlyModal(host).child), "Two paragraphs");
    }
  });

  it("offers nothing while the plugin unloads", async t => {
    const { host, modal, child } = await openVote(t);
    FIELDS.question.write(host, child, "Two paragraphs");
    host.plugin.active = false;
    modal.close();
    await host.settle();
    assert.equal(undoOf(host), null);
  });
});

describe("an update that wants to load Orbit Decisions again", () => {
  it("waits while words in a vote, in its closed dialog or in New decision are not saved, and not for a card or an empty form", async t => {
    const { host, modal, child } = await openVote(t), { plugin } = host, { DecisionCardChild } = host.load("orbit-decisions/src/card.js");
    const card = new DecisionCardChild(host.doc.body.appendChild(host.doc.createElement("div")), plugin, DECISION_ID, "Notes/Plan.md");
    card.load();
    t.after(() => card.unload());
    const asks = () => plugin.hasUnsavedWork();
    assert.equal(asks(), false);
    host.click(child.contextButton);
    assert.equal(asks(), false);
    FIELDS.context.write(host, child, "Two paragraphs");
    assert.equal(asks(), true);
    modal.close();
    await host.settle();
    assert.equal(asks(), true, "Undo still holds them");
    host.click(undoOf(host));
    await host.settle();
    FIELDS.context.write(host, onlyModal(host).child, "");
    onlyModal(host).close();
    await host.settle();
    assert.equal(asks(), false);
    const { CreateDecisionModal } = host.load("orbit-decisions/src/modals.js"), form = new CreateDecisionModal(plugin, null, "alice");
    form.open();
    assert.equal(asks(), false);
    host.type(form.titleInput, "Which one?");
    assert.equal(asks(), true);
    form.close();
    host.env.tick(11000);
    assert.equal(asks(), false, "nobody took the offer");
  });
});

describe("closing the New decision dialog", () => {
  it("by accident offers to open it again with every field as it was left", async t => {
    const { host, modal } = await openForm(t, { taskId: "" });
    host.type(modal.titleInput, "Which database for the archive?");
    modal.optionsInput.value = "PostgreSQL, because of the extensions\nSQLite, because of the single file\nNeither";
    modal.advanced.open = true;
    modal.advanced.dispatchEvent(new host.FakeEvent("toggle"));
    host.type(modal.rationaleInput.editor.input, "Ten lines of background");
    Object.assign(modal.modeInput, { value: "multiple" });
    Object.assign(modal.deadlineInput, { value: "2031-05-06" });
    Object.assign(modal.deadlineTime, { value: "10:30" });
    Object.assign(modal.quorumInput, { value: "2" });
    Object.assign(modal.priorityInput, { value: "high" });
    Object.assign(modal.permissionInput, { value: "owner" });
    modal.otherInput.checked = false;
    modal.eligible = ["alice", "bob"];
    const typed = modal.typed();
    modal.close();
    host.click(undoOf(host));
    const again = onlyModal(host);
    assert.ok(again !== modal);
    assert.deepEqual(again.typed(), typed);
    assert.equal(again.advanced.open, true);
    again.submit(true);
    await host.settle(12);
    const [saved] = host.api.list("decision");
    assert.deepEqual([saved.values.title, saved.values.options.length, saved.values.rationale, saved.values.mode, saved.values.quorum], ["Which database for the archive?", 3, "Ten lines of background", "multiple", 2]);
    assert.deepEqual([saved.values.eligible, saved.values.allowOther, saved.values.priority, saved.values.permission], [["alice", "bob"], false, "high", "owner"]);
  });

  it("offers what came from the quick vote or from an earlier Undo also when nothing was added", async t => {
    const { host, modal } = await openForm(t, { title: "Typed in the quick vote", options: ["Tea", "Coffee"], typed: true });
    modal.close();
    host.click(undoOf(host));
    const again = onlyModal(host);
    host.env.tick(10000);
    again.close();
    host.click(undoOf(host));
    assert.deepEqual([onlyModal(host).titleInput.value, onlyModal(host).optionsInput.value], ["Typed in the quick vote", "Tea\nCoffee"]);
  });

  it("offers nothing after Cancel, when nothing was typed, and once the decision exists", async t => {
    const cases = {
      "nothing typed": ({ modal }) => modal.close(),
      "Cancel": ({ host, modal }) => { host.type(modal.titleInput, "Never mind"); host.click(modal.contentEl.querySelectorAll("button").find(button => button.textContent === "Cancel")); },
      "created": async ({ host, modal }) => { host.type(modal.titleInput, "Which one?"); modal.submit(true); await host.settle(12); },
    };
    for (const [name, run] of Object.entries(cases)) {
      const form = await openForm(t);
      await run(form);
      await form.host.settle();
      assert.equal(undoOf(form.host), null, name);
      assert.equal(form.host.api.list("decision").length, name === "created" ? 1 : 0);
    }
  });

  it("during a save that then fails offers the fields once the save has failed", async t => {
    const { host, modal } = await openForm(t), gate = host.device.holdNextWrite();
    host.type(modal.titleInput, "Which one?");
    modal.submit(true);
    await host.settle();
    modal.close();
    assert.equal(undoOf(host), null, "the save decides");
    gate.reject(LOCKED());
    await host.settle(12);
    host.click(undoOf(host));
    assert.equal(onlyModal(host).titleInput.value, "Which one?");
  });

  it("gives the fields back to the account that wrote them only", async t => {
    const { host, modal } = await openForm(t);
    host.type(modal.titleInput, "Private words");
    modal.close();
    host.device.as("bob");
    host.click(undoOf(host));
    await host.settle();
    assert.equal(host.plugin.modals.size, 0);
    assert.match(host.counts.notices.join(), /account that wrote them/);
  });

  it("tells a task that asked for a proposal nothing until Undo has been used or has gone, and then what became of it", async t => {
    for (const undone of [true, false]) {
      const { host, modal: first } = await openForm(t, {}), answers = [];
      const { CreateDecisionModal } = host.load("orbit-decisions/src/modals.js");
      first.close();
      const modal = new CreateDecisionModal(host.plugin, null, "alice", { title: "Proposed" }, record => answers.push(record?.values.title ?? record));
      modal.open();
      host.type(modal.titleInput, "Proposed by hand");
      modal.close();
      assert.deepEqual(answers, []);
      if (undone) {
        host.click(undoOf(host));
        onlyModal(host).submit(true);
        await host.settle(12);
      } else host.env.tick(11000);
      assert.deepEqual(answers, [undone ? "Proposed by hand" : null]);
    }
  });
});

describe("New decision while the account changes or a save runs", () => {
  const words = modal => modal.contentEl.textContent + modal.contentEl.querySelectorAll("input, textarea").map(field => field.value).join("\n");

  for (const from of ["typed in the form", "brought from the quick vote"]) it(`hides what was ${from} from the next account and shows it again to its author`, async t => {
    const quick = from !== "typed in the form", given = { title: "Private question", options: ["Private tea", "Coffee"] };
    const { host, modal } = await openForm(t, quick ? { ...given, typed: true, expand: true } : { expand: true });
    if (!quick) { host.type(modal.titleInput, given.title); modal.optionsInput.value = given.options.join("\n"); }
    host.type(modal.rationaleInput.editor.input, "Private background");
    const typed = modal.typed();
    await accountIs(host, null);
    assert.match(words(modal), /Private question/, "an account that cannot be read for a moment changes nothing");
    await accountIs(host, "bob");
    assert.doesNotMatch(words(modal), /Private/);
    assert.match(words(modal), /@alice started this dialog/);
    modal.submit(true);
    await accountIs(host, null);
    assert.doesNotMatch(words(modal), /Private/, "nor does it bring the words back");
    await accountIs(host, "alice");
    assert.deepEqual(modal.typed(), typed);
    assert.equal(host.device.counts.mutate, 0);
    assert.deepEqual([modal.feedback.textContent, [...host.counts.notices]], ["", []], "the key that the next account pressed says nothing to anybody");
    modal.submit(true);
    await host.settle(12);
    assert.deepEqual(host.api.list("decision").map(({ values }) => [values.title, values.owner, values.rationale]), [["Private question", "alice", "Private background"]]);
  });

  it("offers the hidden words to their author when the next account closes the dialog", async t => {
    const { host, modal } = await openForm(t);
    host.type(modal.titleInput, "Private question");
    await accountIs(host, "bob");
    modal.close();
    host.click(undoOf(host));
    await host.settle();
    assert.equal(host.plugin.modals.size, 0);
    host.device.as("alice");
    host.click(undoOf(host));
    await host.settle();
    assert.equal(onlyModal(host).titleInput.value, "Private question");
  });

  it("says what was created when its save ends under another account, and never offers the form again", async t => {
    const { host, modal } = await openForm(t);
    let fail;
    host.plugin.saveReference = () => new Promise((_, reject) => { fail = () => reject(new Error("The note is gone.")); });
    host.type(modal.titleInput, "Which one?");
    modal.submit(true);
    await host.settle(12);
    await accountIs(host, "bob");
    fail();
    await host.settle(12);
    await accountIs(host, "alice");
    assert.deepEqual(host.api.list("decision").map(({ values }) => [values.title, values.owner]), [["Which one?", "alice"]]);
    assert.match(words(modal), /Decision created/);
    assert.equal(modal.contentEl.querySelectorAll("form").length, 0);
  });

  it("takes no typing while it saves, and goes on where it was when the save has failed", async t => {
    const { host, modal } = await openForm(t), gate = host.device.holdNextWrite();
    host.type(modal.titleInput, "Which one?");
    modal.titleInput.focus();
    modal.submit(true);
    await host.settle();
    assert.ok(modal.titleInput.closest("[inert]"));
    assert.equal(modal.openButton.closest("[inert]"), null);
    await accountIs(host, "bob");
    await accountIs(host, "alice");
    assert.ok(modal.titleInput.closest("[inert]"), "also after the form was drawn again");
    modal.titleInput.focus();
    gate.reject(LOCKED());
    await host.settle(12);
    assert.equal(modal.titleInput.closest("[inert]"), null);
    host.type(modal.titleInput, "Which of the two?");
    modal.submit(true);
    await host.settle(12);
    assert.deepEqual(host.api.list("decision").map(({ values }) => values.title), ["Which of the two?"]);
  });
});
