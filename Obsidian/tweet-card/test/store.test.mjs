import assert from "node:assert/strict";
import test from "node:test";
import * as fixtures from "./fixtures.mjs";
import { loadPlugin, network, response } from "./load-plugin.mjs";

const { CardStore, resolve } = loadPlugin(["CardStore", "resolve"]);
// The store's reference to an X post card; entries are keyed `x:<post id>`.
const post = (id) => resolve(`https://x.com/sample/status/${id}`, false);

test("the store shares requests, caps parallelism, caches and expires failures", async () => {
  let active = 0;
  let peak = 0;
  let calls = 0;
  network.handler = async ({ url }) => {
    calls += 1;
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 15));
    active -= 1;
    const id = /id=(\d+)/.exec(url)?.[1];
    if (!id) return response(500, "");
    return id === "13" ? response(500, "") : response(200, { ...fixtures.reply, id_str: id });
  };
  let saves = 0;
  const store = new CardStore(null, () => { saves += 1; });
  const results = await Promise.all(["1", "2", "3", "4", "5", "6", "7", "8", "1", "2"].map((id) => store.load(post(id))));
  assert.ok(results.every((result) => result.state === "ok"));
  assert.equal(calls, 8, "duplicate IDs share one request");
  assert.ok(peak <= 4, `at most four requests at once (saw ${peak})`);
  assert.equal(store.peek(post("3")).state, "ok");
  assert.ok(saves >= 8);

  const failure = await store.load(post("13"));
  assert.equal(failure.state, "error");
  assert.equal(store.peek(post("13")).state, "error", "a failure is remembered briefly");
  store.failures.get("x:13").at -= 61e3;
  assert.equal(store.peek(post("13")), null, "and retried after a minute");
});

test("saved posts survive a reload; other cache schemas are dropped", async () => {
  network.handler = async () => response(200, { ...fixtures.reply, id_str: "21" });
  const store = new CardStore(null, () => {});
  await store.load(post("21"));
  const saved = JSON.parse(JSON.stringify(store.toJSON()));
  saved.entries["x:22"] = { data: { v: 0 }, fetched: 0, used: 0 };
  const reloaded = new CardStore(saved, () => {});
  assert.equal(reloaded.peek(post("21")).state, "ok");
  assert.equal(reloaded.peek(post("22")), null);
});

test("the cache keeps the most recently used posts", () => {
  const store = new CardStore(null, () => {});
  for (let i = 0; i < 305; i += 1) store.entries.set(`x:${i}`, { data: {}, fetched: Date.now(), used: i });
  store.trim();
  assert.equal(store.entries.size, 300);
  assert.ok(!store.entries.has("x:0") && store.entries.has("x:304"));
});

test("the saved cache honours the size setting; zero keeps nothing between sessions", () => {
  const store = new CardStore(null, () => {});
  for (let i = 0; i < 10; i += 1) store.entries.set(`x:${i}`, { data: {}, fetched: Date.now(), used: i });
  store.limit = 3;
  assert.deepEqual(Object.keys(store.toJSON().entries).sort(), ["x:7", "x:8", "x:9"], "the three most recently used");
  store.limit = 0;
  assert.deepEqual(Object.keys(store.toJSON().entries), []);
  store.trim();
  assert.equal(store.entries.size, 10, "memory still keeps a working set");
});

// Since Orbit Cards, peek only reports a stale entry; the card refreshes it when it comes near view.
test("cached posts older than the refresh interval are reported stale for a refresh", async () => {
  const store = new CardStore(null, () => {});
  store.entries.set("x:1", { data: {}, fetched: Date.now() - 2 * 3600e3, used: 0 });
  store.staleAfter = 3 * 3600e3;
  assert.deepEqual({ ...store.peek(post("1")) }, { state: "ok", data: {}, stale: false });
  store.staleAfter = 3600e3;
  assert.equal(store.peek(post("1")).stale, true, "the cached post still shows at once");
  store.fail(post("1"), "error");
  assert.equal(store.peek(post("1")).stale, false, "not while a recent refresh failed");
});
