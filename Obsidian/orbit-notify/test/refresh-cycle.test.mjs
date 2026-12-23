import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createClock } from "../../orbit-testkit/clock.mjs";
import loader from "../../orbit-testkit/loader.cjs";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const ROSTER = "identity:journal";
const REMINDERS = "identity:reminders";
const notReady = () => { throw Object.assign(new Error("Local reminders are not ready."), { notReady: true }); };

function startupOf(reached) {
  const waits = [], slots = { taken: 0, open: 0 };
  return {
    waits, slots, reached: name => reached.has(name),
    schedule: (task, options) => { waits.push({ task, options }); return new Promise(() => {}); },
    gitSlot: async () => { slots.taken += 1; slots.open += 1; return () => { slots.open -= 1; }; },
  };
}

function cycleOf(t, needs = {}) {
  const clock = createClock();
  const document = { hidden: false };
  const sandbox = loader.createSandbox({}, { globals: { ...clock.globals(), document } });
  const { RefreshCycle } = sandbox.source("orbit-notify/src/refresh-cycle.js");
  const { REFRESH_GATHER_MS, SNOOZE_SLACK_MS } = sandbox.source("orbit-notify/src/common.js");
  const { place } = sandbox.source("orbit-core/collab/store-layout.js");
  const api = { workspace: {} };
  const seen = { runs: [], stores: [], delivered: 0, after: 0, changed: 0, epochs: 0, reads: 0, asked: [], failed: [], problem: "", head: "s0", active: true };
  const feed = {
    status: { actor: "bob", state: "ok" }, answers: [], held: false, moved: null,
    run: async (actor, given, { force }) => { seen.runs.push(Boolean(force)); return feed.answers.shift(); },
    hasHeld: () => feed.held, root: () => "/vault",
    watch(onChange) { feed.moved = onChange; return () => { feed.moved = null; }; },
  };
  const delivery = { state: { actors: {} } };
  const cycle = new RefreshCycle({
    active: () => seen.active, identity: () => ({ actor: "bob", api }), actorNow: () => { seen.asked.push(clock.now()); return "bob"; }, ensureAccount: async () => {},
    delivery: () => delivery, feed: () => feed, syncApi: () => ({ status: () => ({ paused: false }) }),
    headSignature: async () => { seen.reads += 1; return seen.head; },
    invalidateStorePaths: paths => paths === null || paths.some(path => path.startsWith(place("releases"))),
    snoozeEnds: () => [], ingestStores: async (actor, given, { force }) => { seen.stores.push(force); }, gone: () => false,
    snapshot: async () => ({ actor: "bob", api, rows: [], signature: "" }), keepSnapshot() {}, deliver: async () => { seen.delivered += 1; },
    afterFeed: () => { seen.after += 1; }, newEpoch: () => { seen.epochs += 1; }, changed: () => { seen.changed += 1; },
    lastError: () => seen.problem, clearError: () => { seen.problem = ""; }, fail: error => { seen.failed.push(error.message); },
    ...needs,
  });
  t.after(() => { cycle.dispose(); clock.assertIdle(); clock.dispose(); });
  return { clock, document, sandbox, cycle, feed, api, delivery, seen, place, REFRESH_GATHER_MS, SNOOZE_SLACK_MS, gathered: () => clock.advance(REFRESH_GATHER_MS) };
}

