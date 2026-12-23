"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const { voteTeam, refusalOf, deletePageOf, holdWrites, MINUTE, HOUR } = require("./helpers/vote-team.cjs");
const { newId } = require(path.resolve(__dirname, "../../orbit-core/runtime/ids.js"));

const { reviewState } = require(path.resolve(__dirname, "../../orbit-core/collab/review-state.js"));

const REVIEW = {
  title: "审阅：Agent page", options: [{ id: "approve", label: "通过" }, { id: "revise", label: "需修改" }], eligible: ["bob"],
  rationale: "审阅 [[Notes/Agent page|Agent page]] · @alice",
};

const pageOf = (device, id) => {
  const ballots = device.journal.list("ballot").filter(ballot => ballot.values.decisionId === id);
  const { state, round } = reviewState({ Author: ["agent"], Reviewer: ["bob"], Owner: "alice" }, { decision: device.get(id), ballots });
  return `${state}, round ${round}`;
};

describe("what an agent may do with a decision in its owner's name", () => {
  it("a deadline edit and an agent adding an option leave an unchanged label, its ID and its ballot intact", async t => {
    const team = voteTeam(t, { format: 2 }), alice = await team.device("alice");
    const options = [{ id: "a", label: "Plan  A" }, { id: "b", label: "Plan B" }];
    const id = await alice.decide({ options }), bob = await team.device("bob");
    team.pass(MINUTE);
    await bob.vote(id, ["a"]);
    await team.sync();
    team.pass(MINUTE);
    const { host, request } = await alice.screen(), modal = host.openDialog(id);
    modal.child.startEdit();
    modal.child.editing.deadline.value = "2027-01-01";
    await modal.child.saveEdit();
    modal.close();
    assert.deepEqual(alice.get(id).values.options, options);
    assert.ok(!alice.state(id).tally.ballots[0].preEdit);
    const edit = options => request({ operation: "decision.edit", id, expectedHeads: alice.heads(id), patch: { options } });
    const added = await edit(["Plan  A", "Plan B", "Plan C"]);
    assert.deepEqual(added.voided, []);
    assert.deepEqual(added.decision.options.slice(0, 2), options);
    const unchanged = await edit(["Plan A", "Plan B", "Plan C"]);
    assert.deepEqual(unchanged.changed, []);
    assert.equal(unchanged.recheck, false);
    assert.deepEqual(unchanged.decision.options.slice(0, 2), options);
  });

  it("the edit preview and the saved edit agree about ballots cast in an extension", async t => {
    const team = voteTeam(t, { format: 2 }), alice = await team.device("alice");
    const options = [{ id: "a", label: "Plan A" }, { id: "b", label: "Plan B" }, { id: "c", label: "Plan C" }];
    const id = await alice.decide({ options, quorum: 3, closesAt: new Date(Date.now() + MINUTE).toISOString() });
    const bob = await team.device("bob"), carol = await team.device("carol");
    team.pass(HOUR);
    await bob.vote(id, ["c"]);
    await carol.vote(id, ["c"]);
    await team.sync();
    assert.equal(alice.state(id).tally.counts.c, 2);
    const { host, request } = await alice.screen(), modal = host.openDialog(id);
    await host.settle();
    modal.child.startEdit();
    const { rows, effects } = modal.child.editing;
    host.click(rows.find(row => row.id === "c").remove);
    await host.settle();
    const preview = effects.textContent;
    modal.close();
    const { voided } = await request({ operation: "decision.edit", id, expectedHeads: alice.heads(id), patch: { options: options.slice(0, 2) } });
    const affected = votes => votes.map(b => [b.actor, b.reason]);
    assert.deepEqual(affected(alice.state(id).tally.void), [["bob", "option-removed"], ["carol", "option-removed"]]);
    assert.deepEqual(affected(voided), affected(alice.state(id).tally.void));
    assert.match(preview, /bob.*carol.*their votes become void/i);
  });

  it("wording matches exact spaces first and asks for an ID rather than guessing between similar options", async t => {
    const team = voteTeam(t, { format: 2 }), alice = await team.device("alice");
    const options = [{ id: "a", label: "Plan  A" }, { id: "b", label: "Plan A" }, { id: "c", label: "Plan C" }];
    const id = await alice.decide({ options }), bob = await team.device("bob"), carol = await team.device("carol");
    await bob.vote(id, ["a"]);
    await carol.vote(id, ["b"]);
    await team.sync();
    const { request } = await alice.screen(), before = alice.heads(id);
    const edit = options => request({ operation: "decision.edit", id, expectedHeads: before, patch: { options } });
    await assert.rejects(edit(["Plan   A", "Plan C"]), { detail: "invalid", message: /ID/ });
    const unchanged = await edit([{ id: "a", label: "Plan A" }, "Plan A", "Plan C"]);
    assert.deepEqual(unchanged.changed, []);
    const removed = await edit(["Plan  A", "Plan C"]);
    assert.deepEqual(removed.decision.options, [options[0], options[2]]);
    assert.deepEqual(removed.voided.map(b => b.actor), ["carol"]);
    assert.deepEqual(alice.state(id).tally.ballots.map(b => b.actor), ["bob"]);
  });

  it("a missing task does not prevent an owner ending or reopening a vote or a reviewer approving a page", async t => {
    const team = voteTeam(t), alice = await team.device("alice"), bob = await team.device("bob"), taskId = newId();
    alice.journal.externalTask = id => id === taskId ? { id, kind: "task", conflicts: {} } : null;
    const vote = await alice.decide({ taskId }), review = await alice.decide({ ...REVIEW, taskId });
    await team.sync();
    alice.journal.externalTask = () => null;
    await bob.vote(vote, ["a"]);
    await bob.vote(review, ["approve"]);
    await team.sync();
    await bob.api.mutate("decision", review, { status: "closed", outcome: "approve" }, { expectedHeads: bob.heads(review), resolve: true });
    const { request } = await alice.screen();
    await request({ operation: "decision.end", id: vote, expectedHeads: alice.heads(vote) });
    assert.equal(alice.state(vote).outcome, "a");
    await request({ operation: "decision.open", id: vote, expectedHeads: alice.heads(vote) });
    await team.sync();
    for (const device of team.devices) {
      assert.equal(pageOf(device, review), "approved, round 1");
      assert.equal(device.state(vote).phase, "voting");
      for (const id of [vote, review]) assert.equal(device.get(id).values.taskId, taskId);
    }
  });

  it("a page review is decided on its page: its owner's agent can neither conclude it as approved nor reopen it, and the page keeps waiting for its reviewer", async t => {
    const team = voteTeam(t), alice = await team.device("alice"), bob = await team.device("bob");
    const id = await alice.decide(REVIEW);
    await team.sync();
    const { request } = await alice.screen();
    team.pass(MINUTE);
    for (const outcome of ["approve", "revise"]) {
      assert.equal(await refusalOf(() => request({ operation: "decision.conclude", id, expectedHeads: alice.heads(id), outcome })), "review");
    }
    await team.sync();
    assert.equal(pageOf(bob, id), "pending, round 1");

    await bob.vote(id, ["approve"]);
    await bob.api.mutate("decision", id, { status: "closed", outcome: "approve" });
    await team.sync();
    assert.equal(pageOf(alice, id), "approved, round 1");
    assert.equal(await refusalOf(() => request({ operation: "decision.open", id, expectedHeads: alice.heads(id) })), "review");
    await team.sync();
    assert.equal(pageOf(bob, id), "approved, round 1");
  });

  it("a decision whose page was deleted refuses a conclusion, a reopening, its application to a task and its deletion, as it refuses an edit", async t => {
    const team = voteTeam(t), alice = await team.device("alice");
    const id = await alice.decide({ status: "closed", outcome: "a" });
    const screen = await alice.screen(), { request } = screen, before = alice.heads(id);
    deletePageOf(screen, id);
    for (const message of [
      { operation: "decision.conclude", outcome: "b" }, { operation: "decision.open" }, { operation: "decision.edit", patch: { title: "Other" } },
      { operation: "decision.delete" }, { operation: "decision.apply", confirmed: true, expectedTaskHeads: [], patch: { status: "done" } },
    ]) {
      assert.equal(await refusalOf(() => request({ id, expectedHeads: before, ...message })), "archived", message.operation);
    }
    assert.deepEqual(alice.heads(id), before);
  });

  it("an archived decision is deleted only after it is unarchived, by an agent as in the dialog", async t => {
    const team = voteTeam(t), alice = await team.device("alice");
    const id = await alice.decide();
    const { request } = await alice.screen();
    await alice.api.archive("decision", id, { expectedHeads: alice.heads(id) });
    assert.equal(await refusalOf(() => request({ operation: "decision.delete", id, expectedHeads: alice.heads(id) })), "archived");
    assert.ok(alice.get(id), "the archived decision is still there");
    await alice.api.unarchive("decision", id);
    assert.equal(await refusalOf(() => request({ operation: "decision.delete", id, expectedHeads: alice.heads(id) })), "accepted");
    assert.equal(alice.get(id), null);
  });

  for (const format of [1, 2]) it(`a draft never starts past its deadline, even in the queue (format ${format})`, async t => {
    const team = voteTeam(t, { format }), alice = await team.device("alice");
    const id = await alice.decide({ status: "draft", closesAt: new Date(Date.now() + MINUTE).toISOString() });
    const screen = await alice.screen(), { request, host } = screen, expectedHeads = alice.heads(id);
    const release = await holdWrites(screen);
    const open = { operation: "decision.open", id, expectedHeads };
    const refused = refusalOf(() => request(open));
    await host.settle();
    team.pass(MINUTE);
    release();
    assert.equal(await refused, format === 1 ? "format" : "deadline");
    assert.deepEqual(alice.heads(id), expectedHeads);
    const modal = host.openDialog(id);
    await host.settle();
    host.click(modal.child.closeButton);
    await host.settle();
    assert.deepEqual(alice.heads(id), expectedHeads);
    if (format === 1) assert.match(modal.child.ownerStatus.textContent, /new vote/i);
    else {
      assert.ok(modal.child.reopenDate);
      host.click(modal.child.reopenEl.querySelector("[data-action=reopen]"));
      await host.settle();
      assert.equal(alice.state(id).phase, "voting");
      assert.equal(alice.state(id).extensions, 0);
      assert.ok(Date.parse(alice.get(id).values.closesAt) > Date.now());
    }
    modal.close();
    const other = await alice.decide({ status: "draft", closesAt: new Date(Date.now()).toISOString() });
    const closesAt = new Date(Date.now() + HOUR).toISOString();
    const result = await refusalOf(() => request({ ...open, id: other, expectedHeads: alice.heads(other), closesAt }));
    assert.equal(result, format === 1 ? "format" : "accepted");
    assert.equal(alice.state(other).phase, format === 1 ? "draft" : "voting");
  });

  it("an owner's agent still opens a draft, concludes a vote and reopens it, and a stale or foreign request names its reason", async t => {
    const team = voteTeam(t), alice = await team.device("alice"), bob = await team.device("bob");
    const id = await alice.decide({ status: "draft" });
    const { request } = await alice.screen(), old = alice.heads(id);
    team.pass(MINUTE);
    await request({ operation: "decision.open", id, expectedHeads: old });
    assert.equal(alice.get(id).values.status, "open");
    assert.equal(await refusalOf(() => request({ operation: "decision.conclude", id, expectedHeads: old, outcome: "a" })), "stale");
    await request({ operation: "decision.conclude", id, expectedHeads: alice.heads(id), outcome: "a", rationale: "Cheaper" });
    assert.deepEqual([alice.get(id).values.status, alice.get(id).values.outcome, alice.get(id).values.rationale], ["closed", "a", "Cheaper"]);
    await request({ operation: "decision.open", id, expectedHeads: alice.heads(id) });
    assert.deepEqual([alice.get(id).values.status, alice.get(id).values.outcome], ["open", ""]);
    await team.sync();
    const other = await bob.screen();
    assert.equal(await refusalOf(() => other.request({ operation: "decision.conclude", id, expectedHeads: bob.heads(id), outcome: "b" })), "not-owner");
  });
});

