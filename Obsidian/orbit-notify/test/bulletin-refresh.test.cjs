"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { viewsEnv, identityApi, accountStore, inboxPlugin, openView, FIXTURE_NOW_MS } = require("./views-env.cjs");

async function activity(t, run) {
  const env = await viewsEnv(t);
  const store = accountStore(env), api = identityApi(), plugin = inboxPlugin(env, { api, store });
  plugin.ensureAccount = async () => store;
  plugin.device.bulletin = env.bulletinState(null);
  await run({ env, store, api, plugin });

}

test("refresh replaces edited activity text without rebuilding unchanged rows", t => activity(t, async ({ env, api, plugin }) => {
  const before = [
    { type: "thread", id: "c1", path: "Notes/Plan.md", topic: { kind: "document", id: "c1" }, text: "Friday" },
    { type: "decision", id: "d1", title: "Friday?" },
    { type: "task", id: "t1", title: "Book a room", assignee: "bob" },
    { type: "release", path: "r.json", title: "Version", summary: "Friday" },
    { type: "task", id: "t2", title: "Check the table" },
  ].map((event, i) => ({ ...event, at: FIXTURE_NOW_MS - (i + 1) * 60000, login: "alice" }));
  let events = before;
  plugin.bulletinData = async () => ({ head: "h", since: 0, until: FIXTURE_NOW_MS, actor: "bob", roster: api.getMembers(), events });
  const view = openView(env, env.BulletinView, plugin);
  view.range = "week";
  const row = selector => view.body.querySelector(".orbit-notify-feed-row" + selector);
  try {
    await view.onOpen();
    await env.clock.frame(2);
    const kept = row("[data-id=t2]");
    assert.ok(kept);
    assert.match(row("[data-kind=thread]").textContent, /Friday/);
    events = [{ ...before[0], text: "Monday" }, { ...before[1], title: "Monday?" }, { ...before[2], assignee: "carol" }, { ...before[3], summary: "Monday" }, before[4]];
    await view.read();
    await env.clock.frame(2);
    for (const kind of ["thread", "decision", "release"]) assert.match(row(`[data-kind=${kind}]`).textContent, /Monday/);
    assert.match(row("[data-id=t1]").textContent, /Carol/);
    assert.ok(row("[data-id=t2]") === kept, "an unchanged task keeps its row");
  } finally { await view.onClose(); }
}));

test("closing an older visit cannot replace the newer visit and commit on another device", t => activity(t, async ({ plugin, store }) => {
  const visit = FIXTURE_NOW_MS - 20000, later = visit + 10000;
  const write = plugin.markVisit("first", visit);
  store.setMany({ "visit:head": "second", "visit:at": later });
  await write;
  assert.equal(store.get("visit:head"), "second");
  assert.equal(store.get("visit:at"), later);
  await plugin.markVisit("third", FIXTURE_NOW_MS);
  assert.equal(store.get("visit:head"), "third");
  assert.equal(store.get("visit:at"), FIXTURE_NOW_MS);
}));

test("a visit on a device whose clock is a few minutes ahead is not set back by an older one", t => activity(t, async ({ plugin, store, env }) => {
  const now = env.clock.now(), later = now + 4 * 60000;
  store.setMany({ "visit:head": "second", "visit:at": later });
  await plugin.markVisit("first", now - 60000);
  assert.deepEqual([store.get("visit:head"), store.get("visit:at")], ["second", later]);
}));

for (const [ahead, hours] of [["six hours", 6], ["three days", 72]]) {
  test("after a visit with a clock that runs " + ahead + " ahead, Mark all as seen counts again as soon as the clock is right", t => activity(t, async ({ plugin, store, env }) => {
    const seen = () => [store.get("visit:head"), store.get("visit:at")], right = env.clock.now();
    env.clock.setWallClock(right + hours * 3600000);
    await plugin.markVisit("first", env.clock.now());
    assert.deepEqual(seen(), ["first", right + hours * 3600000]);
    env.clock.setWallClock(right + 60000);
    await plugin.markVisit("second", right + 50000);
    assert.deepEqual(seen(), ["second", right + 50000]);
    env.clock.setWallClock(right + 120000);
    await plugin.markVisit("third", right + 110000);
    assert.deepEqual(seen(), ["third", right + 110000]);
    await plugin.markVisit("second", right + 50000);
    assert.deepEqual(seen(), ["third", right + 110000], "an older visit still does not replace a later one");
  }));
}

test("a failed page comparison is retried on the next read and a properties-only edit disappears", t => activity(t, async ({ plugin }) => {
  const row = { type: "edited", base: "first", last: "second", start: "Plan.md", gitPath: "Plan.md" };
  let tries = 0;
  plugin.readBlobs = async specs => {
    if (!tries++) throw new Error("busy");
    return new Map(specs.map((spec, i) => [spec, { text: `---\nx: ${i}\n---\nsame body\n` }]));
  };
  const read = async () => {
    const checks = plugin.bulletinChecks();
    await plugin.checkBulletinRows(plugin.bulletinPending([row], checks), checks);
    assert.equal(plugin.bulletinPending([row], checks).length, 0, "the same page does not retry per row");
    return Boolean(plugin.settleBulletinRow(row, checks, []));
  };
  assert.ok(await read(), "the uncertain edit is still visible");
  assert.ok(!(await read()), "the next read compares the bodies");
  assert.ok(!(await read()));
  assert.equal(tries, 2, "the successful result is cached");
}));
