"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { createMockObsidian, createMockDocument, loadDecisionModule } = require("./helpers/mock-env.cjs");

const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";
const TASK_1 = "33333333-3333-4333-8333-333333333333";

function makeDecisionRecord({
  id = UUID_1,
  owner = "alice",
  title = "Pick runtime",
  options = [{ id: "opt-a", label: "Node" }, { id: "opt-b", label: "Deno" }],
  allowOther = true,
  status = "open",
  outcome = "",
  closesAt = new Date(Date.now() + 60000).toISOString(),
  taskId = "",
  quorum = 1,
  heads = ["h1"],
  history = [{ id: "h1", parents: [], at: "2026-11-14T00:00:00.000Z", actor: owner, patch: { status } }],
} = {}) {
  return {
    id,
    kind: "decision",
    heads,
    conflicts: {},
    tiebreak: null,
    archived: null,
    history,
    values: {
      title,
      options,
      mode: "single",
      allowOther,
      eligible: [],
      quorum,
      closesAt,
      status,
      outcome,
      rationale: "",
      taskId,
      links: [],
      priority: "none",
      permission: "team",
      owner,
    },
  };
}

function makeBallotRecord({ decisionId = UUID_1, actor = "bob", choices = ["opt-a"], otherText = "", at = "2026-11-14T01:00:00.000Z", head = "b1" } = {}) {
  return {
    id: `${decisionId}--${actor}`,
    kind: "ballot",
    heads: [head],
    conflicts: {},
    history: [{ id: head, parents: [], at, actor, patch: { decisionId, choices, otherText, withdrawn: false } }],
    values: { decisionId, choices, otherText, withdrawn: false, owner: actor },
  };
}

