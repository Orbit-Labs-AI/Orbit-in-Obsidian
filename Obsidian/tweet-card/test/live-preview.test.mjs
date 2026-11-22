import assert from "node:assert/strict";
import test from "node:test";
import { installGlobals } from "./fake-dom.mjs";
import { loadPlugin } from "./load-plugin.mjs";
import { makeApp, recordingProvider, refOf, settle, startPlugin } from "./plugin-host.mjs";

const { CardWidget, OrbitCardsPlugin, CardStore } = loadPlugin(["CardWidget", "OrbitCardsPlugin", "CardStore"]);

function measuringView() {
  const requests = [];
  return { requests, requestMeasure: (request) => requests.push(request) };
}

test("a card drawn from the cache records its height once the editor measures it, so off-screen card lines keep their height", async () => {
  const restore = installGlobals();
  try {
    const plugin = await startPlugin(OrbitCardsPlugin, makeApp());
    const provider = recordingProvider();
    const ref = refOf(provider, "cached");
    plugin.store.entries.set(ref.id, { data: { v: 1, title: "Cached" }, fetched: Date.now(), used: Date.now() });
    const widget = new CardWidget(plugin, ref, 480);
    assert.equal(widget.estimatedHeight, -1);
    const view = measuringView();
    const host = widget.toDOM(view);
    assert.equal(host.isConnected, false, "toDOM renders before the editor inserts the element");
    assert.equal(view.requests.length, 1, "the measure is requested even so");
    host.attached = true;
    host.offsetHeight = 312;
    view.requests[0].write(view.requests[0].read());
    assert.equal(widget.estimatedHeight, 312);
    assert.equal(JSON.parse(plugin.store.serialize()).heights[`${ref.id}|480`], 312, "the height is kept with the cache for the next start");
  } finally {
    restore();
  }
});

test("a measured height survives a restart", () => {
  const store = new CardStore({ v: 3, entries: {}, heights: { "x:1|480": 300, "x:2": -4 } }, () => {});
  assert.equal(store.heights.get("x:1|480"), 300);
  assert.equal(store.heights.has("x:2"), false);
});

test("a width-only change keeps the card's element and measures it at its new width", async () => {
  const restore = installGlobals();
  try {
    const plugin = await startPlugin(OrbitCardsPlugin, makeApp());
    const provider = recordingProvider();
    const ref = refOf(provider, "page");
    plugin.store.entries.set(ref.id, { data: { v: 1, title: "Page" }, fetched: Date.now(), used: Date.now() });
    const view = measuringView();
    const host = new CardWidget(plugin, ref, null).toDOM(view);
    const wider = new CardWidget(plugin, ref, 600);
    assert.equal(wider.updateDOM(host, view), true);
    assert.equal(host.orbitCard.width, 600);
    host.orbitCard.onChange();
    host.attached = true;
    host.offsetHeight = 250;
    const last = view.requests.at(-1);
    last.write(last.read());
    assert.equal(plugin.heights.get(`${ref.id}|600`), 250, "later renders measure under the new width");
  } finally {
    restore();
  }
});

test("an uncached card in Live Preview loads at once unless its line is being edited", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const restore = installGlobals();
  try {
    const plugin = await startPlugin(OrbitCardsPlugin, makeApp());
    const provider = recordingProvider();
    const view = measuringView();
    const settled = new CardWidget(plugin, refOf(provider, "a"), null, false).toDOM(view);
    settled.attached = true;
    assert.equal(provider.calls.fetch, 0);
    await settle();
    assert.equal(provider.calls.fetch, 1, "a card off the cursor's line is requested at once");
    const typing = new CardWidget(plugin, refOf(provider, "b"), null, true).toDOM(view);
    typing.attached = true;
    await settle();
    assert.equal(provider.calls.fetch, 1, "a link still being typed waits");
    t.mock.timers.tick(500);
    await settle();
    assert.equal(provider.calls.fetch, 2);
    plugin.onunload();
  } finally {
    restore();
  }
});
