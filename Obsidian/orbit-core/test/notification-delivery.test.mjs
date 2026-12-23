import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { assertLinearCost } from "./helpers/cpu-growth.mjs";

const require = createRequire(import.meta.url);
const delivery = require("../collab/notifications.js");
const { configureI18n } = require("../runtime/i18n.js");
const { NotificationDelivery, initialState, validateState, validateBucket, cluster, plainText, BUCKET_PARTS, PREFERENCE_KEYS, PRUNE_INTERVAL_MS, BANNER_FACTS_TIMEOUT_MS } = delivery;

configureI18n({ language: "en" });

const DAY_MS = 86400000;
const START_MS = 1_800_000_000_000;
const hash = value => createHash("sha256").update(String(value)).digest("hex");
const sha = letter => letter.repeat(40);
const settle = () => new Promise(resolve => setImmediate(resolve));

function activityRow(key, extra = {}) {
  return { id: hash(`row:${key}`), group: `doc:Notes/${key}.md:x`, kind: "edit", reason: "edited-your-page", at: START_MS, count: 1, sender: "bob", path: `Notes/${key}.md`, ...extra };
}
function reminder(key, extra = {}) {
  return { id: hash(`reminder:${key}`), kind: "task", targetId: key, title: "Task", reason: "Mentioned or assigned", acknowledged: false, ...extra };
}
function countedReceipt(counter, entry) {
  const value = {};
  for (const [key, field] of Object.entries(entry)) Object.defineProperty(value, key, { enumerable: true, get() { counter.reads++; return field; } });
  return value;
}
function bucket(extra = {}) {
  return { receipts: {}, folds: {}, cursor: { head: sha("a"), at: START_MS - 1000 }, inbox: [], rebaseline: false, feed: 2, recent: [], ...extra };
}
function fakeTimers() {
  let serial = 0;
  const timers = new Map();
  return {
    setTimer(callback, ms) { const id = ++serial; timers.set(id, { callback, ms }); return id; },
    clearTimer(id) { timers.delete(id); },
    get pending() { return timers.size; },
    fireAll() { const due = [...timers.values()]; timers.clear(); for (const timer of due) timer.callback(); },
  };
}
function harness({ state = initialState(), now = START_MS, sameIdentityClicks = false, ...options } = {}) {
  const saves = [], banners = [], opens = [];
  let time = now, actor = "alice", healthy = true;
  const subject = new NotificationDelivery({
    state,
    save: async (saved, change) => { saves.push({ saved, change }); },
    notify: message => { banners.push(message); return { ok: true }; },
    current: who => who === actor && healthy,
    ...(sameIdentityClicks ? { clickable: who => who === actor } : {}),
    open: (...args) => { opens.push(args); },
    clock: () => time,
    ...options,
  });
  return {
    delivery: subject, saves, banners, opens,
    setNow(value) { time = value; },
    setActor(value) { actor = value; },
    setHealthy(value) { healthy = value; },
  };
}