describe("the pages stored with an owner's edit", () => {
  const page = target => ({ kind: "page", target, relation: "link" });
  const old = "Notes/Budget.md", shown = "Notes/Last year.md", other = "Notes/Costs.md";

  for (const state of ["behind", "offline", "two places", "current"]) {
    it(`the agent and the dialog store a move only if current and unambiguous: ${state}`, async t => {
      const team = voteTeam(t, { format: 2 }), alice = await team.device("alice");
      let ready = false;
      alice.api.moves = {
        current: async () => {
          if (state === "offline") throw new Error("No history");
          await Promise.resolve();
          ready = state !== "behind";
          return ready;
        },
        resolve: (path, opts) => path !== old ? path : opts?.sure && (!ready || state === "two places") ? null : shown,
      };
      const { host, request } = await alice.screen();
      for (const ui of [false, true]) for (const links of [false, true]) {
        ready = false;
        const id = await alice.decide({ links: [page(old), page(other)] });
        const change = { remove: [page(other)] };
        if (ui) {
          const modal = host.openDialog(id);
          await host.settle();
          if (links) await modal.child.changeLinks(change);
          else await modal.child.saveOwnerField("priority", "high");
          modal.close();
        } else {
          const action = links ? { operation: "decision.link", ...change } : { operation: "decision.edit", patch: { priority: "high" } };
          const result = await request({ id, expectedHeads: alice.heads(id), ...action });
          assert.equal(result.decision.links[0].target, shown, "the display follows even an uncertain move");
        }
        const stored = alice.get(id).values;
        if (!links) assert.equal(stored.priority, "high");
        assert.deepEqual(stored.links.map(l => l.target), [state === "current" ? shown : old, ...(links ? [] : [other])], ui ? "dialog" : "agent");
      }
    });
  }

  it("a linked page that was renamed is shown, found, opened and stored at its new place although another page has its name, and that one can be linked beside it", async t => {
    const team = voteTeam(t, { format: 2 }), alice = await team.device("alice"), id = await alice.decide({ links: [page(old)] }), renamed = Date.now() + 1;
    team.pass(MINUTE);
    alice.api.moves = { current: async () => true, ready: () => true, resolve: (path, { since = null } = {}) => (path === old && since !== null && since < renamed ? shown : path) };
    const { host, request } = await alice.screen(), links = async () => (await request({ operation: "decision.get", id })).links.map(link => link.target);
    const query = async linked => (await request({ operation: "decision.query", linked })).decisions.map(found => found.id);
    assert.deepEqual([await links(), await query(shown)], [[shown], [id]]);
    const modal = host.openDialog(id);
    await host.settle();
    assert.equal(modal.child.linksBody.querySelector(".orbit-decisions-link-title").textContent, "Last year");
    await modal.child.changeLinks({ add: [page(old)] });
    modal.close();
    assert.deepEqual(alice.get(id).values.links.map(link => link.target), [shown, old]);
    assert.deepEqual(await links(), [shown, old]);
  });

  it("a linked page that is gone reads Deleted and opens nothing, although another page has its name", async t => {
    const team = voteTeam(t, { format: 2 }), alice = await team.device("alice"), id = await alice.decide({ links: [page(old)] });
    alice.api.moves = { current: async () => true, ready: () => true, resolve: (path, { since = null } = {}) => (since === null ? path : null) };
    alice.api.documentLifecycle = { version: 1, history: () => [], status: (path, { since = null } = {}) => (since === null ? { state: "live", path } : { state: "deleted", path: shown, at: 1, by: "bob" }) };
    const { host } = await alice.screen();
    host.app.vault.getAbstractFileByPath = path => (path === old ? Object.assign(new host.obsidian.TFile(), { path }) : null);
    const modal = host.openDialog(id);
    await host.settle();
    const row = modal.child.linksBody.querySelector(".orbit-decisions-link-row");
    assert.deepEqual([row.querySelector(".orbit-decisions-link-title button"), Boolean(row.querySelector('[data-document-state="deleted"]'))], [null, true]);
    modal.close();
    assert.deepEqual(alice.get(id).values.links, [page(old)]);
  });

  it("the agent can remove a confirmed move by either the old or the new path", async t => {
    const team = voteTeam(t, { format: 2 }), alice = await team.device("alice");
    alice.api.moves = { current: async () => true, resolve: path => path === old ? shown : path };
    const { request } = await alice.screen();
    for (const target of [old, shown]) {
      const id = await alice.decide({ links: [page(old)] });
      await request({ operation: "decision.link", id, expectedHeads: alice.heads(id), remove: [page(target)] });
      assert.deepEqual(alice.get(id).values.links, []);
    }
  });

  function indexOf(...turns) {
    const placesAt = time => turns.findLast(([from]) => from <= time)[1];
    return {
      current: async () => true, ready: () => true,
      resolve(path, { since = Infinity, at = null } = {}) { const named = placesAt(since)[path], places = placesAt(at ? at.since : Infinity); return Object.keys(places).find(place => places[place] === named) ?? null; },
    };
  }

  it("an agent that replaces a page by the next page of its old name in one request gets the next page, and keeps the other links", async t => {
    const team = voteTeam(t, { format: 2 }), alice = await team.device("alice"), id = await alice.decide({ links: [page(old), page(other)] }), before = Date.now();
    team.pass(MINUTE);
    const renamed = Date.now();
    team.pass(MINUTE);
    const pages = [[before, { [old]: "first", [other]: "costs" }], [renamed, { [shown]: "first", [old]: "next", [other]: "costs" }]];
    alice.api.moves = indexOf(...pages);
    const { host, request } = await alice.screen();
    host.app.vault.getAbstractFileByPath = path => (path === old ? Object.assign(new host.obsidian.TFile(), { path, extension: "md" }) : null);
    const { decision, changed } = await request({ operation: "decision.link", id, expectedHeads: alice.heads(id), add: [page(old)], remove: [page(shown)] });
    assert.deepEqual([decision.links.map(link => link.target).sort(), changed], [[old, other].sort(), ["links"]]);
    team.pass(MINUTE);
    alice.api.moves = indexOf(...pages, [Date.now(), { [shown]: "first", "Notes/This year.md": "next", [other]: "costs" }]);
    assert.deepEqual((await request({ operation: "decision.get", id })).links.map(link => link.target).sort(), ["Notes/This year.md", other].sort());
  });

  it("an agent removes the page that it is shown under a name, and not the page that was stored under it", async t => {
    const team = voteTeam(t, { format: 2 }), alice = await team.device("alice"), id = await alice.decide({ links: [page(shown), page(old)] }), before = Date.now();
    team.pass(MINUTE);
    alice.api.moves = indexOf([before, { [shown]: "first", [old]: "next" }], [Date.now(), { [other]: "first", [shown]: "next" }]);
    team.pass(MINUTE);
    const { request } = await alice.screen();
    assert.deepEqual((await request({ operation: "decision.get", id })).links.map(link => link.target), [other, shown]);
    const { decision } = await request({ operation: "decision.link", id, expectedHeads: alice.heads(id), remove: [page(shown)] });
    assert.deepEqual([decision.links.map(link => link.target), alice.get(id).values.links], [[other], [page(other)]]);
  });

  it("Remove in the dialog still addresses the stored link when the displayed path is uncertain", async t => {
    const team = voteTeam(t, { format: 2 }), alice = await team.device("alice");
    alice.api.moves = { current: async () => false, resolve: () => shown };
    const id = await alice.decide({ links: [page(old)] }), { host } = await alice.screen();
    const modal = host.openDialog(id);
    await host.settle();
    host.click(modal.child.linksBody.querySelector('[data-action="remove-link"]'));
    await host.settle(20);
    assert.deepEqual(alice.get(id).values.links, []);
    modal.close();
  });
});

