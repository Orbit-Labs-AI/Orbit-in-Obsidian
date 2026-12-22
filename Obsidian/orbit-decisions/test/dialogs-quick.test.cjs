"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { dialogHost, deferred } = require("./helpers/dialogs-host.cjs");

async function quickVote(options = {}) {
  const host = await dialogHost();
  const { QuickVote, openQuickVote } = host.load("orbit-decisions/src/modals.js");
  const calls = { submit: [], more: [], cancel: 0 };
  const settings = {
    anchor: () => ({ left: 200, top: 100, bottom: 118 }),
    onSubmit: values => { calls.submit.push(values); return options.submit ? options.submit(values) : undefined; },
    onMore: values => calls.more.push(values),
    onCancel: () => { calls.cancel += 1; },
    ...options.settings,
  };
  const baseline = { listeners: host.env.connectedListenerCount(), observers: host.env.liveObservers().length };
  const vote = host.withDocument(() => new QuickVote(host.app, settings).open());
  const panel = host.doc.querySelector(".orbit-decisions-quick");
  return { host, vote, panel, calls, baseline, openQuickVote };
}

describe("the quick vote", () => {
  it("Turn into a vote follows the same selected list through a pull and refuses a changed selection", async () => {
    const { createEditor } = require("./helpers/mock-env.cjs");
    const host = await dialogHost({ format: 1 }), { plugin, app } = host;
    const file = { path: "Team/Plan.md", extension: "md" }, editor = createEditor("Question?\n- A\n- B\nEnd"), view = { file, editor };
    let line = 1, click;
    app.vault.getAbstractFileByPath = () => file;
    app.workspace.getLeavesOfType = () => [{ view }];
    editor.somethingSelected = () => true;
    editor.getCursor = which => ({ line: line + (which === "to" ? 2 : 0), ch: 0 });
    const menu = { addItem: add => add({ setTitle() {}, onClick: fn => { click = fn; } }) };
    plugin.offerStartUndo = () => {};
    plugin.offerListVote(menu, editor, view);
    editor.replaceRange("Notes\nPending approval\n", { line: 0, ch: 0 });
    line += 2;
    host.withDocument(click);
    host.click(host.doc.querySelector(".orbit-decisions-quick [data-action=start]"));
    await host.settle();
    assert.match(editor.getValue(), /^Notes\nPending approval\nQuestion\?\n```orbit-decision\n/);
    assert.match(editor.getValue(), /```\nEnd$/);
    assert.equal(host.api.list("decision").length, 1);

    editor.replaceRange("- A\n- B\n", { line: 0, ch: 0 });
    line = 0;
    plugin.offerListVote(menu, editor, view);
    editor.replaceRange(" changed", { line: 1, ch: 3 });
    host.withDocument(click);
    assert.ok(!host.doc.querySelector(".orbit-decisions-quick"));
    assert.equal(host.api.list("decision").length, 1);
  });

  it("opens as one kit overlay at the cursor, takes focus in the question and leaves nothing behind when it closes", async () => {
    const { host, vote, panel, baseline, openQuickVote } = await quickVote();
    assert.ok(panel.classList.contains("orbit-ui-overlay"));
    assert.equal(panel.getAttribute("role"), "dialog");
    assert.equal(host.doc.getElementById(panel.getAttribute("aria-labelledby")).textContent, "Start a vote");
    assert.equal(host.doc.activeElement, panel.querySelector("[data-field=\"question\"]"));
    assert.equal(openQuickVote(), vote);
    assert.equal(host.app.keymap.stack.length, 1);
    vote.close();
    assert.equal(host.doc.querySelector(".orbit-decisions-quick"), null);
    assert.equal(host.doc.querySelector(".orbit-decisions-quick-anchor"), null);
    assert.equal(host.app.keymap.stack.length, 0);
    assert.equal(openQuickVote(), null);
    assert.equal(host.env.connectedListenerCount(), baseline.listeners);
    assert.equal(host.env.liveObservers().length, baseline.observers);
  });

  it("a press inside its date picker never closes it, and a stray press closes it only while nothing was typed", async () => {
    const { host, vote, panel, calls } = await quickVote();
    host.click(panel.querySelector("[data-field=\"deadline\"]"));
    const picker = host.doc.querySelector(".orbit-ui-date-picker");
    assert.ok(picker);
    host.press(picker);
    assert.equal(vote.isClosed, false);
    host.press(host.doc.body);
    assert.equal(vote.isClosed, false);
    assert.equal(host.doc.querySelector(".orbit-ui-date-picker"), null);
    host.type(panel.querySelector("[data-field=\"question\"]"), "Lunch?");
    host.press(host.doc.body);
    assert.equal(vote.isClosed, false);
    host.type(panel.querySelector("[data-field=\"question\"]"), "");
    host.press(host.doc.body);
    assert.equal(vote.isClosed, true);
    assert.equal(calls.cancel, 1);
  });

  it("Escape closes it also while the vote is being created; the creation goes on and its error then shows as a toast", async () => {
    const pending = deferred();
    const { host, vote, panel, calls } = await quickVote({ submit: () => pending.promise });
    host.type(panel.querySelector("[data-field=\"question\"]"), "Lunch?");
    host.type(panel.querySelector("[data-field=\"options\"]"), "Pizza\nSushi");
    host.click(panel.querySelector("[data-action=\"start\"]"));
    assert.equal(calls.submit.length, 1);
    host.key(panel.querySelector("[data-field=\"options\"]"), "Escape");
    assert.equal(vote.isClosed, true);
    assert.equal(calls.cancel, 1);
    pending.reject(new Error("The journal refused the vote."));
    await host.settle();
    host.env.flushFrames();
    const toast = host.doc.querySelector(".orbit-ui-toast");
    assert.ok(toast);
    assert.equal(toast.getAttribute("data-tone"), "error");
    assert.match(toast.textContent, /The journal refused the vote\./);
  });

  it("a failure while it stays open shows the error inside it and gives the fields back", async () => {
    const { host, vote, panel } = await quickVote({ submit: () => Promise.reject(new Error("The journal refused the vote.")) });
    const question = panel.querySelector("[data-field=\"question\"]");
    host.type(question, "Lunch?");
    host.type(panel.querySelector("[data-field=\"options\"]"), "Pizza\nSushi");
    host.click(panel.querySelector("[data-action=\"start\"]"));
    assert.equal(question.readOnly, true);
    await host.settle();
    assert.equal(vote.isClosed, false);
    assert.equal(question.readOnly, false);
    assert.equal(panel.querySelector("[role=\"status\"]").textContent, "The journal refused the vote.");
    vote.close();
  });

  it("a refusal shows inside it with its names filled in, and the raw error goes to the plugin's diagnostics", async () => {
    const warnings = [];
    const owner = { logger: { warn: (event, detail) => warnings.push([event, detail]) } };
    const refusal = Object.assign(new Error("{owners} in charge · you cannot edit this note"), { code: "access", values: { owners: "@carol" } });
    const { host, vote, panel } = await quickVote({ settings: { owner }, submit: () => Promise.reject(refusal) });
    host.type(panel.querySelector("[data-field=\"question\"]"), "Which runtime?");
    host.type(panel.querySelector("[data-field=\"options\"]"), "Node\nDeno");
    host.click(panel.querySelector("[data-action=\"start\"]"));
    await host.settle();
    assert.equal(panel.querySelector(".orbit-decisions-feedback").textContent, "@carol in charge · you cannot edit this note");
    assert.deepEqual(warnings, [["decisions.action-failed", { code: "access", error: "{owners} in charge · you cannot edit this note" }]]);
    vote.close();
  });

  it("Enter in the question starts the vote once two options are there, otherwise it moves on to the options", async () => {
    const { host, panel, calls } = await quickVote();
    const question = panel.querySelector("[data-field=\"question\"]"), options = panel.querySelector("[data-field=\"options\"]");
    host.type(question, "Lunch?");
    host.key(question, "Enter");
    assert.equal(calls.submit.length, 0);
    assert.equal(host.doc.activeElement, options);
    host.type(options, "Pizza\nSushi");
    host.key(question, "Enter");
    assert.equal(calls.submit.length, 1);
    assert.deepEqual(calls.submit[0].labels, ["Pizza", "Sushi"]);
  });

  it("Enter on an empty last line of the options starts the vote", async () => {
    const { host, panel, calls } = await quickVote();
    const options = panel.querySelector("[data-field=\"options\"]");
    host.type(panel.querySelector("[data-field=\"question\"]"), "Lunch?");
    host.type(options, "Pizza\nSushi\n");
    options.selectionStart = options.selectionEnd = options.value.length;
    host.key(options, "Enter");
    assert.equal(calls.submit.length, 1);
  });

  it("Mod+Enter starts the vote from anywhere in it", async () => {
    const { host, panel, calls } = await quickVote();
    host.type(panel.querySelector("[data-field=\"question\"]"), "Lunch?");
    host.type(panel.querySelector("[data-field=\"options\"]"), "Pizza\nSushi");
    const scope = host.app.keymap.stack.at(-1);
    scope.parent.keys.find(entry => entry.key === "Enter" && entry.modifiers.includes("Mod")).handler();
    assert.equal(calls.submit.length, 1);
  });

  it("More settings hands the values to the full dialog, and nothing else acts while the vote is being created", async () => {
    const pending = deferred();
    const { host, vote, panel, calls } = await quickVote({ submit: () => pending.promise });
    host.type(panel.querySelector("[data-field=\"question\"]"), "Lunch?");
    host.type(panel.querySelector("[data-field=\"options\"]"), "Pizza\nSushi");
    const start = panel.querySelector("[data-action=\"start\"]");
    host.click(start);
    assert.equal(start.classList.contains("is-pressed"), true);
    host.click(panel.querySelector("[data-action=\"more\"]"));
    assert.equal(calls.more.length, 0);
    pending.resolve();
    await host.settle();
    assert.equal(vote.isClosed, true);
    const second = await quickVote();
    second.host.type(second.panel.querySelector("[data-field=\"question\"]"), "Dinner?");
    second.host.click(second.panel.querySelector("[data-action=\"more\"]"));
    assert.equal(second.vote.isClosed, true);
    assert.equal(second.calls.more.length, 1);
    assert.equal(second.calls.more[0].title, "Dinner?");
  });

  it("closed with words in it, or by a change of account, offers them to their author in the full dialog; a sent, handed over or untouched one offers nothing", async () => {
    const ways = {
      "Escape": ({ vote }) => vote.close("escape"),
      "another account": ({ host }) => { host.device.as("bob"); host.app.workspace.trigger("orbit-identity:changed"); host.env.flushFrames(); host.env.tick(60000); },
      "a save that fails after it was closed": async ({ host, vote }) => { const gate = host.device.holdNextWrite(); void vote.submit(); await host.settle(); vote.close("escape"); gate.reject(new Error("EBUSY")); await host.settle(12); },
      "sent": async ({ host, vote }) => { void vote.submit(); await host.settle(12); },
      "handed over": ({ host, vote }) => { vote.more(); for (const modal of [...host.plugin.modals]) { modal.discarded = true; modal.close(); } },
      "untouched": ({ vote, panel }) => { panel.querySelector("[data-field=\"question\"]").value = ""; panel.querySelector("[data-field=\"options\"]").value = ""; vote.close("escape"); },
    };
    for (const [way, run] of Object.entries(ways)) {
      const { createEditor } = require("./helpers/mock-env.cjs");
      const host = await dialogHost(), { app, plugin } = host, file = { path: "Team/Plan.md", extension: "md" }, editor = createEditor("Text");
      app.vault.getAbstractFileByPath = () => file;
      app.workspace.getLeavesOfType = () => [{ view: { file, editor } }];
      plugin.offerStartUndo = () => {};
      const source = host.load("orbit-decisions/src/blocks.js").commandSource(app, editor, { file, editor });
      const vote = host.withDocument(() => plugin.quickVote(source)), panel = host.doc.querySelector(".orbit-decisions-quick");
      host.type(panel.querySelector("[data-field=\"question\"]"), "Private question");
      host.type(panel.querySelector("[data-field=\"options\"]"), "Tea\nCoffee");
      const globals = globalThis.activeDocument;
      globalThis.activeDocument = host.doc;
      try { await run({ host, vote, panel }); } finally { globalThis.activeDocument = globals; }
      assert.equal(host.doc.querySelector(".orbit-decisions-quick"), null, way);
      host.env.flushFrames();
      const undo = host.doc.body.querySelectorAll("[data-action=\"toast-action\"]");
      assert.equal(undo.length, ["sent", "handed over", "untouched"].includes(way) ? 0 : 1, way);
      if (!undo.length) continue;
      host.device.as("alice");
      host.click(undo[0]);
      await host.settle();
      const [modal] = host.plugin.modals;
      assert.deepEqual([modal.titleInput.value, modal.optionsInput.value], ["Private question", "Tea\nCoffee"], way);
      modal.close();
    }
  });

  it("at most one quick vote is open", async () => {
    const { host, vote } = await quickVote();
    const { QuickVote } = host.load("orbit-decisions/src/modals.js");
    const second = host.withDocument(() => new QuickVote(host.app, { anchor: () => null }).open());
    assert.equal(vote.isClosed, true);
    assert.equal(host.doc.querySelectorAll(".orbit-decisions-quick").length, 1);
    second.close();
  });

  it("a prefilled vote is one Enter away: focus starts on Start voting; otherwise typing starts at the question", async () => {
    const { host, panel } = await quickVote({ settings: { title: "Lunch?", options: ["Pizza", "Sushi"] } });
    assert.equal(host.doc.activeElement, panel.querySelector("[data-action=\"start\"]"));
  });

  it("the options box grows with its lines from three to eight rows and then scrolls", async () => {
    const { host, panel } = await quickVote();
    const options = panel.querySelector("[data-field=\"options\"]");
    assert.equal(options.rows, 3);
    host.type(options, "1\n2\n3\n4\n5");
    assert.equal(options.rows, 5);
    host.type(options, "1\n2\n3\n4\n5\n6\n7\n8\n9\n10");
    assert.equal(options.rows, 8);
  });

  it("a deadline from the quick vote is the end of the chosen day, local time", async () => {
    const { host, panel, calls } = await quickVote();
    host.type(panel.querySelector("[data-field=\"question\"]"), "Lunch?");
    host.type(panel.querySelector("[data-field=\"options\"]"), "Pizza\nSushi");
    panel.querySelector("[data-field=\"deadline\"]").value = "2026-12-24";
    host.click(panel.querySelector("[data-action=\"start\"]"));
    assert.equal(calls.submit[0].closesAt, new Date(2026, 11, 24, 23, 59).toISOString());
  });
});
