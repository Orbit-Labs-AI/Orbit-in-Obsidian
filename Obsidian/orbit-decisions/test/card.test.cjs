"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { decisionHost, deferred, DECISION_ID: ID, OTHER_DECISION_ID: OTHER } = require("./helpers/decision-host.cjs");

const LOAD_DEADLINE_MS = 15000, MILESTONE_WAIT_MS = 60000;
const KEY = `decision/${ID}`;

async function packedHost(t, { warming = true } = {}) {
  const host = await decisionHost(t), { api } = host, cold = new Set(), calls = { warming: [], thaw: [] }, waits = { warm: deferred(), thaw: deferred() };
  api.isCold = (kind, id) => cold.has(`${kind}/${id}`);
  if (warming) api.warming = keys => { calls.warming.push(keys); return waits.warm.promise; };
  api.thaw = spec => { calls.thaw.push(spec); return waits.thaw.promise; };
  const settle = async () => { await host.settle(); await host.frame(); };
  const arrive = async (wait, answer) => { cold.delete(KEY); await host.decision(); wait.resolve(answer); await settle(); };
  return { host, api, cold, calls, waits, settle, arrive };
}

const skeletons = card => card.coldEl.querySelectorAll(".orbit-ui-skeleton").length;
const retryIn = card => card.coldEl.querySelector("[data-action=retry]");

