"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { dialogHost, decisionValues, identity, memoryStore, DECISION_ID, OTHER_DECISION_ID } = require("./helpers/dialogs-host.cjs");

const KEY = `${DECISION_ID}--alice`;
const action = (root, name) => root.querySelector(`[data-action="${name}"]`);
const actions = (root, name) => root.querySelectorAll(`[data-action="${name}"]`);
const redraw = async (host, event = "orbit-collab:changed") => { host.app.workspace.trigger(event); host.env.flushFrames(); await host.settle(); };
const speak = async (host, language) => { host.load("orbit-core/runtime/i18n.js").configureI18n({ language }); await redraw(host, "orbit-language:changed"); };

async function pull(host, patch, { ballot = null } = {}) {
  const laptop = host.another();
  await laptop.journal.refresh();
  if (patch) await laptop.journal.mutate("decision", DECISION_ID, patch);
  if (ballot) await laptop.journal.mutate("ballot", KEY, { decisionId: DECISION_ID, choices: [], otherText: "", withdrawn: false, ...ballot });
  await host.device.journal.refresh();
  await redraw(host);
}

async function openVote(t, { values = {}, embedded = false, as = "", ...options } = {}) {
  const host = await dialogHost(options), id = await host.decision({ rationale: "Saved background", ...values });
  if (as) host.device.as(as);
  if (embedded) {
    const box = host.doc.createElement("div");
    host.doc.body.appendChild(box);
    const mounted = host.plugin.mountDecisionDetail(box, id);
    t.after(() => mounted.destroy());
    return { host, id, box, mounted, child: mounted.child };
  }
  const modal = host.openDialog(id);
  t.after(() => modal.close());
  return { host, id, modal, child: modal.child };
}

const twoAccounts = () => {
  const device = identity(memoryStore(), { actor: "alice", admins: ["bob"], format: 2 });
  return { device, as: async (host, login) => { device.as(login); await redraw(host, "orbit-identity:changed"); } };
};

const FIELDS = {
  context: {
    write(host, child, text) {
      if (!action(child.contextEditor, "save-context") || child.contextEditor.hidden) host.click(child.contextButton);
      host.type(child.rationaleInput.editor.input, text);
    },
    read: child => (child.contextEditor.hidden ? null : child.rationaleInput.value),
    save: (host, child) => host.click(child.contextSave),
    saved: host => host.api.get("decision", DECISION_ID).values.rationale,
    before: "Saved background",
  },
  question: {
    write(host, child, text) {
      if (child.titleInput.hidden) host.click(child.editButton);
      host.type(child.titleInput, text);
    },
    read: child => (child.titleInput.hidden ? null : child.titleInput.value),
    save: (host, child) => host.click(child.editSaveButton),
    saved: host => host.api.get("decision", DECISION_ID).values.title,
    before: "Which approach?",
  },
  answer: {
    write(host, child, text) {
      if (child.otherField.hidden) host.click(child.optionElements.get("other").control);
      host.type(child.otherInput.editor.input, text);
    },
    read: child => (child.otherField.hidden ? null : child.otherInput.value),
    save: (host, child) => host.click(child.saveButton),
    saved: host => host.api.get("ballot", KEY)?.values.otherText ?? null,
    before: null,
  },
};

