"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { decisionHost, blockOf, deferred, DECISION_ID, OTHER_DECISION_ID, THIRD_DECISION_ID, MINUTE, HOUR } = require("./helpers/decision-host.cjs");

const ACTION_DEADLINE_MS = 15000;
const VOTE_GRACE_MS = 120000;

async function movePage(host, from, to, state) {
  await host.movePage(from, to);
  host.api.documentLifecycle = { version: 1, status: path => (path === from ? { state, path: to } : { state: "live", path }), history: () => [], deletedPaths: () => [] };
}

async function browse(t, { decisions = [[DECISION_ID, {}], [OTHER_DECISION_ID, {}], [THIRD_DECISION_ID, {}]], prepare, ...options } = {}) {
  const host = await decisionHost(t, options), { plugin } = host, opened = [];
  for (const [id, values] of decisions) await host.decision(typeof values === "function" ? values(host) : values, id);
  await prepare?.(host);
  const { OpenDecisionModal } = host.source("orbit-decisions/src/modals.js"), modal = new OpenDecisionModal(plugin), { openDecision } = plugin;
  plugin.openDecision = (id, shown) => { opened.push({ id, options: shown }); return openDecision.call(plugin, id, shown); };
  modal.open();
  const rowOf = id => modal.contentEl.querySelector(`.orbit-decisions-row[data-decision="${id}"]`);
  return { host, modal, opened, rowOf };
}

