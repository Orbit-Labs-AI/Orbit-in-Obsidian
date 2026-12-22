import assert from "node:assert/strict";
import test from "node:test";
import { createEditor } from "../../orbit-testkit/obsidian/editor.mjs";
import { listenersOf } from "../../orbit-testkit/dom/events.mjs";
import { explore } from "../../orbit-testkit/schedule.mjs";
import { CACHE_PATH, DATA_PATH, ID, cards as cardHost, startCards } from "./cards.mjs";

function projectsApp(t, cards, { connected = true } = {}) {
  const state = { connected, lookups: 0, fetches: 0 };
  const api = {
    connected: () => state.connected,
    lookup: url => { state.lookups += 1; return cards[url] ?? null; },
    fetchCard: async () => { state.fetches += 1; return null; },
  };
  const host = cardHost(t, { plugins: { "orbit-projects": { api } } });
  const { resolve, githubProvider } = host.source("registry");
  async function ready() {
    const plugin = await host.loadCards();
    await plugin.ready;
    return plugin;
  }
  return Object.assign(host, { state, resolve, githubProvider, ready });
}

const ISSUE_3 = "https://github.com/acme/widgets/issues/3";
const ISSUE_4 = "https://github.com/acme/widgets/issues/4";
const card = (number, title) => ({ kind: "issue", repo: "acme/widgets", number, title, state: "open", author: "maint", updated: "2026-11-01T00:00:00Z" });

test("connected GitHub cards look up and fetch the canonical target without rewriting the pasted link", async (t) => {
  const { app, githubProvider, resolve } = projectsApp(t, {});
  const api = app.plugins.plugins["orbit-projects"].api;
  const calls = [];
  api.lookup = url => { calls.push(url); return null; };
  api.fetchCard = async url => { calls.push(url); return { repo: "acme/widgets", title: "Widgets" }; };
  for (const [pasted, suffix] of [
    ["https://github.com/acme/widgets.git", ""],
    ["https://www.github.com/acme/widgets", ""],
    ["http://github.com/acme/widgets", ""],
    ["http://www.github.com/acme/widgets/pull/3/files", "/pull/3"],
    ["https://www.github.com/acme/widgets/issues/4#discussion", "/issues/4"],
    ["https://www.github.com/acme/widgets/commit/ABC1234", "/commit/abc1234"],
  ]) {
    const ref = resolve(pasted, true);
    const target = "https://github.com/acme/widgets" + suffix;
    githubProvider.local(ref, app);
    assert.equal((await githubProvider.fetch(ref, { app })).state, "ok");
    assert.deepEqual(calls.splice(0), [target, target, target]);
    assert.equal(ref.url, pasted);
  }
  assert.ok(!githubProvider.match("https://github.com.example.org/acme/widgets"));
  assert.ok(!githubProvider.match("https://user@github.com/acme/widgets"));
});

async function twoGithubCards(t) {
  const cards = { [ISSUE_3]: card(3, "Three"), [ISSUE_4]: card(4, "Four") };
  const { state, app, dom, clock, disk, resolve, githubProvider, ready } = projectsApp(t, cards);
  const plugin = await ready();
  const renders = [];
  const original = githubProvider.render;
  t.mock.method(githubProvider, "render", (host, data, settings, ref) => {
    renders.push(ref.id);
    return original(host, data, settings, ref);
  });
  const hosts = [ISSUE_3, ISSUE_4].map(url => {
    const host = dom.document.body.createDiv("tweet-card-host");
    plugin.mount(host, resolve(url, true), null, { sourcePath: "Note.md", inPage: () => true }, null);
    return host;
  });
  renders.length = 0;
  return { plugin, app, state, cards, renders, hosts, dom, disk, clock, resolve, githubProvider };
}