describe("a pull while a vote is being written", () => {
  it("a newer context is shown beside the typed one, and Save waits until the owner has chosen which one stays", async t => {
    for (const choice of ["keep-mine", "use-newer"]) {
      const { host, id, child } = await openVote(t, { format: 1 });
      FIELDS.context.write(host, child, "Written here");
      await pull(host, { rationale: "Written on the laptop" });
      const theirs = host.api.get("decision", id).heads;
      assert.equal(FIELDS.context.read(child), "Written here");
      assert.match(child.contextEditor.textContent, /Written on the laptop/);
      host.click(child.contextSave);
      await host.settle();
      assert.equal(FIELDS.context.saved(host), "Written on the laptop");
      host.click(action(child.contextEditor, choice));
      assert.equal(FIELDS.context.read(child), choice === "keep-mine" ? "Written here" : "Written on the laptop");
      host.click(child.contextSave);
      await host.settle();
      const live = host.api.get("decision", id);
      assert.equal(live.values.rationale, choice === "keep-mine" ? "Written here" : "Written on the laptop");
      assert.equal(live.history.length, choice === "keep-mine" ? 3 : 2);
      if (choice === "keep-mine") assert.deepEqual(live.history.at(-1).parents, theirs);
    }
  });

  it("a newer context that reaches the disk only during Save is not replaced either", async t => {
    const { host, child } = await openVote(t, { format: 1 });
    FIELDS.context.write(host, child, "Written here");
    const laptop = host.another();
    await laptop.journal.refresh();
    await laptop.journal.mutate("decision", DECISION_ID, { rationale: "Written on the laptop" });
    host.click(child.contextSave);
    await host.settle(12);
    await redraw(host);
    assert.equal(FIELDS.context.saved(host), "Written on the laptop");
    assert.equal(FIELDS.context.read(child), "Written here");
    assert.match(child.contextEditor.textContent, /Written on the laptop/);
  });

  for (const name of ["context", "question"]) it(`a change of another field does not stand in the way of the ${name}`, async t => {
    const { host, id, child } = await openVote(t), field = FIELDS[name];
    field.write(host, child, "Written here");
    await pull(host, { priority: "high" });
    assert.equal(field.read(child), "Written here");
    field.save(host, child);
    await host.settle();
    const { values } = host.api.get("decision", id);
    assert.deepEqual([field.saved(host), values.priority, field.read(child)], ["Written here", "high", null]);
  });

  it("the edit form takes over newer fields that its author has not touched, and asks about one that both changed", async t => {
    const { host, id, child } = await openVote(t), later = new Date(Date.now() + 9 * 86400000).toISOString();
    FIELDS.question.write(host, child, "Asked here");
    const first = child.editing.rows[0].input;
    await pull(host, { title: "Asked on the laptop", quorum: 2, mode: "multiple", closesAt: later, allowOther: false });
    const { editing } = child;
    assert.deepEqual([child.titleInput.value, editing.quorum.value, editing.mode.value, editing.other.checked], ["Asked here", "2", "multiple", false]);
    assert.equal(editing.deadline.value, host.load("orbit-decisions/src/vote-view.js").localDate(later));
    assert.ok(editing.rows[0].input === first, "the row that someone may be typing in is not drawn again");
    assert.match(editing.effects.textContent, /Asked on the laptop/);
    assert.equal(child.editSaveButton.disabled, true);
    host.click(action(editing.effects, "keep-mine"));
    assert.equal(child.editSaveButton.disabled, false);
    host.click(child.editSaveButton);
    await host.settle();
    const { values, history } = host.api.get("decision", id);
    assert.deepEqual(history.at(-1).patch, { title: "Asked here" });
    assert.deepEqual([values.quorum, values.mode, values.closesAt, values.allowOther], [2, "multiple", later, false]);
  });

  it("options that both changed keep the typed rows until the owner takes the newer ones", async t => {
    const { host, child } = await openVote(t), rows = () => child.editing.rows.map(row => [row.id, row.input.value]);
    host.click(child.editButton);
    host.type(child.editing.rows[1].input, "Second, with its reasons");
    await pull(host, { options: [{ id: "a", label: "First approach" }, { id: "c", label: "Third approach" }] });
    assert.deepEqual(rows(), [["a", "First approach"], ["b", "Second, with its reasons"]]);
    assert.match(child.editing.effects.textContent, /Third approach/);
    host.click(action(child.editing.effects, "use-newer"));
    assert.deepEqual(rows(), [["a", "First approach"], ["c", "Third approach"]]);
    assert.equal(actions(child.editing.effects, "keep-mine").length, 0);
  });
});

describe("a change of account while a vote is being written", () => {
  for (const [name, field] of Object.entries(FIELDS)) it(`the next account neither sees nor sends the unsaved ${name}, and its author finds it again`, async t => {
    const { device, as } = twoAccounts();
    const { host, id, child } = await openVote(t, { device, as: "bob" }), before = field.saved(host);
    field.write(host, child, "Private words of Bob");
    await as(host, "alice");
    assert.equal(field.read(child), null);
    for (const input of [child.rationaleInput, child.titleInput, child.otherInput]) assert.doesNotMatch(String(input.value), /Private/);
    assert.doesNotMatch(child.root.textContent, /Private/);
    field.save(host, child);
    await host.settle();
    if (name !== "answer") field.write(host, child, "Words of Alice");
    await as(host, "bob");
    assert.equal(field.read(child), "Private words of Bob");
    assert.equal(field.saved(host), before);
    assert.equal(host.api.get("decision", id).history.length, 1);
    await as(host, "alice");
    if (name !== "answer") assert.equal(field.read(child), "Words of Alice");
  });

  for (const name of Object.keys(FIELDS)) it(`a Save of the ${name} that still waits when the account changes sends nothing and keeps the text for its author`, async t => {
    const { device, as } = twoAccounts(), field = FIELDS[name];
    const { host, id, child } = await openVote(t, { device, as: "bob" }), gate = device.holdNextWrite();
    field.write(host, child, "Words of Bob");
    child.priorityInput.value = "low";
    child.priorityInput.dispatchEvent(new host.FakeEvent("change"));
    field.save(host, child);
    await host.settle();
    await as(host, "alice");
    gate.resolve();
    await host.settle(20);
    assert.equal(host.api.get("decision", id).history.some(event => event.patch.rationale === "Words of Bob" || event.patch.title === "Words of Bob"), false);
    assert.equal(host.api.list("ballot").length, 0);
    await as(host, "bob");
    assert.equal(field.read(child), "Words of Bob");
  });
});

