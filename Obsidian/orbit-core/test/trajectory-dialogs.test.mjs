import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createClock } from "../../orbit-testkit/clock.mjs";
import { createComponentClasses } from "../../orbit-testkit/obsidian/components.mjs";
import { describeApp, printsAs } from "../../orbit-testkit/print.mjs";
import { createControlsEnvironment } from "./helpers/controls-dom.mjs";
import { loadOrbitModule } from "./helpers/kit-dom.mjs";

const require = createRequire(import.meta.url);
const settle = () => new Promise(resolve => setImmediate(resolve));
const flush = async (rounds = 6) => { for (let round = 0; round < rounds; round++) await settle(); };
const LOAD_DEADLINE_MS = loadOrbitModule("ui/load-state.js").LOAD_DEADLINE_MS;
const BUSY_DELAY_MS = 400;

function setup() {
  const env = createControlsEnvironment();
  const i18n = loadOrbitModule("runtime/i18n.js");
  i18n.configureI18n({ language: "en", catalogs: [require("../locales/shared/common.js"), { "Git history is unavailable.": "无法读取 Git 历史记录。" }] });
  class Modal {
    constructor(app) {
      this.app = app;
      this.modalEl = env.doc.createElement("div");
      env.doc.body.appendChild(this.modalEl);
      this.titleEl = { setText() {} };
      this.contentEl = env.doc.createElement("div");
      this.modalEl.appendChild(this.contentEl);
    }
    open() { this.onOpen(); }
    close() { this.onClose(); this.modalEl.remove(); }
  }
  const modules = { "../runtime/i18n": i18n, "node:crypto": require("node:crypto"), "node:path": require("node:path"), "node:fs": require("node:fs") };
  const trajectory = loadOrbitModule("collab/trajectory.js", { obsidian: { Modal, setIcon: env.svgIcon }, modules });
  return { env, trajectory };
}
function appWith(identity) {
  return {
    plugins: { plugins: identity ? { "orbit-identity": { api: identity } } : {} },
    workspace: { on: () => ({}), offref() {} },
    metadataCache: { on: () => ({}), offref() {} },
    vault: { getAbstractFileByPath: () => null },
  };
}
function reviewIdentity({ timeline, get = () => ({ path: "Notes/a.md", state: "pending", next: ["approved", "changes-requested"], reviewers: ["bob"], authors: [], round: 1, title: "A" }), transition } = {}) {
  return { version: 1, getMembers: () => [], reviews: { version: 1, get, timeline, transition: transition || (async () => ({})) } };
}
const reviewTimeline = (count = 2) => ({ kind: "review", lanes: ["alice"], events: Array.from({ length: count }, (_, index) => ({ type: "commit", sha: `${index}`.padStart(40, "0"), at: 1_800_000_000_000 + index * 60000, actor: "alice", subject: `Change ${index}` })) });

async function watchReview(t, identity, path) {
  const { trajectory } = setup(), clock = createClock(), { Events } = createComponentClasses(clock);
  clock.install(t);
  const app = printsAs(appWith(identity), describeApp);
  app.workspace = new Events();
  app.vault = new Events();
  const modal = await trajectory.openTrajectory(app, path);
  t.after(() => { modal.close(); clock.dispose(); });
  await clock.advance();
  return { app, modal, clock };
}

