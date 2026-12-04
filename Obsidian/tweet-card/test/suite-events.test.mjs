import assert from "node:assert/strict";
import test from "node:test";
import { fakeWindow, installGlobals } from "./fake-dom.mjs";
import { loadPlugin } from "./load-plugin.mjs";
import { makeApp, settle, startPlugin } from "./plugin-host.mjs";

const { OrbitCardsPlugin, resolve, githubProvider } = loadPlugin(["OrbitCardsPlugin", "resolve", "githubProvider"]);

function projectsApp(cards, { connected = true } = {}) {
  const state = { connected, lookups: 0, fetches: 0 };
  const api = {
    connected: () => state.connected,
    lookup: (url) => { state.lookups += 1; return cards[url] ?? null; },
    fetchCard: async () => { state.fetches += 1; return null; },
  };
  return { state, app: makeApp({ plugins: { "orbit-projects": { api } }, enabled: ["orbit-projects"] }) };
}

const ISSUE_3 = "https://github.com/acme/widgets/issues/3";
const ISSUE_4 = "https://github.com/acme/widgets/issues/4";
const card = (number, title) => ({ kind: "issue", repo: "acme/widgets", number, title, state: "open", author: "maint", updated: "2026-11-01T00:00:00Z" });

async function twoGithubCards() {
  const cards = { [ISSUE_3]: card(3, "Three"), [ISSUE_4]: card(4, "Four") };
  const { state, app } = projectsApp(cards);
  const plugin = await startPlugin(OrbitCardsPlugin, app);
  const renders = [];
  const original = githubProvider.render;
  githubProvider.render = (host, data, settings, ref) => { renders.push(ref.id); return original(host, data, settings, ref); };
  const hosts = [ISSUE_3, ISSUE_4].map((url) => {
    const host = globalThis.createDiv({ cls: "tweet-card-host" });
    globalThis.document.body.appendChild(host);
    plugin.mount(host, resolve(url, true), null, { sourcePath: "Note.md" }, null);
    return host;
  });
  renders.length = 0;
  return { plugin, app, state, cards, renders, hosts, restoreRender: () => { githubProvider.render = original; } };
}

test("Orbit Projects' list, item, inbox and status changes re-render no GitHub card", async () => {
  const restore = installGlobals();
  const setup = await twoGithubCards();
  try {
    const { plugin, app, renders } = setup;
    const epoch = plugin.epochs.github;
    for (const reason of ["lists", "items", "inbox", "status"]) app.workspace.trigger("orbit-projects:changed", { reason, keys: [] });
    assert.deepEqual(renders, []);
    assert.equal(plugin.epochs.github, epoch, "no card widget is rebuilt");
  } finally {
    setup.restoreRender();
    restore();
  }
});

test("a cards change re-renders only the GitHub cards it names whose answer changed", async () => {
  const restore = installGlobals();
  const setup = await twoGithubCards();
  try {
    const { app, cards, renders } = setup;
    cards[ISSUE_3] = card(3, "Three, renamed");
    app.workspace.trigger("orbit-projects:changed", { reason: "cards", keys: ["acme/widgets#3", "acme/widgets#4"] });
    assert.deepEqual(renders, ["github:issue:acme/widgets#3"]);
  } finally {
    setup.restoreRender();
    restore();
  }
});

test("a change event of the previous Projects build re-renders only cards whose answer changed, and never resets the cache", async () => {
  const restore = installGlobals();
  const setup = await twoGithubCards();
  try {
    const { plugin, app, cards, renders } = setup;
    const id = "github:issue:acme/widgets#4";
    plugin.store.entries.set(id, { data: githubProvider.local(resolve(ISSUE_4, true), app).data, fetched: 123, used: 123 });
    app.workspace.trigger("orbit-projects:changed");
    assert.deepEqual(renders, []);
    cards[ISSUE_4] = card(4, "Four, renamed");
    app.workspace.trigger("orbit-projects:changed");
    assert.deepEqual(renders, [id]);
    assert.equal(plugin.store.entries.get(id).fetched, 123, "the cached entry keeps its time");
  } finally {
    setup.restoreRender();
    restore();
  }
});

test("a connection change lets GitHub cards that waited for a connection load again", async () => {
  const restore = installGlobals();
  const setup = await twoGithubCards();
  try {
    const { plugin, app } = setup;
    plugin.store.failures.set("github:repo:acme/private", { state: "connect", at: Date.now(), count: 1 });
    plugin.store.failures.set("x:1", { state: "error", at: Date.now(), count: 1 });
    const epoch = plugin.epochs.github;
    app.workspace.trigger("orbit-projects:changed", { reason: "connection" });
    assert.equal(plugin.store.failures.has("github:repo:acme/private"), false);
    assert.equal(plugin.store.failures.has("x:1"), true);
    assert.equal(plugin.epochs.github, epoch + 1);
  } finally {
    setup.restoreRender();
    restore();
  }
});

