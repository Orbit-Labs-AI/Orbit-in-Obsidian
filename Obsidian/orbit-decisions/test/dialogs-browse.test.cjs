"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { dialogHost, deferred, DECISION_ID, OTHER_DECISION_ID, THIRD_DECISION_ID } = require("./helpers/dialogs-host.cjs");

const ACTION_DEADLINE_MS = 15000;
const VOTE_GRACE_MS = 120000;

async function browse({ decisions = [[DECISION_ID, {}], [OTHER_DECISION_ID, {}], [THIRD_DECISION_ID, {}]], prepare } = {}) {
  const host = await dialogHost();
  for (const [id, values] of decisions) await host.decision(values, id);
  await prepare?.(host);
  const { OpenDecisionModal } = host.load("orbit-decisions/src/modals.js");
  const opened = [];
  host.plugin.openDecision = (id, options) => { opened.push({ id, options }); return true; };
  const modal = new OpenDecisionModal(host.plugin);
  modal.open();
  const rowOf = id => modal.contentEl.querySelector(`.orbit-decisions-row[data-decision="${id}"]`);
  return { host, modal, opened, rowOf };
}

describe("browse decisions", () => {
  it("rows are list items whose actions are their own buttons, never buttons around buttons", async () => {
    const { modal, rowOf } = await browse();
    const row = rowOf(DECISION_ID);
    assert.equal(row.getAttribute("role"), "listitem");
    assert.equal(row.parentNode.getAttribute("role"), "list");
    assert.ok(row.querySelectorAll("button").length >= 3);
    for (const node of modal.contentEl.querySelectorAll("[role=\"button\"]")) assert.equal(node.querySelector("button"), null);
    modal.close();
  });

  it("a change to one decision redraws only its row in place and keeps keyboard focus on the focused row", async () => {
    const { host, modal, rowOf } = await browse();
    const first = rowOf(DECISION_ID), second = rowOf(OTHER_DECISION_ID);
    second.focus();
    let built = 0, filled = 0;
    const createRow = modal.createRow, fillRow = modal.fillRow;
    modal.createRow = function counted(...args) { built += 1; return createRow.apply(this, args); };
    modal.fillRow = function counted(...args) { filled += 1; return fillRow.apply(this, args); };
    await host.ballot(DECISION_ID, ["a"], { as: "carol" });
    await host.device.journal.mutate("decision", DECISION_ID, { priority: "urgent" });
    host.app.workspace.trigger("orbit-collab:changed");
    host.env.flushFrames();
    assert.equal(built, 0);
    assert.equal(filled, 1);
    assert.equal(rowOf(DECISION_ID), first);
    assert.equal(host.doc.activeElement, second);
    assert.equal(first.querySelector(".orbit-decisions-priority").textContent, "Urgent");
    modal.close();
  });

  it("an event that changes nothing builds or redraws no row", async () => {
    const { host, modal } = await browse();
    let filled = 0;
    const fillRow = modal.fillRow;
    modal.fillRow = function counted(...args) { filled += 1; return fillRow.apply(this, args); };
    host.app.workspace.trigger("orbit-identity:changed");
    host.env.flushFrames();
    assert.equal(filled, 0);
    modal.close();
  });

  it("folded groups build no rows and render no titles until they open, and opening twice draws each row once", async () => {
    const { host, modal, rowOf } = await browse({ decisions: [[DECISION_ID, { title: "Active **question**" }], [OTHER_DECISION_ID, { title: "Closed **question**", status: "closed", outcome: "a" }]] });
    await host.settle();
    const closed = modal.contentEl.querySelector("details[data-group=\"closed\"]");
    assert.equal(closed.open, false);
    assert.equal(rowOf(OTHER_DECISION_ID), null);
    assert.equal(host.counts.renders, 1);
    closed.open = true;
    closed.dispatchEvent(new host.FakeEvent("toggle"));
    await host.settle();
    assert.ok(rowOf(OTHER_DECISION_ID));
    assert.equal(host.counts.renders, 2);
    closed.open = false;
    closed.dispatchEvent(new host.FakeEvent("toggle"));
    closed.open = true;
    closed.dispatchEvent(new host.FakeEvent("toggle"));
    await host.settle();
    assert.equal(closed.querySelectorAll(".orbit-decisions-row").length, 1);
    assert.equal(host.counts.renders, 2);
    modal.close();
  });

  it("a review requested for a listed decision shows its chip as soon as the reviews change", async () => {
    let rows = [];
    const { host, modal, rowOf } = await browse({ prepare: host => { host.api.reviews = { version: 1, list: () => rows }; } });
    assert.equal(rowOf(DECISION_ID).querySelector(".orbit-decisions-review-chip"), null);
    rows = [{ decisionId: DECISION_ID, path: "Notes/Plan.md", title: "Plan", state: "in-review", round: 1, next: [], canReview: true }];
    host.app.workspace.trigger("orbit-reviews:changed");
    host.env.flushFrames();
    assert.ok(rowOf(DECISION_ID).querySelector(".orbit-decisions-review-chip"));
    modal.close();
  });

  it("rows open their decision on Enter and on a click outside their actions", async () => {
    const { host, modal, opened, rowOf } = await browse();
    const row = rowOf(DECISION_ID);
    host.click(row.querySelectorAll("button")[2]);
    await host.settle();
    assert.equal(opened.length, 0);
    host.click(row.querySelector(".orbit-decisions-row-title"));
    await host.settle();
    assert.deepEqual(opened.map(entry => entry.id), [DECISION_ID]);
    const again = await browse();
    again.host.key(again.rowOf(OTHER_DECISION_ID), "Enter");
    await again.host.settle();
    assert.deepEqual(again.opened.map(entry => entry.id), [OTHER_DECISION_ID]);
    modal.close();
  });

  it("loading older decisions marks its row busy, and the indicator ends with an error when the load never settles", async () => {
    const never = deferred();
    const { host, modal } = await browse({ prepare: host => {
      host.api.coldTopics = () => ({ count: 4 });
      host.api.thaw = () => never.promise;
    } });
    const older = modal.contentEl.querySelector("[data-action=\"load-older\"]");
    assert.equal(older.hidden, false);
    assert.equal(older.textContent, "Show 4 older decisions");
    host.click(older);
    await host.settle();
    assert.equal(older.classList.contains("is-pressed"), true);
    host.env.tick(ACTION_DEADLINE_MS);
    await host.settle();
    assert.equal(older.classList.contains("is-pressed"), false);
    assert.equal(older.querySelector(".orbit-ui-spinner"), null);
    assert.equal(modal.feedback.dataset.kind, "error");
    assert.equal(modal.feedback.textContent, "Loading took too long.");
    modal.close();
  });

  it("a vote that ends during sleep shows as ended in the card, dialog, list and history within fifteen waking minutes", async t => {
    const { createClock } = await import("../../orbit-testkit/clock.mjs");
    const clock = createClock({ now: "2026-12-01T22:00:00Z" }), minute = 60000;
    clock.install(t);
    const { host, modal } = await browse({
      decisions: [[DECISION_ID, { closesAt: "2026-12-02T08:00:00.000Z" }]],
      prepare: host => host.ballot(DECISION_ID, ["a"], { as: "bob" }),
    });
    const { DecisionCardChild } = host.load("orbit-decisions/src/card.js"), box = host.doc.createElement("div");
    host.doc.body.appendChild(box);
    const card = new DecisionCardChild(box, host.plugin, DECISION_ID);
    card.load();
    const dialog = host.openDialog(DECISION_ID);
    const history = await host.load("orbit-core/collab/trajectory.js").openDecisionHistory(host.app, DECISION_ID);
    const close = () => { card.unload(); modal.close(); dialog.close(); history.close(); };
    try {
      await clock.advance(20 * minute);
      const states = () => [card.root.dataset.state, card.voteButton.hidden, dialog.child.canVote, modal.votes.get(DECISION_ID).phase, history.value?.state?.phase];
      assert.deepEqual(states(), ["open", false, true, "voting", "voting"]);
      clock.sleepComputer(11 * 60 * minute);
      await clock.advance(15 * minute);
      assert.deepEqual(states(), ["closed", true, false, "ended", "ended"]);
    } finally { close(); }
    assert.ok(!clock.pending().some(task => task.waitMs > 0));
  });

  it("the list redraws when a vote's grace period ends, and closing the dialog clears that timer", async () => {
    const scheduled = [], cleared = [];
    const setTimer = globalThis.setTimeout, clearTimer = globalThis.clearTimeout;
    globalThis.setTimeout = (callback, delay) => { const handle = { callback, delay }; scheduled.push(handle); return handle; };
    globalThis.clearTimeout = handle => { if (handle) cleared.push(handle); };
    try {
      const closesAt = new Date(Date.now() - 30000).toISOString();
      const { modal } = await browse({ decisions: [[DECISION_ID, { closesAt }]] });
      const timer = scheduled.find(handle => Math.abs(handle.delay - (Date.parse(closesAt) + VOTE_GRACE_MS - Date.now())) < 2000);
      assert.ok(timer);
      modal.close();
      assert.ok(cleared.includes(timer));
    } finally {
      globalThis.setTimeout = setTimer;
      globalThis.clearTimeout = clearTimer;
    }
  });

  it("a decision whose page went to the archive shows the page's Archive chip in its row, and Restored once the page comes back", async () => {
    const ARCHIVED = "Archive/2026-12-01-周会/会议/周会.md", BACK = "会议/周会.md";
    let files = [ARCHIVED], placed = ARCHIVED, operations = [];
    const { host, modal, rowOf } = await browse({ prepare: async host => {
      host.plugin.homes = { ids: () => new Map([[DECISION_ID, [placed]]]) };
      host.app.vault.getAbstractFileByPath = target => (files.includes(target) ? { path: target } : null);
      host.api.references = { version: 1, linkState: () => "live", operations: () => operations };
    } });
    const stateOf = id => rowOf(id).querySelector(".orbit-document-state");
    assert.equal(stateOf(DECISION_ID).dataset.documentState, "archived");
    assert.equal(stateOf(DECISION_ID).textContent, "Archive");
    assert.equal(stateOf(OTHER_DECISION_ID), null);
    files = [BACK]; placed = BACK;
    operations = [{ action: "restore", state: "applied", at: new Date(Date.now() - 60000).toISOString(), actor: "alice", documents: [{ path: BACK, to: "", documentId: "" }] }];
    host.app.workspace.trigger("orbit-references:changed");
    host.env.flushFrames();
    assert.equal(stateOf(DECISION_ID).dataset.documentState, "restored");
    assert.equal(stateOf(DECISION_ID).textContent, "Restored");
    modal.close();
  });

  it("the decision's dialog shows its page's state beside its status, and a linked page that was deleted says Deleted", async () => {
    const PAGE = "Archive/2026-12-01-x/产品/投票.md", GONE = "产品/删掉的页.md";
    const host = await dialogHost();
    host.device.journal.team = () => ({ decisionFormat: 2, tieBreaker: "" });
    await host.decision({ links: [{ kind: "page", target: GONE, relation: "link" }] });
    host.plugin.homes = { ids: () => new Map([[DECISION_ID, [PAGE]]]) };
    host.app.vault.getAbstractFileByPath = target => (target === PAGE ? { path: target } : null);
    host.api.references = { version: 1, linkState: target => (target === GONE ? "deleted" : "live"), operations: () => [] };
    const modal = host.openDialog();
    await host.settle();
    const chip = modal.contentEl.querySelector(".orbit-decisions-chips .orbit-document-state");
    assert.equal(chip?.dataset.documentState, "archived");
    assert.equal(chip.getAttribute("aria-label"), `Page archived: ${PAGE}`);
    const link = modal.contentEl.querySelector(".orbit-decisions-link-row .orbit-document-state");
    assert.equal(link?.dataset.documentState, "deleted");
    modal.close();
  });

  it("a vote that this device holds unread keeps the decision's result open, and the dialog and the card say so", async () => {
    const host = await dialogHost();
    await host.decision({});
    await host.ballot(DECISION_ID, ["a"], { as: "bob" });
    host.api.held = () => ({ records: [{ kind: "ballot", id: `${DECISION_ID}--carol`, hold: "newer", reason: "newer" }] });
    const modal = host.openDialog();
    await host.settle();
    const notes = [...modal.contentEl.querySelectorAll(".orbit-decisions-tally-text")].map(node => node.textContent);
    assert.ok(notes.includes("One vote cannot be read on this device; the result waits for it."), JSON.stringify(notes));
    const { voteState } = host.load("orbit-decisions/src/vote-view.js");
    const state = voteState(host.api, host.api.get("decision", DECISION_ID));
    assert.equal(state.tally.held, 1);
    assert.equal(state.tally.result.incomplete, true);
    modal.close();
  });
});