describe("when Notify reads Git and the reminders", () => {
  it("a cycle loads the account's marks, reads Git, then the releases and notices, then the reminders, and only then hands them to the delivery", async t => {
    const steps = [];
    const step = name => async () => { steps.push(name); await Promise.resolve(); steps.push(name + " done"); };
    const api = { workspace: {} };
    const { clock, cycle, feed } = cycleOf(t, {
      ensureAccount: step("account"), ingestStores: step("stores"), deliver: step("delivery"),
      identity: () => ({ actor: "bob", api }), snapshot: async () => { await step("reminders")(); return { actor: "bob", api, rows: [], signature: "" }; },
    });
    feed.run = step("feed");
    await clock.until(cycle.refresh());
    assert.deepEqual(steps, ["account", "feed", "stores", "reminders", "delivery"].flatMap(name => [name, name + " done"]));
  });

  it("a change whose Git answer was lost is asked for again after the time the feed names, with no event in between, and the reminders do not wait for it", async t => {
    const { clock, sandbox, cycle, feed, seen, gathered } = cycleOf(t);
    feed.answers = [{ retryIn: 5 * SECOND }];
    await clock.until(cycle.refresh());
    assert.deepEqual([seen.runs.length, seen.delivered], [1, 1]);
    await clock.advance(5 * SECOND - 1);
    assert.equal(seen.runs.length, 1);
    await clock.advance(1);
    await gathered();
    assert.deepEqual([seen.runs.length, seen.delivered], [2, 2]);
    await clock.advance(HOUR);
    assert.deepEqual([seen.runs.length, seen.after], [2, 2]);
    assert.ok(!sandbox.loaded().some(file => file.endsWith("orbit-notify/src/plugin.js")));
  });

  it("the rest of a long history follows after a moment, and so does a run that found Identity busy", async t => {
    for (const answer of [{ more: true }, { retry: true }]) {
      const { clock, cycle, feed, seen } = cycleOf(t);
      feed.answers = [answer];
      await clock.until(cycle.refresh());
      await clock.advance(SECOND);
      assert.equal(seen.runs.length, 1);
      await clock.advance(2 * SECOND);
      assert.equal(seen.runs.length, 2);
    }
  });

  it("a feed asked for before Identity knows the members, or while it cannot read its settings, runs once it can, as fully as it was asked for; the reminders do not wait", async t => {
    const late = [
      () => { const reached = new Set(); return { needs: { startup: startupOf(reached) }, arrive: () => reached.add(ROSTER) }; },
      () => ({ needs: {}, scope: false, arrive: api => { api.workspace.scopeLoaded = true; } }),
    ];
    for (const make of late) {
      const { needs, scope, arrive } = make();
      const { clock, cycle, api, seen, gathered } = cycleOf(t, needs);
      if (scope === false) api.workspace.scopeLoaded = false;
      await clock.until(cycle.refresh({ force: true }));
      assert.deepEqual([seen.runs, seen.delivered], [[], 1]);
      cycle.schedule();
      await gathered();
      assert.deepEqual([seen.runs, seen.delivered], [[], 2]);
      arrive(api);
      cycle.schedule();
      await gathered();
      assert.deepEqual([seen.runs, seen.delivered], [[true], 3]);
      cycle.schedule();
      await gathered();
      assert.deepEqual([seen.runs, seen.delivered], [[true], 4]);
    }
  });

  it("until the start is over a run of the feed holds one of its Git slots, and gives it back also when it fails", async t => {
    const startup = startupOf(new Set([ROSTER]));
    const { clock, cycle, feed } = cycleOf(t, { startup });
    const run = feed.run;
    feed.run = async (...args) => { assert.equal(startup.slots.open, 1); return run(...args); };
    await clock.until(cycle.refresh());
    feed.run = async () => { throw new Error("Git is gone."); };
    await assert.rejects(clock.until(cycle.refresh()), /Git is gone/);
    assert.deepEqual(startup.slots, { taken: 2, open: 0 });
  });

  it("events within one gather window make one cycle that runs the feed and the releases when any of them asked for it", async t => {
    const { cycle, seen, gathered } = cycleOf(t);
    cycle.schedule();
    cycle.schedule({ feed: true });
    cycle.schedule({ releases: true });
    await gathered();
    assert.deepEqual([seen.delivered, seen.runs, seen.stores], [1, [false], [true]]);
    cycle.schedule();
    await gathered();
    assert.deepEqual([seen.delivered, seen.runs, seen.stores], [2, [false], [true, false]]);
  });

  it("a row whose comment or decision the journal does not have yet makes Identity read its journal again, once for each row, a deleted one apart", async t => {
    const { clock, cycle, api, delivery } = cycleOf(t, { gone: (given, kind, id) => id === "gone" });
    let refreshed = 0;
    api.refresh = async () => { refreshed += 1; };
    const inbox = [{ id: "r1", kind: "comment", commentId: "c1" }, { id: "r2", kind: "decision", decisionId: "d1" }];
    delivery.state.actors.bob = { inbox, receipts: { r1: { status: "pending" }, r2: { status: "submitted" } } };
    await clock.until(cycle.refresh());
    await clock.until(cycle.refresh());
    assert.equal(refreshed, 1);
    delivery.state.actors.bob.receipts.r2.status = "pending";
    await clock.until(cycle.refresh());
    assert.equal(refreshed, 2);
    api.get = (kind, id) => (id === "c3" ? {} : null);
    inbox.push({ id: "r3", kind: "comment", commentId: "c3" }, { id: "r4", kind: "comment", commentId: "gone" }, { id: "r5", kind: "edit" });
    for (const id of ["r3", "r4", "r5"]) delivery.state.actors.bob.receipts[id] = { status: "pending" };
    await clock.until(cycle.refresh());
    assert.equal(refreshed, 2);
  });

  it("a cycle that asks for nothing still runs the feed once the account has changed", async t => {
    const { cycle, feed, seen, gathered } = cycleOf(t);
    cycle.schedule();
    await gathered();
    feed.status = { actor: "alice", state: "ok" };
    cycle.schedule();
    await gathered();
    assert.deepEqual(seen.runs, [false]);
  });

  it("a member's own refresh reads everything again: the feed, the releases and the reminders; the first one of a start reads the releases too", async t => {
    const fresh = [];
    const { clock, cycle, api, seen } = cycleOf(t, { snapshot: async options => { fresh.push(options.fresh); return { actor: "bob", api, rows: [], signature: "" }; } });
    await clock.until(cycle.refresh({ force: true }));
    await clock.until(cycle.refresh({ feed: false }));
    assert.deepEqual([seen.runs, seen.stores, fresh], [[true], [true, false], [true, false]]);
    await clock.until(cycle.refresh({ releases: true }));
    assert.deepEqual([seen.runs, seen.stores.at(-1), fresh.at(-1)], [[true, false], true, true]);
  });

  it("the inbox hears of a cycle only when it changed the reminders, the delivery, the feed's state or the problem it shows, not when only the time of the check moved", async t => {
    let signature = "one";
    const api = { workspace: {} }, kept = [];
    const { clock, cycle, feed, delivery, seen } = cycleOf(t, {
      identity: () => ({ actor: "bob", api }), snapshot: async () => ({ actor: "bob", api, rows: [], signature }), keepSnapshot: given => { kept.push(given); },
    });
    const told = async (act = () => {}) => {
      const before = seen.changed;
      feed.run = async () => { act(); };
      await clock.until(cycle.refresh());
      return seen.changed - before;
    };
    assert.equal(await told(), 1);
    assert.equal(await told(), 0);
    assert.equal(await told(() => { feed.status = { ...feed.status, at: clock.now() }; }), 0);
    assert.equal(await told(() => { feed.status = { ...feed.status, state: "unavailable" }; }), 1);
    assert.equal(await told(() => { delivery.state = { actors: {} }; }), 1);
    assert.equal(await told(() => { signature = "two"; }), 1);
    seen.problem = "Identity was not ready.";
    assert.equal(await told(), 1);
    assert.equal(seen.problem, "");
    assert.ok(kept.length === 2 && kept.every(given => given === api));
  });

  it("a cycle that ends under another identity delivers nothing and starts again", async t => {
    const api = { workspace: {} };
    const actors = ["alice", "bob"];
    const { clock, cycle, seen } = cycleOf(t, { identity: () => ({ actor: "bob", api }), snapshot: async () => ({ actor: actors.shift(), api, rows: [], signature: "" }) });
    await clock.until(cycle.refresh());
    await clock.settle();
    assert.deepEqual([actors, seen.delivered], [[], 1]);
  });
});

