import { test } from "node:test";
import assert from "node:assert/strict";
import { commentsHost, installIdentity } from "./helpers-host.mjs";

const team = { margin: true, marginAutoFold: false, marginWidth: 340 };
const file = ".obsidian/plugins/orbit-comments/data.json";
const broken = '{ "margin": true, "marginWi';

async function settingsScene(t, text = JSON.stringify(team)) {
  const host = commentsHost(t, { files: { [file]: text } });
  const { disk, clock, vault } = host, on = work => clock.until(work);
  installIdentity(host);
  const writes = [], write = vault.writePluginData.bind(vault);
  t.mock.method(vault, "writePluginData", (folder, data) => {
    writes.push(data);
    return write(folder, data);
  });
  const plugin = await host.boot();
  const notices = () => host.notices.map(n => n.messageEl.textContent);
  const copies = () => disk.paths().filter(p => p.includes("data.unreadable-")).map(p => disk.text(p));
  return { plugin, disk, notices, writes, copies, on, setQuota: host.setQuota, shown: () => plugin.constructor.teamValues(plugin.settings) };
}

test("unreadable external settings leave the margin as it was and a device choice still stays local", async t => {
  const { plugin, disk, shown, writes, on, copies } = await settingsScene(t);
  assert.deepEqual(shown(), team);
  disk.outside.write(file, broken);
  await on(plugin.onExternalSettingsChange());
  assert.deepEqual(shown(), team);
  await on(plugin.updateSettings({ showResolved: true }));
  assert.equal(plugin.settings.showResolved, true);
  assert.equal(writes.length, 0);
  assert.equal(disk.text(file), broken);
  assert.deepEqual(shown(), team);
  plugin.app.plugins.plugins["orbit-sync"] = { api: { teamSettings: () => ({ managed: false, policy: "local" }) } };
  await on(plugin.updateSettings({ margin: false }));
  assert.deepEqual(copies(), [broken]);
  assert.deepEqual(writes, [{ ...team, margin: false }]);
});

test("a member can change a margin setting after startup damage, but only after the damaged file is kept", async t => {
  const { plugin, writes, disk, copies, on } = await settingsScene(t, broken);
  assert.equal(writes.length, 0);
  assert.deepEqual(copies(), [broken]);
  await on(plugin.updateSettings({ margin: false }));
  assert.equal(plugin.settings.margin, false);
  assert.equal(JSON.parse(disk.text(file)).margin, false);
  assert.deepEqual(copies(), [broken]);
});

test("an explicit edit cannot overwrite a damaged settings file if a copy cannot be kept", async t => {
  const { plugin, writes, disk, notices, on } = await settingsScene(t);
  disk.outside.write(file, broken);
  disk.faults.fail("writeFile", { path: /data\.unreadable-/, times: 3, code: "ENOSPC" });
  await on(plugin.onExternalSettingsChange());
  await on(plugin.updateSettings({ margin: false }));
  assert.equal(writes.length, 0);
  assert.equal(disk.text(file), broken);
  assert.equal(plugin.settings.margin, true);
  assert.match(notices().at(-1), /no copy of it could be kept/);
});

test("an edit after a repair starts from the restored settings rather than startup defaults", async t => {
  const { plugin, writes, disk, on } = await settingsScene(t, broken);
  disk.outside.write(file, JSON.stringify(team));
  await on(plugin.updateSettings({ margin: false }));
  assert.deepEqual(writes, [{ ...team, margin: false }]);
});

test("a maintainer waits for Sync to restore a damaged file instead of sharing startup defaults", async t => {
  const { plugin, writes, disk, copies, notices, on } = await settingsScene(t, broken);
  plugin.app.plugins.enabledPlugins = new Set(["orbit-sync"]);
  await on(plugin.updateSettings({ margin: false }));
  assert.equal(disk.text(file), broken);
  assert.match(notices().at(-1), /permissions are not ready/);
  const policy = { managed: true, editable: false, maintainers: [] };
  plugin.app.plugins.plugins["orbit-sync"] = { api: { teamSettings: () => policy } };
  await on(plugin.updateSettings({ margin: false }));
  assert.equal(disk.text(file), broken);
  assert.match(notices().at(-1), /permissions are not ready/);
  Object.assign(policy, { editable: true, maintainers: ["alice"] });
  await on(plugin.updateSettings({ margin: false }));
  assert.equal(disk.text(file), null);
  assert.deepEqual(copies(), [broken]);
  assert.match(notices().at(-1), /Sync restores the team settings/);
  await on(plugin.onExternalSettingsChange());
  await on(plugin.updateSettings({ margin: false }));
  assert.equal(writes.length, 0);
  assert.equal(disk.text(file), null);
  disk.outside.write(file, JSON.stringify(team));
  await on(plugin.updateSettings({ margin: false }));
  assert.deepEqual(writes, [{ ...team, margin: false }]);
});