test("a change of the folder owners' rules redraws the cards' controls, not their content", async () => {
  const restore = installGlobals();
  const setup = await twoGithubCards();
  try {
    const { plugin, app, renders, hosts } = setup;
    const before = hosts.map((host) => host.children.filter((child) => child.classList.contains("tweet-card-resize")).length);
    assert.deepEqual(before, [2, 2]);
    plugin._managedVault = true;
    app.workspace.trigger("orbit-access:changed");
    assert.deepEqual(renders, [], "no card is rendered again");
    const after = hosts.map((host) => host.children.filter((child) => child.classList.contains("tweet-card-resize")).length);
    assert.deepEqual(after, [0, 0], "the handles go where the member may no longer edit");
    assert.deepEqual(hosts.map((host) => host.children.filter((child) => child.classList.contains("tweet-card-menu")).length), [1, 1], "each card keeps one menu button");
  } finally {
    setup.restoreRender();
    restore();
  }
});

test("Orbit Cards' diagnostics reach the suite's current sink, with fixed texts only", async () => {
  const restore = installGlobals();
  try {
    const records = [];
    const attached = [];
    const app = makeApp();
    app.orbitDiagnostics = { version: 2, push: (record) => records.push(record), attach: (name) => attached.push(name), detach: async (name) => attached.push(`-${name}`) };
    const plugin = await startPlugin(OrbitCardsPlugin, app);
    plugin.store.report(4200, "error", new Error("https://example.com/secret?token=1"), "web");
    plugin.store.report(4200, "error", new Error("timeout"), "x");
    assert.equal(records.length, 2);
    assert.equal(records[0].plugin, "orbit-tweet-card");
    assert.deepEqual(records[0].data, { provider: "web", name: "Error", message: undefined });
    assert.equal(records[1].data.message, "timeout");
    plugin.onunload();
    await settle();
    assert.deepEqual(attached, ["orbit-tweet-card", "-orbit-tweet-card"], "the plugin detaches from the sink when it unloads");
  } finally {
    restore();
  }
});

test("a closed pop-out window keeps no listener of Orbit Cards on its document", async () => {
  const restore = installGlobals();
  try {
    const plugin = await startPlugin(OrbitCardsPlugin, makeApp());
    const popout = fakeWindow();
    plugin.app.workspace.trigger("window-open", { win: popout }, popout);
    plugin.app.workspace.trigger("window-open", { win: popout }, popout);
    assert.equal(popout.document.listeners.length, 5, "one capture set per document, however often it is announced");
    assert.ok(popout.document.listeners.every((entry) => entry.options?.capture === true));
    plugin.app.workspace.trigger("window-close", { win: popout }, popout);
    assert.equal(popout.document.listeners.length, 0);
    plugin.onunload();
    assert.equal(globalThis.document.listeners.length, 0, "unload removes the main window's listeners");
  } finally {
    restore();
  }
});

test("closing a pop-out window whose document.defaultView is already null still cleans up its hosts, waiting entries, and listeners", async () => {
  const restore = installGlobals();
  try {
    const plugin = await startPlugin(OrbitCardsPlugin, makeApp());
    const popout = fakeWindow();
    const popoutDoc = popout.document;
    plugin.app.workspace.trigger("window-open", { win: popout, doc: popoutDoc }, popout);
    const mainHost = globalThis.document.createElement("div");
    const popoutHost = popoutDoc.createElement("div");
    const waitingHost = popoutDoc.createElement("div");
    plugin.hosts.add(mainHost);
    plugin.hosts.add(popoutHost);
    plugin.whenNear(waitingHost, () => {});
    assert.equal(plugin.hosts.has(popoutHost), true);
    assert.equal(plugin.waiting.has(waitingHost), true);
    assert.equal(plugin.nearObservers.has(popout), true);
    assert.equal(plugin.listening.has(popoutDoc), true);

    popoutDoc.defaultView = null;
    plugin.app.workspace.trigger("window-close", { win: popout, doc: popoutDoc }, popout);
    assert.equal(plugin.hosts.has(popoutHost), false);
    assert.equal(plugin.waiting.has(waitingHost), false);
    assert.equal(plugin.nearObservers.has(popout), false);
    assert.equal(plugin.listening.has(popoutDoc), false);
    assert.equal(plugin.hosts.has(mainHost), true);

    const orphan = popoutDoc.createElement("div");
    plugin.hosts.add(orphan);
    plugin.waiting.set(orphan, () => {});
    plugin.windowClosed({ document: null });
    assert.equal(plugin.hosts.has(orphan), false);
    assert.equal(plugin.waiting.has(orphan), false);
    assert.equal(plugin.hosts.has(mainHost), true);
    plugin.onunload();
  } finally {
    restore();
  }
});

test("the commands' names follow a later change of the interface language", async () => {
  const restore = installGlobals();
  try {
    const app = makeApp({ data: { settings: { language: "zh" } } });
    const plugin = await startPlugin(OrbitCardsPlugin, app);
    const refresh = plugin.registered.commands[0];
    assert.equal(refresh.name, "Orbit Cards: 刷新当前笔记的卡片");
    plugin.settings.language = "en";
    plugin.applySettings();
    assert.equal(refresh.name, "Orbit Cards: Refresh cards in this note");
  } finally {
    restore();
  }
});
