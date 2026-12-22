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