describe("what Notify waits for at a start", () => {
  it("a cycle that Identity is not ready for waits quietly for it, once; when the wait ends in vain, and for any other failure, it is reported at once", async t => {
    const reached = new Set([ROSTER]), startup = startupOf(reached), { waits } = startup;
    let ready = false;
    const api = { workspace: {} };
    const identity = () => (ready ? { actor: "bob", api } : notReady());
    const { cycle, seen, gathered } = cycleOf(t, { startup, identity, snapshot: async () => ({ actor: "bob", api, rows: [], signature: "" }) });
    const turn = async () => { cycle.schedule(); await gathered(); return [seen.failed.length, waits.length, seen.delivered]; };
    await cycle.attempt(() => { throw new TypeError("A fault."); });
    assert.deepEqual([seen.failed.splice(0), waits], [["A fault."], []]);
    assert.deepEqual([await turn(), await turn()], [[0, 1, 0], [0, 1, 0]]);
    assert.deepEqual(waits[0].options.after, [REMINDERS]);
    ready = true;
    waits[0].task({ missed: [] });
    await gathered();
    assert.deepEqual([seen.delivered, seen.runs], [1, [false]]);
    ready = false;
    assert.deepEqual(await turn(), [0, 2, 1]);
    waits[1].task({ missed: [REMINDERS] });
    await gathered();
    assert.deepEqual([seen.failed.splice(0), waits.length], [["Local reminders are not ready."], 2]);
    ready = true;
    await turn();
    ready = false;
    assert.deepEqual(await turn(), [0, 3, 2]);
    waits[2].task();
    reached.add(REMINDERS);
    await gathered();
    assert.deepEqual([seen.failed.splice(0), waits.length], [["Local reminders are not ready."], 3]);
    await cycle.attempt(() => { throw Object.assign(new Error("A moment of diagnostics."), { transient: true }); });
    assert.deepEqual(seen.failed, []);
  });
});