describe("S4-05, S4-06, S4-07: deadlines, Other resolution, and grace timers", () => {
  const obsidian = createMockObsidian();
  const core = loadDecisionModule("core.js", obsidian);
  const results = loadDecisionModule("results.js", obsidian);
  const voteView = loadDecisionModule("vote-view.js", obsidian);
  const modals = loadDecisionModule("modals.js", obsidian);
  const card = loadDecisionModule("card.js", obsidian);
  const ownerModule = loadDecisionModule("dialog/owner.js", obsidian);

  it("S4-05: saveOwner checks extended voteDeadline rather than stale raw closesAt", async () => {
    const now = Date.now();
    const rawClosesAt = new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString();
    const decision = makeDecisionRecord({ status: "closed", outcome: "opt-a", closesAt: rawClosesAt });
    const computedState = core.decisionState(decision, [], { team: { decisionFormat: 2, tieBreaker: "" }, now });
    assert.equal(computedState.phase, "closed");
    assert.equal(computedState.extensions, 1);
    assert.ok(Date.parse(computedState.deadline) > now);
    const openState = core.decisionState({ ...decision, values: { ...decision.values, status: "open", outcome: "" } }, [], { team: { decisionFormat: 2, tieBreaker: "" }, now });
    assert.equal(openState.phase, "voting");
    const note = voteView.stateNote(openState, null, decision);
    assert.ok(note && /extended to/i.test(note.text), `Expected extension stateNote, got: ${JSON.stringify(note)}`);

    const mutations = [];
    const api = {
      version: 1,
      workspace: { version: 1 },
      getActor: () => "alice",
      team: () => ({ decisionFormat: 2, tieBreaker: "" }),
      list: () => [],
      get: (kind, id) => (kind === "decision" && id === UUID_1 ? decision : null),
      mutate: async (kind, id, patch, opts) => {
        mutations.push({ kind, id, patch, opts });
        return { ...decision, values: { ...decision.values, ...patch } };
      },
      refresh: async () => {},
      errors: () => [],
    };
    const app = { plugins: { plugins: { "orbit-identity": { api } } } };

    const proto = ownerModule.prototype;
    let refreshed = 0;
    let guarded = null;
    const host = Object.create(proto);
    Object.assign(host, {
      id: UUID_1,
      plugin: { app, active: true, enqueue: fn => fn(), guard: fn => (guarded = Promise.resolve(fn())) },
      actor: "alice",
      canManage: true,
      format2: true,
      busy: false,
      alive: true,
      vote: computedState,
      decisionRevision: JSON.stringify([decision.heads, decision.values, decision.conflicts]),
      ownerStatus: createMockDocument().createElement("div"),
      releaseKeys() {},
      refresh() { refreshed++; },
    });

    host.startReopen();
    assert.equal(Boolean(host.reopening), false, "startReopen must not treat an extended deadline as past");
    await guarded;
    assert.equal(mutations.length, 1, "saveOwner must succeed without rejecting stale closesAt when voteDeadline extended it");
    assert.deepEqual(mutations[0].patch, { status: "open", outcome: "" });
    assert.equal(host.ownerStatus.textContent, "Voting reopened. The original deadline still applies.");
    assert.equal(refreshed > 0, true);
  });

  it("S4-06: endPlan lets owner choose 'other' when allowOther is true and accepts winner 'other'", () => {
    const decision = makeDecisionRecord({ allowOther: true });
    const leadingOther = {
      phase: "ended",
      deadline: "2026-11-14T00:00:00.000Z",
      counting: false,
      outcome: "",
      waiting: "owner",
      result: { kind: "single", empty: false, belowQuorum: false, other: true },
    };
    const plan = results.endPlan(decision, leadingOther, { actor: "alice", admin: false });
    assert.equal(plan.ok, false);
    assert.equal(plan.code, "choose");
    assert.equal(plan.other, true);
    assert.deepEqual(plan.tied, ["opt-a", "opt-b", "other"]);

    const manualOther = results.endPlan(decision, leadingOther, { actor: "alice", choice: "other", admin: false });
    assert.equal(manualOther.ok, true);
    assert.deepEqual(manualOther.patch, { status: "closed", outcome: "other" });
    assert.equal(voteView.stateNote(leadingOther, null, decision)?.text, "Other leads, waiting for the owner");

    const withoutOther = makeDecisionRecord({ allowOther: false });
    const planNoOther = results.endPlan(withoutOther, leadingOther, { actor: "alice", admin: false });
    assert.deepEqual(planNoOther.tied, ["opt-a", "opt-b"]);

    const unanimousOtherEarly = {
      phase: "voting",
      deadline: new Date(Date.now() + 60000).toISOString(),
      counting: false,
      outcome: "",
      decidedBy: "",
      waiting: "",
      result: { kind: "single", empty: false, belowQuorum: false, winner: "other", otherText: "Use SQLite" },
    };
    const autoPlan = results.endPlan(decision, unanimousOtherEarly, { actor: "alice", admin: false });
    assert.equal(autoPlan.ok, true);
    assert.deepEqual(autoPlan.patch, { status: "closed", outcome: "other" });

    const unanimousOtherEnded = {
      ...unanimousOtherEarly,
      phase: "ended",
      deadline: "2026-11-14T00:00:00.000Z",
      outcome: "other",
      decidedBy: "votes",
    };
    assert.equal(results.endPlan(decision, unanimousOtherEnded, { actor: "alice", admin: false }).code, "ended");
  });

  it("S4-07: OpenDecisionModal & DecisionCardChild track ballot revisions, grace CTA hiding, and GRACE_MS timers", () => {
    const now = Date.now();
    // Deadline passed 30s ago -> inside 2-minute VOTE_GRACE_MS counting window!
    const closesAt = new Date(now - 30000).toISOString();
    const decision = makeDecisionRecord({ closesAt, status: "open" });
    const ballot1 = makeBallotRecord({ decisionId: UUID_1, actor: "bob", choices: ["opt-a"], head: "b1" });
    const ballot2 = makeBallotRecord({ decisionId: UUID_1, actor: "bob", choices: ["opt-b"], head: "b2" });

    let currentBallots = [ballot1];
    const api = {
      version: 1,
      workspace: { version: 1 },
      getActor: () => "alice",
      team: () => ({ decisionFormat: 2, tieBreaker: "" }),
      list: kind => (kind === "decision" ? [decision] : kind === "ballot" ? currentBallots : []),
      get: (kind, id) => (kind === "decision" && id === UUID_1 ? decision : kind === "ballot" && id === `${UUID_1}--bob` ? currentBallots[0] : null),
      mutate: async () => decision,
      refresh: async () => {},
      errors: () => [],
      getMembers: () => [{ login: "alice" }, { login: "bob" }],
    };
    const app = {
      plugins: { plugins: { "orbit-identity": { api } } },
      workspace: { on: () => () => {} },
    };
    const plugin = { app, modals: new Set(), renderers: new Set(), registerEvent() {}, openDecision() {}, resolve() {} };

    const originalSetTimeout = globalThis.setTimeout;
    const originalClearTimeout = globalThis.clearTimeout;
    const scheduled = [];
    const cleared = [];
    globalThis.setTimeout = (fn, delay) => {
      const handle = { fn, delay, id: scheduled.length + 1 };
      scheduled.push(handle);
      return handle;
    };
    globalThis.clearTimeout = handle => {
      if (handle) cleared.push(handle);
    };

    try {
      const modal = new modals.OpenDecisionModal(plugin);
      modal.markdownOwner = new obsidian.Component();
      modal.markdownOwner.load();
      modal.countEl = createMockDocument().createElement("p");
      modal.listEl = modal.contentEl;
      modal.setTitle = () => {};
      modal.renderList();
      const sig1 = modal.signature;
      currentBallots = [ballot2];
      modal.renderList();
      const sig2 = modal.signature;
      assert.notEqual(sig1, sig2, "signature must change when ballot choice/head updates even if votes count is unchanged");

      modal.scheduleDeadline([{ decision, vote: core.decisionState(decision, currentBallots, { team: { decisionFormat: 2, tieBreaker: "" } }) }]);
      assert.equal(scheduled.length >= 1, true, "should schedule timer for end of 2-minute counting grace period");
      const lastTimer = scheduled[scheduled.length - 1];
      const expectedTarget = Date.parse(closesAt) + core.VOTE_GRACE_MS;
      const expectedDelay = Math.max(250, expectedTarget - Date.now());
      assert.ok(Math.abs(lastTimer.delay - expectedDelay) < 2000, `Expected delay ~${expectedDelay}, got ${lastTimer.delay}`);

      modal.onClose();
      assert.ok(cleared.includes(lastTimer), "onClose must clear scheduled deadlineTimer");

      // DecisionCardChild hides Vote CTA during 2-minute counting window and keeps it visible while voting
      const cardEl = createMockDocument().createElement("div");
      const cardChild = new card.DecisionCardChild(cardEl, plugin, UUID_1, "Notes/test.md");
      cardChild.onload();
      assert.equal(cardChild.voteButton.hidden, true, "Vote button must be hidden during 2-minute grace period");
      const cardTimer = cardChild.deadlineTimer;
      assert.ok(cardTimer, "DecisionCardChild must schedule refresh timer across grace period");
      cardChild.unload();
      assert.ok(cleared.includes(cardTimer), "unload must clear DecisionCardChild deadlineTimer");
    } finally {
      globalThis.setTimeout = originalSetTimeout;
      globalThis.clearTimeout = originalClearTimeout;
    }
  });

  it("PERF-10: OpenDecisionModal defers row DOM and renderMarkdown in collapsed closed/archived groups until toggled open", async () => {
    const renderedTitles = [];
    const lazyObsidian = createMockObsidian({
      MarkdownRenderer: {
        async render(_app, md, el) {
          renderedTitles.push(md);
          const p = el.ownerDocument.createElement("p");
          p.textContent = md;
          el.appendChild(p);
        },
      },
    });
    const lazyModals = loadDecisionModule("modals.js", lazyObsidian);

    const activeDec = makeDecisionRecord({
      id: UUID_1,
      title: "Active Question",
      status: "open",
      closesAt: new Date(Date.now() + 3600000).toISOString(),
    });
    const closedDec = makeDecisionRecord({
      id: UUID_2,
      title: "Closed Question",
      status: "closed",
      outcome: "opt-a",
    });
    const archivedDec = {
      ...makeDecisionRecord({
        id: "44444444-4444-4444-8444-444444444444",
        title: "Archived Question",
        status: "closed",
        outcome: "opt-b",
      }),
      archived: { at: "2026-11-14T02:00:00.000Z", actor: "alice" },
    };

    const records = [activeDec, closedDec, archivedDec];
    const api = {
      version: 1,
      workspace: { version: 1 },
      getActor: () => "alice",
      team: () => ({ decisionFormat: 2, tieBreaker: "" }),
      list: kind => (kind === "decision" ? records : []),
      get: (kind, id) => (kind === "decision" ? records.find(r => r.id === id) || null : null),
      mutate: async () => activeDec,
      refresh: async () => {},
      errors: () => [],
      getMembers: () => [{ login: "alice" }],
    };
    const app = {
      plugins: { plugins: { "orbit-identity": { api } } },
      workspace: { on: () => () => {} },
    };
    const plugin = { app, modals: new Set(), renderers: new Set(), registerEvent() {}, openDecision() {}, resolve() {} };

    const modal = new lazyModals.OpenDecisionModal(plugin);
    modal.markdownOwner = new lazyObsidian.Component();
    modal.markdownOwner.load();
    modal.countEl = createMockDocument().createElement("p");
    modal.listEl = modal.contentEl;
    modal.setTitle = () => {};
    modal.renderList();
    await Promise.resolve();
    await Promise.resolve();

    const groups = modal.listEl.querySelectorAll("details");
    assert.equal(groups.length, 3, "expected Active, Closed, and Archived groups");
    assert.equal(groups[0].open, true);
    assert.equal(groups[1].open, false);
    assert.equal(groups[2].open, false);

    assert.equal(groups[0].querySelectorAll(".orbit-decisions-row").length, 1);
    assert.equal(groups[1].querySelectorAll(".orbit-decisions-row").length, 0, "collapsed Closed group must not render rows eagerly");
    assert.equal(groups[2].querySelectorAll(".orbit-decisions-row").length, 0, "collapsed Archived group must not render rows eagerly");
    assert.equal(renderedTitles.includes("Active Question"), true);
    assert.equal(renderedTitles.includes("Closed Question"), false);
    assert.equal(renderedTitles.includes("Archived Question"), false);

    const fireToggle = details => {
      for (const fn of details.listeners.get("toggle") || []) fn({ target: details, currentTarget: details });
    };

    // Expand Closed group once and verify lazy population + dedupe on re-toggle
    groups[1].open = true;
    fireToggle(groups[1]);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(groups[1].querySelectorAll(".orbit-decisions-row").length, 1);
    assert.equal(renderedTitles.includes("Closed Question"), true);
    assert.equal(renderedTitles.includes("Archived Question"), false);

    groups[1].open = false;
    fireToggle(groups[1]);
    groups[1].open = true;
    fireToggle(groups[1]);
    assert.equal(groups[1].querySelectorAll(".orbit-decisions-row").length, 1, "re-expanding Closed group must not duplicate rows");

    // Expand Archived group
    groups[2].open = true;
    fireToggle(groups[2]);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(groups[2].querySelectorAll(".orbit-decisions-row").length, 1);
    assert.equal(renderedTitles.includes("Archived Question"), true);

    modal.onClose();
  });
});