test("Orbit Projects' list, item, inbox and status changes re-render no GitHub card", async (t) => {
  const { plugin, app, renders } = await twoGithubCards(t);
  const epoch = plugin.epochs.github;
  for (const reason of ["lists", "items", "inbox", "status"]) app.workspace.trigger("orbit-projects:changed", { reason, keys: [] });
  assert.deepEqual(renders, []);
  assert.equal(plugin.epochs.github, epoch, "no card widget is rebuilt");
});

test("a cards change re-renders only the GitHub cards it names whose answer changed", async (t) => {
  const { app, cards, renders } = await twoGithubCards(t);
  cards[ISSUE_3] = card(3, "Three, renamed");
  app.workspace.trigger("orbit-projects:changed", { reason: "cards", keys: ["acme/widgets#3", "acme/widgets#4"] });
  assert.deepEqual(renders, ["github:issue:acme/widgets#3"]);
});

test("a change event of the previous Projects build re-renders only cards whose answer changed, and never resets the cache", async (t) => {
  const { plugin, app, cards, renders, resolve, githubProvider } = await twoGithubCards(t);
  const id = "github:issue:acme/widgets#4";
  plugin.store.entries.set(id, { data: githubProvider.local(resolve(ISSUE_4, true), app).data, fetched: 123, used: 123 });
  app.workspace.trigger("orbit-projects:changed");
  assert.deepEqual(renders, []);
  cards[ISSUE_4] = card(4, "Four, renamed");
  app.workspace.trigger("orbit-projects:changed");
  assert.deepEqual(renders, [id]);
  assert.equal(plugin.store.entries.get(id).fetched, 123, "the cached entry keeps its time");
});

test("a connection change lets GitHub cards that waited for a connection load again", async (t) => {
  const { plugin, app, clock } = await twoGithubCards(t);
  plugin.store.failures.set("github:repo:acme/private", { state: "connect", at: clock.now(), count: 1 });
  plugin.store.failures.set("x:1", { state: "error", at: clock.now(), count: 1 });
  const epoch = plugin.epochs.github;
  app.workspace.trigger("orbit-projects:changed", { reason: "connection" });
  assert.equal(plugin.store.failures.has("github:repo:acme/private"), false);
  assert.equal(plugin.store.failures.has("x:1"), true);
  assert.equal(plugin.epochs.github, epoch + 1);
});

function assertReleasedLink(host, url) {
  assert.ok(!host.orbitCard, "the card releases the Projects response");
  const links = host.querySelectorAll("a");
  assert.equal(links.length, 1);
  assert.equal(links[0].href, url);
  assert.equal(host.textContent, url);
  assert.ok(links[0].classList.contains("external-link"));
  assert.match(links[0].rel, /\bnoopener\b/);
}

test("a detection setting redraws connected GitHub cards outside Markdown leaves and keeps scrolled-out cards clickable", async (t) => {
  const { plugin, app, state, cards, hosts, dom, disk } = await twoGithubCards(t);
  const [visible, removed] = hosts;
  removed.remove();
  cards[ISSUE_3] = card(3, "Updated title");
  disk.outside.write(DATA_PATH, JSON.stringify({ settings: { namedLinks: !plugin.settings.namedLinks } }));
  await plugin.onExternalSettingsChange();
  assert.equal(visible.querySelectorAll("a").length, 1);
  assert.equal(visible.querySelectorAll(".tweet-card-menu").length, 1);
  assert.equal(visible.orbitCard.shown.data.title, "Updated title");
  assert.equal(plugin.hosts.has(removed), false);
  assert.doesNotMatch(removed.textContent, /Four/);
  dom.document.body.appendChild(removed);
  assertReleasedLink(removed, ISSUE_4);
  state.connected = false;
  app.workspace.trigger("orbit-projects:changed", { reason: "connection" });
  assert.doesNotMatch(visible.textContent, /Updated title/);
});

