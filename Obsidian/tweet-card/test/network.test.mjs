import assert from "node:assert/strict";
import test from "node:test";
import * as fixtures from "./fixtures.mjs";
import { installGlobals } from "./fake-dom.mjs";
import { loadPlugin, network, response } from "./load-plugin.mjs";
import { makeApp, recordingProvider, refOf, settle, startPlugin } from "./plugin-host.mjs";

const FAKE_IP = "198.18.0.37";

function fakeIpNetwork() {
  const counts = { lookups: 0, sockets: 0 };
  const overrides = {
    "node:dns": { lookup: (_host, _options, callback) => { counts.lookups += 1; callback(null, [{ address: FAKE_IP, family: 4 }]); } },
    "node:https": { request: () => { counts.sockets += 1; throw new Error("no socket in tests"); } },
    "node:http": { request: () => { counts.sockets += 1; throw new Error("no socket in tests"); } },
  };
  return { counts, overrides };
}

test("X and GitHub cards ask their fixed API hosts through Obsidian's request function, so a fake-IP resolver never refuses them", async () => {
  const { counts, overrides } = fakeIpNetwork();
  const { fetchPost, githubProvider, resolve } = loadPlugin(["fetchPost", "githubProvider", "resolve"], { overrides });
  const previous = { handler: network.handler };
  const asked = [];
  network.handler = async ({ url }) => {
    asked.push(new URL(url).hostname);
    if (url.includes("syndication")) return response(200, { ...fixtures.reply, id_str: "1001" });
    if (url.startsWith("https://api.github.com/")) return response(200, { full_name: "acme/widgets", description: "Widgets", stargazers_count: 3 });
    return response(500, "");
  };
  try {
    assert.equal((await fetchPost("1001")).state, "ok");
    const repo = await githubProvider.fetch(resolve("https://github.com/acme/widgets", true), { app: { plugins: { plugins: {} } } });
    assert.equal(repo.state, "ok");
    assert.deepEqual(asked, ["cdn.syndication.twimg.com", "api.github.com"]);
    assert.deepEqual(counts, { lookups: 0, sockets: 0 }, "no DNS lookup and no socket of Node's own");
  } finally {
    Object.assign(network, previous);
  }
});

test("the fixed-host request refuses any host but the X and GitHub API hosts", async () => {
  const { fixedHostRequest } = loadPlugin(["fixedHostRequest"]);
  const previous = network.handler;
  let calls = 0;
  network.handler = async () => { calls += 1; return response(200, {}); };
  try {
    await assert.rejects(fixedHostRequest("https://example.com/"), /blocked-url/);
    await assert.rejects(fixedHostRequest("http://api.github.com/repos/a/b"), /blocked-url/);
    assert.equal(calls, 0);
  } finally {
    network.handler = previous;
  }
});

test("a web card whose address resolves into a reserved range is refused without a request, in a state of its own", async () => {
  const { counts, overrides } = fakeIpNetwork();
  const { webProvider, resolve } = loadPlugin(["webProvider", "resolve"], { overrides });
  const result = await webProvider.fetch(resolve("https://example.com/guide", true));
  assert.equal(result.state, "refused");
  assert.equal(counts.lookups, 1);
  assert.equal(counts.sockets, 0, "the refusal comes before any socket");
});

test("a refused web card keeps a cached copy on screen and offers Retry, and the refusal is remembered", async () => {
  const restore = installGlobals();
  try {
    const { OrbitCardsPlugin } = loadPlugin(["OrbitCardsPlugin"]);
    const plugin = await startPlugin(OrbitCardsPlugin, makeApp());
    const provider = recordingProvider("fake", { fetch: async () => ({ state: "refused", reason: "blocked-address" }) });
    const ref = refOf(provider, "page");
    const first = await plugin.store.load(ref);
    assert.equal(first.state, "refused");
    assert.equal(plugin.store.peek(ref)?.state, "refused", "the refusal is remembered for a while");
    await plugin.store.load(ref);
    assert.equal(provider.calls.fetch, 2, "a load after the remembered refusal asks again only when the caller loads");
    const host = globalThis.createDiv({ cls: "tweet-card-host" });
    host.attached = true;
    plugin.mount(host, ref, null, { sourcePath: "Note.md" }, null);
    const status = provider.calls.status.at(-1);
    assert.equal(status.state, "refused");
    assert.equal(typeof status.retry, "function", "a refused card offers Retry");
  } finally {
    restore();
  }
});

test("the request deadline covers the DNS lookup", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const overrides = { "node:dns": { lookup: () => {} } };
  const { request, fetchable } = loadPlugin(["request", "fetchable"], { overrides });
  const pending = request("https://example.com/slow-resolver", { timeout: 50, validateUrl: fetchable });
  let outcome = null;
  pending.then(() => { outcome = "resolved"; }, (error) => { outcome = error.message; });
  await settle();
  t.mock.timers.tick(50);
  await settle();
  assert.equal(outcome, "timeout");
});

test("a fetch that never answers frees its slot at the job deadline, so the next card starts", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { CardStore, FETCH_JOB_DEADLINE_MS, MAX_PARALLEL } = loadPlugin(["CardStore", "FETCH_JOB_DEADLINE_MS", "MAX_PARALLEL"]);
  const provider = recordingProvider("fake", { fetch: () => new Promise(() => {}) });
  const store = new CardStore(null, () => {}, new Map([["fake", provider]]));
  const loads = Array.from({ length: MAX_PARALLEL + 1 }, (_, index) => store.load(refOf(provider, `p${index}`)));
  await settle();
  assert.equal(provider.calls.fetch, MAX_PARALLEL, "the queue holds the fifth card");
  t.mock.timers.tick(FETCH_JOB_DEADLINE_MS);
  await settle();
  assert.equal(provider.calls.fetch, MAX_PARALLEL + 1, "the fifth card starts once the deadline frees a slot");
  const results = await Promise.all(loads.slice(0, MAX_PARALLEL));
  assert.ok(results.every((result) => result.state === "error"), "each stalled card ends in its error state");
  store.dispose();
});

test("X's text fallback gets the rest of the post's time budget, not a fresh timeout", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { fetchPost, X_FETCH_BUDGET_MS } = loadPlugin(["fetchPost", "X_FETCH_BUDGET_MS"]);
  const previous = network.handler;
  const urls = [];
  network.handler = ({ url }) => {
    urls.push(url);
    if (url.includes("syndication")) {
      return new Promise((resolve) => setTimeout(() => resolve(response(429, "slow down")), X_FETCH_BUDGET_MS - 10));
    }
    return new Promise(() => {});
  };
  try {
    let outcome = null;
    fetchPost("5").then(() => { outcome = "resolved"; }, (error) => { outcome = error.message; });
    await settle();
    t.mock.timers.tick(X_FETCH_BUDGET_MS - 10);
    await settle();
    assert.equal(urls.length, 2, "the oEmbed fallback was asked");
    t.mock.timers.tick(10);
    await settle();
    assert.notEqual(outcome, null, "the post settles at its budget");
  } finally {
    network.handler = previous;
  }
});

test("a GitHub card that needs a connection is not requested again on every mount", async () => {
  const { CardStore } = loadPlugin(["CardStore"]);
  const provider = recordingProvider("github", { fetch: async () => ({ state: "connect" }) });
  const store = new CardStore(null, () => {}, new Map([["github", provider]]));
  const ref = refOf(provider, "repo:acme/private");
  assert.equal((await store.load(ref)).state, "connect");
  assert.equal(store.peek(ref)?.state, "connect");
  assert.equal(provider.calls.fetch, 1);
});