describe("S4-12: agent decision.propose validation, defaults, and symmetric taskId binding", () => {
  const obsidian = createMockObsidian();
  const { DecisionRequests } = loadDecisionModule("agent.js", obsidian);

  function createAgentHost({ tasks = [], decisions = [], members = [{ login: "alice" }, { login: "bob" }], files = {} } = {}) {
    const mutated = [];
    const taskMap = new Map(tasks.map(t => [t.id, t]));
    const decMap = new Map(decisions.map(d => [d.id, d]));
    const api = {
      version: 1,
      workspace: { version: 1 },
      getActor: () => "alice",
      team: () => ({ decisionFormat: 2, tieBreaker: "" }),
      list: kind => (kind === "task" ? [...taskMap.values()] : kind === "decision" ? [...decMap.values()] : []),
      get: (kind, id) => (kind === "task" ? taskMap.get(id) : decMap.get(id)) || null,
      mutate: async (kind, id, patch, opts) => {
        mutated.push({ kind, id, patch, opts });
        if (kind === "decision") {
          const rec = { id, kind, heads: ["h1"], conflicts: {}, history: [], values: { ...patch, owner: "alice" } };
          decMap.set(id, rec);
          return rec;
        }
        if (kind === "task") {
          const existing = taskMap.get(id);
          if (existing?.source?.inline) throw new Error("Inline task cannot store decisionId");
          const next = { ...existing, values: { ...existing.values, ...patch } };
          taskMap.set(id, next);
          return next;
        }
      },
      getMembers: () => members,
      readiness: () => ({ ready: true }),
      refresh: async () => {},
      errors: () => [],
    };
    const app = {
      vault: {
        configDir: ".obsidian",
        getAbstractFileByPath: p => files[p] || null,
        read: async f => files[f.path]?.content || "",
        modify: async (f, text) => { files[f.path].content = text; },
      },
      metadataCache: { getFileCache: () => null },
      plugins: { plugins: { "orbit-identity": { api } } },
    };
    const savedRefs = [];
    const host = new DecisionRequests();
    host.app = app;
    host.active = true;
    host.enqueue = fn => fn();
    host.saveReference = async id => { savedRefs.push(id); };
    host.logger = { info() {}, error() {}, warn() {}, perf() {} };
    return { host, api, mutated, savedRefs };
  }

  it("enforces createValues, rejects preset outcome & duplicate options, uses Yes/No defaults, and binds taskId symmetrically", async () => {
    const task = {
      id: TASK_1,
      kind: "task",
      heads: ["t1"],
      conflicts: {},
      assignees: ["bob"],
      source: { path: "Collaboration/Tasks/t.md", managed: true },
      values: { title: "Ship feature", decisionId: "" },
    };
    const { host, mutated, savedRefs } = createAgentHost({ tasks: [task] });

    // 1. Rejects preset outcome in draft
    await assert.rejects(
      () => host.handle({ operation: "decision.propose", values: { title: "Bad", outcome: "yes", options: [{ label: "A" }, { label: "B" }] } }),
      err => err?.code === "invalid" && /Unknown values/i.test(err.message) && err.values?.keys === "outcome"
    );

    // 2. Rejects duplicate option labels via checkVote
    await assert.rejects(
      () => host.handle({ operation: "decision.propose", values: { title: "Dupes", options: [{ label: "Same" }, { label: "same " }] } }),
      /own wording|repeated|duplicate|at least two|options/i
    );

    // 3. Rejects nonexistent taskId via checkTask
    await assert.rejects(
      () => host.handle({ operation: "decision.propose", values: { title: "Missing task", taskId: UUID_2 } }),
      /task/i
    );

    // 4. Rejects unsafe page links via validateAddLinks before mutating journal
    await assert.rejects(
      () => host.handle({
        operation: "decision.propose",
        values: { title: "Bad link", links: [{ kind: "page", target: ".obsidian/plugins/secret.md" }] },
      }),
      /path|Attachments|protected|Markdown|invalid/i
    );
    assert.equal(mutated.length, 0, "rejected decision.propose must not write any journal event");

    // 5. Succeeds with locale-neutral Yes/No defaults, assignee fallback, symmetric taskId write, and saved reference note
    const result = await host.handle({
      operation: "decision.propose",
      values: { title: "Should we enable caching?", taskId: TASK_1 },
    });
    assert.ok(result.id);
    assert.deepEqual(savedRefs, [result.id]);
    assert.equal(mutated.length, 2, "must mutate decision and symmetrically bind task.values.decisionId");
    assert.equal(mutated[0].kind, "decision");
    assert.deepEqual(mutated[0].patch.options, [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }]);
    assert.deepEqual(mutated[0].patch.eligible, ["bob"]);
    assert.equal(mutated[0].patch.taskId, TASK_1);
    assert.equal(mutated[1].kind, "task");
    assert.equal(mutated[1].id, TASK_1);
    assert.equal(mutated[1].patch.decisionId, result.id);
    assert.deepEqual(mutated[1].opts, { expectedHeads: ["t1"] });
  });
});
