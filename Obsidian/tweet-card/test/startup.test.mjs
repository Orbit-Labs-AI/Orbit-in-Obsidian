import assert from "node:assert/strict";
import test from "node:test";
import { installGlobals } from "./fake-dom.mjs";
import { loadPlugin } from "./load-plugin.mjs";
import { CACHE_PATH, MANIFEST, makeApp, settle } from "./plugin-host.mjs";

const { OrbitCardsPlugin, CACHE_VERSION } = loadPlugin(["OrbitCardsPlugin", "CACHE_VERSION"]);

const post = (id, used) => ({ data: { v: 2, id, url: `https://x.com/a/status/${id}`, lang: "", created: "", user: { name: "A", handle: "a", avatar: "", square: false, badge: "" }, replyTo: [], segments: [], note: false, sensitive: false, media: [], card: null, article: null, quote: null, communityNote: null, edited: false, latest: null, replies: null, likes: null }, fetched: used, used });

test("onload registers the editor extension, the post processor, the commands and the settings tab before any file is read", async () => {
  const restore = installGlobals();
  try {
    const app = makeApp({ data: { settings: { width: 600 } } });
    const plugin = new OrbitCardsPlugin(app, { ...MANIFEST });
    const returned = plugin.onload();
    assert.equal(returned instanceof Promise, false, "onload awaits nothing");
    assert.equal(plugin.hydrated, false, "onload returns before the reads it started answer");
    assert.ok(plugin.registered.editorExtension, "the editor extension is registered");
    assert.equal(typeof plugin.registered.postProcessor, "function");
    assert.deepEqual(plugin.registered.commands.map((command) => command.id), ["orbit-tweet-card:refresh-cards", "orbit-tweet-card:toggle-line-card", "orbit-tweet-card:line-card-menu"]);
    assert.ok(plugin.registered.settingTab);
    assert.ok(plugin.store, "the store exists before hydration, so a card can never meet a missing store");
    await plugin.ready;
  } finally {
    restore();
  }
});

test("the settings and the device's card cache are read in one batch behind a ready promise", async () => {
  const restore = installGlobals();
  try {
    const now = Date.now();
    const app = makeApp({
      data: { settings: { width: 600, cacheSize: 300 } },
      files: { [CACHE_PATH]: JSON.stringify({ v: CACHE_VERSION, entries: { "x:1": post("1", now) } }) },
    });
    const plugin = new OrbitCardsPlugin(app, { ...MANIFEST });
    plugin.onload();
    assert.equal(plugin.hydrated, false);
    await plugin.ready;
    assert.equal(plugin.hydrated, true);
    assert.equal(plugin.settings.width, 600);
    assert.equal(plugin.store.entries.has("x:1"), true);
    await settle();
    assert.deepEqual(app.writes, [], "a start whose cache fits its limit writes nothing");
  } finally {
    restore();
  }
});

test("a card fetched before the cache was read is kept when the saved cache arrives", async () => {
  const restore = installGlobals();
  try {
    const app = makeApp({ files: { [CACHE_PATH]: JSON.stringify({ v: CACHE_VERSION, entries: { "x:1": post("1", 1), "x:2": post("2", 1) } }) } });
    const plugin = new OrbitCardsPlugin(app, { ...MANIFEST });
    plugin.onload();
    const fresh = post("1", Date.now());
    plugin.store.entries.set("x:1", fresh);
    await plugin.ready;
    assert.equal(plugin.store.entries.get("x:1"), fresh);
    assert.equal(plugin.store.entries.has("x:2"), true);
  } finally {
    restore();
  }
});

test("a cache over the team's smaller limit is written once, trimmed, after hydration", async () => {
  const restore = installGlobals();
  try {
    const entries = {};
    for (let i = 0; i < 5; i += 1) entries[`x:${i}`] = post(String(i), i + 1);
    const app = makeApp({ data: { settings: { cacheSize: 2 } }, files: { [CACHE_PATH]: JSON.stringify({ v: CACHE_VERSION, entries }) } });
    const plugin = new OrbitCardsPlugin(app, { ...MANIFEST });
    plugin.onload();
    await plugin.ready;
    await plugin.writeCache();
    const saved = JSON.parse(app.vault.adapter.files.get(CACHE_PATH));
    assert.deepEqual(Object.keys(saved.entries).sort(), ["x:3", "x:4"]);
  } finally {
    restore();
  }
});

