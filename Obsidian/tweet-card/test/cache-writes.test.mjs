import assert from "node:assert/strict";
import test from "node:test";
import { cards, startCards, CACHE_PATH, DATA_PATH, ID } from "./cards.mjs";
import { recordingProvider, refOf } from "./plugin-host.mjs";
import { createEditor } from "../../orbit-testkit/obsidian/editor.mjs";

test("cache writes wait for an idle moment, at most 5 s, and run at once when the plugin unloads", async (t) => {
  const { plugin, clock, disk, unload } = await startCards(t);
  clock.hide();
  plugin.saveCache();
  plugin.saveCache();
  await clock.advance(2000);
  const idle = () => clock.pending().filter(job => job.kind === "idle").map(job => job.inMs);
  assert.deepEqual(idle(), [5000], "one idle write at a time");
  assert.equal(disk.exists(CACHE_PATH), false);
  await unload(ID);
  await plugin.writeChain;
  assert.deepEqual(idle(), []);
  assert.equal(disk.log.filter(op => op.op === "writeFile" && op.path === CACHE_PATH).length, 1, "the pending write runs at unload");
});

test("the card cache lives in cache.json, never in data.json", async (t) => {
  const { plugin, disk } = await startCards(t, { data: { settings: { width: 600 } } });
  plugin.store.entries.set("x:1", { data: { v: 2 }, fetched: 1, used: 1 });
  await plugin.saveSettings();
  assert.deepEqual(Object.keys(JSON.parse(disk.text(DATA_PATH))), ["settings"]);
  await plugin.writeCache();
  assert.ok(disk.text(CACHE_PATH).includes('"x:1"'));
});

test("a stale card stays until a fresh answer replaces it", async (t) => {
  const { plugin, dom, clock } = await startCards(t);
  const provider = recordingProvider("fake", { fetch: async () => { throw new Error("timeout"); } });
  const ref = refOf(provider, "old");
  plugin.store.entries.set(ref.id, { data: { v: 1, title: "Old" }, fetched: 0, used: 0 });
  const host = dom.document.body.createDiv("tweet-card-host");
  plugin.mount(host, ref, null, { view: createEditor().cm }, null);
  await clock.advance(0);
  assert.equal(provider.calls.fetch, 1, "the stale card is refreshed");
  assert.equal(provider.calls.status.length, 0, "a failed refresh shows no error over the cached card");
  assert.equal(host.querySelector(".fake-card")?.textContent, "Old");
});

test("forgetting nothing writes nothing", (t) => {
  const { CardStore } = cards(t).source("store");
  let writes = 0;
  const store = new CardStore(null, () => { writes += 1; });
  store.forget(["x:missing"]);
  store.clear();
  assert.equal(writes, 0);
});

test("the cache file stays within its size limit, keeping the most recently used cards", (t) => {
  const { CardStore, CACHE_FILE_MAX_CHARS } = cards(t).source("store");
  const store = new CardStore(null, () => {});
  const text = "x".repeat(Math.ceil(CACHE_FILE_MAX_CHARS / 3));
  for (let i = 0; i < 5; i += 1) store.entries.set(`x:${i}`, { data: { text }, fetched: i, used: i });
  const saved = JSON.parse(store.serialize());
  assert.ok(JSON.stringify(saved).length <= CACHE_FILE_MAX_CHARS + 200);
  assert.deepEqual(Object.keys(saved.entries), ["x:4", "x:3"]);
});

test("refreshing a note's cards asks again for each card but never covers a card on screen with a skeleton", async (t) => {
  const { plugin, dom, clock } = await startCards(t);
  let fail = false;
  const provider = recordingProvider("fake", { fetch: async () => { if (fail) throw new Error("timeout"); return { state: "ok", data: { v: 1, title: "Fresh" } }; } });
  const ref = refOf(provider, "page");
  plugin.store.entries.set(ref.id, { data: { v: 1, title: "Cached" }, fetched: clock.now(), used: clock.now() });
  const host = dom.document.body.createDiv("tweet-card-host");
  plugin.mount(host, ref, null, { view: createEditor().cm }, null);
  plugin.cardIdsOf = () => new Set([ref.id]);
  plugin.hosts.add(host);
  plugin.refreshCardsOf("");
  assert.equal(provider.calls.loading.length, 0, "no skeleton over the card");
  await clock.advance(0);
  assert.equal(provider.calls.fetch, 1);
  assert.equal(host.querySelector(".fake-card")?.textContent, "Fresh");
  fail = true;
  plugin.refreshCardsOf("");
  await clock.advance(0);
  assert.equal(provider.calls.fetch, 2);
  assert.equal(provider.calls.status.length, 0, "a failed refresh keeps the card");
  assert.equal(host.querySelector(".fake-card")?.textContent, "Fresh");
});

test("a definitive deletion replaces the card after a manual refresh or a stale cache recheck", async (t) => {
  const { plugin, dom, clock, source, network } = await startCards(t, { addresses: { "example.com": "93.184.216.34" } });
  const { resolve } = source("registry");
  for (const status of [404, 410]) {
    const ref = resolve("https://example.com/gone", true);
    network.route("GET", ref.url, { status });
    const manual = status === 404;
    const host = dom.document.body.createDiv("tweet-card-host");
    plugin.store.entries.set(ref.id, { data: { v: 1, title: "Cached" }, fetched: manual ? clock.now() : 0 });
    plugin.mount(host, ref, null, { view: createEditor().cm });
    if (manual) assert.equal(plugin.refreshCardsOf('[Title](' + ref.url + ' "card")'), 1);
    assert.equal(host.orbitCard.shown?.data?.title, "Cached");
    await clock.advance(0);
    assert.equal(plugin.store.peek(ref)?.state, "gone");
    assert.equal(host.orbitCard.shown?.state, "gone");
    assert.ok(host.querySelector(".is-gone"));
    host.remove();
    plugin.store.forget([ref.id]);
  }
});

test("lowering the cache size prunes the persisted cache, including when the new size is zero", async (t) => {
  const { plugin, disk, clock, source } = await startCards(t);
  const { CACHE_VERSION } = source("store");
  plugin.store.providers = new Map([["fake", { valid: () => true }]]);
  const entries = Object.fromEntries(["a", "b", "c", "d"].map((id, i) => [`fake:${id}`, { fetched: i + 1, used: i + 1, data: { id } }]));
  plugin.store.hydrate({ v: CACHE_VERSION, entries });
  plugin.store.limit = 5;
  for (const limit of [1, 0]) {
    plugin.settings.cacheSize = limit;
    plugin.applySettings();
    await clock.advance(2000);
    clock.idleSync();
    await plugin.writeChain;
    assert.deepEqual(Object.keys(JSON.parse(disk.text(CACHE_PATH)).entries), limit ? ["fake:d"] : []);
  }
});
