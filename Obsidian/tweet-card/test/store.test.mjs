import assert from "node:assert/strict";
import test from "node:test";
import * as fixtures from "./fixtures.mjs";
import { cards } from "./cards.mjs";

function postStore(t) {
  const { clock, source, network } = cards(t);
  const { CardStore } = source("store");
  const { resolve } = source("registry");
  const post = id => resolve(`https://x.com/sample/status/${id}`, false);
  return { clock, CardStore, post, network };
}

test("the store shares requests, caps parallelism, caches and expires failures", async (t) => {
  const { network, clock, CardStore, post } = postStore(t);
  const gate = Promise.withResolvers();
  let active = 0;
  let peak = 0;
  let calls = 0;
  network.route("GET", () => true, async ({ url }) => {
    calls += 1;
    active += 1;
    peak = Math.max(peak, active);
    await gate.promise;
    active -= 1;
    const id = url.searchParams.get("id");
    return !id || id === "13" ? { status: 500 } : { json: { ...fixtures.reply, id_str: id } };
  });
  let saves = 0;
  const store = new CardStore(null, () => { saves += 1; });
  const pending = Promise.all(["1", "2", "3", "4", "5", "6", "7", "8", "1", "2"].map((id) => store.load(post(id))));
  await clock.advance(0);
  assert.equal(active, 4);
  gate.resolve();
  const results = await pending;
  assert.ok(results.every((result) => result.state === "ok"));
  assert.equal(calls, 8, "duplicate IDs share one request");
  assert.ok(peak <= 4, `at most four requests at once (saw ${peak})`);
  assert.equal(store.peek(post("3")).state, "ok");
  assert.ok(saves >= 8);

  const failure = await store.load(post("13"));
  assert.equal(failure.state, "error");
  assert.equal(store.peek(post("13")).state, "error", "a failure is remembered briefly");
  await clock.advance(61e3);
  assert.equal(store.peek(post("13")), null, "and retried after a minute");
});

test("moving the clock back neither blocks a retry nor extends the next failure's delay", (t) => {
  const { clock, CardStore, post } = postStore(t);
  const store = new CardStore(null, () => {});
  store.fail(post("1"), "error");
  store.fail(post("2"), "gone");
  clock.shiftWallClock(-3600e3);
  clock.advanceSync(120e3);
  assert.equal(store.peek(post("1")), null);
  store.fail(post("1"), "error");
  store.trim();
  assert.ok(!store.failures.has("x:2"));
  assert.equal(store.peek(post("1")).state, "error");
  clock.advanceSync(60e3);
  assert.equal(store.peek(post("1")), null);
});

test("moving the clock back keeps saved posts visible but due for refresh when online", async (t) => {
  const { clock, network, CardStore, post } = postStore(t);
  network.route("GET", () => true, { json: { ...fixtures.reply, id_str: "21" } });
  const store = new CardStore(null, () => {});
  await store.load(post("21"));
  const reloaded = new CardStore(store.toJSON(), () => {});
  assert.equal(reloaded.peek(post("21")).stale, false);
  clock.shiftWallClock(-3600e3);
  assert.equal(reloaded.peek(post("21")).stale, true);
  reloaded.offline = true;
  assert.equal(reloaded.peek(post("21")).stale, false);
});

for (const field of ["fetchedAt", "checkedAt"]) {
  test(`moving the clock back marks a Projects ${field} hit stale for both display and fetch`, async (t) => {
    const { clock, app, source } = cards(t);
    const ref = source("registry").resolve("https://github.com/acme/tool/issues/1", true);
    const cached = { title: "Cached", [field]: clock.now(), stale: false };
    app.plugins.plugins["orbit-projects"] = { api: {
      connected: () => true, lookup: () => cached, fetchCard: async () => ({ title: "Fresh" }),
    } };
    assert.equal(ref.provider.local(ref, app).stale, false);
    assert.equal((await ref.provider.fetch(ref, { app })).data.title, "Cached");
    clock.shiftWallClock(-3600e3);
    assert.equal(ref.provider.local(ref, app).stale, true);
    assert.equal((await ref.provider.fetch(ref, { app })).data.title, "Fresh");
  });
}

