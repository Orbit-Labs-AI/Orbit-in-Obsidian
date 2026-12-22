"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { decisionHost, DECISION_ID } = require("./helpers/decision-host.cjs");

const UNDO_SHOWN_MS = 10000;
const TOAST_EXIT_MS = 100;

describe("undo toasts", () => {
  it("an undo toast offers Undo for ten seconds, runs it once and then leaves", async t => {
    const host = await decisionHost(t), { undoToast } = host.source("orbit-decisions/src/ui.js");
    let undone = 0;
    undoToast(host.doc, { text: "Vote started", undoName: "Undo: delete this vote and take it out of the note", onUndo: () => { undone += 1; } });
    await host.frame();
    const toast = host.toast(), undo = host.undo();
    assert.match(toast.textContent, /Vote started/);
    assert.equal(undo.classList.contains("orbit-decisions-undo"), true);
    assert.equal(undo.getAttribute("aria-label"), "Undo: delete this vote and take it out of the note");
    await host.advance(UNDO_SHOWN_MS - 1000);
    assert.ok(toast.isConnected);
    host.click(undo, { count: 2 });
    assert.equal(undone, 1);
    await host.advance(TOAST_EXIT_MS);
    assert.equal(toast.isConnected, false);
  });

  it("an undo toast that nobody uses leaves by itself after ten seconds", async t => {
    const host = await decisionHost(t), { undoToast } = host.source("orbit-decisions/src/ui.js");
    undoToast(host.doc, { text: "Decision deleted.", onUndo: () => {} });
    await host.frame();
    const toast = host.toast();
    await host.advance(UNDO_SHOWN_MS + TOAST_EXIT_MS);
    assert.equal(toast.isConnected, false);
  });

  it("a vote started in a note offers Undo in a toast, and Undo takes that vote back once", async t => {
    const host = await decisionHost(t, { files: { "Notes/Plan.md": "Lunch\n\nEnd\n" } });
    const { editor } = await host.openNote("Notes/Plan.md", { line: 1, ch: 0 });
    host.command("start-vote");
    host.fill(host.quickVote().querySelector("[data-field=question]"), "Where to?");
    host.fill(host.quickVote().querySelector("[data-field=options]"), "Pizza\nSushi");
    host.click(host.quickVote().querySelector("[data-action=start]"));
    await host.frame();
    const [{ id }] = host.api.list("decision");
    assert.equal(editor.getValue(), "Lunch\n\n```orbit-decision\n{\"id\":\"" + id + "\"}\n```\n\nEnd\n");
    assert.match(host.toast().textContent, /Vote started/);
    assert.equal(host.undo().getAttribute("aria-label"), "Undo: delete this vote and take it out of the note");
    host.click(host.undo(), { count: 2 });
    await host.settle();
    await host.frame();
    assert.deepEqual([host.api.list("decision").length, editor.getValue()], [0, "Lunch\n\nEnd\n"]);
    assert.match(host.toast().textContent, /Vote removed\./);
  });

  it("a deleted decision offers Undo in a toast that restores it and says so, and unloading the plugin closes its toasts", async t => {
    const host = await decisionHost(t), { api, plugin } = host, id = await host.decision();
    await plugin.deleteDecision(id, api.get("decision", id).heads, { api, actor: "alice" });
    await host.frame();
    assert.ok(!api.get("decision", id));
    host.click(host.undo());
    await host.settle();
    await host.frame();
    assert.equal(api.get("decision", DECISION_ID).values.title, "Which approach?");
    assert.ok(host.all(host.doc, ".orbit-ui-toast").some(toast => /Decision restored\./.test(toast.textContent)));
    await host.kit.unload("orbit-decisions");
    await host.advance(TOAST_EXIT_MS);
    assert.ok(!host.doc.querySelector(".orbit-ui-toast"));
  });
});