describe("an owner's change that waits for its turn", () => {
  const REVIEW_LINK = { rationale: "Follows the page" };
  const changes = {
    "decision.open": { values: { status: "closed", outcome: "a" } },
    "decision.conclude": { message: { outcome: "a" } },
    "decision.edit": { message: { patch: { priority: "high" } } },
    "decision.link": { message: { add: [{ kind: "task", target: newId() }] }, format: 2 },
    "decision.end": {},
    "decision.delete": {},
  };
  const meanwhile = {
    "was archived on another device": async ({ team, other, id }) => { await other.api.archive("decision", id, { expectedHeads: other.heads(id) }); await team.sync(); },
    "lost its page": async ({ screen, id }) => deletePageOf(screen, id),
  };

  for (const [operation, { values = {}, message = {}, format = 1 }] of Object.entries(changes)) for (const [event, happen] of Object.entries(meanwhile)) {
    it(`is refused when the decision ${event} before it was written: ${operation}`, async t => {
      const team = voteTeam(t, { format }), alice = await team.device("alice"), other = await team.device("alice"), bob = await team.device("bob");
      const id = await alice.decide({ ...REVIEW_LINK, ...values });
      await team.sync();
      if (!values.status) { await bob.vote(id, ["a"]); await team.sync(); }
      if (message.add) await alice.api.mutate("task", message.add[0].target, { title: "Order", description: "", status: "todo", assignee: "", priority: "none", labels: [], project: "", cycle: "", due: "", note: "", decisionId: "", blockedBy: [], rank: 1, archived: false });
      const screen = await alice.screen(), release = await holdWrites(screen), before = alice.heads(id);
      const refused = refusalOf(() => screen.request({ operation, id, expectedHeads: before, ...message }));
      await screen.host.settle(20);
      await happen({ team, screen, other, id });
      release();
      assert.equal(await refused, "archived");
      assert.deepEqual([alice.heads(id), alice.journal.hidden("decision", id)], [before, null], "nothing was written");
    });
  }

  for (const change of ["a different maintainer signs in", "Identity reloads"]) {
    it(`never deletes under a replacement identity when ${change} before a queued deletion`, async t => {
      const team = voteTeam(t, { admins: ["bob"] }), alice = await team.device("alice"), id = await alice.decide();
      const screen = await alice.screen(), release = await holdWrites(screen);
      const result = refusalOf(() => screen.request({ operation: "decision.delete", id, expectedHeads: alice.heads(id) }));
      await screen.host.settle();
      if (change === "Identity reloads") screen.app.plugins.plugins["orbit-identity"].api = { ...alice.api };
      else alice.as("bob");
      release();
      assert.notEqual(await result, "accepted");
      assert.ok(alice.get(id) && !alice.journal.hidden("decision", id), "neither account deleted the decision");
    });
  }

  it("a deleted decision takes its own note along, and writes down that Orbit removed it", async t => {
    const team = voteTeam(t), alice = await team.device("alice"), id = await alice.decide(), { host, app, request } = await alice.screen();
    const { place } = host.load("orbit-core/collab/store-layout.js"), { storeRemovals } = host.load("orbit-core/collab/store-removals.js");
    const { decisionBlock, REFERENCE_HEADING } = host.load("orbit-decisions/src/blocks.js"), text = `${REFERENCE_HEADING}\n\n${decisionBlock(id)}\n`;
    const file = Object.assign(new host.obsidian.TFile(), { path: `${place("decisions")}/${id}.md` }), local = new Map(), trashed = [];
    Object.assign(app.vault, { getAbstractFileByPath: p => (p === file.path ? file : null), read: async () => text, adapter: { read: async () => text } });
    Object.assign(app, { fileManager: { trashFile: async note => { trashed.push(note.path); } }, loadLocalStorage: key => local.get(key) ?? null, saveLocalStorage: (key, value) => { local.set(key, value); } });
    await request({ operation: "decision.delete", id, expectedHeads: alice.heads(id) });
    assert.deepEqual(trashed, [file.path]);
    assert.deepEqual([...storeRemovals(app).explained(new Map([[file.path, text]]))], [file.path]);
  });

  it("is refused when the archive arrives with the very read that precedes the write", async t => {
    const team = voteTeam(t), alice = await team.device("alice"), other = await team.device("alice");
    const id = await alice.decide();
    await team.sync();
    const { request } = await alice.screen();
    await other.api.archive("decision", id, { expectedHeads: other.heads(id) });
    const purge = alice.api.purge;
    alice.api.purge = (...args) => { team.copyFiles(other, alice); return purge(...args); };
    assert.equal(await refusalOf(() => request({ operation: "decision.delete", id, expectedHeads: alice.heads(id) })), "archived");
    await team.sync();
    assert.ok(alice.get(id)?.archived, "the archived decision is still there");
  });

  for (const [event, happen] of Object.entries(meanwhile)) {
    it(`leaves the task alone when the decision ${event} while its result was being applied`, async t => {
      const team = voteTeam(t), alice = await team.device("alice"), other = await team.device("alice"), taskId = newId();
      await alice.api.mutate("task", taskId, { title: "Order", description: "", status: "todo", assignee: "", priority: "none", labels: [], project: "", cycle: "", due: "", note: "", decisionId: "", blockedBy: [], rank: 1, archived: false });
      const id = await alice.decide({ status: "closed", outcome: "a", taskId });
      await team.sync();
      const screen = await alice.screen();
      screen.host.api.workspace.audit = async entry => { if (entry.action === "apply-decision-intent") await happen({ team, screen, other, id }); return "intent"; };
      const applied = refusalOf(() => screen.request({ operation: "decision.apply", id, expectedHeads: alice.heads(id), confirmed: true, expectedTaskHeads: alice.journal.get("task", taskId).heads, patch: { status: "done" } }));
      assert.equal(await applied, "archived");
      assert.equal(alice.journal.get("task", taskId).values.status, "todo");
    });
  }

  it("in the dialog deletes no decision that was archived meanwhile, and says why", async t => {
    const team = voteTeam(t), alice = await team.device("alice"), other = await team.device("alice");
    const id = await alice.decide();
    await team.sync();
    const screen = await alice.screen(), modal = screen.host.openDialog(id), purge = alice.api.purge;
    await screen.host.settle();
    await other.api.archive("decision", id, { expectedHeads: other.heads(id) });
    alice.api.purge = (...args) => { team.copyFiles(other, alice); return purge(...args); };
    await modal.child.act(modal.child.deleteButton, () => modal.child.deleteDecision());
    assert.ok(alice.get(id)?.archived, "the archived decision is still there");
    assert.match(modal.child.ownerStatus.textContent, /archived/);
    modal.close();
  });
});