describe("notification delivery state", () => {
  it("a batch that changed nothing is not written again", async () => {
    const h = harness();
    await h.delivery.ingest("alice", { rows: [activityRow("a")], quiet: true });
    const saved = h.saves.length;
    await h.delivery.ingest("alice", { rows: [activityRow("a")], quiet: true });
    await h.delivery.ingest("alice", { cursor: h.delivery.cursor("alice") ?? undefined });
    assert.equal(h.saves.length, saved);
  });

  it("delivery reports the next page grace deadline on quiet cycles and on cycles that submit other banners", async () => {
    const h = harness(), page = key => reminder(key, { kind: "page", category: "page-review", reason: "Agent page waits for your review" });
    const a = page("one"), b = page("two");
    await h.delivery.refresh("alice", []);
    const both = [a, b];
    const first = await h.delivery.refresh("alice", [a, reminder("task")]);
    assert.equal(first.wakeAt, START_MS + 120000);
    h.setNow(START_MS + 60000);
    assert.equal((await h.delivery.refresh("alice", both)).wakeAt, first.wakeAt);
    h.setNow(first.wakeAt);
    const next = await h.delivery.refresh("alice", both);
    assert.deepEqual(next.ids, [a.id]);
    assert.equal(next.wakeAt, START_MS + 180000);
    assert.equal((await h.delivery.refresh("alice", [a])).wakeAt, undefined);
  });

  it("a read or disabled row cannot silence an eligible mention in the same arrival group", async () => {
    for (const reason of ["read", "disabled"]) {
      const first = activityRow("one"), next = activityRow("two", { group: first.group, kind: "mention", reason: "mention", at: START_MS + 1 });
      const h = harness({ shared: { read: r => reason === "read" && r.id === first.id } });
      if (reason === "disabled") await h.delivery.settings({ kinds: { edit: false } });
      await h.delivery.ingest("alice", { rows: [first, next] });
      const result = await h.delivery.refresh("alice", []);
      assert.deepEqual(result.ids, [next.id]);
      assert.equal(h.banners.length, 1);
      assert.equal(h.delivery.receipt("alice", first.id).status, "folded");
    }
  });

  it("the most specific eligible update leads a group even when its rows came in separate batches before refresh", async () => {
    const h = harness(), first = activityRow("one");
    const mention = activityRow("two", { group: first.group, kind: "mention", reason: "mention", at: START_MS - 1 });
    await h.delivery.ingest("alice", { rows: [first] });
    await h.delivery.ingest("alice", { rows: [mention] });
    assert.deepEqual((await h.delivery.refresh("alice", [])).ids, [mention.id]);
    assert.equal(h.delivery.receipt("alice", first.id).status, "folded");
    const next = activityRow("three", { group: first.group, kind: "mention", reason: "mention" });
    await h.delivery.ingest("alice", { rows: [next] });
    assert.equal(h.delivery.receipt("alice", next.id).status, "folded");
  });

  it("a cursor-only batch saves the cursor part alone and shares everything else with the previous state", async () => {
    const state = initialState();
    state.actors.alice = bucket({ receipts: { [hash(1)]: { status: "baseline", at: START_MS, until: 0 } } });
    state.actors.bob = bucket();
    const h = harness({ state });
    await h.delivery.ingest("alice", { rows: [activityRow("a")] });
    const before = h.delivery.state;
    await h.delivery.ingest("alice", { cursor: { head: sha("b"), at: START_MS } });
    const after = h.delivery.state;
    assert.deepEqual(h.saves.at(-1).change, { settings: false, actors: { alice: ["cursor"] } });
    assert.equal(after.actors.alice.receipts, before.actors.alice.receipts);
    assert.equal(after.actors.alice.inbox, before.actors.alice.inbox);
    assert.equal(after.actors.alice.folds, before.actors.alice.folds);
    assert.equal(after.actors.bob, before.actors.bob);
    assert.deepEqual(after.actors.alice.cursor, { head: sha("b"), at: START_MS });
  });

  it("a save after an ingest validates only the receipts that changed", async () => {
    const counter = { reads: 0 }, state = initialState(), receipts = {};
    for (let index = 0; index < 200; index++) receipts[hash(index)] = countedReceipt(counter, { status: "baseline", at: START_MS, until: 0 });
    state.actors.alice = bucket({ receipts });
    const h = harness({ state });
    assert.equal(counter.reads, 600);
    counter.reads = 0;
    const keys = Object.keys;
    let listings = 0;
    Object.keys = value => { listings++; return keys(value); };
    try {
      await h.delivery.ingest("alice", { rows: [activityRow("new")] });
      await h.delivery.ingest("alice", { cursor: { head: sha("c"), at: START_MS } });
    } finally { Object.keys = keys; }
    assert.ok(listings < 20, `listed ${listings} objects for two saves over 200 receipts`);
    assert.equal(counter.reads, 0);
    assert.equal(h.saves.length, 2);
    assert.equal(Object.keys(h.delivery.state.actors.alice.receipts).length, 201);
  });

  it("a steady refresh reads no receipt and prunes at most once per PRUNE_INTERVAL_MS per identity", async () => {
    const counter = { reads: 0 }, state = initialState(), receipts = {};
    for (let index = 0; index < 100; index++) receipts[hash(index)] = countedReceipt(counter, { status: "baseline", at: START_MS, until: 0 });
    receipts[hash("old")] = { status: "baseline", at: START_MS - 40 * DAY_MS, until: 0 };
    state.actors.alice = bucket({ receipts });
    const h = harness({ state });
    counter.reads = 0;
    await h.delivery.refresh("alice", { reminders: [] });
    assert.ok(counter.reads >= 100, "the first refresh prunes");
    assert.equal(h.delivery.receipt("alice", hash("old")), null);
    counter.reads = 0;
    await h.delivery.refresh("alice", { reminders: [] });
    h.setNow(START_MS + PRUNE_INTERVAL_MS - 1);
    await h.delivery.refresh("alice", { reminders: [] });
    assert.equal(counter.reads, 0);
    h.setNow(START_MS + PRUNE_INTERVAL_MS);
    await h.delivery.refresh("alice", { reminders: [] });
    assert.ok(counter.reads >= 100, "the refresh after the interval prunes again");
  });

  it("inbox() returns the same frozen views until the bucket changes, and an unchanged row keeps its view", async () => {
    const h = harness();
    await h.delivery.ingest("alice", { rows: [activityRow("a"), activityRow("b", { at: START_MS - 1 })], quiet: true });
    const first = h.delivery.inbox("alice");
    assert.equal(h.delivery.inbox("alice"), first);
    assert.ok(Object.isFrozen(first) && first.every(Object.isFrozen));
    assert.deepEqual(first.map(row => row.delivery), ["baseline", "baseline"]);
    await h.delivery.ingest("alice", { rows: [activityRow("c", { at: START_MS - 2 })], quiet: true });
    const second = h.delivery.inbox("alice");
    assert.notEqual(second, first);
    assert.equal(second[0], first[0]);
    assert.equal(second.length, 3);
    assert.equal(h.delivery.inbox("nobody").length, 0);
  });

  it("an inbox rebuild keeps the rows that already have a receipt and gives them no second banner", async () => {
    const h = harness();
    await h.delivery.refresh("alice", { reminders: [] });
    await h.delivery.ingest("alice", { rows: [activityRow("a"), activityRow("b", { group: "doc:Notes/b.md:y", at: START_MS - 5 })] });
    await h.delivery.refresh("alice", { reminders: [] });
    const bannersBefore = h.banners.length;
    await h.delivery.ingest("alice", { reset: true, cursor: null, feed: 2, quiet: true });
    const rebuilt = await h.delivery.ingest("alice", { rows: [activityRow("a"), activityRow("b", { group: "doc:Notes/b.md:y", at: START_MS - 5 }), activityRow("c", { at: START_MS - 9 })], quiet: true });
    assert.deepEqual(h.delivery.inbox("alice").map(row => row.id), [activityRow("a").id, activityRow("b").id, activityRow("c").id]);
    assert.equal(rebuilt.duplicates, 2);
    assert.equal(h.delivery.receipt("alice", activityRow("a").id).status, "submitted");
    await h.delivery.refresh("alice", { reminders: [] });
    assert.equal(h.banners.length, bannersBefore);
  });

  it("outside a rebuild a row whose receipt exists without an inbox row stays out", async () => {
    const state = initialState();
    state.actors.alice = bucket({ receipts: { [activityRow("gone").id]: { status: "baseline", at: START_MS, until: 0 } } });
    const h = harness({ state });
    const result = await h.delivery.ingest("alice", { rows: [activityRow("gone")] });
    assert.equal(result.duplicates, 1);
    assert.equal(h.delivery.inbox("alice").length, 0);
  });

  it("a failed save leaves the delivery state and every object in it as it was", async () => {
    let failing = false;
    const h = harness({ save: async () => { if (failing) throw new Error("disk full"); } });
    await h.delivery.ingest("alice", { rows: [activityRow("a")], quiet: true });
    const before = h.delivery.state, receipts = before.actors.alice.receipts, snapshot = JSON.stringify(before);
    failing = true;
    await assert.rejects(h.delivery.ingest("alice", { rows: [activityRow("b")] }), /disk full/);
    assert.equal(h.delivery.state, before);
    assert.equal(h.delivery.state.actors.alice.receipts, receipts);
    assert.equal(JSON.stringify(h.delivery.state), snapshot);
  });

  it("the delivery never changes the state object it was given", async () => {
    const state = initialState();
    state.actors.alice = bucket({ receipts: { [hash(1)]: { status: "failed", at: START_MS, until: 0 } }, inbox: [{ ...activityRow("x"), read: false }] });
    const given = JSON.stringify(state);
    const h = harness({ state });
    await h.delivery.refresh("alice", { reminders: [reminder("r")] });
    await h.delivery.ingest("alice", { rows: [activityRow("y")], remove: [activityRow("x").id], cursor: { head: sha("d"), at: START_MS } });
    await h.delivery.retry("alice", []);
    await h.delivery.settings({ previews: true });
    assert.equal(JSON.stringify(state), given);
    assert.equal(Object.isFrozen(state.actors.alice.inbox[0]), false);
  });

  it("what a save writes still loads in a build that validates the whole file, with task left out of kinds while it is on", async () => {
    const h = harness();
    await h.delivery.refresh("alice", { reminders: [reminder("r1")] });
    await h.delivery.ingest("alice", { rows: [activityRow("a")], recent: [], cursor: { head: sha("e"), at: START_MS } });
    await h.delivery.settings({ foldMinutes: 45 });
    for (const { saved } of h.saves) {
      const reloaded = JSON.parse(JSON.stringify(saved));
      assert.doesNotThrow(() => validateState({ ...reloaded, kinds: { ...reloaded.kinds } }));
      assert.equal(Object.hasOwn(reloaded.kinds, "task"), false);
    }
    assert.deepEqual(h.saves.at(-1).change, { settings: true, actors: {} });
    assert.deepEqual([...BUCKET_PARTS].sort(), ["cursor", "feed", "folds", "inbox", "rebaseline", "receipts", "recent"]);
    assert.deepEqual([...PREFERENCE_KEYS].sort(), ["enabled", "foldMinutes", "kinds", "previews", "threadFoldMinutes"]);
  });

  it("a first save of an identity names every part of its bucket", async () => {
    const h = harness();
    await h.delivery.refresh("alice", { reminders: [] });
    assert.deepEqual([...h.saves[0].change.actors.alice].sort(), [...BUCKET_PARTS].sort());
    assert.doesNotThrow(() => validateBucket("alice", JSON.parse(JSON.stringify(h.saves[0].saved.actors.alice))));
    assert.throws(() => validateBucket("alice", { ...h.saves[0].saved.actors.alice, extra: 1 }), /recipient state/);
  });

  it("schema 1 receipts stay and current reminders are rebaselined quietly at the next refresh", async () => {
    const kept = hash("schema-1");
    const h = harness({ state: { schema: 1, enabled: true, previews: false, actors: { alice: { [kept]: { status: "submitted", at: START_MS - 1000, until: 0 } } } } });
    assert.equal(h.delivery.state.schema, 3);
    assert.equal(h.delivery.receipt("alice", kept).status, "submitted");
    const result = await h.delivery.refresh("alice", { reminders: [reminder("existing")] });
    assert.equal(result.status, "baseline");
    assert.equal(h.banners.length, 0);
    assert.equal(h.delivery.receipt("alice", reminder("existing").id).status, "baseline");
  });

  it("schema 2 buckets gain feed 1, so the activity feed rebuilds them once, and schema 3 buckets without recent load with an empty list", () => {
    const legacy = { schema: 2, enabled: true, previews: false, foldMinutes: 30, threadFoldMinutes: 5, kinds: { mention: true, comment: true, edit: true, decision: true, review: true, agent: true },
      actors: { alice: { receipts: {}, folds: {}, cursor: null, inbox: [], rebaseline: false } } };
    const h = harness({ state: legacy });
    assert.equal(h.delivery.state.actors.alice.feed, 1);
    assert.deepEqual(h.delivery.state.actors.alice.recent, []);
    assert.equal(h.delivery.state.kinds.task, true);
    const current = harness({ state: { ...legacy, schema: 3, actors: { alice: { ...legacy.actors.alice, feed: 2 } } } });
    assert.equal(current.delivery.state.actors.alice.feed, 2);
    assert.deepEqual(current.delivery.state.actors.alice.recent, []);
  });

  it("a banner click opens while the same identity reports diagnostics for a moment", async () => {
    const h = harness({ sameIdentityClicks: true });
    await h.delivery.refresh("alice", { reminders: [] });
    await h.delivery.refresh("alice", { reminders: [reminder("click")] });
    assert.equal(h.banners.length, 1);
    h.setHealthy(false);
    await h.banners[0].onClick();
    assert.deepEqual(h.opens, [["alice", reminder("click").id, undefined]]);
    h.setActor("carol");
    await h.banners[0].onClick();
    assert.equal(h.opens.length, 1);
  });

  it("a health dip of the same identity is unavailable and transient, an identity switch is not transient", async () => {
    let sameIdentity = true;
    const h = harness({ clickable: () => sameIdentity });
    h.setHealthy(false);
    assert.deepEqual(await h.delivery.ingest("alice", { rows: [activityRow("a")] }), { status: "unavailable", transient: true, added: 0, folded: 0, duplicates: 0 });
    assert.deepEqual(await h.delivery.refresh("alice", { reminders: [] }), { status: "unavailable", transient: true, count: 0 });
    sameIdentity = false;
    assert.deepEqual(await h.delivery.ingest("alice", { rows: [activityRow("a")] }), { status: "unavailable", added: 0, folded: 0, duplicates: 0 });
    const plain = harness();
    plain.setHealthy(false);
    assert.equal((await plain.delivery.ingest("alice", { rows: [] })).transient, undefined);
    assert.equal(h.saves.length + plain.saves.length, 0);
  });

  it("a banner whose facts never settle goes out after BANNER_FACTS_TIMEOUT_MS and later work still runs", async () => {
    const timers = fakeTimers();
    const h = harness({ setTimer: timers.setTimer, clearTimer: timers.clearTimer, facts: () => new Promise(() => {}), title: () => new Promise(() => {}) });
    await h.delivery.refresh("alice", { reminders: [] });
    const pending = h.delivery.refresh("alice", { reminders: [reminder("slow")] });
    await settle();
    assert.equal(timers.pending, 1);
    timers.fireAll();
    await settle();
    assert.equal(timers.pending, 1);
    timers.fireAll();
    const result = await pending;
    assert.equal(result.status, "submitted");
    assert.equal(h.banners[0].title, "Orbit");
    assert.equal((await h.delivery.ingest("alice", { rows: [activityRow("after")] })).status, "ingested");
    assert.ok(BANNER_FACTS_TIMEOUT_MS > 0);
  });

  it("tells the account's other devices of a banner only once the system has taken it, and never for a member who has left meanwhile", async () => {
    const told = [];
    let answer = { ok: false, status: "permission-denied" }, leaves = false;
    const h = harness({ notify: () => answer, shared: { delivered: ids => { told.push(...ids); } }, save: async () => { if (leaves) h.setActor("carol"); } });
    await h.delivery.refresh("alice", { reminders: [] });
    const { id } = reminder("one"), refresh = (...keys) => h.delivery.refresh("alice", { reminders: keys.map(key => reminder(key)) });
    assert.equal((await refresh("one")).status, "failed");
    assert.deepEqual(told, []);
    answer = { ok: true };
    await h.delivery.retry("alice", [reminder("one")]);
    assert.equal((await refresh("one")).status, "submitted");
    assert.deepEqual(told, [id]);
    leaves = true;
    assert.equal((await refresh("one", "two")).status, "changed");
    assert.deepEqual(told, [id]);
  });

  it("settles a banner's facts without leaving a timer behind", async () => {
    const timers = fakeTimers();
    const h = harness({ setTimer: timers.setTimer, clearTimer: timers.clearTimer, facts: async () => ({ item: "Item" }) });
    await h.delivery.refresh("alice", { reminders: [] });
    await h.delivery.refresh("alice", { reminders: [reminder("fast")] });
    assert.equal(timers.pending, 0);
    assert.equal(h.banners[0].title, "Item");
  });
});

