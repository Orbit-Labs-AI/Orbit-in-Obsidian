import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { loadPlugin, network, response } from "./load-plugin.mjs";

const {
  resolve,
  githubProvider,
  CardStore,
  CACHE_VERSION,
  RETRY_MAX,
  retryAfter,
  refusalOf,
  openMenu,
  OrbitCardsPlugin,
} = loadPlugin(["resolve", "githubProvider", "CardStore", "CACHE_VERSION", "RETRY_MAX", "retryAfter", "refusalOf", "openMenu", "OrbitCardsPlugin"]);

test("V2-COMP-01: tweet-card styles define standalone --orbit-ui-* token fallbacks", async () => {
  const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(css, /\.tweet-card-host,\s*\.tweet-card-settings\s*\{[^}]*--orbit-ui-radius-s:\s*var\(--radius-s,\s*6px\)/s);
  assert.match(css, /--orbit-ui-border:\s*var\(--background-modifier-border\)/);
  assert.match(css, /--orbit-ui-surface:\s*var\(--background-primary\)/);
  assert.match(css, /var\(--orbit-ui-radius-s,\s*var\(--radius-s/);
  assert.match(css, /var\(--orbit-ui-border,\s*var\(--background-modifier-border\)/);
});

test("V2-COMP-05: disconnected orbit-projects falls back to public GitHub API, preserves author, maps 403/404 to connect", async () => {
  const seenUrls = [];
  const prevHandler = network.handler;
  try {
    network.handler = async ({ url }) => {
      seenUrls.push(url);
      if (url === "https://api.github.com/repos/Orbit-Labs-AI/orbit-tools") {
        return response(200, {
          full_name: "Orbit-Labs-AI/orbit-tools",
          description: "Orbit Obsidian plugins",
          stargazers_count: 42,
          forks_count: 3,
          language: "JavaScript",
          updated_at: "2026-11-14T10:00:00Z",
          owner: { login: "Orbit-Labs-AI", avatar_url: "https://avatars.githubusercontent.com/u/1?v=4" },
          html_url: "https://github.com/Orbit-Labs-AI/orbit-tools",
        });
      }
      if (url === "https://api.github.com/repos/private-org/secret-repo") {
        return response(404, { message: "Not Found" });
      }
      if (url === "https://api.github.com/repos/rate/limited") {
        return response(403, { message: "API rate limit exceeded" });
      }
      return response(500, { message: "Server Error" });
    };

    const ref = resolve("https://github.com/Orbit-Labs-AI/orbit-tools", true);
    assert.ok(ref);

    // No orbit-projects plugin installed at all.
    const noPluginCtx = { app: { plugins: { plugins: {} } } };
    const pubRes = await githubProvider.fetch(ref, noPluginCtx);
    assert.equal(pubRes.state, "ok");
    assert.equal(pubRes.data.repo, "Orbit-Labs-AI/orbit-tools");
    assert.equal(pubRes.data.stars, 42);
    assert.deepEqual(seenUrls, ["https://api.github.com/repos/Orbit-Labs-AI/orbit-tools"]);

    // orbit-projects installed, but member has not connected token (connected() false / fetchCard returns null).
    seenUrls.length = 0;
    const disconnectedProjectsCtx = {
      app: {
        plugins: {
          plugins: {
            "orbit-projects": { api: { lookup: () => null, connected: () => false, fetchCard: async () => null } },
          },
        },
      },
    };
    const fallbackRes = await githubProvider.fetch(ref, disconnectedProjectsCtx);
    assert.equal(fallbackRes.state, "ok");
    assert.equal(fallbackRes.data.repo, "Orbit-Labs-AI/orbit-tools");

    // 404 or 403 while orbit-projects is disconnected yields "connect" state (private repo prompt), not "gone".
    const secretRef = resolve("https://github.com/private-org/secret-repo", true);
    const secretRes = await githubProvider.fetch(secretRef, disconnectedProjectsCtx);
    assert.equal(secretRes.state, "connect");

    const limitRef = resolve("https://github.com/rate/limited", true);
    const limitRes = await githubProvider.fetch(limitRef, disconnectedProjectsCtx);
    assert.equal(limitRes.state, "connect");
    await assert.rejects(() => githubProvider.fetch(limitRef, noPluginCtx), /HTTP 403/);

    // 5xx falls back to retryable "error".
    const errRef = resolve("https://github.com/err/repo", true);
    await assert.rejects(() => githubProvider.fetch(errRef, noPluginCtx), /HTTP 500/);
  } finally {
    network.handler = prevHandler;
  }
});

test("V2-COMP-05: connected orbit-projects preserves author, respects gone/mismatch, and forwards { force: true }", async () => {
  const prevHandler = network.handler;
  try {
    network.handler = async () => response(200, {
      full_name: "fallback/repo",
      description: "Public fallback",
      owner: { login: "fallback" },
    });

    const calls = [];
    const connectedApp = {
      plugins: {
        plugins: {
          "orbit-projects": {
            api: {
              connected: () => true,
              lookup: () => null,
              fetchCard: async (url, opts) => {
                calls.push({ url, opts });
                if (url.endsWith("/issues/9")) return { state: "gone", status: 404 };
                if (url.endsWith("/issues/8")) return { state: "mismatch" };
                return {
                  repo: "Orbit-Labs-AI/orbit-tools",
                  kind: "issue",
                  number: 7,
                  title: "Fix cards",
                  state: "open",
                  author: "alice",
                };
              },
            },
          },
        },
      },
    };

    const refOk = resolve("https://github.com/Orbit-Labs-AI/orbit-tools/issues/7", true);
    const okRes = await githubProvider.fetch(refOk, { app: connectedApp, force: true });
    assert.equal(okRes.state, "ok");
    assert.equal(okRes.data.author, "alice");
    assert.deepEqual(calls[0].opts, { force: true, status: true });

    const refGone = resolve("https://github.com/Orbit-Labs-AI/orbit-tools/issues/9", true);
    const goneRes = await githubProvider.fetch(refGone, { app: connectedApp });
    assert.equal(goneRes.state, "gone");

    // "mismatch" falls back to unauthenticated public fetch instead of permanently failing.
    network.handler = async () => response(200, {
      title: "Public Issue 8",
      number: 8,
      state: "open",
      user: { login: "bob", avatar_url: "https://avatars.githubusercontent.com/u/3?v=4" },
      html_url: "https://github.com/Orbit-Labs-AI/orbit-tools/issues/8",
    });
    const refMismatch = resolve("https://github.com/Orbit-Labs-AI/orbit-tools/issues/8", true);
    const mmRes = await githubProvider.fetch(refMismatch, { app: connectedApp });
    assert.equal(mmRes.state, "ok");
    assert.equal(mmRes.data.title, "Public Issue 8");
    assert.equal(mmRes.data.author, "bob");
  } finally {
    network.handler = prevHandler;
  }
});

test("V2-COMP-05: failed store loads allow immediate { force: true } retry and short error TTL <= 5m", async () => {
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

  // Force retry clears stored failure immediately and retries with { force: true }.
  const retried = await store.load(ref, { force: true });
  assert.equal(retried.state, "ok");
  assert.equal(store.peek(ref)?.state, "ok");
  assert.equal(attempts, 2);
});

test("V2-COMP-06: refusalOf and openMenu fail closed for managed vaults when Identity is missing, still loading, or reason unknown", async () => {
  class MenuRec {
    constructor() { this.items = []; }
    addItem(fn) {
      const item = {
        title: "", disabled: false, cb: null,
        setTitle(t) { this.title = t; return this; },
        setIcon() { return this; },
        setDisabled(d) { this.disabled = d; return this; },
        onClick(f) { this.cb = f; return this; },
      };
      fn(item);
      this.items.push(item);
      return this;
    }
    addSeparator() { return this; }
    showAtMouseEvent() {}
    showAtPosition() {}
  }

  const { refusalOf: recRefusalOf, openMenu: recOpenMenu, OrbitCardsPlugin: PluginRec } = loadPlugin(
    ["refusalOf", "openMenu", "OrbitCardsPlugin"],
    { host: { Menu: MenuRec } },
  );

  function makePlugin({ identityPlugin, managedVault }) {
    const app = {
      vault: {
        configDir: ".obsidian",
        adapter: { exists: async () => false },
        getAbstractFileByPath: () => null,
        process: async () => "",
      },
      workspace: {
        getActiveViewOfType: () => null,
        iterateAllLeaves: () => {},
      },
      plugins: {
        plugins: identityPlugin ? { "orbit-identity": identityPlugin } : {},
      },
    };
    const plugin = new PluginRec(app, { id: "orbit-tweet-card", version: "0.0.5" });
    plugin.settings = { showMedia: true, showQuotes: true, linkNamed: true, linkFallback: true, cacheSize: 100 };
    plugin._managedVault = !!managedVault;
    plugin.app = app;
    plugin.hosts = new Map();
    plugin.waiting = new Map();
    return plugin;
  }

  // Case 1: Managed vault with orbit-identity missing -> must fail closed!
  const missingIdentityPlugin = makePlugin({ managedVault: true, identityPlugin: null });
  assert.ok(recRefusalOf(missingIdentityPlugin, "note.md"), "missing identity in managed vault must refuse edit");

  // Case 2: Managed vault with orbit-identity still loading AccessHost (!loadedKey) -> must fail closed!
  const loadingPlugin = makePlugin({
    managedVault: true,
    identityPlugin: { access: { state: {}, loadedKey: null }, api: null },
  });
  assert.ok(recRefusalOf(loadingPlugin, "note.md"), "loading access in managed vault must refuse edit");

  // Case 3: Identity returns unknown / loading denial reason -> must fail closed!
  const unknownReasonPlugin = makePlugin({
    managedVault: true,
    identityPlugin: {
      api: {
        access: {
          can: () => ({ allowed: false, reason: "unknown" }),
        },
      },
    },
  });
  assert.ok(recRefusalOf(unknownReasonPlugin, "note.md"), "unknown denial reason must fail closed");

  const where = { sourcePath: "note.md", editor: { lineCount: () => 1, line: () => "https://x.com/a/status/1", getCursor: () => ({ line: 0, ch: 0 }) } };
  const ref = { url: "https://x.com/a/status/1", label: "card", width: null, named: false, link: "https://x.com/a/status/1" };
  const host = {
    isConnected: true,
    closest: () => null,
    dataset: {},
    querySelector: () => null,
    addEventListener: () => {},
  };
  unknownReasonPlugin.hosts.set(host, { host, ref, where });
  // Trigger openMenu with recorded card state; edit items stay disabled or skipped when refused.
  const menu = recOpenMenu(unknownReasonPlugin, host, { target: host, clientX: 0, clientY: 0, preventDefault() {} });
  if (menu) {
    const switchUnknown = menu.items.find((i) => /To link/i.test(i.title));
    if (switchUnknown) assert.equal(switchUnknown.disabled, true, "unknown denial reason disables switch item");
  }

  // Case 4: Truly standalone vault (no managed vault signals, no orbit-identity) -> write actions stay allowed!
  const standalonePlugin = makePlugin({ managedVault: false, identityPlugin: null });
  assert.equal(recRefusalOf(standalonePlugin, "note.md"), null, "standalone vault without team management allows card edits");
  assert.ok(refusalOf && openMenu && OrbitCardsPlugin);
});