describe("review trajectory and decision history dialogs", () => {
  it("a reply on the page's old name refreshes its review history, but other threads do not", async t => {
    const page = "Notes/New.md", old = "Notes/Old.md", reads = [];
    const root = (id, path) => ({ id, heads: [id], values: { documentId: id, anchor: { path } } });
    const comments = [root("here", old), root("there", "Other.md")];
    const identity = reviewIdentity({ timeline: async path => { reads.push(path); return reviewTimeline(reads.length); } });
    identity.moves = { resolve: path => path === old ? page : path };
    identity.list = kind => kind === "comment" ? [...comments] : [];
    identity.journalRevision = () => comments.length;
    const { app, modal, clock } = await watchReview(t, identity, page);
    const reply = async id => {
      comments.push({ id: id + "-reply", heads: [id + "-head"], values: { documentId: id, parentId: id } });
      app.workspace.trigger("orbit-collab:changed");
      await clock.advance(500);
    };
    await reply("there");
    assert.deepEqual(reads, [page]);
    await reply("here");
    assert.deepEqual(reads, [page, page]);
    assert.equal(modal.body.querySelectorAll(".orbit-trajectory-row").length, 2);
  });

  it("an open review follows local and synced moves without offering actions on the old path while a read is pending", async t => {
    const first = "Notes/A.md", next = "Moved/A.md", last = "Moved/B.md", reads = [];
    let finish;
    const identity = reviewIdentity({
      get: path => ({ path, title: path, state: "pending", next: ["approved"] }),
      timeline: async path => {
        reads.push(path);
        if (reads.length === 2) await new Promise(resolve => { finish = resolve; });
        return reviewTimeline();
      },
    });
    const { app, modal, clock } = await watchReview(t, identity, first);
    app.workspace.trigger("orbit-reviews:changed", first);
    await clock.advance(500);
    assert.deepEqual(reads, [first, first]);
    app.vault.trigger("rename", { path: "Moved" }, "Notes");
    assert.ok(!modal.hero.querySelector('[data-step="approved"]'));
    await clock.advance(500);
    assert.equal(modal.row?.path, next);
    finish();
    await clock.advance();
    assert.equal(modal.row?.path, next);
    identity.moves = { resolve: path => path === next ? last : path };
    app.workspace.trigger("orbit-moves:changed");
    await clock.advance(500);
    assert.equal(modal.row?.path, last);
    assert.deepEqual(reads, [first, first, next, last]);
    assert.ok(modal.hero.querySelector('[data-step="approved"]'));
  });

  it("the review trajectory shows an error with Retry instead of its placeholder when Orbit Identity is missing", async () => {
    const { trajectory } = setup();
    const modal = await trajectory.openTrajectory(appWith(null), "Notes/a.md");
    await flush();
    assert.doesNotMatch(modal.body.textContent, /Loading/);
    assert.match(modal.body.textContent, /Update and enable Orbit Identity first\./);
    assert.ok(modal.body.querySelector('[data-action="retry"]'));
    assert.equal(modal.body.querySelector(".orbit-ui-skeleton"), null);
    modal.close();
  });

  it("the review trajectory replaces its skeleton with the error when the history fails, and Retry draws the history", async () => {
    const { trajectory } = setup();
    let fail = true;
    const identity = reviewIdentity({ timeline: async () => { if (fail) throw new Error("Git history is unavailable."); return reviewTimeline(); } });
    const modal = await trajectory.openTrajectory(appWith(identity), "Notes/a.md");
    assert.ok(modal.body.querySelector(".orbit-ui-skeleton"), "a first load shows a skeleton at once");
    await flush();
    assert.equal(modal.body.querySelector(".orbit-ui-skeleton"), null);
    assert.match(modal.body.textContent, /Git history is unavailable\./);
    fail = false;
    modal.body.querySelector('[data-action="retry"]').click();
    await flush();
    assert.equal(modal.body.querySelectorAll(".orbit-trajectory-row").length, 2);
    assert.doesNotMatch(modal.body.textContent, /unavailable/);
    modal.close();
  });

  it("a review history that never answers ends in an error after the load deadline", async () => {
    const { env, trajectory } = setup();
    const modal = await trajectory.openTrajectory(appWith(reviewIdentity({ timeline: () => new Promise(() => {}) })), "Notes/a.md");
    await flush();
    assert.ok(modal.body.querySelector(".orbit-ui-skeleton"));
    env.tick(LOAD_DEADLINE_MS);
    await flush();
    assert.equal(modal.body.querySelector(".orbit-ui-skeleton"), null);
    assert.match(modal.body.textContent, /Loading took too long\./);
    modal.close();
  });

  it("the decision history shows an error with Retry instead of its placeholder when Orbit Identity is missing", async () => {
    const { trajectory } = setup();
    const modal = await trajectory.openDecisionHistory(appWith(null), "0b7d6c10-4c1e-4a8e-9f1f-3f4f0c2e5a11");
    await flush();
    assert.doesNotMatch(modal.body.textContent, /Loading/);
    assert.match(modal.body.textContent, /Update and enable Orbit Identity first\./);
    assert.ok(modal.body.querySelector('[data-action="retry"]'));
    modal.close();
  });

  it("decision history uses Decisions, then Board's API or its older entry point", async () => {
    const { trajectory } = setup(), app = appWith(null), opened = [];
    const board = { openDecision: id => opened.push("legacy:" + id) };
    app.plugins.plugins["orbit-board"] = board;
    const open = async id => {
      const modal = await trajectory.openDecisionHistory(app, id);
      await modal.showDecision();
    };
    await open("a");
    board.api = { openDecision: id => opened.push("board:" + id) };
    await open("b");
    app.plugins.plugins["orbit-decisions"] = { api: { version: 1, openDecision: id => opened.push("decisions:" + id) } };
    await open("c");
    assert.deepEqual(opened, ["legacy:a", "board:b", "decisions:c"]);
  });

  it("closing a dialog while it loads leaves no timer of its load behind", async () => {
    const { env, trajectory } = setup();
    const modal = await trajectory.openTrajectory(appWith(reviewIdentity({ timeline: () => new Promise(() => {}) })), "Notes/a.md");
    await flush();
    modal.close();
    assert.equal(env.counters.timers, 0);
  });

  it("a review step stops being busy when the step resolves, before the dialog's history reloads", async () => {
    const { env, trajectory } = setup();
    let finishStep;
    const identity = reviewIdentity({ timeline: async () => reviewTimeline(), transition: () => new Promise(resolve => { finishStep = resolve; }) });
    const modal = await trajectory.openTrajectory(appWith(identity), "Notes/a.md");
    await flush();
    const approve = modal.hero.querySelector('[data-step="approved"]'), other = modal.hero.querySelector('[data-step="changes-requested"]');
    identity.reviews.timeline = () => new Promise(() => {});
    approve.click();
    assert.equal(approve.getAttribute("aria-disabled"), "true");
    assert.equal(other.disabled, true);
    env.tick(BUSY_DELAY_MS);
    assert.equal(approve.getAttribute("aria-busy"), "true");
    approve.click();
    finishStep({});
    await flush();
    assert.equal(approve.getAttribute("aria-busy"), null);
    assert.equal(approve.getAttribute("aria-disabled"), null);
    assert.equal(other.disabled, false);
    assert.match(modal.status.textContent, /Now Approved\./);
    assert.equal(modal.hero.querySelector(".orbit-review-state").dataset.state, "approved");
    modal.close();
  });

  it("a row action runs through the kit's busy state and refuses a second click while it runs", async () => {
    const { env, trajectory } = setup();
    const container = env.doc.createElement("div");
    env.doc.body.appendChild(container);
    let opens = 0, finish;
    const app = appWith({ version: 1, getMembers: () => [], comments: { open: () => { opens++; return new Promise(resolve => { finish = resolve; }); } } });
    const cleanup = trajectory.renderTrajectory(container, { kind: "review", events: [{ type: "comment", id: "c1", at: 1_800_000_000_000, actor: "alice", text: "Looks good" }] }, { app });
    const row = container.querySelector(".orbit-trajectory-row.is-action");
    row.click();
    row.click();
    assert.equal(opens, 1);
    assert.equal(row.getAttribute("aria-disabled"), "true");
    env.tick(BUSY_DELAY_MS);
    assert.equal(row.getAttribute("aria-busy"), "true");
    finish();
    await flush();
    assert.equal(row.getAttribute("aria-busy"), null);
    assert.equal(row.getAttribute("aria-disabled"), null);
    cleanup();
  });

  it("drawing a history builds one relative and one exact time formatter per language", async () => {
    const { env, trajectory } = setup();
    const container = env.doc.createElement("div");
    env.doc.body.appendChild(container);
    const Relative = Intl.RelativeTimeFormat, Exact = Intl.DateTimeFormat, toLocale = Date.prototype.toLocaleString;
    let built = 0;
    Intl.RelativeTimeFormat = class extends Relative { constructor(...args) { super(...args); built++; } };
    Intl.DateTimeFormat = new Proxy(Exact, { construct(target, args) { built++; return new target(...args); } });
    Date.prototype.toLocaleString = function counted(...args) { built++; return toLocale.apply(this, args); };
    try {
      const timeline = { kind: "review", events: Array.from({ length: 40 }, (_, index) => ({ type: "commit", sha: `${index}`.padStart(40, "a"), at: Date.now() - (index + 1) * 3_600_000, actor: "alice", subject: "x" })) };
      trajectory.renderTrajectory(container, timeline, { app: appWith(null) })();
      trajectory.renderTrajectory(container, timeline, { app: appWith(null) })();
    } finally { Intl.RelativeTimeFormat = Relative; Intl.DateTimeFormat = Exact; Date.prototype.toLocaleString = toLocale; }
    assert.ok(built <= 2, `built ${built} formatters for 80 rows`);
  });

  it("a decision's history orders each ballot's events once, however often the vote closed", async () => {
    const { trajectory } = setup();
    const id = "0b7d6c10-4c1e-4a8e-9f1f-3f4f0c2e5a11", at = minutes => new Date(Date.UTC(2026, 10, 20, 10, minutes)).toISOString();
    const step = (key, minutes, parents, patch) => ({ id: key, at: at(minutes), parents, actor: "alice", patch });
    const decision = { id, kind: "decision", heads: ["e4"], conflicts: {}, values: { title: "Q", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], mode: "multiple", allowOther: false, eligible: [], quorum: 0, closesAt: "", status: "closed", outcome: "", owner: "alice" },
      history: [step("e1", 0, [], { title: "Q", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], mode: "multiple", eligible: [], allowOther: false, closesAt: "", quorum: 0, status: "open", owner: "alice" }), step("e2", 30, ["e1"], { status: "closed" }), step("e3", 40, ["e2"], { status: "open" }), step("e4", 50, ["e3"], { status: "closed" })] };
    const ballots = Array.from({ length: 30 }, (_, index) => ({ id: `${id}--voter${index}`, kind: "ballot", heads: [`b${index}-2`], conflicts: {}, values: { decisionId: id, owner: `voter${index}`, choices: ["b"], otherText: "", withdrawn: false },
      history: [{ id: `b${index}-1`, at: at(5), parents: [], actor: `voter${index}`, patch: { decisionId: id, owner: `voter${index}`, choices: ["a"], otherText: "", withdrawn: false } }, { id: `b${index}-2`, at: at(45), parents: [`b${index}-1`], actor: `voter${index}`, patch: { choices: ["b"] } }] }));
    const api = { version: 1, get: (kind, key) => (kind === "decision" && key === id ? decision : null), list: kind => (kind === "ballot" ? ballots : []), getMembers: () => [], team: () => ({ decisionFormat: 2, tieBreaker: "" }) };
    const sort = Array.prototype.sort;
    let sorts = 0;
    Array.prototype.sort = function countedSort(...args) { sorts++; return sort.apply(this, args); };
    let timeline;
    try { timeline = await trajectory.decisionTimeline(api, id); } finally { Array.prototype.sort = sort; }
    assert.deepEqual(timeline.events.filter(event => event.type === "ended").map(event => event.counts.map(item => [item.label, item.count])), [[["A", 30], ["B", 0]], [["B", 30], ["A", 0]]]);
    assert.ok(sorts <= ballots.length + 12, `sorted ${sorts} times for ${ballots.length} ballots`);
  });

  it("a commit's recorded state changes follow it in the history, in their order", async () => {
    const { env, trajectory } = setup();
    const container = env.doc.createElement("div");
    env.doc.body.appendChild(container);
    const sha = "c".repeat(40), at = 1_800_000_000_000;
    const timeline = { kind: "review", events: [
      { type: "state", sha, at, actor: "bob", from: "pending", to: "changes-requested" },
      { type: "commit", sha: "d".repeat(40), at: at - 10, actor: "alice", subject: "first" },
      { type: "commit", sha, at, actor: "alice", subject: "second" },
      { type: "state", sha, at, actor: "bob", from: "changes-requested", to: "revised" },
    ] };
    trajectory.renderTrajectory(container, timeline, { app: appWith(null) });
    const rows = container.querySelectorAll(".orbit-trajectory-row").map(row => row.dataset.type).reverse();
    assert.deepEqual(rows, ["commit", "commit", "state", "state"]);
  });
});
