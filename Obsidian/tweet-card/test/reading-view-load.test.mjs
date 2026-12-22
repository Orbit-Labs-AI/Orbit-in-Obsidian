import assert from "node:assert/strict";
import test from "node:test";
import { startCards } from "./cards.mjs";
import { recordingProvider, refOf } from "./plugin-host.mjs";

async function readingViewCard(t) {
  const { plugin, dom, clock } = await startCards(t);
  const provider = recordingProvider();
  const host = dom.window.createDiv("tweet-card-host");
  const observer = t.mock.method(dom.window, "IntersectionObserver");
  plugin.mount(host, refOf(provider, "page"), null, { sourcePath: "Note.md" }, null);
  return { plugin, provider, host, dom, clock, observer };
}

const observed = (dom, host) => dom.observers().some(entry => entry.targets.includes(host));

test("a Reading-view card whose section is still detached when it mounts loads once the section comes near the view", async (t) => {
  const { provider, host, dom, clock, observer } = await readingViewCard(t);
  assert.equal(provider.calls.fetch, 0, "nothing is requested before the card comes near the view");
  assert.ok(observed(dom, host), "a detached host is observed");
  const [, options] = observer.mock.calls[0].arguments;
  assert.equal(options.rootMargin, options.scrollMargin, "the prefetch margin also applies inside the preview's scroller");
  dom.document.body.appendChild(host);
  await clock.frame();
  assert.equal(provider.calls.fetch, 1);
  assert.equal(provider.calls.render.length, 1);
  assert.ok(host.querySelector(".fake-card"), "the card replaced its skeleton");
});

test("a Reading-view card that is reported out of view while detached still loads when it shows later", async (t) => {
  const { provider, host, dom, clock } = await readingViewCard(t);
  await clock.frame();
  assert.equal(provider.calls.fetch, 0);
  assert.ok(observed(dom, host), "a host that is not in view stays observed");
  dom.document.body.appendChild(host);
  await clock.frame();
  assert.equal(provider.calls.fetch, 1);
});

test("an answer that arrives while the card's section is set aside fills the card for when it shows again", async (t) => {
  const { plugin, dom, clock } = await startCards(t);
  const answer = Promise.withResolvers();
  const provider = recordingProvider("fake", { fetch: () => answer.promise });
  const host = dom.window.createDiv("tweet-card-host");
  plugin.mount(host, refOf(provider, "slow"), null, { sourcePath: "Note.md" }, null);
  dom.document.body.appendChild(host);
  await clock.frame();
  assert.equal(provider.calls.fetch, 1);
  host.remove();
  answer.resolve({ state: "ok", data: { v: 1, title: "Slow page" } });
  await clock.advance(0);
  assert.equal(provider.calls.render.length, 1, "the detached host was rendered");
  assert.ok(!host.querySelector(".fake-loading"), "no skeleton is left behind");
});

test("a change of what cards show re-mounts Reading-view cards in detached sections too, and keeps tracking them", async (t) => {
  const { plugin, dom, clock } = await startCards(t);
  const provider = recordingProvider();
  const ref = refOf(provider, "cached");
  plugin.store.entries.set(ref.id, { data: { v: 1, title: "Cached" }, fetched: clock.now(), used: clock.now() });
  const host = dom.window.createDiv("tweet-card-host");
  plugin.mount(host, ref, null, { sourcePath: "Note.md" }, null);
  assert.equal(provider.calls.render.length, 1);
  plugin.refreshViews("content");
  assert.equal(provider.calls.render.length, 2, "the detached card shows the new settings when its section returns");
  plugin.refreshViews("content");
  assert.equal(provider.calls.render.length, 3, "and it is still tracked afterwards");
});

test("a Reading-view card host is released when its section unloads, and its window's observer when the window closes", async (t) => {
  const { plugin, dom, host } = await readingViewCard(t);
  const disconnect = t.mock.method(plugin.nearObservers.get(dom.window), "disconnect");
  plugin.unwatch(host);
  assert.ok(!observed(dom, host));
  assert.equal(plugin.waiting.has(host), false);
  plugin.windowClosed(dom.window);
  assert.equal(disconnect.mock.callCount(), 1);
  assert.ok(!plugin.nearObservers.has(dom.window));
});
