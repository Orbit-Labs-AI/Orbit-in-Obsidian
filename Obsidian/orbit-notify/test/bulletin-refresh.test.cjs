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
