"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { dialogHost, DECISION_ID } = require("./helpers/dialogs-host.cjs");

function liveEditorStub(counts) {
  return {
    createLiveEditor(_app, parent, options = {}) {
      counts.editors += 1;
      const doc = parent.ownerDocument, el = doc.createElement("div"), input = doc.createElement("textarea");
      el.className = `orbit-live-editor ${options.className || ""}`;
      el.appendChild(input);
      parent.appendChild(el);
      let value = String(options.value || "");
      input.value = value;
      input.addEventListener("input", () => { value = input.value; options.onChange?.(value); });
      return { el, input, options, native: false, disabled: false, getValue: () => value, setValue: next => { value = String(next); input.value = value; }, focus: () => input.focus(), destroy: () => el.remove() };
    },
  };
}

const withEditors = () => dialogHost({ overrides: { "orbit-core/ui/live-editor.js": liveEditorStub } });

async function markdownReceived(host, source) {
  const { renderMarkdown } = host.load("orbit-decisions/src/ui.js");
  const parent = host.doc.createElement("div");
  renderMarkdown(new host.obsidian.Component(), parent, source, host.app);
  await host.settle();
  return parent.querySelector("p").textContent;
}

describe("decision dialog rendering", () => {
  it("a shared language change keeps raw edits, option IDs and one keymap until Save", async () => {
    const host = await dialogHost(), id = await host.decision(), modal = host.openDialog(id), child = modal.child;
    host.click(child.editButton);
    host.type(child.titleInput, "New question?");
    host.type(child.editing.rows[0].input, "  New first  ");
    host.type(child.editing.quorum, "");
    host.load("orbit-core/runtime/i18n.js").configureI18n({ language: "zh-CN" });
    host.app.workspace.trigger("orbit-language:changed");
    host.env.flushFrames();
    await host.settle();
    assert.equal(child.titleInput.value, "New question?");
    assert.equal(child.editing?.rows[0].input.value, "  New first  ");
    assert.equal(child.editing?.quorum.value, "");
    assert.equal(host.app.keymap.stack.length, 1);
    assert.equal(host.api.get("decision", id).history.length, 1);
    host.type(child.editing.quorum, "1");
    host.click(child.editSaveButton);
    await host.settle();
    const values = host.api.get("decision", id).values;
    assert.deepEqual([values.title, values.options[0].id, values.options[0].label], ["New question?", "a", "New first"]);
    assert.equal(host.app.keymap.stack.length, 0);
    modal.close();
  });

  for (const refused of [false, true]) it(`a language change while an edit is being saved ${refused ? "keeps an edit that is then refused" : "does not bring back an edit that is then saved"}`, async t => {
    const host = await dialogHost(), id = await host.decision(), modal = host.openDialog(id), child = modal.child;
    const day = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    t.after(() => modal.close());
    host.click(child.editButton);
    host.type(child.titleInput, "Mine");
    child.editing.deadline.value = day;
    const gate = host.device.holdNextWrite();
    host.click(child.editSaveButton);
    await host.settle();
    host.load("orbit-core/runtime/i18n.js").configureI18n({ language: "zh-CN" });
    host.app.workspace.trigger("orbit-language:changed");
    host.env.flushFrames();
    if (refused) {
      const laptop = host.another();
      await laptop.journal.refresh();
      await laptop.journal.mutate("decision", id, { title: "Theirs" });
    }
    gate.resolve();
    await host.settle(20);
    assert.equal(host.api.get("decision", id).values.title, refused ? "Theirs" : "Mine");
    assert.equal(child.root.classList.contains("is-editing"), refused);
    assert.equal(host.app.keymap.stack.length, refused ? 1 : 0);
    if (refused) {
      assert.deepEqual([child.titleInput.value, child.editing.deadline.value, child.editing.time.disabled], ["Mine", day, false]);
      assert.ok(child.editSaveButton.disabled);
    }
  });

  it("an embedded edit waits through a missing provider, missing vote and diagnostics without writing as a different maintainer", async () => {
    const host = await dialogHost(), id = await host.decision();
    const identity = host.app.plugins.plugins["orbit-identity"], { api } = host;
    const box = host.doc.createElement("div");
    host.doc.body.appendChild(box);
    const mounted = host.plugin.mountDecisionDetail(box, id), { child } = mounted;
    const refresh = () => { host.app.workspace.trigger("orbit-identity:changed"); host.env.flushFrames(); };
    host.click(child.editButton);
    host.type(child.titleInput, "Local title");
    host.type(child.editing.rows[0].input, "Local option");
    identity.api = undefined;
    refresh();
    assert.equal(child.editing?.rows[0].input.value, "Local option");
    host.type(child.titleInput, "Revised locally");
    assert.ok(child.editSaveButton.disabled);
    identity.api = { ...api, get: () => null };
    refresh();
    assert.ok(child.editSaveButton.disabled);
    identity.api = { ...api, errors: () => ["read failed"] };
    refresh();
    assert.ok(child.editSaveButton.disabled);
    identity.api = { ...api, isAdmin: () => true };
    host.device.as("bob");
    refresh();
    assert.ok(!child.editing || child.editSaveButton.disabled);
    assert.equal(api.get("decision", id).history.length, 1);
    host.device.as("alice");
    identity.api = api;
    refresh();
    assert.equal(child.titleInput.value, "Revised locally");
    assert.equal(child.editing?.rows[0].input.value, "Local option");
    assert.equal(child.editSaveButton.disabled, false);
    child.titleInput.focus();
    assert.equal(host.app.keymap.stack.length, 1);
    mounted.destroy();
    assert.equal(host.app.keymap.stack.length, 0);
  });

  it("remounting a vote keeps unsaved fields against the version they were begun from, not the newer vote", async () => {
    const host = await dialogHost(), id = await host.decision(), box = host.doc.createElement("div");
    host.doc.body.appendChild(box);
    const first = host.plugin.mountDecisionDetail(box, id);
    first.child.startEdit();
    host.type(first.child.titleInput, "Unsaved");
    host.type(first.child.editing.rows[1].input, "Second changed");
    const editDraft = first.editDraft();
    first.destroy();
    const d = host.api.get("decision", id);
    await host.api.mutate("decision", id, { title: "From elsewhere" }, { expectedHeads: d.heads });
    const second = host.plugin.mountDecisionDetail(box, id, { editDraft });
    assert.match(second.child.editing.effects.textContent, /From elsewhere/);
    assert.equal(second.child.titleInput.value, "Unsaved");
    assert.equal(second.child.editing.rows[1].input.value, "Second changed");
    await second.child.saveEdit();
    assert.match(second.child.editing.status.textContent, /changed elsewhere/);
    assert.equal(host.api.get("decision", id).values.title, "From elsewhere");
    second.child.cancelEdit();
    assert.equal(host.app.keymap.stack.length, 0);
    assert.ok(!second.editDraft());
    second.destroy();
  });

  it("opening a decision builds no Live Preview editor until the member opens the context editor or chooses Other", async () => {
    const host = await withEditors();
    await host.decision();
    const modal = host.openDialog(), child = modal.child;
    assert.equal(host.counts.editors, 0);
    host.click(child.contextButton);
    assert.equal(host.counts.editors, 1);
    assert.equal(child.contextEl.contains(child.rationaleInput.el), true);
    assert.equal(child.contextEditor.hidden, false);
    host.click(child.optionElements.get("other").control);
    await host.settle();
    assert.equal(host.counts.editors, 2);
    assert.equal(child.otherField.contains(child.otherInput.el), true);
    modal.close();
  });

  it("the context editor saves on Mod+Enter and cancels on Escape", async () => {
    const host = await withEditors();
    await host.decision();
    const modal = host.openDialog(), child = modal.child;
    host.click(child.contextButton);
    host.type(child.rationaleInput.editor.input, "Why we vote");
    child.rationaleInput.editor.options.onSubmit();
    await host.settle();
    assert.equal(host.api.get("decision", DECISION_ID).values.rationale, "Why we vote");
    host.click(child.contextButton);
    host.type(child.rationaleInput.editor.input, "Changed my mind");
    child.rationaleInput.editor.options.onEscape();
    assert.equal(child.editingContext, false);
    assert.equal(child.contextEditor.hidden, true);
    await host.settle();
    assert.equal(host.api.get("decision", DECISION_ID).values.rationale, "Why we vote");
    modal.close();
  });

  it("the written Other answer is saved with Mod+Enter", async () => {
    const host = await withEditors();
    await host.decision();
    const modal = host.openDialog(), child = modal.child;
    host.click(child.optionElements.get("other").control);
    await host.settle();
    host.type(child.otherInput.editor.input, "Tacos");
    child.otherInput.editor.options.onSubmit();
    await host.settle();
    const ballot = host.api.get("ballot", `${DECISION_ID}--alice`);
    assert.deepEqual(ballot.values.choices, ["other"]);
    assert.equal(ballot.values.otherText, "Tacos");
    modal.close();
  });

  it("a local answer stays editable when another device changes the ballot and only an explicit save replaces it", async () => {
    const host = await withEditors(), key = `${DECISION_ID}--alice`;
    await host.decision({ mode: "multiple" });
    const modal = host.openDialog(), child = modal.child;
    host.click(child.optionElements.get("other").control);
    host.type(child.otherInput.editor.input, "Local answer");
    host.click(child.optionElements.get("b").control);
    await host.ballot(DECISION_ID, ["other"], { otherText: "Updated elsewhere" });
    child.refresh();
    child.ballotEl.dispatchEvent(new host.FakeEvent("focusout"));
    await host.settle(12);
    assert.equal(child.otherInput.value, "Local answer");
    assert.match(child.dirtyLabel.textContent, /changed elsewhere/);
    assert.equal(host.api.get("ballot", key).values.otherText, "Updated elsewhere");
    host.click(child.saveButton);
    await host.settle(12);
    assert.equal(host.api.get("ballot", key).values.otherText, "Local answer");
    modal.close();
  });

  it("a plain question and plain option labels are drawn in the same task without the Markdown renderer", async () => {
    const host = await dialogHost();
    await host.decision();
    const modal = host.openDialog(), child = modal.child;
    assert.equal(child.titleEl.textContent, "Which approach?");
    assert.equal(child.optionElements.get("a").label.textContent, "First approach");
    assert.equal(host.counts.renders, 0);
    modal.close();
  });

  it("Markdown in a question still goes through the renderer", async () => {
    const host = await dialogHost();
    await host.decision({ title: "Use **bold** markers?" });
    const modal = host.openDialog();
    await host.settle();
    assert.equal(host.counts.renders, 1);
    assert.equal(modal.child.titleEl.textContent, "Use **bold** markers?");
    modal.close();
  });

  it("an event that changes nothing the dialog shows redraws no avatar and recomputes no delete count", async () => {
    const host = await dialogHost();
    await host.decision();
    await host.ballot(DECISION_ID, ["a"], { as: "bob" });
    await host.ballot(DECISION_ID, ["b"], { as: "carol" });
    const modal = host.openDialog(), child = modal.child;
    host.env.flushFrames();
    const persons = host.device.counts.persons;
    let deleteLabels = 0;
    const renderDeleteButton = child.renderDeleteButton;
    child.renderDeleteButton = function counted(...args) { deleteLabels += 1; return renderDeleteButton.apply(this, args); };
    for (const name of ["orbit-identity:changed", "orbit-collab:changed", "orbit-workspace:changed"]) {
      host.app.workspace.trigger(name);
      host.env.flushFrames();
    }
    assert.equal(host.device.counts.persons, persons);
    assert.equal(deleteLabels, 0);
    modal.close();
  });

  it("a ballot that arrives redraws the voters of its option only", async () => {
    const host = await dialogHost();
    await host.decision();
    await host.ballot(DECISION_ID, ["a"], { as: "bob" });
    const modal = host.openDialog(), child = modal.child;
    const persons = host.device.counts.persons;
    await host.ballot(DECISION_ID, ["b"], { as: "carol" });
    host.app.workspace.trigger("orbit-collab:changed");
    host.env.flushFrames();
    assert.deepEqual(child.optionElements.get("b").voters.querySelectorAll(".orbit-person").map(node => node.dataset.login), ["carol"]);
    assert.equal(host.device.counts.persons - persons, 1);
    modal.close();
  });

  it("a workspace layout change does not redraw the decision dialog", async () => {
    const host = await dialogHost();
    await host.decision();
    const modal = host.openDialog(), child = modal.child;
    let refreshes = 0;
    const refreshState = child.refreshState;
    child.refreshState = function counted(...args) { refreshes += 1; return refreshState.apply(this, args); };
    host.app.workspace.trigger("layout-change");
    host.env.flushFrames();
    assert.equal(refreshes, 0);
    modal.close();
  });

  it("a workspace change that names no record redraws nothing in the decision dialog, while a record change or an event without a payload does", async () => {
    const host = await dialogHost();
    await host.decision();
    const modal = host.openDialog(), child = modal.child;
    host.env.flushFrames();
    let refreshes = 0;
    const refresh = child.refresh;
    child.refresh = function counted(...args) { refreshes += 1; return refresh.apply(this, args); };
    const payload = records => ({ revision: 2, recordsRevision: 1, documentsRevision: 2, records, documents: { changed: ["Notes/Other.md"], removed: [] }, quarantine: [], diagnostics: [] });
    host.app.workspace.trigger("orbit-workspace:changed", payload({ changed: [], removed: [], headsOnly: [] }));
    host.env.flushFrames();
    assert.equal(refreshes, 0);
    host.app.workspace.trigger("orbit-workspace:changed", payload({ changed: ["task-1"], removed: [], headsOnly: [] }));
    host.env.flushFrames();
    assert.equal(refreshes, 1);
    host.app.workspace.trigger("orbit-workspace:changed", payload(null));
    host.env.flushFrames();
    assert.equal(refreshes, 2);
    host.app.workspace.trigger("orbit-workspace:changed");
    host.env.flushFrames();
    assert.equal(refreshes, 3);
    modal.close();
  });

  it("a held decision in details explains whether this device needs an update or a repair", async () => {
    const host = await dialogHost();
    host.api.held = () => ({ hold: "newer" });
    const modal = host.openDialog();
    assert.match(modal.child.bannerEl.textContent, /newer Orbit build/);
    host.api.held = () => ({ hold: "broken" });
    modal.child.refresh();
    assert.match(modal.child.bannerEl.textContent, /cannot be read on this device/);
    modal.close();
  });

  it("a decision that waits in older history stops showing that it loads once the load deadline passes, and shows itself when it arrives", async () => {
    const host = await dialogHost();
    let cold = true;
    host.api.isCold = (kind, id) => cold && kind === "decision" && id === DECISION_ID;
    const modal = host.openDialog(), child = modal.child;
    assert.equal(child.bannerEl.textContent, "Loading this decision from older history…");
    assert.equal(child.titleEl.textContent, "Loading decision");
    host.env.tick(15000);
    assert.equal(child.bannerEl.textContent, "This decision's older history could not be loaded: Loading took too long.");
    assert.equal(child.titleEl.textContent, "Decision unavailable");
    cold = false;
    await host.decision();
    host.app.workspace.trigger("orbit-collab:changed");
    host.env.flushFrames();
    assert.equal(child.titleEl.textContent, "Which approach?");
    assert.equal(child.bannerEl.hidden, true);
    modal.close();
  });

  it("reference-style, collapsed and shortcut remote images reach the renderer as their alt text, local ones and links stay", async () => {
    const host = await dialogHost();
    const received = await markdownReceived(host, [
      "![logo][remote] ![Remote][] ![remote] ![chart][local] [docs][remote]",
      "",
      "[remote]: https://tracker.example/pixel.png",
      "[local]: attachments/chart.png",
    ].join("\n"));
    const first = received.split("\n")[0];
    assert.equal(first.includes("![logo]"), false);
    assert.equal(first.includes("![Remote]"), false);
    assert.equal(first.includes("![remote]"), false);
    assert.equal(first.includes("![chart][local]"), true);
    assert.equal(first.includes("[docs][remote]"), true);
    assert.equal(first.startsWith("logo Remote remote "), true);
  });

  it("an image without a target never swallows a link later on its line", async () => {
    const host = await dialogHost();
    assert.equal(await markdownReceived(host, "![x] then [y](https://example.com/page)"), "![x] then [y](https://example.com/page)");
    assert.equal(await markdownReceived(host, "![track](https://tracker.example/p.png) and [y](https://example.com)"), "track and [y](https://example.com)");
  });
});