describe("what wakes Notify", () => {
  it("a snooze that ended after the last cycle is due; the next cycle starts when the earliest snooze still running ends", async t => {
    const ends = [];
    const { clock, cycle, seen, SNOOZE_SLACK_MS, gathered } = cycleOf(t, { snoozeEnds: () => ends });
    ends.push(clock.now() - MINUTE, clock.now() + 2 * HOUR, clock.now() + HOUR);
    assert.equal(cycle.hasSnoozeDue(), true);
    await clock.until(cycle.refresh());
    assert.equal(cycle.hasSnoozeDue(), false);
    await clock.advance(HOUR + SNOOZE_SLACK_MS - 1);
    assert.equal(seen.delivered, 1);
    await clock.advance(1);
    await gathered();
    assert.equal(seen.delivered, 2);
  });

  it("a snooze that another device set and that is over is found by the next poll", async t => {
    const ends = [];
    const { clock, cycle, seen } = cycleOf(t, { snoozeEnds: () => ends });
    cycle.watch();
    await clock.until(cycle.refresh());
    await clock.advance(30 * SECOND);
    ends.push(clock.now());
    await clock.advance(29 * SECOND);
    assert.equal(seen.delivered, 1);
    await clock.advance(2 * SECOND);
    assert.deepEqual([seen.delivered, seen.runs.length], [2, 1]);
  });

  it("a page review that the delivery puts off starts a cycle when it is due, before a snooze that ends later", async t => {
    let wakeAt;
    const { clock, cycle, seen, SNOOZE_SLACK_MS, gathered } = cycleOf(t, { snoozeEnds: () => [clock.now() + HOUR], deliver: async () => { seen.delivered += 1; return { wakeAt }; } });
    wakeAt = clock.now() + 2 * MINUTE;
    await clock.until(cycle.refresh());
    wakeAt = undefined;
    await clock.advance(2 * MINUTE + SNOOZE_SLACK_MS - 1);
    assert.equal(seen.delivered, 1);
    await clock.advance(1);
    await gathered();
    assert.equal(seen.delivered, 2);
  });

  it("an idle poll waits twice as long each time, ten minutes at most and at once while the window is hidden; a pull starts again at one minute", async t => {
    const { clock, document, cycle, seen } = cycleOf(t);
    const gaps = async (count, from = clock.now()) => {
      seen.asked.length = 0;
      for (const until = from + 2 * HOUR; seen.asked.length < count && clock.now() < until;) await clock.advance(SECOND);
      return seen.asked.map((at, index) => (at - (seen.asked[index - 1] ?? from)) / MINUTE);
    };
    cycle.watch();
    assert.deepEqual(await gaps(6), [1, 2, 4, 8, 10, 10]);
    seen.head = "s1";
    await clock.until(cycle.onSyncPulled({ changed: [], at: 1 }));
    assert.deepEqual(await gaps(3), [1, 2, 4]);
    document.hidden = true;
    assert.deepEqual((await gaps(2)).slice(1), [10]);
    assert.deepEqual(seen.runs, []);
  });

  it("while a page is held for an edit that is not finished, the feed runs every fifteen seconds, also in a hidden window", async t => {
    const { clock, document, cycle, feed, seen } = cycleOf(t);
    document.hidden = feed.held = true;
    cycle.watch();
    await clock.until(cycle.refresh());
    await clock.advance(MINUTE);
    assert.equal(seen.runs.length, 4);
  });

  it("a poll asks Git when the last answer was no good, or when neither Orbit Sync nor a watch on HEAD would tell of a change", async t => {
    const off = [() => null, () => ({ status: () => ({ paused: true }) })];
    const blind = feed => { feed.watch = () => null; };
    for (const [needs, prepare, runs] of [
      [{}, () => {}, 0], [{}, blind, 0], [{ syncApi: off[0] }, () => {}, 0], [{ syncApi: off[0] }, blind, 1], [{ syncApi: off[1] }, blind, 1],
      [{}, feed => { feed.status.state = "unavailable"; }, 1],
    ]) {
      const { clock, cycle, feed, seen } = cycleOf(t, needs);
      prepare(feed);
      cycle.watch();
      await clock.advance(MINUTE + SECOND);
      assert.equal(seen.runs.length, runs);
    }
  });

  it("back at Obsidian's window Notify starts a cycle when the last one began half a minute ago, a snooze ended, a page review is due or a page is held, and polls each minute again", async t => {
    const ends = [];
    let wakeAt;
    const { clock, cycle, feed, seen, gathered } = cycleOf(t, { snoozeEnds: () => ends, deliver: async () => { seen.delivered += 1; return { wakeAt }; } });
    const back = async () => { const before = [seen.delivered, seen.runs.length]; cycle.onFocus(); await gathered(); return [seen.delivered - before[0], seen.runs.length - before[1]]; };
    await clock.until(cycle.refresh({ feed: false }));
    await clock.advance(29 * SECOND);
    assert.deepEqual(await back(), [0, 0]);
    await clock.advance(SECOND);
    assert.deepEqual(await back(), [1, 0]);
    await clock.advance(SECOND);
    ends.push(clock.now());
    assert.deepEqual(await back(), [1, 0]);
    feed.held = true;
    assert.deepEqual(await back(), [1, 1]);
    feed.held = false;
    wakeAt = clock.now() + SECOND;
    await clock.until(cycle.refresh({ feed: false }));
    wakeAt = undefined;
    await clock.advance(SECOND);
    assert.deepEqual(await back(), [1, 0]);
    cycle.watch();
    await clock.advance(10 * MINUTE);
    seen.asked.length = 0;
    await back();
    await clock.advance(MINUTE);
    assert.equal(seen.asked.length, 2);
  });

  it("Orbit Sync's routine states read no Git files and start nothing; a change of its alerts starts a cycle without the Git feed", async t => {
    const { cycle, seen, gathered } = cycleOf(t);
    const quiet = state => ({ state, conflicts: 0, heldDeletes: { count: 0 }, heldAccess: [], waitingMerge: [], at: 1 });
    for (const state of ["synced", "syncing", "synced", "idle", "waiting", ""]) cycle.onSyncChanged(quiet(state));
    await gathered();
    assert.deepEqual([seen.epochs, seen.delivered], [0, 0]);
    const alerts = [quiet("error"), { ...quiet("synced"), conflicts: 1 }, quiet("synced"), quiet("syncing"), null, null];
    const epochs = [];
    for (const info of alerts) { cycle.onSyncChanged(info); await gathered(); epochs.push(seen.epochs); }
    assert.deepEqual(epochs, [1, 2, 3, 3, 4, 5]);
    assert.deepEqual([seen.delivered, seen.runs, seen.reads], [5, [], 0]);
  });

  it("a pull runs the Git feed only when it changed a note or a journal event, never for store state alone; an own commit never runs it; the same HEAD counts once for the watch and once for the pull that brought it", async t => {
    const { clock, cycle, feed, seen, place, gathered } = cycleOf(t);
    cycle.watch();
    const step = async act => {
      const before = [seen.delivered, seen.runs.length, seen.stores.filter(Boolean).length];
      await clock.until(act());
      await gathered();
      return [seen.delivered, seen.runs.length, seen.stores.filter(Boolean).length].map((count, index) => count - before[index]);
    };
    const [NOTHING, REMINDERS_ONLY, FEED, FEED_AND_RELEASES] = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [1, 1, 1]];
    let commit = 0;
    const next = () => { commit += 1; seen.head = "s" + commit; };
    next();
    assert.deepEqual(await step(() => cycle.onSyncPulled({ changed: [place("accounts") + "/bob/notify--d.json", place("diagnostics") + "/2026-11/x.jsonl"], at: 1 })), REMINDERS_ONLY);
    next();
    assert.deepEqual(await step(() => cycle.onSyncPulled({ added: ["Notes/Plan.md"], modified: [], deleted: [], after: "b".repeat(40), at: 2 })), FEED);
    next();
    assert.deepEqual(await step(() => cycle.onSyncPulled({ added: [place("events") + "/2026-11/e.json"], modified: [], deleted: [], at: 3 })), FEED);
    next();
    assert.deepEqual(await step(() => cycle.onSyncPulled({ changed: [place("releases") + "/orbit-collab-v0.1.0.json"], at: 4 })), FEED_AND_RELEASES);
    assert.deepEqual(await step(() => cycle.onHeadMoved({ added: ["Notes/Plan.md"], modified: [], deleted: [] })), NOTHING);
    next();
    assert.deepEqual(await step(() => cycle.onHeadMoved({ added: [], modified: ["Notes/Plan.md"], deleted: [], own: true })), NOTHING);
    next();
    assert.deepEqual(await step(async () => feed.moved()), FEED_AND_RELEASES);
    assert.deepEqual(await step(async () => feed.moved()), NOTHING);
    const { epochs } = seen;
    assert.deepEqual(await step(() => cycle.onSyncPulled({ changed: ["Notes/Plan.md"] })), FEED);
    assert.deepEqual(await step(() => cycle.onSyncPulled({ changed: ["Notes/Plan.md"] })), NOTHING);
    assert.equal(seen.epochs, epochs + 1);
  });

  it("a review page's save starts a cycle only when its review fields changed, not on every keystroke in its body", t => {
    const { cycle } = cycleOf(t);
    const front = reviewers => ({ origin: "agent", status: "review", orbit_reviewers: reviewers, orbit_review_round: 1 });
    const saves = [front(["bob"]), front(["bob"]), front(["bob", "alice"]), { origin: "agent" }, { origin: "agent" }, { Reviewer: ["bob"] }, { Reviewer: ["bob"] }];
    assert.deepEqual(saves.map(fields => cycle.reviewFieldsMoved("Agent/a.md", fields)), [true, false, true, true, false, true, false]);
  });

  it("a workspace event that names no changed record or document starts no cycle", t => {
    const { cycle } = cycleOf(t);
    const same = { records: null, documents: null, recordsRevision: 3, documentsRevision: 4 };
    const none = { changed: [], removed: [] };
    const events = [undefined, { ...same, records: none, documents: none }, same, same, { ...same, recordsRevision: 4 }, { ...same, recordsRevision: 4, documentsRevision: 5 }];
    assert.deepEqual(events.map(event => cycle.workspaceMoved(event)), [true, false, true, false, true, true]);
  });

  it("when Notify unloads, no timer stays, the watch on HEAD ends and a refresh is refused", async t => {
    const { clock, cycle, feed, seen } = cycleOf(t, { snoozeEnds: () => [clock.now() + HOUR] });
    feed.answers = [{ more: true }];
    cycle.watch();
    await clock.until(cycle.refresh());
    cycle.schedule();
    seen.active = false;
    cycle.dispose();
    clock.assertIdle();
    await cycle.attempt(() => { throw new Error("Too late."); });
    assert.deepEqual([feed.moved, seen.failed], [null, []]);
    await assert.rejects(cycle.refresh(), /unloading/);
  });
});