describe("typing while a save is on its way", () => {
  for (const [name, field] of Object.entries(FIELDS)) it(`the ${name} typed after Save stays, and the next Save sends it`, async t => {
    const { host, child } = await openVote(t), gate = host.device.holdNextWrite();
    field.write(host, child, "First words");
    field.save(host, child);
    await host.settle();
    field.write(host, child, "First words and more");
    gate.resolve();
    await host.settle(20);
    assert.deepEqual([field.saved(host), field.read(child)], ["First words", "First words and more"]);
    field.save(host, child);
    await host.settle(20);
    assert.equal(field.saved(host), "First words and more");
    if (name !== "answer") assert.equal(field.read(child), null);
  });

  const holdAnotherSave = async (host, child) => {
    const gate = host.device.holdNextWrite();
    child.priorityInput.value = "high";
    child.priorityInput.dispatchEvent(new host.FakeEvent("change"));
    await host.settle();
    return gate;
  };

  for (const [name, field] of Object.entries(FIELDS)) it(`Save sends the ${name} that stood there when it was pressed, also when it had to wait for another save`, async t => {
    const { host, child } = await openVote(t), gate = await holdAnotherSave(host, child);
    field.write(host, child, "For everybody");
    field.save(host, child);
    await host.settle();
    field.write(host, child, "Not for everybody yet");
    gate.resolve();
    await host.settle(20);
    assert.deepEqual([field.saved(host), field.read(child)], ["For everybody", "Not for everybody yet"]);
    assert.equal(host.api.get("decision", DECISION_ID).values.priority, "high");
  });

  for (const [name, field] of Object.entries(FIELDS)) it(`a Save of the ${name} that waits for another save goes through although the vote is closed meanwhile`, async t => {
    const { host, modal, child } = await openVote(t), gate = await holdAnotherSave(host, child);
    field.write(host, child, "For everybody");
    field.save(host, child);
    modal.close();
    gate.resolve();
    await host.settle(20);
    assert.equal(field.saved(host), "For everybody");
    assert.deepEqual(host.counts.notices, []);
  });

  for (const name of ["context", "question"]) for (const moved of [false, true]) it(`the old wording of the ${name} typed again while Save runs is kept for the next Save${moved ? ", also in another window" : ""}`, async t => {
    const { host, mounted, child } = await openVote(t, { embedded: true }), field = FIELDS[name], gate = host.device.holdNextWrite();
    field.write(host, child, "Changed");
    field.save(host, child);
    await host.settle();
    field.write(host, child, field.before);
    let shown = child;
    if (moved) {
      const editDraft = mounted.editDraft();
      mounted.destroy();
      const second = host.plugin.mountDecisionDetail(host.doc.body.appendChild(host.doc.createElement("div")), DECISION_ID, { editDraft });
      t.after(() => second.destroy());
      shown = second.child;
    }
    gate.resolve();
    await host.settle(20);
    await redraw(host);
    assert.deepEqual([field.saved(host), field.read(shown), actions(shown.root, "keep-mine").length], ["Changed", field.before, 0]);
    field.save(host, shown);
    await host.settle(20);
    assert.deepEqual([field.saved(host), field.read(shown)], [field.before, null]);
  });

  it("Keep my choice confirms the saved answer and keeps another one that was typed before or while it is confirmed", async t => {
    for (const when of ["before", "during"]) {
      const { host, id, child } = await openVote(t);
      await host.ballot(id, ["other"], { otherText: "Original reply" });
      await host.device.journal.mutate("decision", id, { title: "A new question?" });
      await redraw(host);
      const gate = host.device.holdNextWrite();
      if (when === "before") FIELDS.answer.write(host, child, "Revised for the new question");
      host.click(child.confirmButton);
      await host.settle();
      if (when === "during") FIELDS.answer.write(host, child, "Revised for the new question");
      gate.resolve();
      await host.settle(20);
      assert.deepEqual([FIELDS.answer.saved(host), FIELDS.answer.read(child), child.confirmButton.hidden, child.dirtyLabel.textContent], ["Original reply", "Revised for the new question", true, "Not saved yet"]);
      host.click(child.saveButton);
      await host.settle(12);
      assert.deepEqual([FIELDS.answer.saved(host), child.dirtyLabel.hidden], ["Revised for the new question", true]);
    }
  });

  it("Withdraw is the last word also when an earlier click still waited for its turn", async t => {
    const { host, id, child } = await openVote(t);
    await host.ballot(id, ["a"]);
    await redraw(host);
    const gate = await holdAnotherSave(host, child);
    host.click(child.optionElements.get("b").control);
    host.click(child.withdrawButton);
    gate.resolve();
    await host.settle(20);
    assert.equal(host.api.get("ballot", KEY).values.withdrawn, true);
    assert.equal(child.optionElements.get("b").control.getAttribute("aria-checked"), "false");
  });

  it("the deadline of a reopening is the one that was chosen when it was pressed, and takes no more changes while it is saved", async t => {
    const { host, id, child } = await openVote(t, { values: { status: "closed", outcome: "a", closesAt: new Date(Date.now() - 30 * 86400000).toISOString() } });
    child.startReopen();
    const gate = await holdAnotherSave(host, child), { reopenDate, reopenTime } = child;
    reopenDate.value = "2031-05-06";
    host.click(action(child.reopenEl, "reopen"));
    await host.settle();
    assert.deepEqual([reopenDate.disabled, reopenTime.disabled], [true, true]);
    reopenDate.value = "2032-01-01";
    gate.reject(new Error("EBUSY: resource busy or locked, rename"));
    await host.settle(20);
    const { values } = host.api.get("decision", id);
    assert.equal(host.load("orbit-decisions/src/vote-view.js").localDate(values.closesAt), "2031-05-06");
  });

  it("an option added before Save keeps the ID it was saved with when the form is saved again", async t => {
    const { host, id, child } = await openVote(t), gate = host.device.holdNextWrite();
    host.click(child.editButton);
    host.click(child.editEl.querySelectorAll("button").find(button => button.textContent === "Add option"));
    host.type(child.editing.rows[2].input, " Third approach ");
    host.click(child.editSaveButton);
    await host.settle();
    host.type(child.editing.rows[2].input, "Third approach, reworded");
    host.type(child.titleInput, "Which of the three?");
    gate.resolve();
    await host.settle(20);
    const saved = host.api.get("decision", id).values.options;
    assert.deepEqual(saved.map(option => option.label), ["First approach", "Second approach", "Third approach"]);
    host.click(child.editSaveButton);
    await host.settle(20);
    const { options, title } = host.api.get("decision", id).values;
    assert.deepEqual(options, [saved[0], saved[1], { id: saved[2].id, label: "Third approach, reworded" }]);
    assert.equal(title, "Which of the three?");
    assert.equal(child.titleInput.hidden, true);
  });

  for (const name of ["context", "question"]) it(`a ${name} whose Save fails stays in its form, also when Cancel was pressed while it ran`, async t => {
    const { host, child } = await openVote(t), field = FIELDS[name], gate = host.device.holdNextWrite();
    field.write(host, child, "First words");
    field.save(host, child);
    await host.settle();
    field.write(host, child, "First words and more");
    host.click(action(child.root, name === "context" ? "cancel-context" : "cancel-edit"));
    gate.reject(new Error("EBUSY: resource busy or locked, rename"));
    await host.settle(20);
    assert.deepEqual([field.saved(host), field.read(child)], [field.before, "First words and more"]);
    field.save(host, child);
    await host.settle(20);
    assert.equal(field.saved(host), "First words and more");
  });
});

