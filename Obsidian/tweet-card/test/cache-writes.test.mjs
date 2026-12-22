import assert from "node:assert/strict";
import test from "node:test";
import { fakeWindow, installGlobals } from "./fake-dom.mjs";
import { fakeWebServer, loadPlugin } from "./load-plugin.mjs";
import { CACHE_PATH, makeApp, recordingProvider, refOf, settle, startPlugin } from "./plugin-host.mjs";

const { OrbitCardsPlugin, CardStore, CACHE_FILE_MAX_CHARS } = loadPlugin(["OrbitCardsPlugin", "CardStore", "CACHE_FILE_MAX_CHARS"]);

test("cache writes wait for an idle moment, at most 5 s, and run at once when the plugin unloads", async () => {
  const win = fakeWindow();
  const idle = [];
  win.requestIdleCallback = (callback, options) => { idle.push({ callback, options }); return idle.length; };
  win.cancelIdleCallback = (handle) => { idle[handle - 1].cancelled = true; };
  const restore = installGlobals(win);
  try {
    const app = makeApp();
    const plugin = await startPlugin(OrbitCardsPlugin, app);
    plugin.saveCache();
    plugin.saveCache();
    assert.equal(idle.length, 1, "one idle write at a time");
    assert.equal(idle[0].options.timeout, 5000);
    assert.equal(app.writes.length, 0);
    plugin.onunload();
    await settle();
    assert.equal(idle[0].cancelled, true);
    assert.equal(app.writes.length, 1, "the pending write runs at unload");
  } finally {
    restore();
  }
});

test("the card cache lives in cache.json, never in data.json", async () => {
  const restore = installGlobals();
  try {
    const app = makeApp({ data: { settings: { width: 600 } } });
    const plugin = await startPlugin(OrbitCardsPlugin, app);
    plugin.store.entries.set("x:1", { data: { v: 2 }, fetched: 1, used: 1 });
    await plugin.saveSettings();
    assert.deepEqual(Object.keys(app.pluginData), ["settings"]);
    await plugin.writeCache();
    assert.ok(app.vault.adapter.files.get(CACHE_PATH).includes('"x:1"'));
  } finally {
    restore();
  }
});

test("a stale card stays until a fresh answer replaces it", async () => {
  const restore = installGlobals();
  try {
    const plugin = await startPlugin(OrbitCardsPlugin, makeApp());
    const provider = recordingProvider("fake", { fetch: async () => { throw new Error("timeout"); } });
    const ref = refOf(provider, "old");
    plugin.store.entries.set(ref.id, { data: { v: 1, title: "Old" }, fetched: 0, used: 0 });
    const host = globalThis.createDiv({ cls: "tweet-card-host" });
    host.attached = true;
    plugin.mount(host, ref, null, { view: {} }, null);
    await settle();
    assert.equal(provider.calls.fetch, 1, "the stale card is refreshed");
    assert.equal(provider.calls.status.length, 0, "a failed refresh shows no error over the cached card");
    assert.equal(host.querySelector(".fake-card")?.textContent, "Old");
  } finally {
    restore();
  }
});

test("forgetting nothing writes nothing", () => {
  let writes = 0;
  const store = new CardStore(null, () => { writes += 1; });
  store.forget(["x:missing"]);
  store.clear();
  assert.equal(writes, 0);
});

test("the cache file stays within its size limit, keeping the most recently used cards", () => {
  const store = new CardStore(null, () => {});
  const text = "x".repeat(Math.ceil(CACHE_FILE_MAX_CHARS / 3));
  for (let i = 0; i < 5; i += 1) store.entries.set(`x:${i}`, { data: { text }, fetched: i, used: i });
  const saved = JSON.parse(store.serialize());
  assert.ok(JSON.stringify(saved).length <= CACHE_FILE_MAX_CHARS + 200);
  assert.deepEqual(Object.keys(saved.entries), ["x:4", "x:3"]);
});

test("refreshing a note's cards asks again for each card but never covers a card on screen with a skeleton", async () => {
  const restore = installGlobals();
  try {
    const plugin = await startPlugin(OrbitCardsPlugin, makeApp());
    let fail = false;
    const provider = recordingProvider("fake", { fetch: async () => { if (fail) throw new Error("timeout"); return { state: "ok", data: { v: 1, title: "Fresh" } }; } });
    const ref = refOf(provider, "page");
    plugin.store.entries.set(ref.id, { data: { v: 1, title: "Cached" }, fetched: Date.now(), used: Date.now() });
    const host = globalThis.createDiv({ cls: "tweet-card-host" });
    host.attached = true;
    plugin.mount(host, ref, null, { view: {} }, null);
    plugin.cardIdsOf = () => new Set([ref.id]);
    plugin.hosts.add(host);
    plugin.refreshCardsOf("");
    assert.equal(provider.calls.loading.length, 0, "no skeleton over the card");
    await settle();
    assert.equal(provider.calls.fetch, 1);
    assert.equal(host.querySelector(".fake-card")?.textContent, "Fresh");
    fail = true;
    plugin.refreshCardsOf("");
    await settle();
    assert.equal(provider.calls.fetch, 2);
    assert.equal(provider.calls.status.length, 0, "a failed refresh keeps the card");
    assert.equal(host.querySelector(".fake-card")?.textContent, "Fresh");
  } finally {
    restore();
  }
});

test("a definitive deletion replaces the card after a manual refresh or a stale cache recheck", async (t) => {
  t.after(installGlobals());
  for (const status of [404, 410]) {
    const { overrides } = fakeWebServer(() => ({ status }));
    const { OrbitCardsPlugin: Plugin, resolve } = loadPlugin(["OrbitCardsPlugin", "resolve"], { overrides });
    const plugin = await startPlugin(Plugin, makeApp());
    try {
      const ref = resolve("https://example.com/gone", true);
      const manual = status === 404;
      const host = document.body.createDiv({ cls: "tweet-card-host" });
      plugin.store.entries.set(ref.id, { data: { v: 1, title: "Cached" }, fetched: manual ? Date.now() : 0 });
      plugin.mount(host, ref, null, { view: {} });
      if (manual) assert.equal(plugin.refreshCardsOf('[Title](' + ref.url + ' "card")'), 1);
      assert.equal(host.orbitCard.shown?.data?.title, "Cached");
      await settle();
      assert.equal(plugin.store.peek(ref)?.state, "gone");
      assert.equal(host.orbitCard.shown?.state, "gone");
      assert.ok(host.querySelector(".is-gone"));
    } finally { plugin.onunload(); }
  }
});