describe("a decision whose page was deleted", () => {
  for (const entry of ["dialog", "agent"]) {
    it(`a tie-break from the ${entry} cannot be recorded after its page disappears at the write`, async t => {
      const team = voteTeam(t, { format: 2, tieBreaker: "carol" }), alice = await team.device("alice");
      const id = await alice.decide({ closesAt: new Date(Date.now() + MINUTE).toISOString() });
      const bob = await team.device("bob"), carol = await team.device("carol");
      await bob.vote(id, ["a"]);
      await alice.vote(id, ["b"]);
      await team.sync();
      team.pass(HOUR);
      const screen = await carol.screen(), tie = carol.api.tiebreak, request = () => screen.request({ operation: "decision.tiebreak", id, choice: "b" });
      assert.equal(carol.state(id).waiting, "tiebreak");
      carol.api.tiebreak = (...args) => { deletePageOf(screen, id); return tie(...args); };
      if (entry === "agent") assert.equal(await refusalOf(request), "archived");
      else {
        const modal = screen.host.openDialog(id);
        await screen.host.settle();
        await assert.rejects(modal.child.breakTie("b"), /Restore the page/);
        modal.close();
      }
      assert.equal(carol.state(id).waiting, "tiebreak");
      carol.api.tiebreak = tie;
      deletePageOf(screen);
      await request();
      assert.equal(carol.state(id).outcome, "b");
    });
  }

  it("a ballot in flight cannot be cast after its page was deleted", async t => {
    const team = voteTeam(t), alice = await team.device("alice"), id = await alice.decide(), bob = await team.device("bob");
    const screen = await bob.screen(), gate = bob.holdNextWrite();
    const vote = assert.rejects(screen.plugin.vote(id, ["a"]), { code: "archived", message: /Restore the page/ });
    await screen.host.settle();
    assert.equal(bob.counts.mutate, 1);
    deletePageOf(screen, id);
    gate.resolve();
    await vote;
    assert.equal(bob.journal.list("ballot").length, 0);
  });

  it("asks for the page to be restored, for unarchiving it is impossible, while an archived one asks to be unarchived", async t => {
    const team = voteTeam(t, { format: 2, tieBreaker: "alice" }), alice = await team.device("alice"), bob = await team.device("bob");
    const id = await alice.decide(), theirs = await bob.decide();
    await team.sync();
    const screen = await alice.screen(), { request, plugin } = screen;
    const messagesOf = async () => {
      const messages = [];
      for (const run of [
        () => request({ operation: "decision.conclude", id, expectedHeads: alice.heads(id), outcome: "a" }), () => request({ operation: "decision.end", id, expectedHeads: alice.heads(id) }),
        () => request({ operation: "decision.delete", id, expectedHeads: alice.heads(id) }), () => request({ operation: "decision.tiebreak", id: theirs, choice: "a" }), () => plugin.vote(id, ["a"]),
      ]) await run().then(() => messages.push("accepted"), error => messages.push(error.message));
      return messages;
    };
    deletePageOf(screen, id, theirs);
    for (const message of await messagesOf()) assert.match(message, /Restore the page/);
    const modal = screen.host.openDialog(id);
    await screen.host.settle();
    assert.equal(modal.child.archiveButton.hidden, true);
    assert.match(modal.child.ballotHelp.textContent, /Restore the page/);
    modal.close();
    deletePageOf(screen);
    await alice.api.archive("decision", id, { expectedHeads: alice.heads(id) });
    await bob.api.archive("decision", theirs, { expectedHeads: bob.heads(theirs) });
    await team.sync();
    for (const message of await messagesOf()) assert.match(message, /Unarchive it/);
  });
});

describe("the dialog of a page review whose page is not listed", () => {
  it("offers its owner neither a reopening nor an edit of its context, so a review never moves on outside its page", async t => {
    const team = voteTeam(t, { format: 2 }), alice = await team.device("alice"), bob = await team.device("bob");
    const id = await alice.decide(REVIEW);
    await team.sync();
    await bob.vote(id, ["approve"]);
    await bob.api.mutate("decision", id, { status: "closed", outcome: "approve" });
    await team.sync();
    const { host } = await alice.screen(), modal = host.openDialog(id), dialog = modal.child;
    await host.settle();
    assert.equal(dialog.closeButton.hidden, true, "no reopening");
    assert.equal(dialog.contextButton.hidden, true, "no edit of the context, which names the page");
    assert.equal(dialog.editButton.hidden, true, "no edit of the question, options or reviewers");
    assert.equal(dialog.deleteButton.hidden, false, "its owner can still delete it");
    modal.close();
  });
});