describe("Cancel and Escape after a save that failed", () => {
  const LOCKED = () => new Error("EBUSY: resource busy or locked, rename");
  const FAILURES = {
    "while the account could not be read": async ({ host, gate }) => { host.device.as(""); await redraw(host, "orbit-identity:changed"); gate.resolve(); },
    "after the vote had moved to another window": async ({ t, host, mounted, gate }) => {
      const editDraft = mounted.editDraft();
      mounted.destroy();
      const second = host.plugin.mountDecisionDetail(host.doc.body.appendChild(host.doc.createElement("div")), DECISION_ID, { editDraft });
      t.after(() => second.destroy());
      gate.reject(LOCKED());
      return second.child;
    },
  };
  const LEAVES = {
    Cancel: (host, child, name) => host.click(action(child.root, name === "context" ? "cancel-context" : "cancel-edit")),
    Escape: (host, child, name) => {
      (name === "context" ? child.rationaleInput.editor.input : child.titleInput).focus();
      host.app.keymap.stack.at(-1).keys.find(entry => entry.key === "Escape").handler();
    },
  };
  for (const name of ["context", "question"]) for (const [when, fail] of Object.entries(FAILURES)) for (const [way, leave] of Object.entries(LEAVES)) it(`${way} closes the ${name} ${when}`, async t => {
    const { host, mounted, child } = await openVote(t, { embedded: true }), field = FIELDS[name], gate = host.device.holdNextWrite();
    field.write(host, child, "First words");
    field.save(host, child);
    await host.settle();
    leave(host, child, name);
    assert.equal(field.read(child), "First words", "that save still runs");
    const shown = await fail({ t, host, mounted, gate }) || child;
    await host.settle(20);
    assert.equal(field.read(shown), "First words");
    leave(host, shown, name);
    assert.deepEqual([field.read(shown), field.saved(host)], [null, field.before]);
  });
});

