import assert from "node:assert/strict";
import test from "node:test";
import { cards, CACHE_PATH, DATA_PATH, ID } from "./cards.mjs";

const post = (id, used) => ({ data: { v: 2, id, url: `https://x.com/a/status/${id}`, lang: "", created: "", user: { name: "A", handle: "a", avatar: "", square: false, badge: "" }, replyTo: [], segments: [], note: false, sensitive: false, media: [], card: null, article: null, quote: null, communityNote: null, edited: false, latest: null, replies: null, likes: null }, fetched: used, used });

function startup(t, { entries, data } = {}) {
  const host = cards(t, { data });
  const { CACHE_VERSION } = host.source("store");
  if (entries) host.disk.outside.write(CACHE_PATH, JSON.stringify({ v: CACHE_VERSION, entries }));
  return host;
}

const writes = disk => disk.log.filter(entry => entry.op === "writeFile").map(entry => entry.path);

test("onload registers the editor extension, the post processor, the commands and the settings tab before any file is read", async (t) => {
  const { app, extensions, postProcessors, source, loadCards, disk } = startup(t, { data: { settings: { width: 600 } } });
  const load = t.mock.method(source("plugin").prototype, "onload");
  const reading = disk.faults.hold("readFile", { path: DATA_PATH });
  const plugin = await loadCards();
  assert.equal(load.mock.calls[0].result instanceof Promise, false, "onload awaits nothing");
  assert.equal(plugin.hydrated, false, "onload returns before the reads it started answer");
  assert.equal(extensions.size, 1);
  assert.equal(typeof [...postProcessors][0], "function");
  assert.deepEqual(app.commands.listCommands().map(command => command.id), ["orbit-tweet-card:refresh-cards", "orbit-tweet-card:toggle-line-card", "orbit-tweet-card:line-card-menu"]);
  assert.ok(app.setting.pluginTabs.includes(plugin.settingTab));
  assert.ok(plugin.store, "the store exists before hydration, so a card can never meet a missing store");
  reading.release();
  await plugin.ready;
});

test("the settings and the device's card cache are read in one batch behind a ready promise", async (t) => {
  const { disk, clock, loadCards, vault } = startup(t, {
    data: { settings: { width: 600, cacheSize: 300 } },
    entries: { "x:1": post("1", 1) },
  });
  const reading = disk.faults.hold("readFile", { path: DATA_PATH });
  const exists = t.mock.method(vault.adapter, "exists");
  const plugin = await loadCards();
  await reading.reached;
  assert.equal(plugin.hydrated, false);
  assert.ok(exists.mock.calls.some(call => call.arguments[0] === CACHE_PATH), "the cache lookup starts before the settings answer");
  reading.release();
  await plugin.ready;
  assert.equal(plugin.hydrated, true);
  assert.equal(plugin.settings.width, 600);
  assert.equal(plugin.store.entries.has("x:1"), true);
  await clock.advance(7000);
  assert.deepEqual(writes(disk), [], "a start whose cache fits its limit writes nothing");
});

test("a card fetched before the cache was read is kept when the saved cache arrives", async (t) => {
  const { disk, clock, loadCards } = startup(t, { entries: { "x:1": post("1", 1), "x:2": post("2", 1) } });
  const reading = disk.faults.hold("readFile", { path: CACHE_PATH });
  const plugin = await loadCards();
  await reading.reached;
  const fresh = post("1", clock.now());
  plugin.store.entries.set("x:1", fresh);
  reading.release();
  await plugin.ready;
  assert.ok(plugin.store.entries.get("x:1") === fresh);
  assert.equal(plugin.store.entries.has("x:2"), true);
});

test("a cache over the team's smaller limit is written once, trimmed, after hydration", async (t) => {
  const entries = {};
  for (let i = 0; i < 5; i += 1) entries[`x:${i}`] = post(String(i), i + 1);
  const { loadCards, disk, clock } = startup(t, { data: { settings: { cacheSize: 2 } }, entries });
  const plugin = await loadCards();
  await plugin.ready;
  await clock.advance(7000);
  await plugin.writeChain;
  assert.deepEqual(writes(disk), [CACHE_PATH]);
  assert.deepEqual(Object.keys(JSON.parse(disk.text(CACHE_PATH)).entries).sort(), ["x:3", "x:4"]);
});