describe("browse decisions", () => {
  it("rows are list items whose actions are their own buttons, never buttons around buttons", async t => {
    const { modal, rowOf } = await browse(t);
    const row = rowOf(DECISION_ID);
    assert.equal(row.getAttribute("role"), "listitem");
    assert.equal(row.parentNode.getAttribute("role"), "list");
    assert.ok(row.querySelectorAll("button").length >= 3);
    for (const node of modal.contentEl.querySelectorAll("[role=\"button\"]")) assert.ok(!node.querySelector("button"));
  });

  it("a change to one decision redraws only its row in place and keeps keyboard focus on the focused row", async t => {
    const { host, modal, rowOf } = await browse(t);
    const first = rowOf(DECISION_ID), second = rowOf(OTHER_DECISION_ID);
    second.focus();
    let built = 0, filled = 0;
    const createRow = modal.createRow, fillRow = modal.fillRow;
    modal.createRow = function counted(...args) { built += 1; return createRow.apply(this, args); };
    modal.fillRow = function counted(...args) { filled += 1; return fillRow.apply(this, args); };
    await host.ballot(DECISION_ID, ["a"], { as: "carol" });
    await host.device.journal.mutate("decision", DECISION_ID, { priority: "urgent" });
    await host.changed();
    assert.equal(built, 0);
    assert.equal(filled, 1);
    assert.equal(rowOf(DECISION_ID), first);
    assert.ok(host.doc.activeElement === second);
    assert.equal(first.querySelector(".orbit-decisions-priority").textContent, "Urgent");
  });

  it("an event that changes nothing builds or redraws no row", async t => {
    const { host, modal } = await browse(t);
    let filled = 0;
    const fillRow = modal.fillRow;
    modal.fillRow = function counted(...args) { filled += 1; return fillRow.apply(this, args); };
    await host.changed("orbit-identity:changed");
    assert.equal(filled, 0);
  });

  it("folded groups build no rows and render no titles until they open, and opening twice draws each row once", async t => {
    const { host, modal, rowOf } = await browse(t, { decisions: [[DECISION_ID, { title: "Active **question**" }], [OTHER_DECISION_ID, { title: "Closed **question**", status: "closed", outcome: "a" }]] });
    await host.settle();
    const closed = modal.contentEl.querySelector("details[data-group=\"closed\"]");
    assert.equal(closed.open, false);
    assert.equal(rowOf(OTHER_DECISION_ID), null);
    assert.equal(host.renders.length, 1);
    await host.unfold(closed);
    assert.ok(rowOf(OTHER_DECISION_ID));
    assert.equal(host.renders.length, 2);
    host.click(closed.querySelector("summary"));
    await host.settle();
    assert.equal(closed.open, false);
    await host.unfold(closed);
    assert.equal(closed.querySelectorAll(".orbit-decisions-row").length, 1);
    assert.equal(host.renders.length, 2);
  });

  it("a review requested for a listed decision shows its chip as soon as the reviews change", async t => {
    let rows = [];
    const { host, modal, rowOf } = await browse(t, { prepare: host => { host.api.reviews = { version: 1, list: () => rows }; } });
    assert.ok(!rowOf(DECISION_ID).querySelector(".orbit-decisions-review-chip"));
    rows = [{ decisionId: DECISION_ID, path: "Notes/Plan.md", title: "Plan", state: "in-review", round: 1, next: [], canReview: true }];
    await host.changed("orbit-reviews:changed");
    assert.ok(rowOf(DECISION_ID).querySelector(".orbit-decisions-review-chip"));
  });

  it("rows open their decision on Enter and on a click outside their actions", async t => {
    const { host, modal, opened, rowOf } = await browse(t);
    const row = rowOf(DECISION_ID);
    host.click(row.querySelectorAll("button")[2]);
    await host.settle();
    assert.equal(opened.length, 0);
    host.click(row);
    await host.settle();
    assert.deepEqual(opened.map(entry => entry.id), [DECISION_ID]);
    const again = await browse(t);
    again.rowOf(OTHER_DECISION_ID).focus();
    again.host.press("Enter");
    await again.host.settle();
    assert.deepEqual(again.opened.map(entry => entry.id), [OTHER_DECISION_ID]);
  });

  it("loading older decisions marks its row busy, and the indicator ends with an error when the load never settles", async t => {
    const never = deferred();
    const { host, modal } = await browse(t, { prepare: host => {
      host.api.coldTopics = () => ({ count: 4 });
      host.api.thaw = () => never.promise;
    } });
    const older = modal.contentEl.querySelector("[data-action=\"load-older\"]");
    assert.equal(older.hidden, false);
    assert.equal(older.textContent, "Show 4 older decisions");
    host.click(older);
    await host.settle();
    assert.equal(older.classList.contains("is-pressed"), true);
    await host.advance(ACTION_DEADLINE_MS);
    await host.settle();
    assert.equal(older.classList.contains("is-pressed"), false);
    assert.ok(!older.querySelector(".orbit-ui-spinner"));
    assert.equal(modal.feedback.dataset.kind, "error");
    assert.equal(modal.feedback.textContent, "Loading took too long.");
  });

  it("a vote that ends during sleep shows as ended in the card, dialog, list and history within fifteen waking minutes", async t => {
    const { host, modal } = await browse(t, {
      start: "2026-12-01T22:00:00Z", decisions: [[DECISION_ID, { closesAt: "2026-12-02T08:00:00.000Z" }]],
      prepare: host => host.ballot(DECISION_ID, ["a"], { as: "bob" }),
    }), { clock } = host;
    const card = host.card(), dialog = host.openDialog();
    const history = await host.source("orbit-core/collab/trajectory.js").openDecisionHistory(host.app, DECISION_ID);
    await clock.advance(20 * MINUTE);
    const states = () => [card.root.dataset.state, card.voteButton.hidden, dialog.child.canVote, modal.votes.get(DECISION_ID).phase, history.value?.state?.phase];
    assert.deepEqual(states(), ["open", false, true, "voting", "voting"]);
    clock.sleepComputer(11 * HOUR);
    await clock.advance(15 * MINUTE);
    assert.deepEqual(states(), ["closed", true, false, "ended", "ended"]);
    for (const shown of [history, dialog, modal]) shown.close();
    card.unload();
    assert.deepEqual(clock.pending().filter(task => task.waitMs > 0).map(task => task.kind), ["interval"], "only the heartbeat that the plugin starts with");
  });

  it("the list redraws when a vote's grace period ends, and closing the dialog clears that timer", async t => {
    const { host, modal } = await browse(t, { decisions: [[DECISION_ID, ({ team }) => ({ closesAt: team.at(-30000) })]] });
    const graceTimers = () => host.clock.pending().filter(task => task.waitMs === VOTE_GRACE_MS - 30000);
    assert.equal(graceTimers().length, 1);
    modal.close();
    assert.equal(graceTimers().length, 0);
  });

  it("a decision whose page went to the archive shows the page's Archive chip in its row, and Restored once the page comes back", async t => {
    const ARCHIVED = "Archive/2026-12-01-周会/会议/周会.md", BACK = "会议/周会.md";
    let operations = [];
    const { host, rowOf } = await browse(t, { files: { [BACK]: blockOf(DECISION_ID) }, prepare: async host => {
      host.api.references = { version: 1, linkState: () => "live", operations: () => operations };
      await movePage(host, BACK, ARCHIVED, "archived");
    } });
    const stateOf = id => rowOf(id).querySelector(".orbit-document-state");
    assert.equal(stateOf(DECISION_ID).dataset.documentState, "archived");
    assert.equal(stateOf(DECISION_ID).textContent, "Archive");
    assert.equal(stateOf(OTHER_DECISION_ID), null);
    await movePage(host, ARCHIVED, BACK, "moved");
    await host.plugin.homes.index(host.vault.getFileByPath(BACK));
    operations = [{ action: "restore", state: "applied", at: host.team.at(-MINUTE), actor: "alice", documents: [{ path: BACK, to: "", documentId: "" }] }];
    await host.changed("orbit-references:changed");
    assert.equal(stateOf(DECISION_ID).dataset.documentState, "restored");
    assert.equal(stateOf(DECISION_ID).textContent, "Restored");
  });

  it("the decision's dialog shows its page's state beside its status, and a linked page that was deleted says Deleted", async t => {
    const HOME = "产品/投票.md", PAGE = "Archive/2026-12-01-x/产品/投票.md", GONE = "产品/删掉的页.md";
    const host = await decisionHost(t, { files: { [HOME]: blockOf(DECISION_ID) } });
    await host.decision({ links: [{ kind: "page", target: GONE, relation: "link" }] });
    host.api.references = { version: 1, linkState: target => (target === GONE ? "deleted" : "live"), operations: () => [] };
    await movePage(host, HOME, PAGE, "archived");
    const modal = host.openDialog();
    await host.settle();
    const chip = modal.contentEl.querySelector(".orbit-decisions-chips .orbit-document-state");
    assert.equal(chip?.dataset.documentState, "archived");
    assert.equal(chip.getAttribute("aria-label"), `Page archived: ${PAGE}`);
    const link = modal.contentEl.querySelector(".orbit-decisions-link-row .orbit-document-state");
    assert.equal(link?.dataset.documentState, "deleted");
  });

  it("a vote that this device holds unread keeps the decision's result open, and the dialog and the card say so", async t => {
    const host = await decisionHost(t);
    await host.decision({});
    await host.ballot(DECISION_ID, ["a"], { as: "bob" });
    host.api.held = () => ({ records: [{ kind: "ballot", id: `${DECISION_ID}--carol`, hold: "newer", reason: "newer" }] });
    const modal = host.openDialog();
    await host.settle();
    const notes = [...modal.contentEl.querySelectorAll(".orbit-decisions-tally-text")].map(node => node.textContent);
    assert.ok(notes.includes("One vote cannot be read on this device; the result waits for it."), JSON.stringify(notes));
    const { voteState } = host.source("orbit-decisions/src/vote-view.js");
    const state = voteState(host.api, host.api.get("decision", DECISION_ID));
    assert.equal(state.tally.held, 1);
    assert.equal(state.tally.result.incomplete, true);
  });
});