describe("an option that the owner removes while it is ticked", () => {
  const OPTIONS = [{ id: "a", label: "First" }, { id: "b", label: "Second" }, { id: "c", label: "Third" }], values = { options: OPTIONS, mode: "multiple" };
  const removeSecond = host => pull(host, { options: OPTIONS.filter(option => option.id !== "b") });
  const ticked = child => [...child.optionElements].filter(([, view]) => view.control.getAttribute("aria-checked") === "true").map(([id]) => id);
  const tick = (host, child, ...ids) => { for (const id of ids) host.click(child.optionElements.get(id).control); };
  const told = child => child.ballotEl.textContent.split("The vote changed, so nothing was submitted").length - 1;

  for (const [what, other, save] of [["a written answer", "other", child => child.saveButton], ["another tick", "c", child => child.saveAgainButton]]) it(`leaves with its tick, and Save sends ${what} that is still there`, async t => {
    const { host, child } = await openVote(t, { values });
    tick(host, child, "b", other);
    if (other === "other") host.type(child.otherInput.editor.input, "My view");
    await removeSecond(host);
    assert.deepEqual([ticked(child), told(child)], [[other], 1]);
    host.click(save(child));
    await host.settle(20);
    assert.deepEqual([host.api.get("ballot", KEY)?.values.choices, ticked(child), told(child)], [[other], [other], 0]);
  });

  it("is told to a voter who had ticked nothing else, and the next tick is saved as usual", async t => {
    const { host, modal, child } = await openVote(t, { values });
    tick(host, child, "b");
    await removeSecond(host);
    assert.deepEqual([ticked(child), told(child), child.saveAgainButton.hidden, modal.pane.editDraft()], [[], 1, true, null]);
    tick(host, child, "c");
    child.flushBallot();
    await host.settle(12);
    assert.deepEqual([host.api.get("ballot", KEY).values.choices, told(child)], [["c"], 0]);
  });

  it("brings the saved ballot back when it was the only new tick, and nothing withdraws that ballot", async t => {
    const { host, id, modal, child } = await openVote(t, { values });
    await host.ballot(id, ["a"]);
    await redraw(host);
    tick(host, child, "a", "b");
    assert.deepEqual(ticked(child), ["b"]);
    await removeSecond(host);
    assert.deepEqual([ticked(child), told(child), child.saveAgainButton.hidden, modal.pane.editDraft()], [["a"], 1, true, null]);
    modal.close();
    await host.settle(20);
    assert.deepEqual([host.api.get("ballot", KEY).values.choices, host.api.get("ballot", KEY).values.withdrawn], [["a"], false]);
  });

  it("leaves while a save with it still runs: that save writes nothing, the voter is told once, and what is left can be saved again", async t => {
    for (const [mode, others, left] of [["multiple", ["c"], ["c"]], ["single", [], ["a"]]]) for (const fails of [false, true]) {
      const { host, id, child } = await openVote(t, { values: { ...values, mode } });
      if (mode === "single") { await host.ballot(id, ["a"]); await redraw(host); }
      const gate = host.device.holdNextWrite(), before = host.api.get("ballot", KEY)?.heads;
      tick(host, child, "b", ...others);
      child.flushBallot();
      await host.settle();
      await removeSecond(host);
      if (fails) gate.reject(new Error("EBUSY: resource busy or locked, rename")); else gate.resolve();
      await host.settle(20);
      assert.deepEqual([host.api.get("ballot", KEY)?.heads, ticked(child), told(child), child.saveAgainButton.hidden], [before, left, 1, mode === "single"]);
      if (mode === "single") continue;
      host.click(child.saveAgainButton);
      await host.settle(20);
      assert.deepEqual(host.api.get("ballot", KEY)?.values.choices, left);
    }
  });

  it("is gone too when Undo opens the vote again after the option was removed, and the written answer beside it can be saved", async t => {
    const { host, modal, child } = await openVote(t, { values });
    tick(host, child, "b", "other");
    host.type(child.otherInput.editor.input, "My view");
    modal.close();
    await host.settle(12);
    await removeSecond(host);
    host.click(host.doc.querySelector('.orbit-ui-toast [data-action="toast-action"]'));
    await host.settle(12);
    const again = [...host.plugin.modals].at(-1);
    t.after(() => again.close());
    assert.deepEqual([ticked(again.child), FIELDS.answer.read(again.child), told(again.child)], [["other"], "My view", 1]);
    host.click(again.child.saveButton);
    await host.settle(20);
    assert.deepEqual([host.api.get("ballot", KEY)?.values.choices, FIELDS.answer.saved(host)], [["other"], "My view"]);
  });

  it("leaves a ballot that was saved with it as it is: it is void, nothing counts as unsaved, and closing the vote writes nothing", async t => {
    const { host, id, modal, child } = await openVote(t, { values });
    await host.ballot(id, ["b"]);
    await removeSecond(host);
    const { heads } = host.api.get("ballot", KEY);
    assert.match(child.ballotSaved.textContent, /Your vote is void/);
    assert.deepEqual([ticked(child), told(child), child.saveAgainButton.hidden, modal.pane.editDraft()], [[], 0, true, null]);
    modal.close();
    await host.settle(20);
    assert.deepEqual(host.api.get("ballot", KEY).heads, heads);
  });
});

