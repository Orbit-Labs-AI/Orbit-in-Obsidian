import test from "node:test";
import assert from "node:assert/strict";
import { team, DATA_FILE, identityWith } from "./vault-device.mjs";

function fields(plugin) {
  const tab = plugin.settingTab;
  const handlers = [];
  const input = { setValue() { return input; }, onChange(fn) { handlers.push(fn); return input; } };
  const setting = { setName() { return setting; }, setDesc() { return setting; }, addText(add) { add(input); return setting; } };
  const add = fn => fn(setting);
  plugin.suite.renderSwitchExtras(add, s => s, tab.deferSave.bind(tab));
  plugin.suite.renderHistoryActor(add, tab.deferSave.bind(tab));
  return handlers;
}

const settings = { memberRoot: "Team", author: "Old", switcher: "Work = flask", rules: ["/Work"], hiddenExtensions: ["json"] };

test("peers can distinguish the inherited workspace from a note override and an active list from panes", async t => {
  const { d } = await team(t, { settings: { layout: "lists" }, files: { "Work/a.md": "---\nworkspace: agent\n---\na" } });
  const { api } = d.plugin, file = d.item("Work/a.md");
  assert.equal(api.deviceId(), "aaaaaaaa");
  d.plugin._loaded = false;
  assert.equal(api.isLoaded(), false);
  d.plugin._loaded = true;
  assert.equal(api.isLoaded(), true);
  d.plugin.splitActive = true;
  assert.equal(api.isSplitActive(), true);
  assert.equal(api.paneFolders(), null);
  assert.equal(api.sectionOf(file.path), "agent");
  assert.equal(api.inheritedWorkspace(file), "human");
  d.plugin.settings.property = "section";
  assert.equal(api.inheritedWorkspace(file), null);
});

test("the member root and history name use the last valid input, also when the settings close before the delay", async t => {
  const { d } = await team(t, { identity: null, settings });
  const [root, author] = fields(d.plugin);
  root("New");
  root(" /People/ ");
  await d.clock.advance(600);
  assert.equal(JSON.parse(d.text(DATA_FILE)).memberRoot, "People");
  root("invalid/name");
  author("Typing");
  author("  New name  ");
  d.plugin.settingTab.hide();
  await d.settle();
  await d.restart();
  assert.equal(d.plugin.settings.memberRoot, "People");
  assert.equal(d.plugin.settings.author, "New name");
});

test("external changes to the member root refresh the member folders too", async t => {
  const { d } = await team(t, { settings });
  const shown = d.plugin.suite.memberShownLogin;
  d.disk.outside.write(DATA_FILE, JSON.stringify({ ...settings, memberRoot: "Others" }));
  await d.on(d.plugin.onExternalSettingsChange());
  assert.ok(shown !== d.plugin.suite.memberShownLogin);
});

test("an unreadable settings update keeps the last valid rules for the next rename", async t => {
  const { d } = await team(t, { settings, identity: identityWith({ actor: "maint" }) });
  d.disk.outside.write(DATA_FILE, '{"memberRoot":');
  await d.on(d.plugin.onExternalSettingsChange());
  assert.equal(d.plugin.settings.memberRoot, "Team");
  await d.on(d.app.fileManager.renameFile(d.item("Work"), "Done"));
  await d.settle();
  const data = JSON.parse(d.text(DATA_FILE));
  assert.deepEqual(data.rules, ["/Done"]);
  assert.equal(data.switcher, settings.switcher);
  assert.deepEqual(data.hiddenExtensions, settings.hiddenExtensions);
});

test("startup defaults cannot overwrite unreadable settings, and a good read enables saving again", async t => {
  const { d } = await team(t, { files: { [DATA_FILE]: '{"broken":' } });
  assert.equal(await d.on(d.plugin.persistSettings()), false);
  assert.equal(d.text(DATA_FILE), '{"broken":');
  d.disk.outside.write(DATA_FILE, JSON.stringify(settings));
  await d.on(d.plugin.onExternalSettingsChange());
  assert.equal(await d.on(d.plugin.updateSettings({ labels: false })), true);
  assert.equal(JSON.parse(d.text(DATA_FILE)).memberRoot, "Team");
});

test("a settings write swallowed by the host reports failure and keeps the old value", async t => {
  const { d } = await team(t, { settings });
  d.faults.fail("writeFile", { path: DATA_FILE, code: "ENOSPC" });
  assert.equal(await d.on(d.plugin.updateSettings({ author: "Not saved" })), false);
  assert.equal(d.plugin.settings.author, "Old");
  assert.match(d.notices().join(" "), /not saved|未保存|没有保存/i);
});

test("an external write during a save is adopted without waiting on the save itself", async t => {
  const { d } = await team(t, { settings });
  const save = d.plugin.saveData.bind(d.plugin);
  d.plugin.saveData = async data => {
    await save(data);
    d.disk.outside.write(DATA_FILE, JSON.stringify({ ...settings, memberRoot: "Other" }));
  };
  assert.equal(await d.on(d.plugin.updateSettings({ author: "Mine" })), false);
  assert.equal(d.plugin.settings.memberRoot, "Other");
  assert.equal(d.plugin.settings.author, "Old");
});