test("a change of the folder owners' rules redraws the cards' controls, not their content", async (t) => {
  const { plugin, app, renders, hosts } = await twoGithubCards(t);
  const before = hosts.map((host) => [...host.children].filter((child) => child.classList.contains("tweet-card-resize")).length);
  assert.deepEqual(before, [2, 2]);
  plugin._managedVault = true;
  app.workspace.trigger("orbit-access:changed");
  assert.deepEqual(renders, [], "no card is rendered again");
  const after = hosts.map((host) => [...host.children].filter((child) => child.classList.contains("tweet-card-resize")).length);
  assert.deepEqual(after, [0, 0], "the handles go where the member may no longer edit");
  assert.deepEqual(hosts.map((host) => [...host.children].filter((child) => child.classList.contains("tweet-card-menu")).length), [1, 1], "each card keeps one menu button");
});

test("Orbit Cards' diagnostics reach the suite's current sink, with fixed texts only", async (t) => {
  const { app, loadCards, unload } = cardHost(t);
  const records = [];
  const attached = [];
  app.orbitDiagnostics = { version: 2, push: record => records.push(record), attach: name => attached.push(name), detach: async name => attached.push(`-${name}`) };
  const plugin = await loadCards();
  await plugin.ready;
  plugin.store.report(4200, "error", new Error("https://example.com/secret?token=1"), "web");
  plugin.store.report(4200, "error", new Error("timeout"), "x");
  assert.equal(records.length, 2);
  assert.equal(records[0].plugin, "orbit-tweet-card");
  assert.deepEqual(records[0].data, { provider: "web", name: "Error", message: undefined });
  assert.equal(records[1].data.message, "timeout");
  await unload(ID);
  assert.deepEqual(attached, ["orbit-tweet-card", "-orbit-tweet-card"], "the plugin detaches from the sink when it unloads");
});

for (const close of ["window-close", "unload"]) test(`a resize stops on ${close} without changing the note or leaving a captured pointer`, async (t) => {
  const note = '[Card](https://example.com/a "card")';
  const { plugin, dom, disk, clock, workspace, source } = await startCards(t, { files: { "Note.md": note } });
  const win = close === "unload" ? dom.window : dom.openWindow();
  if (win !== dom.window) workspace.trigger("window-open", { win }, win);
  const doc = win.document;
  const parent = doc.body.createDiv();
  dom.place(parent, { width: 800, height: 100 });
  const host = parent.createDiv("tweet-card-host");
  dom.place(host, { left: 0, top: 0, width: 550, height: 100 });
  plugin.mount(host, source("registry").resolve("https://example.com/a", true), null, { sourcePath: "Note.md", inPage: () => true });
  const handle = host.querySelector(".mod-end");
  dom.place(handle, { left: 545, top: 0, width: 10, height: 100 });
  const frames = () => clock.pending().filter(entry => entry.kind === "frame").length;
  const drag = [];
  handle.addEventListener("pointermove", event => {
    if (!event.buttons) return;
    drag.push([event.clientX, frames(), handle.hasPointerCapture(1)]);
    if (close === "unload") plugin.unload();
    else workspace.trigger("window-close", { win }, win);
    drag.push([event.clientX, frames(), handle.hasPointerCapture(1)]);
  });
  dom.pressAndRelease(handle, parent, { through: [{ x: 450, y: 50 }] });
  assert.deepEqual(drag, [[450, 1, true], [450, 0, false]]);
  assert.equal(listenersOf(doc).length, 0);
  assert.equal(doc.body.classList.contains("tweet-card-resizing"), false);
  assert.equal(host.classList.contains("is-resizing"), false);
  await clock.advance(0);
  assert.equal(disk.text("Note.md"), note);
  if (win !== dom.window) dom.closeWindow(win);
});