describe("a vote that cannot be saved for a moment", () => {
  const OUTAGES = {
    "Orbit Identity is missing": host => { const slot = host.app.plugins.plugins["orbit-identity"]; slot.api = undefined; return () => { slot.api = host.api; }; },
    "the account cannot be read": host => { host.device.as(null); return () => host.device.as("alice"); },
    "the journal reports a problem": host => { const { errors } = host.api; host.api.errors = () => ["read failed"]; return () => { host.api.errors = errors; }; },
  };
  for (const [what, begin] of Object.entries(OUTAGES)) for (const [name, field] of Object.entries(FIELDS)) it(`while ${what}, the ${name} stays on screen, takes more words and can be saved afterwards`, async t => {
    const { host, child } = await openVote(t);
    field.write(host, child, "Two paragraphs");
    const end = begin(host);
    await redraw(host, "orbit-identity:changed");
    assert.equal(field.read(child), "Two paragraphs");
    field.write(host, child, "Two paragraphs and a third");
    field.save(host, child);
    await redraw(host, "orbit-identity:changed");
    assert.equal(host.device.counts.mutate, 0);
    end();
    await redraw(host, "orbit-identity:changed");
    assert.equal(field.read(child), "Two paragraphs and a third");
    field.save(host, child);
    await host.settle(12);
    assert.equal(field.saved(host), "Two paragraphs and a third");
  });

  it("the context editor says that its text is kept while it cannot be saved", async t => {
    const { host, child } = await openVote(t);
    FIELDS.context.write(host, child, "Two paragraphs");
    host.api.errors = () => ["read failed"];
    await redraw(host);
    assert.equal(child.contextSave.disabled, true);
    assert.match(child.contextEditor.textContent, /Your changes are kept in this view/);
  });
});

describe("a written answer that nobody has pressed Save answer for", () => {
  const leave = (host, child) => { child.ballotEl.dispatchEvent(new host.FakeEvent("focusout", { relatedTarget: host.doc.body })); return host.settle(12); };

  it("is not sent by a tick on another option, by leaving the ballot or by closing the vote", async t => {
    const { host, modal, child } = await openVote(t, { values: { mode: "multiple" } });
    FIELDS.answer.write(host, child, "Not ready yet");
    host.click(child.optionElements.get("b").control);
    await leave(host, child);
    assert.equal(child.dirtyLabel.textContent, "Not saved yet");
    modal.close();
    await host.settle(12);
    assert.equal(host.api.get("ballot", KEY), null);
  });

  it("stays on screen when the owner stops taking written answers, is never sent then, and goes when its author deletes it", async t => {
    for (const values of [{ mode: "single" }, { mode: "multiple" }]) {
      const { host, modal, child } = await openVote(t, { values, as: "alice" });
      FIELDS.answer.write(host, child, "Three lines");
      await pull(host, { allowOther: false });
      assert.equal(FIELDS.answer.read(child), "Three lines");
      assert.equal(child.saveButton.disabled, true);
      assert.match(child.dirtyLabel.textContent, /no longer takes a written answer/);
      host.click(child.optionElements.get("a").control);
      await leave(host, child);
      if (values.mode === "multiple") { host.click(child.saveAgainButton); await host.settle(12); }
      assert.deepEqual([host.api.get("ballot", KEY).values.choices, host.api.get("ballot", KEY).values.otherText], [["a"], ""]);
      assert.equal(FIELDS.answer.read(child), "Three lines");
      assert.ok(modal.pane.editDraft(), "it moves with the vote and is offered after closing");
      host.type(child.otherInput.editor.input, "");
      await redraw(host);
      assert.deepEqual([FIELDS.answer.read(child), modal.pane.editDraft()], [null, null]);
    }
  });

  it("can be sent again when the owner takes written answers again, also after another choice was saved in between, and is offered when the vote is closed", async t => {
    for (const mode of ["multiple", "single"]) {
      const { host, modal, child } = await openVote(t, { values: { mode } });
      FIELDS.answer.write(host, child, "Three lines");
      await pull(host, { allowOther: false });
      host.click(child.optionElements.get("a").control);
      if (mode === "multiple") host.click(child.saveAgainButton);
      await host.settle(12);
      assert.deepEqual(host.api.get("ballot", KEY).values.choices, ["a"]);
      await pull(host, { allowOther: true });
      assert.deepEqual([FIELDS.answer.read(child), child.saveButton.disabled, host.api.get("ballot", KEY).values.choices], ["Three lines", false, ["a"]]);
      assert.ok(modal.pane.editDraft());
      host.click(child.saveButton);
      await host.settle(12);
      assert.deepEqual([FIELDS.answer.saved(host), host.api.get("ballot", KEY).values.choices], ["Three lines", mode === "multiple" ? ["a", "other"] : ["other"]]);
    }
  });

  it("stays off when its author took the tick off before the owner closed and opened Other, and the next tick is saved as usual", async t => {
    for (const mode of ["multiple", "single"]) for (const sent of [false, true]) {
      const { host, child } = await openVote(t, { values: { mode } }), pick = option => host.click(child.optionElements.get(option).control);
      const ticked = () => [...child.optionElements].filter(([, { control }]) => control.getAttribute("aria-checked") === "true").map(([option]) => option);
      const rest = () => { child.flushBallot(); return host.settle(12); };
      FIELDS.answer.write(host, child, "Three lines");
      if (sent) { host.click(child.saveButton); await host.settle(12); }
      if (mode === "multiple") pick("other");
      pick("a");
      await rest();
      await pull(host, { allowOther: false });
      await pull(host, { allowOther: true });
      assert.deepEqual([ticked(), host.api.get("ballot", KEY).values.choices], [["a"], ["a"]], mode);
      pick("b");
      await rest();
      assert.deepEqual(host.api.get("ballot", KEY).values.choices, mode === "multiple" ? ["a", "b"] : ["b"]);
    }
  });

  it("stays on screen when voting ends, and can be sent once voting is open again", async t => {
    const { host, child } = await openVote(t);
    FIELDS.answer.write(host, child, "Three lines");
    await pull(host, { status: "closed", outcome: "a" });
    assert.deepEqual([FIELDS.answer.read(child), child.saveButton.disabled], ["Three lines", true]);
    await pull(host, { status: "open", outcome: "" });
    host.click(child.saveButton);
    await host.settle(12);
    assert.equal(FIELDS.answer.saved(host), "Three lines");
  });
});