describe("the decision card in a note (card.js)", () => {
  it("a missing decision shows loading until Identity finishes, even when the first read produces no events", async t => {
    const host = await decisionHost(t, { identity: "starting" }), card = host.card(), loaded = host.card(OTHER);
    assert.equal(card.missingEl.textContent, "Loading decision");
    await host.decision({}, OTHER);
    await host.journalIsRead();
    assert.equal(card.missingEl.textContent, "This decision was deleted.");
    assert.equal(loaded.root.hidden, false);
  });

  it("a missing milestone from an older Identity does not leave cards loading forever", async t => {
    const host = await decisionHost(t, { identity: "starting" }), card = host.card();
    assert.equal(card.missingEl.textContent, "Loading decision");
    await host.advance(MILESTONE_WAIT_MS + 100);
    assert.notEqual(card.missingEl.textContent, "Loading decision");
  });

  it("when Orbit Identity reloads, a missing decision shows loading again until the new journal is read", async t => {
    const host = await decisionHost(t), card = host.card();
    assert.equal(card.missingEl.textContent, "This decision was deleted.");
    await host.reloadIdentity();
    assert.equal(card.missingEl.textContent, "Loading decision");
    await host.journalIsRead();
    assert.equal(card.missingEl.textContent, "This decision was deleted.");
  });

  it("the first and last held ballot or decision change the warning without a readable head changing", async t => {
    const host = await decisionHost(t);
    await host.decision();
    let records = [];
    host.api.held = (kind, id) => (kind ? records.find(entry => entry.kind === kind && entry.id === id) : { records });
    const active = host.card(), absent = host.card(OTHER), ballot = { kind: "ballot", id: `${ID}--bob`, hold: "newer" }, decision = { kind: "decision", id: OTHER, hold: "newer" };
    const update = next => { records = next; return host.recordsChanged([`ballot/${ballot.id}`, `decision/${OTHER}`]); };
    await update([ballot, decision]);
    assert.match(active.metaEl.textContent, /One vote cannot be read/);
    assert.match(absent.missingEl.textContent, /newer Orbit build/);
    await update([{ ...decision, hold: "broken" }]);
    assert.doesNotMatch(active.metaEl.textContent, /One vote cannot be read/);
    assert.match(absent.missingEl.textContent, /cannot be read on this device/);
    await update([]);
    assert.equal(absent.missingEl.textContent, "This decision was deleted.");
  });

  it("a packed decision shows a skeleton at once and is drawn when its warm settles, without a change event", async t => {
    const { host, cold, calls, waits, arrive } = await packedHost(t), changes = [];
    host.app.workspace.on("orbit-collab:changed", detail => changes.push(detail));
    cold.add(KEY);
    const card = host.card();
    assert.equal(card.root.hidden, true);
    assert.equal(card.coldEl.hidden, false);
    assert.equal(skeletons(card), 1, "the skeleton is drawn in the first frame");
    assert.deepEqual(calls.warming, [[KEY]]);
    assert.deepEqual(calls.thaw, [], "a key that get() queued is never thawed a second time");
    await arrive(waits.warm, true);
    assert.equal(card.root.hidden, false);
    assert.equal(card.coldEl.hidden, true);
    assert.equal(card.coldEl.children.length, 0);
    assert.equal(card.statusEl.dataset.state, "open");
    assert.deepEqual(changes, []);
  });

  it("a packed decision that stays cold after its warm ends in a terminal state with Retry, and Retry asks Identity to thaw it", async t => {
    const { host, cold, calls, waits, settle, arrive } = await packedHost(t);
    cold.add(KEY);
    const card = host.card();
    waits.warm.resolve(false);
    await settle();
    assert.equal(card.coldPhase(), "error");
    assert.equal(skeletons(card), 0);
    assert.ok(card.coldEl.textContent.includes("This decision's older history could not be loaded."));
    assert.equal(host.plugin.warmErrors.get(ID), "The history files may not have synced yet.");
    host.click(retryIn(card));
    await host.settle();
    assert.deepEqual(calls.thaw, [{ keys: [KEY] }]);
    await arrive(waits.thaw, 1);
    assert.equal(card.root.hidden, false);
    assert.equal(card.coldEl.hidden, true);
    assert.equal(host.plugin.warmErrors.has(ID), false);
  });

  it("a warm that never settles ends at the load deadline with an error the member can retry", async t => {
    const { host, cold } = await packedHost(t);
    cold.add(KEY);
    const card = host.card();
    await host.advance(LOAD_DEADLINE_MS);
    assert.equal(card.coldPhase(), "error");
    assert.ok(card.coldEl.textContent.includes("Loading took too long."));
    assert.ok(retryIn(card));
  });

  it("beside an Identity build without warming, the card thaws the decision once and draws it when the thaw resolves", async t => {
    const { host, cold, calls, waits, arrive } = await packedHost(t, { warming: false });
    cold.add(KEY);
    const card = host.card();
    assert.deepEqual(calls.thaw, [{ keys: [KEY] }]);
    await arrive(waits.thaw, 1);
    assert.equal(card.root.hidden, false);
    assert.equal(calls.thaw.length, 1);
  });

  it("a change to unrelated records, or an Identity event that changes nothing the card shows, never redraws it", async t => {
    const host = await decisionHost(t);
    await host.decision();
    const card = host.card(), counts = { keys: 0, draws: 0 }, { cardKey, refresh } = card;
    card.cardKey = () => { counts.keys += 1; return cardKey.call(card); };
    card.refresh = (...args) => { counts.draws += 1; return refresh.apply(card, args); };
    await host.recordsChanged(["task/33333333-3333-4333-8333-333333333333", "comment/44444444-4444-4444-8444-444444444444"]);
    assert.equal(counts.keys, 0, "a change of other kinds costs no key computation");

    await host.decision({ title: "Unrelated" }, OTHER);
    await host.recordsChanged([`decision/${OTHER}`]);
    await host.changed("orbit-identity:changed");
    await host.changed("orbit-collab:changed", { keys: [`decision/${OTHER}`], places: ["events"] });
    assert.equal(counts.draws, 0, "a focus or another decision's change redraws nothing");

    await host.ballot(ID, ["a"], { as: "bob" });
    await host.recordsChanged([`ballot/${ID}--bob`]);
    assert.equal(counts.draws, 1, "the card's own ballot redraws it once");
  });

  it("a change of another decision that is packed never warms it", async t => {
    const { host, api, cold, calls } = await packedHost(t), { get } = api;
    await host.decision();
    const card = host.card(), asked = [];
    cold.add(`decision/${OTHER}`);
    api.get = (kind, id) => { asked.push(id); return get(kind, id); };
    await host.recordsChanged([`decision/${OTHER}`], ["packs"]);
    assert.equal(asked.includes(OTHER), false);
    assert.deepEqual(calls.warming, []);
    assert.equal(card.root.hidden, false);
  });

  it("a decision that starts to supersede this one redraws the card with its title", async t => {
    const host = await decisionHost(t);
    await host.decision();
    const card = host.card();
    await host.decision({ title: "Newer rule", links: [{ kind: "decision", target: ID, relation: "supersedes" }] }, OTHER);
    await host.recordsChanged([`decision/${OTHER}`]);
    assert.ok(card.metaEl.textContent.includes("Superseded by Newer rule"));
  });

  it("a name the card shows follows Identity's roster without a forced redraw", async t => {
    const host = await decisionHost(t, { admins: ["bob"] }), names = { alice: "Alice", bob: "Bob" }, bob = host.another("bob");
    host.api.getMembers = () => Object.entries(names).map(([id, label]) => ({ id, label }));
    await host.decision();
    await bob.journal.refresh();
    await bob.journal.archive("decision", ID, { expectedHeads: bob.heads(ID) });
    await host.device.journal.refresh();
    const card = host.card();
    assert.ok(card.metaEl.textContent.includes("Bob"));
    names.bob = "Robert";
    await host.changed("orbit-identity:changed");
    assert.ok(card.metaEl.textContent.includes("Robert"));
  });

  it("an Identity build that fires orbit-collab:changed without keys still redraws the card", async t => {
    const host = await decisionHost(t);
    await host.decision();
    const card = host.card();
    await host.ballot(ID, ["a"], { as: "bob" });
    await host.changed();
    assert.ok(card.metaEl.textContent.includes("1 voted"));
  });

  it("a vote whose page is deleted opens again on its card as soon as Orbit has read that it was kept", async t => {
    const host = await decisionHost(t), page = "Notes/n.md";
    let fact = null;
    Object.assign(host.api, { documentLifecycle: { version: 1, status: path => ({ state: "deleted", path }) }, references: { version: 1, ready: () => true, recordState: () => fact } });
    host.plugin.api.documentBound = () => ({ path: page, at: 1, by: "bob", commit: "" });
    await host.decision();
    const card = host.card();
    assert.ok(card.metaEl.textContent.includes("Document deleted"));
    fact = { state: "kept" };
    await host.changed("orbit-references:changed", {});
    assert.ok(!card.metaEl.textContent.includes("Document deleted"));
  });

  it("unloading the card while its warm runs leaves no timer and ignores the late answer", async t => {
    const { host, cold, waits, settle } = await packedHost(t), before = host.clock.pending().length;
    cold.add(KEY);
    const card = host.card();
    assert.ok(host.clock.pending().length > before, "the load has a deadline");
    card.unload();
    assert.equal(host.clock.pending().length, before);
    waits.warm.resolve(true);
    await settle();
    assert.equal(card.cold, null);
  });
});

describe("the card's place in the plugin bundle", () => {
  it("the decision chip keeps its shape for the dialog's linked decisions", async t => {
    const host = await decisionHost(t), { decisionChip } = host.source("orbit-decisions/src/card.js");
    assert.deepEqual(decisionChip({ archived: { actor: "a" } }, null), { text: "Archived", tone: "gray" });
  });
});