test("a closed pop-out window keeps no listener of Orbit Cards on its document", async (t) => {
  const { dom, workspace, unload } = await startCards(t);
  const popout = dom.openWindow();
  workspace.trigger("window-open", { win: popout }, popout);
  workspace.trigger("window-open", { win: popout }, popout);
  assert.equal(listenersOf(popout.document).length, 5, "one capture set per document, however often it is announced");
  assert.ok(listenersOf(popout.document).every(entry => entry.capture));
  workspace.trigger("window-close", { win: popout }, popout);
  assert.equal(listenersOf(popout.document).length, 0);
  dom.closeWindow(popout);
  await unload(ID);
  assert.equal(listenersOf(dom.document).length, 0, "unload removes the main window's listeners");
});

test("closing a pop-out window whose document.defaultView is already null still cleans up its hosts, waiting entries, and listeners", async (t) => {
  const { plugin, dom } = await startCards(t);
  const popout = dom.openWindow();
  const popoutDoc = popout.document;
  plugin.app.workspace.trigger("window-open", { win: popout, doc: popoutDoc }, popout);
  const mainHost = dom.document.createElement("div");
  const popoutHost = popoutDoc.createElement("div");
  const waitingHost = popoutDoc.createElement("div");
  plugin.hosts.add(mainHost);
  plugin.hosts.add(popoutHost);
  plugin.whenNear(waitingHost, () => {});
  assert.equal(plugin.hosts.has(popoutHost), true);
  assert.equal(plugin.waiting.has(waitingHost), true);
  assert.equal(plugin.nearObservers.has(popout), true);
  assert.equal(plugin.listening.has(popoutDoc), true);

  t.mock.getter(popoutDoc, "defaultView", () => null);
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
  dom.closeWindow(popout);
});

test("the commands' names follow a later change of the interface language", async (t) => {
  const { app, plugin } = await startCards(t, { data: { settings: { language: "zh" } } });
  const refresh = app.commands.findCommand(`${ID}:refresh-cards`);
  assert.equal(refresh.name, "Orbit Cards: 刷新当前笔记的卡片");
  plugin.settings.language = "en";
  plugin.applySettings();
  assert.equal(refresh.name, "Orbit Cards: Refresh cards in this note");
});

test("only public GitHub responses survive in Cards, even on upgrading an older cache", async (t) => {
  const { app, state, clock, disk, resolve, ready, dom } = projectsApp(t, {});
  const ref = resolve(ISSUE_3, true);
  const legacy = { data: { v: 1, title: "Private legacy" }, fetched: clock.now() };
  const known = { ...legacy, public: true, data: { v: 1, title: "Public" } };
  const other = resolve(ISSUE_4, true);
  disk.outside.write(CACHE_PATH, JSON.stringify({ v: 3, entries: { [ref.id]: legacy, [other.id]: known } }));
  const plugin = await ready();
  assert.equal(plugin.store.peek(ref), null);
  assert.equal(plugin.store.peek(other).data.title, "Public");
  await plugin.writeChain;
  assert.doesNotMatch(disk.text(CACHE_PATH), /Private/);
  const api = app.plugins.plugins["orbit-projects"].api;
  api.fetchCard = async () => card(3, "Private fetch");
  const host = dom.document.body.createDiv({ cls: "tweet-card-host" });
  plugin.mount(host, ref, null, { view: createEditor().cm });
  await clock.advance(0);
  assert.equal(host.orbitCard.shown?.data?.title, "Private fetch");
  api.lookup = () => card(3, "Private lookup");
  assert.equal((await plugin.store.load(ref)).data.title, "Private lookup");
  assert.equal(plugin.store.peek(ref), null);
  await plugin.writeCache();
  assert.doesNotMatch(disk.text(CACHE_PATH), /Private/);
  state.connected = false;
  app.workspace.trigger("orbit-projects:changed", { reason: "connection" });
  assert.doesNotMatch(host.textContent, /Private/);
  assert.equal(host.orbitCard.shown?.data?.title, undefined);
});

