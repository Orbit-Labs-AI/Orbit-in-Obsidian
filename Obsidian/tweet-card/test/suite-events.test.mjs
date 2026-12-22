import assert from "node:assert/strict";
import test from "node:test";
import { fakeWindow, installGlobals } from "./fake-dom.mjs";
import { loadPlugin, network, response } from "./load-plugin.mjs";
import { describeView, printsAs } from "../../orbit-testkit/print.mjs";
import { explore } from "../../orbit-testkit/schedule.mjs";
import { issue } from "../../orbit-projects/test/helpers/fake-github.mjs";
import { answer, projectSession, repo } from "../../orbit-projects/test/helpers/project-session.mjs";
import { CACHE_PATH, makeApp, settle, startPlugin } from "./plugin-host.mjs";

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

test("connected GitHub cards look up and fetch the canonical target without rewriting the pasted link", async () => {
  const { app } = projectsApp({});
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

async function cardsOnProjects(t) {
  const restore = installGlobals();
  const projects = await projectSession(t, (call) => {
    if (projects.offline) throw new Error("getaddrinfo ENOTFOUND api.github.com");
    const number = Number(/\/issues\/(\d+)$/.exec(call.path)?.[1]);
    return answer(number ? issue(repo, number) : []);
  });
  const api = { asked: [], connected: () => projects.plugin.connected(), lookup: (url) => projects.plugin.lookup(url) };
  api.fetchCard = (url, options) => { api.asked.push(url); return projects.plugin.fetchCard(url, options); };
  const app = makeApp({ plugins: { "orbit-projects": { api } }, enabled: ["orbit-projects"] });
  projects.app.workspace.on("orbit-projects:changed", (detail) => app.workspace.trigger("orbit-projects:changed", detail));
  const plugin = await startPlugin(OrbitCardsPlugin, app);
  t.after(() => { plugin.onunload(); restore(); });
  const draw = (number) => {
    const host = document.body.createDiv({ cls: "tweet-card-host" });
    plugin.mount(host, resolve("https://github.com/" + repo + "/issues/" + number, true), null, { view: printsAs({}, describeView) });
    return host;
  };
  return { projects, plugin, api, draw, state: (host) => host.orbitCard.shown?.state, title: (host) => host.orbitCard.shown?.data?.title };
}

test("GitHub cards that got no answer load by themselves with GitHub's first answer after the outage, on screen or drawn later", async (t) => {
  const { projects, plugin, api, draw, state, title } = await cardsOnProjects(t);
  const numbers = Array.from({ length: 12 }, (_, i) => i + 1);
  projects.offline = true;
  const hosts = numbers.map(draw);
  await settle();
  assert.deepEqual(hosts.map(state), numbers.map(() => "error"));
  const closed = hosts.pop();
  plugin.unwatch(closed);
  closed.remove();
  for (let failing = 0; failing < 3; failing += 1) await assert.rejects(projects.data.loadList({ repo }), { code: "offline" });
  await settle();
  assert.equal(api.asked.length, 12, "a request that fails asks for no card again");
  projects.offline = false;
  await projects.data.loadList({ repo });
  await settle();
  assert.deepEqual(hosts.map(title), numbers.slice(0, -1).map((number) => "Issue " + number));
  assert.equal(api.asked.length, 23, "each card on screen is asked for once more");
  const reopened = draw(12);
  await settle();
  assert.equal(title(reopened), "Issue 12");
});

test("a GitHub card of every address form loads by itself after an outage", async (t) => {
  const { projects, plugin, state } = await cardsOnProjects(t);
  projects.offline = true;
  const hosts = ["issues/7", "pull/8/files", "", "commit/" + "AB".repeat(20), "commit/ABCDEF1"].map((path) => {
    const host = document.body.createDiv({ cls: "tweet-card-host" });
    plugin.mount(host, resolve("https://github.com/O/R/" + path, true), null, { view: printsAs({}, describeView) });
    return host;
  });
  await settle();
  assert.deepEqual(hosts.map(state), hosts.map(() => "error"));
  projects.offline = false;
  await projects.data.loadList({ repo });
  await settle();
  assert.deepEqual(hosts.map(state), hosts.map(() => "ok"));
});

test("cards that GitHub answered with an error are not asked for again when a lost card is", async (t) => {
  const { projects, api, draw, state, title } = await cardsOnProjects(t);
  const respond = projects.request;
  projects.request = (call) => (call.path.endsWith("/9") ? respond(call) : answer({}, 403));
  const refused = [1, 2, 3].map(draw);
  await settle();
  projects.offline = true;
  const lost = draw(9);
  await settle();
  assert.deepEqual([...refused, lost].map(state), ["error", "error", "error", "error"]);
  projects.offline = false;
  await assert.rejects(projects.data.loadList({ repo }), { status: 403 });
  await settle();
  assert.equal(title(lost), "Issue 9");
  assert.deepEqual(api.asked.map((url) => url.split("/").pop()), ["1", "2", "3", "9", "9"]);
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
  const restore = installGlobals();
  const { plugin, app, state, cards, hosts, restoreRender } = await twoGithubCards();
  t.after(() => { plugin.onunload(); restoreRender(); restore(); });
  const [visible, removed] = hosts;
  removed.remove();
  cards[ISSUE_3] = card(3, "Updated title");
  app.pluginData = { settings: { namedLinks: !plugin.settings.namedLinks } };
  await plugin.onExternalSettingsChange();
  assert.equal(visible.querySelectorAll("a").length, 1);
  assert.equal(visible.querySelectorAll(".tweet-card-menu").length, 1);
  assert.equal(visible.orbitCard.shown.data.title, "Updated title");
  assert.equal(plugin.hosts.has(removed), false);
  assert.doesNotMatch(removed.textContent, /Four/);
  document.body.appendChild(removed);
  assertReleasedLink(removed, ISSUE_4);
  state.connected = false;
  app.workspace.trigger("orbit-projects:changed", { reason: "connection" });
  assert.doesNotMatch(visible.textContent, /Updated title/);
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

for (const close of ["window-close", "unload"]) test(`a resize stops on ${close} without changing the note or leaving a captured pointer`, async (t) => {
  const restore = installGlobals();
  const note = '[Card](https://example.com/a "card")';
  const app = makeApp({ notes: { "Note.md": note } });
  const plugin = await startPlugin(OrbitCardsPlugin, app);
  t.after(() => { if (!plugin.unloaded) plugin.onunload(); restore(); });
  const win = close === "unload" ? window : fakeWindow();
  if (win !== window) app.workspace.trigger("window-open", { win }, win);
  let frame = 0;
  win.requestAnimationFrame = () => (frame = 42);
  win.cancelAnimationFrame = id => { if (frame === id) frame = 0; };
  const doc = win.document;
  const parent = doc.body.createDiv();
  parent.clientWidth = 800;
  const host = parent.createDiv({ cls: "tweet-card-host" });
  host.getBoundingClientRect = () => ({ width: 550, left: 0, bottom: 100 });
  plugin.mount(host, resolve("https://example.com/a", true), null, { sourcePath: "Note.md" });
  const handle = host.children.find(el => el.classList.contains("mod-end"));
  let pointer;
  handle.setPointerCapture = id => { pointer = id; };
  handle.releasePointerCapture = id => { if (pointer === id) pointer = undefined; };
  handle.closest = sel => sel === ".tweet-card-resize" ? handle : sel === ".tweet-card-host" ? host : null;
  doc.emit("pointerdown", { button: 0, isPrimary: true, pointerId: 1, clientX: 550, target: handle });
  doc.emit("pointermove", { pointerId: 1, clientX: 450 });
  assert.equal(frame, 42);
  assert.equal(pointer, 1);
  if (close === "unload") plugin.onunload();
  else app.workspace.trigger("window-close", { win }, win);
  assert.equal(doc.listeners.length, 0);
  assert.equal(doc.body.classList.contains("tweet-card-resizing"), false);
  assert.equal(host.classList.contains("is-resizing"), false);
  assert.equal(frame, 0);
  assert.equal(pointer, undefined);
  doc.emit("pointerup", { pointerId: 1 });
  await settle();
  assert.equal(app.vault.notes.get("Note.md"), note);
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

test("only public GitHub responses survive in Cards, even on upgrading an older cache", async (t) => {
  const restore = installGlobals();
  const { app, state } = projectsApp({});
  const ref = resolve(ISSUE_3, true);
  const legacy = { data: { v: 1, title: "Private legacy" }, fetched: Date.now() };
  const known = { ...legacy, public: true, data: { v: 1, title: "Public" } };
  const other = resolve(ISSUE_4, true);
  app.vault.adapter.files.set(CACHE_PATH, JSON.stringify({ v: 3, entries: { [ref.id]: legacy, [other.id]: known } }));
  const plugin = await startPlugin(OrbitCardsPlugin, app);
  t.after(() => { plugin.onunload(); restore(); });
  assert.equal(plugin.store.peek(ref), null);
  assert.equal(plugin.store.peek(other).data.title, "Public");
  await plugin.writeChain;
  assert.doesNotMatch(app.vault.adapter.files.get(CACHE_PATH), /Private/);
  const api = app.plugins.plugins["orbit-projects"].api;
  api.fetchCard = async () => card(3, "Private fetch");
  const host = document.body.createDiv({ cls: "tweet-card-host" });
  plugin.mount(host, ref, null, { view: {} });
  await settle();
  assert.equal(host.orbitCard.shown?.data?.title, "Private fetch");
  api.lookup = () => card(3, "Private lookup");
  assert.equal((await plugin.store.load(ref)).data.title, "Private lookup");
  assert.equal(plugin.store.peek(ref), null);
  await plugin.writeCache();
  assert.doesNotMatch(app.vault.adapter.files.get(CACHE_PATH), /Private/);
  state.connected = false;
  app.workspace.trigger("orbit-projects:changed", { reason: "connection" });
  assert.doesNotMatch(host.textContent, /Private/);
  assert.equal(host.orbitCard.shown?.data?.title, undefined);
});

test("Identity updates for the same account preserve the GitHub connection retry interval", async (t) => {
  const restore = installGlobals();
  const { app } = projectsApp({}, { connected: false });
  let actor = "alice";
  app.plugins.plugins["orbit-identity"] = { api: { getActor: () => actor } };
  const plugin = await startPlugin(OrbitCardsPlugin, app);
  const handler = network.handler;
  t.after(() => { plugin.onunload(); network.handler = handler; restore(); });
  let requests = 0;
  network.handler = async () => { requests += 1; return response(404, {}); };
  const host = document.body.createDiv({ cls: "tweet-card-host" });
  plugin.mount(host, resolve(ISSUE_3, true), null, { view: printsAs({}, describeView) });
  await settle();
  assert.equal(host.orbitCard.shown.state, "connect");
  for (const [login, count] of [["alice", 1], ["alice", 1], ["bob", 2], ["bob", 2], [null, 3], [null, 3]]) {
    actor = login;
    app.workspace.trigger("orbit-identity:changed");
    await settle();
    assert.equal(requests, count);
  }
});

test("an account change separates pending requests and removes the last account's displayed title", async () => {
  await explore(async ({ step, after, run }) => {
    after(installGlobals());
    const { app } = projectsApp({});
    const plugin = await startPlugin(OrbitCardsPlugin, app);
    after(() => plugin.onunload());
    const ref = resolve(ISSUE_3, true);
    const host = document.body.createDiv({ cls: "tweet-card-host" });
    const api = app.plugins.plugins["orbit-projects"].api;
    let account = "first";
    api.fetchCard = () => {
      const title = account;
      return step(title, () => card(3, title));
    };
    plugin.mount(host, ref, null, { view: {} });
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
  const restore = installGlobals();
  const { app } = projectsApp({});
  const answers = [];
  app.plugins.plugins["orbit-projects"].api.fetchCard = () => new Promise((resolve) => { answers.push(resolve); });
  const plugin = await startPlugin(OrbitCardsPlugin, app);
  t.after(() => { plugin.onunload(); restore(); });
  const ref = resolve(ISSUE_3, true);
  const host = document.body.createDiv({ cls: "tweet-card-host" });
  plugin.mount(host, ref, null, { view: printsAs({}, describeView) });
  await settle();
  app.workspace.trigger("orbit-projects:changed", { reason: "connection" });
  await settle();
  assert.equal(answers.length, 2);
  answers[1](card(3, "Visible to me"));
  await settle();
  answers[0]({ state: "gone" });
  await settle();
  assert.equal(host.orbitCard.shown.data.title, "Visible to me");
  assert.equal(plugin.store.peek(ref), null);
});

test("a public response stays available offline and unloading Cards replaces a private Projects title with the original link", async (t) => {
  const restore = installGlobals();
  const { app, state } = projectsApp({}, { connected: false });
  const plugin = await startPlugin(OrbitCardsPlugin, app);
  const handler = network.handler;
  t.after(() => { if (!plugin.unloaded) plugin.onunload(); network.handler = handler; restore(); });
  network.handler = async () => response(200, card(3, "Public"));
  const ref = resolve(ISSUE_3, true);
  await plugin.store.load(ref);
  assert.equal(plugin.store.toJSON().entries[ref.id]?.public, true);
  state.connected = true;
  app.plugins.plugins["orbit-projects"].api.lookup = () => card(3, "Private");
  const host = document.body.createDiv({ cls: "tweet-card-host" });
  plugin.mount(host, ref, null, { sourcePath: "Note.md" });
  assert.equal(host.orbitCard.shown.data.title, "Private");
  plugin.onunload();
  assert.notEqual(host.orbitCard?.shown?.data?.title, "Private");
  assert.doesNotMatch(host.textContent, /Private/);
  assertReleasedLink(host, ISSUE_3);
  assert.equal(plugin.store.peek(ref).data.title, "Public");
});