test("saved posts survive a reload; other cache schemas are dropped", async (t) => {
  const { network, CardStore, post } = postStore(t);
  network.route("GET", () => true, { json: { ...fixtures.reply, id_str: "21" } });
  const store = new CardStore(null, () => {});
  await store.load(post("21"));
  const saved = JSON.parse(JSON.stringify(store.toJSON()));
  saved.entries["x:22"] = { data: { v: 0 }, fetched: 0, used: 0 };
  const reloaded = new CardStore(saved, () => {});
  assert.equal(reloaded.peek(post("21")).state, "ok");
  assert.equal(reloaded.peek(post("22")), null);
});

test("the cache keeps the most recently used posts", (t) => {
  const { clock, CardStore } = postStore(t);
  const store = new CardStore(null, () => {});
  for (let i = 0; i < 305; i += 1) store.entries.set(`x:${i}`, { data: {}, fetched: clock.now(), used: i });
  store.trim();
  assert.equal(store.entries.size, 300);
  assert.ok(!store.entries.has("x:0") && store.entries.has("x:304"));
});

test("the saved cache honours the size setting; zero keeps nothing between sessions", (t) => {
  const { clock, CardStore } = postStore(t);
  const store = new CardStore(null, () => {});
  for (let i = 0; i < 10; i += 1) store.entries.set(`x:${i}`, { data: {}, fetched: clock.now(), used: i });
  store.limit = 3;
  assert.deepEqual(Object.keys(store.toJSON().entries).sort(), ["x:7", "x:8", "x:9"], "the three most recently used");
  store.limit = 0;
  assert.deepEqual(Object.keys(store.toJSON().entries), []);
  store.trim();
  assert.equal(store.entries.size, 10, "memory still keeps a working set");
});

test("cached posts older than the refresh interval are reported stale for a refresh", (t) => {
  const { clock, CardStore, post } = postStore(t);
  const store = new CardStore(null, () => {});
  store.entries.set("x:1", { data: {}, fetched: clock.now() - 2 * 3600e3, used: 0 });
  store.staleAfter = 3 * 3600e3;
  assert.deepEqual({ ...store.peek(post("1")) }, { state: "ok", data: {}, stale: false });
  store.staleAfter = 3600e3;
  assert.equal(store.peek(post("1")).stale, true, "the cached post still shows at once");
  store.fail(post("1"), "error");
  assert.equal(store.peek(post("1")).stale, false, "not while a recent refresh failed");
});

test("a failed load allows an immediate forced retry and never delays the next attempt more than five minutes", async (t) => {
  const { CardStore, CACHE_VERSION, RETRY_MAX, retryAfter } = cards(t).source("store");
  assert.equal(RETRY_MAX, 5 * 60e3, "transient error backoff capped at 5 minutes, not 60 minutes");
  assert.equal(retryAfter({ state: "error", count: 10 }), 5 * 60e3);

  let attempts = 0;
  const fakeProvider = {
    id: "fake",
    key: (url) => `fake:${url}`,
    valid: () => true,
    fetch: async (_ref, ctx) => {
      attempts += 1;
      if (attempts === 1) throw new Error("transient network error");
      assert.equal(ctx.force, true);
      return { state: "ok", data: { id: "1" } };
    },
  };
  const providers = new Map([["fake", fakeProvider]]);
  const store = new CardStore(
    { v: CACHE_VERSION, entries: {} },
    () => {},
    providers,
  );
  store.limit = 10;
  store.staleAfter = 24 * 3600e3;

  const ref = { provider: fakeProvider, id: "fake:1", key: "fake:1", url: "https://example.com/1" };
  const first = await store.load(ref);
  assert.equal(first.state, "error");
  assert.equal(store.peek(ref)?.state, "error", "peek returns recent failure");
  assert.equal(attempts, 1);

  const retried = await store.load(ref, { force: true });
  assert.equal(retried.state, "ok");
  assert.equal(store.peek(ref)?.state, "ok");
  assert.equal(attempts, 2);
});