test("a margin change waits for an external read and preserves the settings just received", async t => {
  const { plugin, disk, writes, shown } = await settingsScene(t);
  const gate = Promise.withResolvers(), newer = { ...team, marginWidth: 370 };
  plugin.loadData = () => gate.promise;
  const read = plugin.onExternalSettingsChange();
  const change = plugin.updateSettings({ margin: false });
  disk.outside.write(file, JSON.stringify(newer));
  gate.resolve(newer);
  await Promise.all([read, change]);
  assert.deepEqual(writes, [{ ...newer, margin: false }]);
  assert.deepEqual(shown(), writes[0]);
});

test("if Obsidian drops a save Comments reports it, and if another save wins Comments shows that version", async t => {
  const { plugin, disk, notices, shown } = await settingsScene(t);
  disk.faults.fail("writeFile", { path: file, code: "ENOSPC" });
  await plugin.updateSettings({ margin: false });
  assert.ok(notices().some(message => message.includes("Comments settings were not saved.")));
  assert.deepEqual(shown(), team);
  const replaced = { ...team, marginWidth: 310 };
  plugin.saveData = async () => disk.outside.write(file, JSON.stringify(replaced));
  await plugin.updateSettings({ margin: false });
  assert.deepEqual(shown(), replaced);
});

test("a full device store cannot silently lose the resolved-thread choice", async t => {
  const { plugin, notices, writes, setQuota } = await settingsScene(t);
  setQuota(0);
  await plugin.updateSettings({ showResolved: true });
  assert.ok(notices().some(message => message.includes("Comments settings were not saved.")));
  assert.equal(writes.length, 0);
});

test("Each account keeps its own choice of showing resolved threads, and the installed build's choice is its first default", t => {
  const host = commentsHost(t), settings = host.source("plugin.js"), { app } = host;
  app.saveLocalStorage("orbit-comments-show-resolved", true);
  assert.equal(settings.deviceSettings(app, null, "alice").showResolved, true);
  settings.saveDeviceSettings(app, { showResolved: false }, "alice");
  assert.equal(app.loadLocalStorage("orbit-comments-show-resolved:alice"), false);
  assert.equal(app.loadLocalStorage("orbit-comments-show-resolved"), true);
  assert.equal(settings.deviceSettings(app, null, "alice").showResolved, false);
  assert.equal(settings.deviceSettings(app, null, "bob").showResolved, true);
  settings.saveDeviceSettings(app, { showResolved: true }, "bob");
  assert.equal(settings.deviceSettings(app, null, "alice").showResolved, false);
  assert.equal(settings.deviceSettings(app, null, "bob").showResolved, true);
});

test("Under team settings the shared controls are read-only and this device's own choice stays editable", t => {
  const host = commentsHost(t), { app, doc } = host;
  const Plugin = host.source("plugin.js");
  const plugin = new Plugin(app, { id: "orbit-comments" });
  plugin.useLanguage();
  plugin.settings = { margin: true, marginAutoFold: true, marginWidth: 280, showResolved: false };
  app.plugins.plugins["orbit-sync"] = { api: { teamSettings: () => ({ managed: true, editable: false, maintainers: ["lead"], local: ["marginWidth"] }) } };
  const containerEl = doc.body.createDiv();
  Plugin.displaySettings({ containerEl }, plugin, () => {});
  const controls = [...containerEl.querySelectorAll(".setting-item")];
  const disabled = Object.fromEntries(controls.map(row => [row.querySelector(".setting-item-name").textContent, row.querySelector("input").disabled]));
  assert.deepEqual(disabled, { "Comments in the margin": true, "Fold comments when not in use": true, "Margin width": false, "Show resolved threads": false });
  assert.ok(containerEl.textContent.includes("@lead"));
});
