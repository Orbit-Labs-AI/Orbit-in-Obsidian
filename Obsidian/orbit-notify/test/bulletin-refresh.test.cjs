"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { viewsEnv, identityApi, memoryStore, inboxPlugin, openView, FIXTURE_NOW_MS } = require("./views-env.cjs");

async function activity(run) {
  const env = await viewsEnv();
  const store = memoryStore(), api = identityApi(), plugin = inboxPlugin(env, { api, store });
  plugin.ensureAccount = async () => store;
  plugin.device.bulletin = env.bulletinState(null);
  try { await run({ env, store, api, plugin }); }
  finally { env.done(); }
}

test("refresh replaces edited activity text without rebuilding unchanged rows", () => activity(async ({ env, api, plugin }) => {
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
    await env.settle();
    const kept = row("[data-id=t2]");
    assert.ok(kept);
    assert.match(row("[data-kind=thread]").textContent, /Friday/);
    events = [{ ...before[0], text: "Monday" }, { ...before[1], title: "Monday?" }, { ...before[2], assignee: "carol" }, { ...before[3], summary: "Monday" }, before[4]];
    await view.read();
    await env.settle();
    for (const kind of ["thread", "decision", "release"]) assert.match(row(`[data-kind=${kind}]`).textContent, /Monday/);
    assert.match(row("[data-id=t1]").textContent, /Carol/);
    assert.ok(row("[data-id=t2]") === kept, "an unchanged task keeps its row");
  } finally { await view.onClose(); }
}));

test("closing an older visit cannot replace the newer visit and commit on another device", () => activity(async ({ plugin, store }) => {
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

test("a failed page comparison is retried on the next read and a properties-only edit disappears", () => activity(async ({ plugin }) => {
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
