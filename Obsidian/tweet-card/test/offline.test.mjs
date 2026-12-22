import assert from "node:assert/strict";
import test from "node:test";
import { startCards } from "./cards.mjs";
import * as fixtures from "./fixtures.mjs";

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

test("a kept post loads no picture or video while Offline mode is on, says so, and shows them again afterwards", async t => {
  const { plugin, network, clock, source, dom } = await startCards(t, { data: { settings: { language: "en" } } });
  const withFaces = raw => ({ ...raw, user: { ...raw.user, profile_image_url_https: "https://pbs.twimg.com/profile_images/1/sample_normal.jpg" } });
  const pictures = [fixtures.entities, fixtures.linkCard, fixtures.poll, fixtures.quote, fixtures.media, fixtures.article, fixtures.player].map(withFaces);
  network.route("GET", syndication, ({ url }) => ({ json: pictures[Number(url.searchParams.get("id")) - 1] }));
  const { resolve } = source("registry");
  const loaded = host => host.querySelectorAll("[src], [srcset], [poster]").length;
  const text = host => host.textContent;
  for (const [index, raw] of pictures.entries()) {
    const ref = resolve("https://x.com/reader/status/" + (index + 1), false);
    const box = dom.document.body.createDiv("tweet-card-host");
    await plugin.store.load(ref);
    plugin.mount(box, ref, null, { sourcePath: "Note.md" });
    const shown = loaded(box);
    assert.ok(shown > 0, raw.id_str);
    plugin.setOffline(true);
    assert.equal(loaded(box), 0, raw.id_str);
    assert.ok(box.querySelector(".tweet-card__avatar-img.is-initial"));
    const { data } = plugin.store.peek(ref), hasMedia = data.media.length > 0 || data.quote?.media?.length > 0;
    assert.equal(text(box).includes("Photos & videos · Network requests are off."), hasMedia, raw.id_str);
    if (data.media.length) assert.ok([...box.querySelectorAll("a")].some(a => a.textContent === "Photos & videos" && a.getAttribute("href") === data.url));
    plugin.setOffline(false);
    assert.equal(loaded(box), shown);
  }
  await clock.advance(0);
  assert.equal(network.calls.length, pictures.length);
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
