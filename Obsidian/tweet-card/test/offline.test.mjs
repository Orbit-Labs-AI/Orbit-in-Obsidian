import assert from "node:assert/strict";
import test from "node:test";
import { startCards } from "./cards.mjs";

const syndication = url => url.hostname === "cdn.syndication.twimg.com";
const post = id => ({ json: { id_str: String(id), user: { name: "Reader", screen_name: "reader" }, text: "Post " + id } });

test("going offline cancels the queue and late X responses cannot start fallbacks or enter the cache", async t => {
  const { plugin, network, clock, source } = await startCards(t);
  const { resolve } = source("registry");
  const { MAX_PARALLEL } = source("store");
  const gate = Promise.withResolvers();
  network.route("GET", syndication, async ({ url }) => {
    const id = url.searchParams.get("id");
    await gate.promise;
    return id === "1" ? { status: 429 } : post(id);
  });
  const refs = Array.from({ length: MAX_PARALLEL * 2 }, (_, i) => resolve("https://x.com/reader/status/" + (i + 1), false));
  const { store } = plugin;
  const pending = refs.map(ref => store.load(ref));
  await clock.advance(0);
  assert.equal(network.pending(), MAX_PARALLEL);
  assert.equal(store.queue.length, MAX_PARALLEL);
  plugin.setOffline(true);
  gate.resolve();
  await clock.advance(0);
  await Promise.all(pending);
  assert.equal(network.calls.length, MAX_PARALLEL);
  assert.equal(store.entries.size, 0);
  assert.equal(store.failures.size, 0);
  assert.equal(store.loading.size, 0);
  assert.equal((await store.load(refs[1], { force: true })).state, "offline");
  plugin.setOffline(false);
  assert.equal((await store.load(refs[1])).state, "ok");
  assert.equal(network.calls.length, MAX_PARALLEL + 1);
  assert.equal(store.peek(refs[1]).data.id, "2");
});

test("going offline before a request starts invalidates it even if the device reconnects immediately", async t => {
  const { plugin, network, source } = await startCards(t);
  const ref = source("registry").resolve("https://x.com/reader/status/2", false);
  network.route("GET", syndication, post(2));
  const old = plugin.store.load(ref);
  plugin.setOffline(true);
  plugin.setOffline(false);
  await old;
  assert.equal(network.calls.length, 0);
  assert.equal(plugin.store.failures.size, 0);
  assert.equal((await plugin.store.load(ref)).state, "ok");
  assert.equal(network.calls.length, 1);
});