describe("a vote that moves to another place on screen", () => {
  const remount = (host, mounted, id = DECISION_ID, options = {}) => {
    const editDraft = mounted.editDraft();
    mounted.destroy();
    const box = host.doc.createElement("div");
    host.doc.body.appendChild(box);
    return host.plugin.mountDecisionDetail(box, id, { editDraft, ...options });
  };

  it("takes the unsaved question, context and written answer with it and writes nothing by itself", async t => {
    const { host, mounted, child } = await openVote(t, { embedded: true });
    FIELDS.context.write(host, child, "Unsaved context");
    FIELDS.answer.write(host, child, "Unsaved answer");
    FIELDS.question.write(host, child, "Unsaved question");
    host.type(child.editing.rows[1].input, "  Unsaved option");
    const second = remount(host, mounted);
    t.after(() => second.destroy());
    await host.settle();
    for (const [name, field] of Object.entries(FIELDS)) assert.equal(field.read(second.child), `Unsaved ${name}`);
    assert.equal(second.child.editing.rows[1].input.value, "  Unsaved option");
    assert.equal(host.device.counts.mutate, 0);
    for (const field of [FIELDS.question, FIELDS.context, FIELDS.answer]) { field.save(host, second.child); await host.settle(12); }
    for (const [name, field] of Object.entries(FIELDS)) assert.equal(field.saved(host), `Unsaved ${name}`);
    assert.equal(second.editDraft(), null);
  });

  it("still knows which text its author began from", async t => {
    const { host, mounted, child } = await openVote(t, { embedded: true });
    FIELDS.context.write(host, child, "Written here");
    const laptop = host.another();
    await laptop.journal.refresh();
    await laptop.journal.mutate("decision", DECISION_ID, { rationale: "Written on the laptop" });
    await host.device.journal.refresh();
    const second = remount(host, mounted);
    t.after(() => second.destroy());
    assert.match(second.child.contextEditor.textContent, /Written on the laptop/);
    assert.equal(second.child.contextSave.disabled, true);
  });

  it("gives its text to no other vote and to no other account", async t => {
    const { device, as } = twoAccounts(), { host, mounted, child } = await openVote(t, { embedded: true, device, as: "bob" });
    await device.journal.mutate("decision", OTHER_DECISION_ID, decisionValues());
    FIELDS.context.write(host, child, "Private words of Bob");
    const other = remount(host, { editDraft: () => mounted.editDraft(), destroy() {} }, OTHER_DECISION_ID);
    assert.equal(FIELDS.context.read(other.child), null);
    other.destroy();
    device.as("alice");
    const second = remount(host, mounted);
    t.after(() => second.destroy());
    assert.equal(FIELDS.context.read(second.child), null);
    assert.doesNotMatch(second.child.root.textContent + second.child.rationaleInput.value, /Private/);
    await as(host, "bob");
    assert.equal(FIELDS.context.read(second.child), "Private words of Bob");
  });

  it("two places that got the same draft do not write into each other's text", async t => {
    const { host, mounted, child } = await openVote(t, { embedded: true });
    FIELDS.context.write(host, child, "Shared start");
    const second = remount(host, { editDraft: () => mounted.editDraft(), destroy() {} });
    t.after(() => second.destroy());
    FIELDS.context.write(host, second.child, "Continued there");
    await redraw(host);
    assert.equal(FIELDS.context.read(child), "Shared start");
  });

  it("a save that is under way when the vote moves is not taken for somebody else's change, and later words stay", async t => {
    for (const name of ["context", "question"]) {
      const { host, mounted, child } = await openVote(t, { embedded: true }), field = FIELDS[name], gate = host.device.holdNextWrite();
      field.write(host, child, "First words");
      field.save(host, child);
      await host.settle();
      const second = remount(host, mounted);
      t.after(() => second.destroy());
      if (name === "question") field.write(host, second.child, "First words and more");
      gate.resolve();
      await host.settle(20);
      await redraw(host);
      assert.equal(field.saved(host), "First words");
      assert.equal(actions(second.child.root, "keep-mine").length, 0);
      assert.equal(field.read(second.child), name === "question" ? "First words and more" : null);
    }
  });

  it("several choices that were just ticked are saved once and not called changed elsewhere", async t => {
    const { host, mounted, child } = await openVote(t, { embedded: true, values: { mode: "multiple" } });
    for (const id of ["a", "b"]) host.click(child.optionElements.get(id).control);
    const second = remount(host, mounted);
    t.after(() => second.destroy());
    await host.settle(12);
    await redraw(host);
    assert.deepEqual(host.api.get("ballot", KEY)?.values.choices, ["a", "b"]);
    assert.equal(host.device.counts.mutate, 1);
    assert.deepEqual([second.child.ballotStatus.textContent, second.child.saveAgainButton.hidden, second.child.ballotSaved.textContent], ["", true, "You voted: First approach, Second approach"]);
  });

  it("the details dialog opens with the draft it is given", async t => {
    const { host, mounted, child } = await openVote(t, { embedded: true });
    FIELDS.question.write(host, child, "Unsaved question");
    assert.equal(host.plugin.openDecision(DECISION_ID, { editDraft: mounted.editDraft() }), true);
    const modal = [...host.plugin.modals][0];
    t.after(() => modal.close());
    assert.equal(FIELDS.question.read(modal.child), "Unsaved question");
  });
});

