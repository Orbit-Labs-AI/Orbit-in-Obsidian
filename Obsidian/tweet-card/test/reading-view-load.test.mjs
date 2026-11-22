import assert from "node:assert/strict";
import test from "node:test";
import { FakeElement, FakeObserver, installGlobals } from "./fake-dom.mjs";
import { loadPlugin } from "./load-plugin.mjs";
import { detachedHost, makeApp, recordingProvider, refOf, settle, startPlugin } from "./plugin-host.mjs";

const { OrbitCardsPlugin } = loadPlugin(["OrbitCardsPlugin"]);

async function readingViewCard() {
  const plugin = await startPlugin(OrbitCardsPlugin, makeApp());
  const provider = recordingProvider();
  const ref = refOf(provider, "page");
  const host = detachedHost(globalThis.document);
  plugin.mount(host, ref, null, { sourcePath: "Note.md" }, null);
  return { plugin, provider, ref, host };
}

const observerOf = (host) => FakeObserver.all.find((observer) => observer.targets.has(host));

test("a Reading-view card whose section is still detached when it mounts loads once the section comes near the view", async () => {
  const restore = installGlobals();
  try {
    const { provider, host } = await readingViewCard();
    assert.equal(provider.calls.fetch, 0, "nothing is requested before the card comes near the view");
    const observer = observerOf(host);
    assert.ok(observer, "a detached host is observed");
    assert.equal(observer.options.rootMargin, observer.options.scrollMargin, "the prefetch margin also applies inside the preview's scroller");
    host.attached = true;
    observer.deliver(host, true);
    await settle();
    assert.equal(provider.calls.fetch, 1);
    assert.equal(provider.calls.render.length, 1);
    assert.ok(host.querySelector(".fake-card"), "the card replaced its skeleton");
  } finally {
    restore();
  }
});

test("a Reading-view card that is reported out of view while detached still loads when it shows later", async () => {
  const restore = installGlobals();
  try {
    const { provider, host } = await readingViewCard();
    const observer = observerOf(host);
    observer.deliver(host, false);
    assert.equal(provider.calls.fetch, 0);
    assert.ok(observer.targets.has(host), "a host that is not in view stays observed");
    host.attached = true;
    observer.deliver(host, true);
    await settle();
    assert.equal(provider.calls.fetch, 1);
  } finally {
    restore();
  }
});

test("an answer that arrives while the card's section is set aside fills the card for when it shows again", async () => {
  const restore = installGlobals();
  try {
    let answer;
    const plugin = await startPlugin(OrbitCardsPlugin, makeApp());
    const provider = recordingProvider("fake", { fetch: () => new Promise((resolve) => { answer = resolve; }) });
    const host = detachedHost(globalThis.document);
    plugin.mount(host, refOf(provider, "slow"), null, { sourcePath: "Note.md" }, null);
    host.attached = true;
    observerOf(host).deliver(host, true);
    await settle();
    host.attached = false;
    answer({ state: "ok", data: { v: 1, title: "Slow page" } });
    await settle();
    assert.equal(provider.calls.render.length, 1, "the detached host was rendered");
    assert.equal(host.querySelector(".fake-loading"), null, "no skeleton is left behind");
  } finally {
    restore();
  }
});

test("a change of what cards show re-mounts Reading-view cards in detached sections too, and keeps tracking them", async () => {
  const restore = installGlobals();
  try {
    const plugin = await startPlugin(OrbitCardsPlugin, makeApp());
    const provider = recordingProvider();
    const ref = refOf(provider, "cached");
    plugin.store.entries.set(ref.id, { data: { v: 1, title: "Cached" }, fetched: Date.now(), used: Date.now() });
    const host = detachedHost(globalThis.document);
    plugin.mount(host, ref, null, { sourcePath: "Note.md" }, null);
    assert.equal(provider.calls.render.length, 1);
    plugin.refreshViews("content");
    assert.equal(provider.calls.render.length, 2, "the detached card shows the new settings when its section returns");
    plugin.refreshViews("content");
    assert.equal(provider.calls.render.length, 3, "and it is still tracked afterwards");
  } finally {
    restore();
  }
});

test("a Reading-view card host is released when its section unloads, and its window's observer when the window closes", async () => {
  const restore = installGlobals();
  try {
    const { plugin, host } = await readingViewCard();
    const observer = observerOf(host);
    plugin.unwatch(host);
    assert.equal(observer.targets.has(host), false);
    assert.equal(plugin.waiting.has(host), false);
    plugin.windowClosed(globalThis.window);
    assert.equal(observer.disconnected, true);
  } finally {
    restore();
  }
});

void FakeElement;