test("Identity updates for the same account preserve the GitHub connection retry interval", async (t) => {
  const { app, ready, network, clock, resolve, dom } = projectsApp(t, {}, { connected: false });
  let actor = "alice";
  app.plugins.plugins["orbit-identity"] = { api: { getActor: () => actor } };
  const plugin = await ready();
  network.route("GET", () => true, { status: 404, json: {} });
  const host = dom.document.body.createDiv({ cls: "tweet-card-host" });
  plugin.mount(host, resolve(ISSUE_3, true), null, { view: createEditor().cm });
  await clock.advance(0);
  assert.equal(host.orbitCard.shown.state, "connect");
  for (const [login, count] of [["alice", 1], ["alice", 1], ["bob", 2], ["bob", 2], [null, 3], [null, 3]]) {
    actor = login;
    app.workspace.trigger("orbit-identity:changed");
    await clock.advance(0);
    assert.equal(network.calls.length, count);
  }
});

test("an account change separates pending requests and removes the last account's displayed title", async () => {
  await explore(async ({ step, after, run, clock }) => {
    const { app, ready, resolve, dom } = projectsApp({ after }, {});
    const plugin = await clock.track(ready());
    const ref = resolve(ISSUE_3, true);
    const host = dom.document.body.createDiv({ cls: "tweet-card-host" });
    const api = app.plugins.plugins["orbit-projects"].api;
    let account = "first";
    api.fetchCard = () => {
      const title = account;
      return step(title, () => card(3, title));
    };
    plugin.mount(host, ref, null, { view: createEditor().cm });
    await Promise.resolve();
    const first = plugin.store.loading.get(ref.id);
    await run("switch", async () => {
      account = "second";
      app.workspace.trigger("orbit-identity:changed");
      assert.notEqual(host.orbitCard.shown?.data?.title, "first");
      await Promise.resolve();
      await plugin.store.loading.get(ref.id);
    });
    await first;
    assert.equal(host.orbitCard.shown?.data?.title, "second");
    assert.equal(plugin.store.peek(ref), null);
  }, { timers: false });
});

test("a late deletion notice for the last account never hides the card from the next one", async (t) => {
  const { app, ready, resolve, dom, clock } = projectsApp(t, {});
  const answers = [];
  app.plugins.plugins["orbit-projects"].api.fetchCard = () => new Promise((resolve) => { answers.push(resolve); });
  const plugin = await ready();
  const ref = resolve(ISSUE_3, true);
  const host = dom.document.body.createDiv({ cls: "tweet-card-host" });
  plugin.mount(host, ref, null, { view: createEditor().cm });
  await clock.advance(0);
  app.workspace.trigger("orbit-projects:changed", { reason: "connection" });
  await clock.advance(0);
  assert.equal(answers.length, 2);
  answers[1](card(3, "Visible to me"));
  await clock.advance(0);
  answers[0]({ state: "gone" });
  await clock.advance(0);
  assert.equal(host.orbitCard.shown.data.title, "Visible to me");
  assert.equal(plugin.store.peek(ref), null);
});

test("a public response stays available offline and unloading Cards replaces a private Projects title with the original link", async (t) => {
  const { app, state, ready, resolve, dom, network, unload } = projectsApp(t, {}, { connected: false });
  const plugin = await ready();
  network.route("GET", () => true, { json: card(3, "Public") });
  const ref = resolve(ISSUE_3, true);
  await plugin.store.load(ref);
  assert.equal(plugin.store.toJSON().entries[ref.id]?.public, true);
  state.connected = true;
  app.plugins.plugins["orbit-projects"].api.lookup = () => card(3, "Private");
  const host = dom.document.body.createDiv({ cls: "tweet-card-host" });
  plugin.mount(host, ref, null, { sourcePath: "Note.md" });
  assert.equal(host.orbitCard.shown.data.title, "Private");
  await unload(ID);
  assert.notEqual(host.orbitCard?.shown?.data?.title, "Private");
  assert.doesNotMatch(host.textContent, /Private/);
  assertReleasedLink(host, ISSUE_3);
  assert.equal(plugin.store.peek(ref).data.title, "Public");
});