describe("the forms of an open vote on one screen", () => {
  it("opening the edit form keeps an unsaved context", async t => {
    const { host, child } = await openVote(t);
    FIELDS.context.write(host, child, "Unsaved context");
    host.click(child.editButton);
    host.click(action(child.editActions, "cancel-edit"));
    assert.equal(FIELDS.context.read(child), "Unsaved context");
  });

  it("a change of language keeps every unsaved text and the date chosen for a reopening", async t => {
    const { host, child } = await openVote(t, { values: { status: "closed", outcome: "a", closesAt: new Date(Date.now() - 30 * 86400000).toISOString() } });
    child.startReopen();
    child.reopenDate.value = "2031-05-06";
    child.reopenDate.dispatchEvent(new host.FakeEvent("change"));
    child.reopenTime.value = "10:30";
    child.reopenTime.dispatchEvent(new host.FakeEvent("change"));
    await speak(host, "zh-CN");
    assert.deepEqual([child.reopenDate?.value, child.reopenTime?.value], ["2031-05-06", "10:30"]);
    const other = await openVote(t);
    for (const [name, field] of Object.entries(FIELDS)) if (name !== "question") field.write(other.host, other.child, `Unsaved ${name}`);
    await speak(other.host, "zh-CN");
    for (const [name, field] of Object.entries(FIELDS)) if (name !== "question") assert.equal(field.read(other.child), `Unsaved ${name}`);
  });

  it("Escape and Mod+Enter belong to an embedded vote only while the focus is in it, so a key pressed in a note neither cancels nor saves an edit", async t => {
    const { host, child } = await openVote(t, { embedded: true }), { keymap } = host.app;
    const note = host.doc.createElement("textarea");
    host.doc.body.appendChild(note);
    for (const name of ["context", "question"]) {
      FIELDS[name].write(host, child, `Unsaved ${name}`);
      assert.ok(keymap.stack.length > 0);
      note.focus();
      assert.equal(keymap.stack.length, 0);
      await redraw(host);
      assert.equal(keymap.stack.length, 0, "a redraw in the background does not take the keys back");
      assert.equal(FIELDS[name].read(child), `Unsaved ${name}`);
    }
    child.titleInput.focus();
    assert.equal(keymap.stack.at(-1).keys.find(entry => entry.key === "Escape").handler(), false);
    assert.equal(FIELDS.question.read(child), null);
    assert.equal(FIELDS.context.read(child), "Unsaved context");
  });
});