test("a cache write before hydration never replaces the saved cache with an empty one", async () => {
  const restore = installGlobals();
  try {
    const original = JSON.stringify({ v: CACHE_VERSION, entries: { "x:1": post("1", 1) } });
    const app = makeApp({ files: { [CACHE_PATH]: original } });
    const plugin = new OrbitCardsPlugin(app, { ...MANIFEST });
    plugin.onload();
    plugin.onunload();
    await plugin.ready;
    await settle();
    assert.equal(app.vault.adapter.files.get(CACHE_PATH), original);
  } finally {
    restore();
  }
});

test("settings saved before hydration wait for it, so they never overwrite data.json with defaults", async () => {
  const restore = installGlobals();
  try {
    const app = makeApp({ data: { settings: { width: 640 } } });
    const plugin = new OrbitCardsPlugin(app, { ...MANIFEST });
    plugin.onload();
    const saving = plugin.saveSettings();
    await plugin.ready;
    await saving;
    assert.equal(app.pluginData.settings.width, 640);
  } finally {
    restore();
  }
});

test("a data.json that cannot be read leaves the plugin on defaults and is never overwritten", async () => {
  const restore = installGlobals();
  try {
    const app = makeApp();
    const plugin = new OrbitCardsPlugin(app, { ...MANIFEST });
    plugin.loadData = async () => { throw new SyntaxError("Unexpected token"); };
    let saves = 0;
    plugin.saveData = async () => { saves += 1; };
    plugin.onload();
    await plugin.ready;
    assert.equal(plugin.hydrated, true);
    await plugin.saveSettings();
    assert.equal(saves, 0);
  } finally {
    restore();
  }
});

test("a readable settings file restores saving, even if the recovered settings are unchanged", async (t) => {
  const restore = installGlobals();
  const app = makeApp();
  app.orbitDiagnostics = { push() {} };
  const plugin = new OrbitCardsPlugin(app, { ...MANIFEST });
  t.after(() => { plugin.onunload(); restore(); });
  const load = plugin.loadData.bind(plugin);
  plugin.loadData = async () => { throw new Error("read failed"); };
  plugin.onload();
  await plugin.ready;
  app.pluginData = { settings: { ...plugin.settings } };
  plugin.loadData = load;
  await plugin.onExternalSettingsChange();
  plugin.settings.width = 600;
  await plugin.saveSettings();
  assert.equal(app.pluginData.settings.width, 600);
  plugin.loadData = async () => undefined;
  await plugin.onExternalSettingsChange();
  assert.equal(plugin.settings.width, 600);
  plugin.settings.width = 400;
  await plugin.saveSettings();
  assert.equal(app.pluginData.settings.width, 600);
  plugin.loadData = load;
  await plugin.onExternalSettingsChange();
  assert.equal(plugin.settings.width, 600);
});

test("a silent save failure is reported and a concurrent external settings write is read back", async (t) => {
  const restore = installGlobals();
  const notices = [];
  const host = { Notice: class { constructor(text) { notices.push(text); } } };
  const { OrbitCardsPlugin } = loadPlugin(["OrbitCardsPlugin"], { host });
  const app = makeApp({ data: { settings: { width: 500, language: "en" } } });
  app.orbitDiagnostics = { push() {} };
  const plugin = new OrbitCardsPlugin(app, { ...MANIFEST });
  t.after(() => { plugin.onunload(); restore(); });
  plugin.onload();
  await plugin.ready;
  plugin.settings.width = 600;
  plugin.saveData = async () => {};
  await plugin.saveSettings();
  assert.match(notices[0], /not saved/);
  plugin.saveData = async () => { app.pluginData = { settings: { width: 700 } }; };
  await plugin.saveSettings();
  assert.equal(plugin.settings.width, 700);
  assert.equal(notices.length, 1);
});

test("a view drawn before hydration is drawn again once the settings are known", async () => {
  const restore = installGlobals();
  try {
    const app = makeApp();
    const rerenders = [];
    app.leaves.push({ view: { getViewType: () => "markdown", previewMode: { rerender: (full) => rerenders.push(full) }, containerEl: { ownerDocument: globalThis.document } } });
    const plugin = new OrbitCardsPlugin(app, { ...MANIFEST });
    plugin.onload();
    const el = globalThis.createDiv();
    el.querySelectorAll = () => [];
    plugin.registered.postProcessor(el, { sourcePath: "Note.md", getSectionInfo: () => null });
    await plugin.ready;
    assert.deepEqual(rerenders, [true]);
  } finally {
    restore();
  }
});
