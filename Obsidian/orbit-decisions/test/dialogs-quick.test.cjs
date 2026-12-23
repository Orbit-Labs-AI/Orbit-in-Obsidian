"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { decisionHost, deferred, MINUTE } = require("./helpers/decision-host.cjs");

const PAGE = "Team/Plan.md";
const fieldsOf = panel => Object.fromEntries(["question", "options", "deadline"].map(name => [name, panel.querySelector(`[data-field="${name}"]`)]));
const buttonsOf = panel => Object.fromEntries(["start", "more"].map(name => [name, panel.querySelector(`[data-action="${name}"]`)]));
const formOf = host => { const panel = host.quickVote(); return { panel, ...fieldsOf(panel), ...buttonsOf(panel) }; };

async function quickVote(t, options = {}) {
  const host = await decisionHost(t), calls = { submit: [], more: [], cancel: 0 };
  const { QuickVote, openQuickVote } = host.source("orbit-decisions/src/modals.js");
  const settings = {
    anchor: () => ({ left: 200, top: 100, bottom: 118 }),
    onSubmit: values => { calls.submit.push(values); return options.submit ? options.submit(values) : undefined; },
    onMore: values => calls.more.push(values),
    onCancel: () => { calls.cancel += 1; },
    ...options.settings,
  };
  const before = host.dom.snapshot(), vote = new QuickVote(host.app, settings).open();
  return { host, vote, calls, before, openQuickVote, ...formOf(host) };
}

