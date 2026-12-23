import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { memoryApp } from "./helpers/memory-vault.mjs";

const require = requireWithObsidian(import.meta.url);
const OrbitPersonalPlugin = require("../plugins/orbit-personal/src/plugin.js");
const { GuideService } = require("../plugins/orbit-personal/src/guide.js");

const FOLDER = ".obsidian/plugins/orbit-personal", FILE = `${FOLDER}/data.json`;
const SAVED = { language: "en", remindersEnabled: false, textWidthDefault: 61, guide: "dismissed" };
const busy = () => Object.assign(new Error("EBUSY: resource busy"), { code: "EBUSY" });

async function plugin(stored, { isHeld = false } = {}) {
  const app = memoryApp(), { adapter } = app.vault, disk = { isHeld };
  if (stored !== null) app.put(FILE, stored);
  adapter.read = async path => {
    if (disk.isHeld && path === FILE) throw busy();
    if (!app.files.has(path)) throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
    return app.files.get(path);
  };
  adapter.readBinary = async path => new TextEncoder().encode(await adapter.read(path)).buffer;
  adapter.writeBinary = async (path, bytes) => { app.put(path, new TextDecoder().decode(bytes)); };
  const host = Object.create(OrbitPersonalPlugin.prototype);
  Object.assign(host, { app, manifest: { id: "orbit-personal", name: "Orbit", dir: FOLDER }, disposed: false, issues: {}, listeners: new Set(), dialogs: new Set(), saving: Promise.resolve(),
    settings: null, renderStatus() {}, registerCommands() {}, logger: { warn() {}, error() {} },
    loadData: async () => (app.files.has(FILE) ? JSON.parse(await adapter.read(FILE)) : null),
    saveData: async data => { await adapter.write(FILE, JSON.stringify(data, null, 2)); } });
  await host.loadSettings();
  return { host, disk, stored: () => JSON.parse(app.files.get(FILE)), text: () => app.files.get(FILE), files: () => [...app.files.keys()] };
}

describe("the settings file", () => {
  it("that cannot be read at the start is left alone by the getting started guide", async () => {
    const { host, disk, stored } = await plugin(JSON.stringify(SAVED), { isHeld: true });
    assert.ok(host.issues.settings);
    disk.isHeld = false;
    await new GuideService(host).check({ created: false });
    assert.deepEqual(stored(), SAVED);
  });

  it("that another program holds during the start is read again by itself", async t => {
    const turn = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const starting = plugin(JSON.stringify(SAVED), { isHeld: true });
    await turn();
    t.mock.timers.tick(200);
    const { host, disk } = await starting;
    assert.equal(host.settings.language, "zh-CN");
    disk.isHeld = false;
    t.mock.timers.tick(2000);
    await turn();
    assert.equal(host.settings.language, "en");
    assert.equal(host.issues.settings, undefined);
  });

  it("that could not be read at the start keeps its other settings when one is changed", async () => {
    const { host, disk, stored } = await plugin(JSON.stringify(SAVED), { isHeld: true });
    disk.isHeld = false;
    await host.updateSettings({ textWidthDefault: 70 });
    assert.deepEqual([stored().language, stored().remindersEnabled, stored().guide, stored().textWidthDefault], ["en", false, "dismissed", 70]);
    assert.equal(host.settings.language, "en");
    assert.equal(host.issues.settings, undefined);
  });

  it("that is damaged is kept beside the new one", async () => {
    const { host, files, stored } = await plugin("{\"language\": \"en");
    await host.updateSettings({ remindersEnabled: false });
    assert.equal(stored().remindersEnabled, false);
    assert.ok(files().some(path => path.startsWith(`${FOLDER}/data.unreadable-`)));
  });

  it("that a sync tool takes away or half writes changes nothing in use", async () => {
    const { host } = await plugin(JSON.stringify(SAVED));
    host.app.files.set(FILE, "{\"language\"");
    await host.onExternalSettingsChange();
    assert.equal(host.settings.language, "en");
    host.app.files.delete(FILE);
    await host.onExternalSettingsChange();
    assert.equal(host.settings.remindersEnabled, false);
  });

  it("brings another device's change after a save that is under way", async () => {
    const { host, stored } = await plugin(JSON.stringify(SAVED)), save = host.saveData;
    host.saveData = async data => { await save(data); host.app.files.set(FILE, JSON.stringify({ ...SAVED, language: "zh-CN" })); };
    await host.updateSettings({ remindersEnabled: true });
    assert.equal(stored().language, "zh-CN");
    assert.equal(host.settings.language, "zh-CN");
  });

  it("that cannot be written says so in one sentence", async () => {
    const { host } = await plugin(JSON.stringify(SAVED));
    host.saveData = async () => {};
    await assert.rejects(host.updateSettings({ remindersEnabled: true }));
    assert.ok(host.issues.settings);
  });
});
