"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { fire } = require("./helpers/board-test-env.cjs");
const { realServiceFixture } = require("./helpers/real-service.cjs");

const MENTION = "@alice @bob prepare slides ^orbit-11111111-1111-4111-8111-111111111111\n";

async function scene(t) {
  const f = await realServiceFixture({ notes: { "Notes/Plan.md": MENTION } }), sent = [];
  f.app.plugins.plugins["orbit-notify"] = { api: { version: 1, notices: () => ({ actor: "alice", items: [] }), postNotice: async payload => { sent.push(payload); } } };
  t.after(async () => {
    for (const modal of [...f.plugin.modals]) modal.discard?.();
    await f.settle();
    await f.cleanup();
  });
  const last = () => [...f.plugin.modals].at(-1);
  return {
    ...f, sent, last, fire,
    signIn: async login => { f.identityApi.getActor = () => login; f.app.workspace.trigger("orbit-identity:changed"); await f.settle(); },
    type: (input, text) => { input.focus(); input.value = text; fire(input, "input"); },
    mention: () => f.plugin.snapshot().tasks.find(task => task.nativeKind === "mention"),
    offers: () => [...f.doc.body.querySelectorAll('[data-action="toast-action"]')].filter(node => !node.closest(".is-leaving")),
    said: () => [...f.notices, f.view.statusText.textContent].join("\n"),
    titles: () => f.service.list().filter(task => task.nativeKind !== "mention").map(task => task.values.title),
  };
}

const wordsIn = root => [root.textContent, ...[...root.querySelectorAll("input, textarea")].map(field => field.value)].join("\n");
const DIALOGS = {
  "New task": {
    open: s => s.plugin.openNewTask(),
    write(s, d, words) { s.type(d.fields.title.el, words); d.setField("description", `${words}, at length`); s.type(d.childrenBox.querySelector(".orbit-board-new-child input"), `${words}, first step`); },
    read: d => [d.rawField("title"), d.rawField("description"), d.childInput.value],
    saved: s => s.titles(),
  },
  "Edit task": {
    async open(s) { const { id } = await s.createTask({ title: "Known title" }); new s.taskModalsModule.TaskEditorModal(s.plugin, s.shown(id)).open(); },
    write: (s, d, words) => s.type(d.fields.title.el, words),
    read: d => [d.rawField("title")],
    saved: s => s.titles().filter(title => title !== "Known title"),
  },
  "Convert to task": {
    open: s => { void s.plugin.promote(s.mention()); },
    write: (s, d, words) => s.type(d.fields.title.el, words),
    read: d => [d.rawField("title")],
    saved: s => s.titles(),
  },
  "New notice": {
    open: s => s.view.composeNotice(),
    write(s, d, words) { s.type(d.title, words); s.type(d.body, `${words}, at length`); },
    read: d => [d.title.value, d.body.value],
    saved: s => s.sent.map(notice => notice.title),
  },
  "Save a shared view": {
    open: s => new s.modalsModule.SaveViewModal(s.plugin, s.view).open(),
    write: (s, d, words) => s.type(d.name, words),
    read: d => [d.name.value],
  },
  "Scan scope": {
    open: s => new s.modalsModule.ScopeModal(s.plugin).open(),
    write: (s, d, words) => s.type(d.contentEl.querySelector("textarea"), words),
    read: d => [d.contentEl.querySelector("textarea").value],
  },
};

for (const [name, { open, write, read, saved }] of Object.entries(DIALOGS)) {
  test(`${name} shows what one account typed to that account only, and gives it back with the account`, async t => {
    const s = await scene(t);
    await open(s);
    const dialog = s.last();
    write(s, dialog, "Private words");
    const typed = read(dialog);
    await s.signIn("");
    assert.match(wordsIn(dialog.contentEl), /Private words/, "an account that cannot be read for a moment changes nothing");
    await s.signIn("bob");
    assert.doesNotMatch(wordsIn(dialog.contentEl), /Private words/);
    assert.match(dialog.contentEl.textContent, /@alice/, "the next account reads whose dialog it is");
    assert.ok(!dialog.primary || !dialog.contentEl.contains(dialog.primary), "nor can it save, also not with the keyboard");
    await s.signIn("alice");
    assert.deepEqual(read(dialog), typed);
    if (!saved) return;
    assert.deepEqual(saved(s), []);
    if (dialog.form) s.fire(dialog.form, "submit");
    else dialog.primary.click();
    await s.settle();
    assert.ok(dialog.disposed, dialog.live?.textContent);
    assert.ok(saved(s).includes("Private words"));
  });
}

