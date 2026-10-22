"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { NotificationDelivery, initialState, validateState, LIMIT } = require("../../orbit-collab-core/notifications");
const { digest } = require("../../orbit-collab-core/markdown");
require("../../orbit-collab-core/i18n").configureI18n(() => "en");
const row = (key, extra = {}) => ({ id: digest(key), kind: "task", targetId: key, title: "Confidential project", reason: "Mentioned or assigned", acknowledged: false, ...extra });
function fixture(options = {}) {
  let actor = "bob", now = 1000, disk, saves = 0; const notices = [], reports = [], opens = [];
  const delivery = new NotificationDelivery({ save: async state => { saves++; disk = state; }, notify: message => { notices.push(message); return { ok: true }; },
    current: who => who === actor, clock: () => now, report: message => reports.push(message), open: (...args) => opens.push(args), ...options });
  return { delivery, notices, reports, opens, get disk() { return disk; }, get saves() { return saves; }, setActor(value) { actor = value; }, setNow(value) { now = value; } };
}
test("quiet first baseline, new Git arrivals, persisted restart deduplication", async () => {
  const f = fixture(), old = row("old"), next = row("new");
  assert.equal((await f.delivery.refresh("bob", [old])).status, "baseline"); assert.equal(f.notices.length, 0);
  await f.delivery.refresh("bob", [old, next]); assert.equal(f.notices.length, 1);
  assert(!f.notices[0].body.includes(next.title)); assert.match(f.notices[0].body, /^Mentioned or assigned$/);
  await f.delivery.refresh("bob", [old, next]); assert.equal(f.notices.length, 1);
  const resumed = fixture({ state: f.disk }); await resumed.delivery.refresh("bob", [old, next]); assert.equal(resumed.notices.length, 0);
  await resumed.delivery.refresh("bob", [old, next, row("while-closed")]); assert.equal(resumed.notices.length, 1);
});
test("batches produce one banner, no duplicate IDs or content copied into receipts", async () => {
  const f = fixture(); await f.delivery.refresh("bob", []);
  const rows = Array.from({ length: 50 }, (_, i) => row(String(i)));
  await f.delivery.refresh("bob", [...rows, rows[0]]);
  assert.equal(f.notices.length, 1); assert.match(f.notices[0].body, /^50 new updates · /); assert.equal(Object.keys(f.disk.actors.bob.receipts).length, 50);
  assert(!JSON.stringify(f.disk).includes("Confidential"));
});
test("known commenter login is shown, source observer is never invented", async () => {
  const f = fixture(); await f.delivery.refresh("bob", []);
  await f.delivery.refresh("bob", [row("comment", { reason: "Mentioned in a comment", sender: "alice" })]);
  assert.match(f.notices[0].body, /^@alice mentioned you in a comment$/);
});
test("acknowledged work never generates a banner", async () => {
  const f = fixture(); await f.delivery.refresh("bob", []); await f.delivery.refresh("bob", [row("a", { acknowledged: true })]); assert.equal(f.notices.length, 0);
});
test("identity switch cannot expose old banner click navigation", async () => {
  const f = fixture(); await f.delivery.refresh("bob", []); await f.delivery.refresh("bob", [row("a")]);
  f.setActor("alice"); await f.notices[0].onClick(); assert.equal(f.opens.length, 0);
  assert.equal((await f.delivery.refresh("bob", [row("b")])).status, "unavailable");
  await f.delivery.refresh("alice", [row("a")]); assert.equal(f.notices.length, 1);
});
test("normal single-item click passes only its current recipient and reminder ID", async () => {
  const f = fixture(); await f.delivery.refresh("bob", []); const r = row("a"); await f.delivery.refresh("bob", [r], "api"); await f.notices[0].onClick();
  assert.deepEqual(f.opens, [["bob", r.id, "api"]]);
});
test("save failure blocks native delivery and permits retry without lost receipt", async () => {
  let fail = false;
  const f = fixture({ save: async () => { if (fail) throw new Error("disk full"); } }); await f.delivery.refresh("bob", []); fail = true;
  await assert.rejects(f.delivery.refresh("bob", [row("new")]), /disk full/); assert.equal(f.notices.length, 0);
  assert.equal(f.delivery.state.actors.bob.receipts[row("new").id], undefined); fail = false;
  await f.delivery.refresh("bob", [row("new")]); assert.equal(f.notices.length, 1);
});
test("identity changes during reservation cannot send to the new actor", async () => {
  let active = true; const sent = [];
  const state = initialState(); state.actors.bob = { receipts: {}, folds: {}, cursor: null, inbox: [], rebaseline: false, feed: 2 };
  const d = new NotificationDelivery({ state, current: () => active, save: async () => { active = false; }, notify: message => { sent.push(message); return { ok: true }; } });
  assert.equal((await d.refresh("bob", [row("new")])).status, "changed"); assert.equal(sent.length, 0);
});
test("permission failures stay in inbox and retry only on explicit request", async () => {
  let granted = false, calls = 0;
  const f = fixture({ notify: () => { calls++; return { ok: granted }; } }); await f.delivery.refresh("bob", []);
  await f.delivery.refresh("bob", [row("x")]); await f.delivery.refresh("bob", [row("x")]); assert.equal(calls, 1);
  assert.equal(f.delivery.state.actors.bob.receipts[row("x").id].status, "failed"); assert.equal(f.reports.length, 1);
  granted = true; await f.delivery.retry("bob", [row("x")]); await f.delivery.refresh("bob", [row("x")]); assert.equal(calls, 2);
});
test("snooze survives restart, expires once, and does not resurrect acknowledged work", async () => {
  const f = fixture(), r = row("a"); await f.delivery.refresh("bob", [r]); await f.delivery.snooze("bob", r.id, 60000, [r]);
  const d = fixture({ state: f.disk }); d.setNow(60999); await d.delivery.refresh("bob", [r]); assert.equal(d.notices.length, 0);
  d.setNow(61000); await d.delivery.refresh("bob", [r]); await d.delivery.refresh("bob", [r]); assert.equal(d.notices.length, 1);
  await d.delivery.snooze("bob", r.id, 60000, [r]); d.setNow(121000); await d.delivery.refresh("bob", [{ ...r, acknowledged: true }]); assert.equal(d.notices.length, 1);
});
test("disabled banners retain pending work; preview is explicit", async () => {
  const f = fixture(); await f.delivery.refresh("bob", []); await f.delivery.settings({ enabled: false, previews: true });
  await f.delivery.refresh("bob", [row("new")]); assert.equal(f.notices.length, 0);
  await f.delivery.settings({ enabled: true }); await f.delivery.refresh("bob", [row("new")]); assert.match(f.notices[0].title, /Confidential project/);
});
test("corrupt state, unsupported inputs and invalid snoozes fail closed", async () => {
  for (const state of [null, {}, { ...initialState(), actors: { "bad/login": {} } }, { ...initialState(), actors: { bob: { bad: { status: "submitted", at: 1, until: 0 } } } }]) assert.throws(() => validateState(state));
  assert.throws(() => validateState({ ...initialState(), unknown: "Never persist arbitrary data" }));
  const f = fixture(); await assert.rejects(f.delivery.refresh("bob", [row("x", { kind: "unknown" })]));
  await assert.rejects(f.delivery.refresh("bob", [row("x", { sender: { label: "alice" } })]));
  await assert.rejects(f.delivery.refresh("bob", [row("x", { acknowledged: "false" })]));
  await f.delivery.refresh("bob", [row("a")]);
  await assert.rejects(f.delivery.snooze("bob", row("a").id, 0, [row("a")])); await assert.rejects(f.delivery.settings({ enabled: "yes" }));
});
test("receipt capacity prunes the oldest unneeded receipts instead of failing", async () => {
  const state = initialState(); state.actors.bob = { receipts: Object.fromEntries(Array.from({ length: LIMIT }, (_, i) => [digest(String(i)), { status: "baseline", at: 1 + i, until: 0 }])), folds: {}, cursor: null, inbox: [], rebaseline: false, feed: 2 };
  const listed = row("0"), f = fixture({ state, clock: () => 2 * 86400000 }); await f.delivery.refresh("bob", [listed, row("extra")]);
  const receipts = f.disk.actors.bob.receipts;
  assert(Object.keys(receipts).length <= 15001); assert(receipts[listed.id]); assert.equal(f.notices.length, 1);
});
test("concurrent refresh and disposal do not duplicate or deliver late callbacks", async () => {
  const f = fixture(); await f.delivery.refresh("bob", []);
  await Promise.all([f.delivery.refresh("bob", [row("x")]), f.delivery.refresh("bob", [row("x")])]); assert.equal(f.notices.length, 1);
  f.delivery.dispose(); await f.notices[0].onClick(); assert.equal(f.opens.length, 0); await assert.rejects(f.delivery.refresh("bob", []), /disabled/);
});