describe("the quick vote", () => {
  it("Turn into a vote follows the same selected list through a pull and refuses a changed selection", async t => {
    const host = await decisionHost(t, { format: 1, files: { [PAGE]: "Question?\n- A\n- B\nEnd" } });
    const view = await host.openNote(PAGE), { editor } = view, { Menu } = host.obsidian;
    const turnIntoVote = async change => {
      const menu = new Menu();
      host.app.workspace.trigger("editor-menu", menu, editor, view);
      menu.showAtPosition({ x: 10, y: 10 });
      change();
      host.click(menu.items.find(item => item.title === "Turn into a vote").dom);
      await host.settle();
    };
    editor.setSelection({ line: 1, ch: 0 }, { line: 3, ch: 0 });
    await turnIntoVote(() => editor.replaceRange("Notes\nPending approval\n", { line: 0, ch: 0 }));
    host.click(formOf(host).start);
    await host.settle();
    assert.match(editor.getValue(), /^Notes\nPending approval\nQuestion\?\n```orbit-decision\n/);
    assert.match(editor.getValue(), /```\nEnd$/);
    assert.equal(host.api.list("decision").length, 1);

    editor.replaceRange("- A\n- B\n", { line: 0, ch: 0 });
    editor.setSelection({ line: 0, ch: 0 }, { line: 2, ch: 0 });
    await turnIntoVote(() => editor.replaceRange(" changed", { line: 1, ch: 3 }));
    assert.ok(!host.quickVote());
    assert.equal(host.api.list("decision").length, 1);
  });

  it("opens as one kit overlay at the cursor, takes focus in the question and leaves nothing behind when it closes", async t => {
    const { host, vote, panel, question, before, openQuickVote } = await quickVote(t);
    assert.ok(panel.classList.contains("orbit-ui-overlay"));
    assert.equal(panel.getAttribute("role"), "dialog");
    assert.equal(host.doc.getElementById(panel.getAttribute("aria-labelledby")).textContent, "Start a vote");
    assert.ok(host.doc.activeElement === question);
    assert.ok(openQuickVote() === vote);
    assert.equal(host.editKeys(), 1);
    vote.close();
    assert.ok(!host.quickVote());
    assert.ok(!host.doc.querySelector(".orbit-decisions-quick-anchor"));
    assert.equal(host.editKeys(), 0);
    assert.ok(!openQuickVote());
    assert.deepEqual(host.dom.leftovers(before).filter(left => !left.startsWith("<style")), []);
  });

  it("a press inside its date picker never closes it, and a stray press closes it only while nothing was typed", async t => {
    const { host, vote, question, deadline, calls } = await quickVote(t), pickerOf = () => host.doc.querySelector(".orbit-ui-date-picker");
    host.click(deadline);
    assert.ok(pickerOf());
    host.click(pickerOf());
    assert.equal(vote.isClosed, false);
    host.click(host.doc.body);
    assert.equal(vote.isClosed, false);
    assert.ok(!pickerOf());
    host.fill(question, "Lunch?");
    host.click(host.doc.body);
    assert.equal(vote.isClosed, false);
    host.fill(question, "");
    host.click(host.doc.body);
    assert.equal(vote.isClosed, true);
    assert.equal(calls.cancel, 1);
  });

  it("Escape closes it also while the vote is being created; the creation goes on and its error then shows as a toast", async t => {
    const pending = deferred(), { host, vote, question, options, start, calls } = await quickVote(t, { submit: () => pending.promise });
    host.fill(question, "Lunch?");
    host.fill(options, "Pizza\nSushi");
    host.click(start);
    assert.equal(calls.submit.length, 1);
    host.press("Escape");
    assert.equal(vote.isClosed, true);
    assert.equal(calls.cancel, 1);
    pending.reject(new Error("The journal refused the vote."));
    await host.settle();
    await host.frame();
    assert.equal(host.toast().getAttribute("data-tone"), "error");
    assert.match(host.toast().textContent, /The journal refused the vote\./);
  });

  it("a failure while it stays open shows the error inside it and gives the fields back", async t => {
    const { host, vote, panel, question, options, start } = await quickVote(t, { submit: () => Promise.reject(new Error("The journal refused the vote.")) });
    host.fill(question, "Lunch?");
    host.fill(options, "Pizza\nSushi");
    host.click(start);
    assert.equal(question.readOnly, true);
    await host.settle();
    assert.equal(vote.isClosed, false);
    assert.equal(question.readOnly, false);
    assert.equal(panel.querySelector("[role=\"status\"]").textContent, "The journal refused the vote.");
    vote.close();
  });

  it("a refusal shows inside it with its names filled in, and the raw error goes to the plugin's diagnostics", async t => {
    const warnings = [], owner = { logger: { warn: (event, detail) => warnings.push([event, detail]) } };
    const refusal = Object.assign(new Error("{owners} in charge · you cannot edit this note"), { code: "access", values: { owners: "@carol" } });
    const { host, vote, panel, question, options, start } = await quickVote(t, { settings: { owner }, submit: () => Promise.reject(refusal) });
    host.fill(question, "Which runtime?");
    host.fill(options, "Node\nDeno");
    host.click(start);
    await host.settle();
    assert.equal(panel.querySelector(".orbit-decisions-feedback").textContent, "@carol in charge · you cannot edit this note");
    assert.deepEqual(warnings, [["decisions.action-failed", { code: "access", error: "{owners} in charge · you cannot edit this note" }]]);
    vote.close();
  });

  it("Enter in the question starts the vote once two options are there, otherwise it moves on to the options", async t => {
    const { host, question, options, calls } = await quickVote(t);
    host.fill(question, "Lunch?");
    host.press("Enter");
    assert.equal(calls.submit.length, 0);
    assert.ok(host.doc.activeElement === options);
    host.fill(options, "Pizza\nSushi");
    host.click(question);
    host.press("Enter");
    assert.equal(calls.submit.length, 1);
    assert.deepEqual(calls.submit[0].labels, ["Pizza", "Sushi"]);
  });

  it("Enter on an empty last line of the options starts the vote", async t => {
    const { host, question, options, calls } = await quickVote(t);
    host.fill(question, "Lunch?");
    host.fill(options, "Pizza\nSushi");
    host.press("Enter");
    assert.deepEqual([calls.submit.length, options.value], [0, "Pizza\nSushi\n"]);
    host.press("Enter");
    assert.equal(calls.submit.length, 1);
  });

  it("Mod+Enter starts the vote from anywhere in it", async t => {
    const { host, question, options, deadline, calls } = await quickVote(t);
    host.fill(question, "Lunch?");
    host.fill(options, "Pizza\nSushi");
    deadline.focus();
    host.press("Enter", { mod: true });
    assert.equal(calls.submit.length, 1);
  });

  it("More settings hands the values to the full dialog, and nothing else acts while the vote is being created", async t => {
    const pending = deferred(), { host, vote, question, options, start, more, calls } = await quickVote(t, { submit: () => pending.promise });
    host.fill(question, "Lunch?");
    host.fill(options, "Pizza\nSushi");
    host.click(start);
    assert.equal(start.classList.contains("is-pressed"), true);
    host.click(more);
    assert.equal(calls.more.length, 0);
    pending.resolve();
    await host.settle();
    assert.equal(vote.isClosed, true);
    const second = await quickVote(t);
    second.host.fill(second.question, "Dinner?");
    second.host.click(second.more);
    assert.equal(second.vote.isClosed, true);
    assert.equal(second.calls.more.length, 1);
    assert.equal(second.calls.more[0].title, "Dinner?");
  });

  it("closed with words in it, or by a change of account, offers them to their author in the full dialog; a sent, handed over or untouched one offers nothing", async t => {
    const ways = {
      "Escape": ({ host }) => host.press("Escape"),
      "another account": async ({ host }) => { await host.accountIs("bob"); await host.advance(MINUTE); },
      "a save that fails after it was closed": async ({ host, start }) => { const gate = host.device.holdNextWrite(); host.click(start); await host.settle(); host.press("Escape"); gate.reject(new Error("EBUSY")); await host.settle(); },
      "sent": async ({ host, start }) => { host.click(start); await host.settle(); },
      "handed over": ({ host, more }) => { host.click(more); host.click(host.button(host.onlyModal().contentEl, "Cancel")); },
      "untouched": ({ host, question, options }) => { host.fill(question, ""); host.fill(options, ""); host.press("Escape"); },
    };
    for (const [way, run] of Object.entries(ways)) {
      const host = await decisionHost(t, { files: { [PAGE]: "Text" } });
      await host.openNote(PAGE);
      host.command("start-vote");
      const form = formOf(host);
      host.fill(form.question, "Private question");
      host.fill(form.options, "Tea\nCoffee");
      await run({ host, ...form });
      await host.frame();
      assert.ok(!host.quickVote(), way);
      const offers = host.all(host.doc, ".orbit-ui-toast").filter(toast => /^(Closed without saving your draft|Text that @alice did not save is kept here)/.test(toast.textContent));
      assert.equal(offers.length, ["sent", "handed over", "untouched"].includes(way) ? 0 : 1, way);
      assert.equal(host.api.list("decision").length, way === "sent" ? 1 : 0, way);
      if (!offers.length) continue;
      host.device.as("alice");
      host.click(offers[0].querySelector("[data-action=\"toast-action\"]"));
      await host.settle();
      const modal = host.onlyModal();
      assert.deepEqual([modal.titleInput.value, modal.optionsInput.value], ["Private question", "Tea\nCoffee"], way);
    }
  });

  it("at most one quick vote is open", async t => {
    const { host, vote } = await quickVote(t), { QuickVote } = host.source("orbit-decisions/src/modals.js");
    const second = new QuickVote(host.app, { anchor: () => null }).open();
    assert.equal(vote.isClosed, true);
    assert.equal(host.all(host.doc, ".orbit-decisions-quick").length, 1);
    second.close();
  });

  it("a prefilled vote is one Enter away: focus starts on Start voting; otherwise typing starts at the question", async t => {
    const { host, start, calls } = await quickVote(t, { settings: { title: "Lunch?", options: ["Pizza", "Sushi"] } });
    assert.ok(host.doc.activeElement === start);
    host.press("Enter");
    assert.deepEqual(calls.submit.map(({ title, labels }) => [title, labels]), [["Lunch?", ["Pizza", "Sushi"]]]);
  });

  it("the options box grows with its lines from three to eight rows and then scrolls", async t => {
    const { host, options } = await quickVote(t);
    assert.equal(options.rows, 3);
    host.fill(options, "1\n2\n3\n4\n5");
    assert.equal(options.rows, 5);
    host.fill(options, "1\n2\n3\n4\n5\n6\n7\n8\n9\n10");
    assert.equal(options.rows, 8);
  });

  it("a deadline from the quick vote is the end of the chosen day, local time", async t => {
    const { host, question, options, deadline, start, calls } = await quickVote(t);
    host.fill(question, "Lunch?");
    host.fill(options, "Pizza\nSushi");
    host.pickDay(deadline, "2026-12-24");
    host.click(start);
    assert.equal(calls.submit[0].closesAt, new Date(2026, 11, 24, 23, 59).toISOString());
  });
});