for (const name of ["New task", "Edit task", "Convert to task", "New notice"]) {
  test(`${name} that the next account closes keeps the words for their author, and Undo waits as long as it takes`, async t => {
    const s = await scene(t), { open, write, read } = DIALOGS[name];
    await open(s);
    const dialog = s.last();
    write(s, dialog, "Private words");
    const typed = read(dialog);
    await s.signIn("bob");
    dialog.close();
    await s.settle();
    const [offer] = s.offers();
    assert.ok(offer);
    assert.ok(offer.closest("[data-lasting]"), "the author is not there to press Undo within ten seconds");
    assert.doesNotMatch(wordsIn(s.doc.body), /Private words/);
    assert.ok(s.plugin.hasUnsavedWork());
    offer.click();
    await s.settle();
    assert.equal(s.plugin.modals.size, 0, "the next account cannot bring them back");
    await s.signIn("alice");
    s.offers().at(-1).click();
    await s.settle();
    assert.deepEqual(read(s.last()), typed);
    assert.equal(s.offers().length, 0);
  });
}

test("a save that fails after the next account has closed the dialog gives the words back to their author, however late", async t => {
  const s = await scene(t), { promote } = s.service;
  let fail;
  const held = new Promise((_, reject) => { fail = () => reject(new Error("EBUSY")); });
  s.service.promote = () => held;
  void s.plugin.promote(s.mention());
  const dialog = s.last();
  s.type(dialog.fields.title.el, "Private words");
  s.fire(dialog.form, "submit");
  await s.settle();
  await s.signIn("bob");
  dialog.close();
  await s.settle();
  assert.equal(s.offers().length, 0, "nothing is offered while the save may still succeed");
  fail();
  await s.settle();
  s.service.promote = promote;
  assert.ok(s.offers()[0]?.closest("[data-lasting]"));
  assert.doesNotMatch(wordsIn(s.doc.body), /Private words/);
  await s.signIn("alice");
  s.offers()[0].click();
  await s.settle();
  assert.equal(s.last().rawField("title"), "Private words");
  assert.deepEqual(s.titles(), []);
});

test("Undo never puts the words into a Convert to task dialog that another account opened", async t => {
  const s = await scene(t);
  void s.plugin.promote(s.mention());
  s.type(s.last().fields.title.el, "Private words");
  s.last().close();
  await s.settle();
  await s.signIn("bob");
  void s.plugin.promote(s.mention());
  await s.settle();
  const theirs = s.last();
  await s.signIn("alice");
  s.offers().at(-1).click();
  await s.settle();
  assert.match(s.said(), /open in another dialog|另一个窗口/);
  await s.signIn("bob");
  assert.doesNotMatch(wordsIn(theirs.contentEl), /Private words/);
  theirs.close();
  await s.signIn("alice");
  s.offers().at(-1).click();
  await s.settle();
  assert.equal(s.last().rawField("title"), "Private words");
});

test("a dialog whose save ends while another account is signed in closes, or says what was created, and never shows its fields again", async t => {
  for (const pinned of [true, false]) {
    const s = await scene(t), { promote } = s.service;
    let release;
    const held = new Promise(resolve => { release = resolve; });
    s.service.promote = async (id, values, options) => {
      const task = await promote.call(s.service, id, values, options);
      if (!pinned) options.notes.push("The source changed.");
      await held;
      return task;
    };
    void s.plugin.promote(s.mention());
    const dialog = s.last();
    s.type(dialog.fields.title.el, "Shared by now");
    s.fire(dialog.form, "submit");
    await s.settle();
    await s.signIn("bob");
    release();
    await s.settle();
    assert.deepEqual(s.titles(), ["Shared by now"]);
    assert.equal(dialog.disposed, pinned);
    await s.signIn("alice");
    assert.ok(!dialog.contentEl.contains(dialog.form), "a task that exists is not offered for creation again");
    assert.equal(s.offers().length, 0);
  }
});

test("Task details show a label that is still being typed to the account that types it only, also after they moved", async t => {
  const s = await scene(t), task = await s.createTask({ title: "Launch", labels: ["web"] });
  const inDialog = options => { new s.taskModalsModule.TaskDetailModal(s.plugin, task.id, options).open(); return s.last().pane; };
  const inBoard = () => { s.view.openDetail("task", task.id); return s.view.activeDetail.pane; };
  for (const [show, move] of [[inDialog, pane => { const pickerDrafts = pane.pickerDrafts(); s.last().close(); return inDialog({ pickerDrafts }); }], [inBoard, inBoard]]) {
    let pane = show();
    const field = () => pane.pickers.labels.querySelector("input");
    s.type(field(), "private lab");
    await s.signIn("bob");
    assert.equal(field().value, "");
    s.type(field(), "bob's");
    pane = move(pane);
    assert.equal(field().value, "bob's");
    await s.signIn("alice");
    assert.equal(field().value, "private lab");
    await s.signIn("bob");
    assert.equal(field().value, "bob's");
    await s.signIn("alice");
    for (const modal of [...s.plugin.modals]) modal.close();
  }
});