test("a cache write before hydration never replaces the saved cache with an empty one", async (t) => {
  const { loadCards, disk, unload } = startup(t, { entries: { "x:1": post("1", 1) } });
  const original = disk.text(CACHE_PATH);
  const reading = disk.faults.hold("readFile", { path: CACHE_PATH });
  const plugin = await loadCards();
  await reading.reached;
  plugin.saveCache();
  await unload(ID);
  reading.release();
  await plugin.ready;
  await plugin.writeChain;
  assert.equal(disk.text(CACHE_PATH), original);
});

test("settings saved before hydration wait for it, so they never overwrite data.json with defaults", async (t) => {
  const { loadCards, disk } = startup(t, { data: { settings: { width: 640 } } });
  const reading = disk.faults.hold("readFile", { path: DATA_PATH });
  const plugin = await loadCards();
  const saving = plugin.saveSettings();
  await reading.reached;
  assert.deepEqual(writes(disk), []);
  reading.release();
  await plugin.ready;
  await saving;
  assert.equal(JSON.parse(disk.text(DATA_PATH)).settings.width, 640);
});

test("a data.json that cannot be read leaves the plugin on defaults and is never overwritten", async (t) => {
  const { app, disk, clock, loadCards, source } = startup(t);
  app.orbitDiagnostics = { push() {} };
  disk.outside.write(DATA_PATH, "{broken");
  t.mock.method(source("plugin").prototype, "loadData", async () => { throw new SyntaxError("Unexpected token"); }, { times: 1 });
  const plugin = await loadCards();
  const save = t.mock.method(plugin, "saveData");
  await clock.until(plugin.ready);
  assert.equal(plugin.hydrated, true);
  assert.equal(plugin.settings.width, source("settings").DEFAULTS.width);
  await plugin.saveSettings();
  assert.equal(save.mock.callCount(), 0);
  assert.equal(disk.text(DATA_PATH), "{broken");
});

test("a readable settings file restores saving, even if the recovered settings are unchanged", async (t) => {
  const { app, disk, clock, loadCards, source } = startup(t);
  app.orbitDiagnostics = { push() {} };
  const broken = t.mock.method(source("plugin").prototype, "loadData", async () => { throw new Error("read failed"); });
  const plugin = await loadCards();
  await clock.until(plugin.ready);
  disk.outside.write(DATA_PATH, JSON.stringify({ settings: plugin.settings }));
  broken.mock.restore();
  await plugin.onExternalSettingsChange();
  plugin.settings.width = 600;
  await plugin.saveSettings();
  assert.equal(JSON.parse(disk.text(DATA_PATH)).settings.width, 600);
  const unreadable = t.mock.method(plugin, "loadData", async () => undefined);
  await clock.until(plugin.onExternalSettingsChange());
  assert.equal(plugin.settings.width, 600);
  plugin.settings.width = 400;
  await plugin.saveSettings();
  assert.equal(JSON.parse(disk.text(DATA_PATH)).settings.width, 600);
  unreadable.mock.restore();
  await plugin.onExternalSettingsChange();
  assert.equal(plugin.settings.width, 600);
});

test("a silent save failure is reported and a concurrent external settings write is read back", async (t) => {
  const { app, disk, loadCards, notices } = startup(t, { data: { settings: { width: 500, language: "en" } } });
  app.orbitDiagnostics = { push() {} };
  const plugin = await loadCards();
  await plugin.ready;
  plugin.settings.width = 600;
  disk.faults.fail("writeFile", { path: DATA_PATH, code: "ENOSPC" });
  await plugin.saveSettings();
  assert.match(notices[0].messageEl.textContent, /not saved/);
  disk.faults.after("writeFile", { path: DATA_PATH }, () => disk.outside.write(DATA_PATH, JSON.stringify({ settings: { width: 700 } })));
  await plugin.saveSettings();
  assert.equal(plugin.settings.width, 700);
  assert.equal(notices.length, 1);
});

test("a view drawn before hydration is drawn again once the settings are known", async (t) => {
  const host = cards(t, { files: { "Note.md": "# A note" } });
  await host.start();
  const leaf = host.workspace.getLeaf(false);
  await leaf.openFile(host.vault.getFileByPath("Note.md"));
  const rerenders = [];
  leaf.view.previewMode.rerender = full => rerenders.push(full);
  const reading = host.disk.faults.hold("readFile", { path: DATA_PATH });
  const plugin = await host.loadCards();
  const [process] = host.postProcessors;
  process(host.dom.window.createDiv(), { sourcePath: "Note.md", getSectionInfo: () => null });
  reading.release();
  await plugin.ready;
  assert.deepEqual(rerenders, [true]);
});