describe("notification text", () => {
  it("banner text never shows a placeholder for NUL characters in the input", () => {
    assert.equal(plainText("Line with \u00000\u0000 placeholder-like text"), "Line with 0 placeholder-like text");
    assert.equal(plainText("`code` and \u00001\u0000"), "code and 1");
  });

  it("a line of dashes, colons and pipes that is no table separator takes linear time, and a separator still becomes a blank row", () => {
    for (const [prefix, part, count] of [["|", "-", 48], ["|", "---:", 24], ["|", "--- ", 24], ["| ", "--- | :---: ", 400]]) {
      assertLinearCost(`notification text starting with ${prefix + part}`, count / 8, count, size => {
        const line = prefix + part.repeat(size) + "x";
        return () => plainText(line, 400);
      });
    }
    assert.equal(plainText("| --- | :---: | ---: |"), "");
    assert.equal(plainText("before\n|---|:---:|\n---:---\nafter"), "before after");
    assert.equal(plainText("| -- | x |"), "-- x");
    assert.equal(plainText("run `npm test` or ``a ` b`` now"), "run npm test or a ` b now");
  });

  for (const marker of ["`", "~"]) {
    it(`a final line of ${marker} markers takes linear work even without a newline`, () => {
      for (const count of [4000, 8000]) {
        assertLinearCost(`unclosed ${marker} fence`, 500, count, size => {
          const line = marker.repeat(size) + "x";
          return () => plainText(line, 400);
        });
      }
      const fence = marker.repeat(4);
      assert.equal(plainText(`${fence}js\n**code**\n${marker.repeat(3)}\nmore\n${fence}\nafter`), `**code** ${marker.repeat(3)} more after`);
    });
  }

  it("dates in banner and inbox text build one formatter per language", () => {
    const Exact = Intl.DateTimeFormat;
    let built = 0;
    Intl.DateTimeFormat = new Proxy(Exact, { construct(target, args) { built++; return new target(...args); }, apply(target, self, args) { built++; return target(...args); } });
    const texts = [];
    try { for (let index = 0; index < 30; index++) texts.push(delivery.dateText(new Date(START_MS + index * DAY_MS).toISOString())); }
    finally { Intl.DateTimeFormat = Exact; }
    assert.ok(built <= 1, `built ${built} formatters for 30 dates`);
    assert.equal(new Set(texts).size, 30);
    assert.equal(delivery.dateText("not a date"), "not a date");
  });

  it("folding is computed on display the same way on every device, whatever order the rows arrive in", () => {
    const rows = Array.from({ length: 12 }, (_, index) => ({ ...activityRow(`f${index % 3}`), id: hash(`fold:${index}`), at: START_MS - (index % 4) * 1000, read: index % 2 === 0 }));
    const expected = cluster(rows);
    for (let round = 0; round < 5; round++) {
      const shuffled = [...rows].sort((a, b) => hash(`${round}:${a.id}`).localeCompare(hash(`${round}:${b.id}`)));
      assert.deepEqual(cluster(shuffled), expected);
    }
  });
});

describe("notification sentences", () => {
  it("every activity and reminder sentence pairs an inbox headline that quotes {item} with a banner body that does not, because the banner's title is the item", () => {
    const pairs = [...Object.values(delivery.TEMPLATES), ...Object.values(delivery.REMINDERS).flat().filter(Boolean)];
    assert.ok(pairs.length > 40);
    assert.deepEqual(pairs.filter(([headline, body]) => !headline.includes("{item}") || body.includes("{item}")), []);
  });
});
