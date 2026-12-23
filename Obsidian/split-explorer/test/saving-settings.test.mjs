import test from "node:test";
import assert from "node:assert/strict";
import { team, DATA_FILE, identityWith, syncWith } from "./vault-device.mjs";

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

test("hidden-item lines follow a folder through a drop, archive, restart and Undo even when section rules are locked", async t => {
  for (const archive of [false, true]) {
    const at = path => ["/" + path + "/.visible", "!/" + path + "/.secret", "/Other/.keep"];
    const { d } = await team(t, {
      files: { "Work/App/n.md": "n", "Archive/old.md": "old" }, settings: { hidden: at("Work/App") },
      sync: syncWith({ policy: "keys", keys: ["rules"] }),
    });
    const items = d.items("Work/App");
    await d.on(archive ? d.plugin.archiveItems(items) : d.plugin.moveToFolder(items, d.item("Other")));
    await d.settle();
    const path = archive ? "Archive/Work/App" : "Other/App";
    assert.ok(d.item(path + "/n.md"));
    assert.deepEqual(JSON.parse(d.text(DATA_FILE)).hidden, at(path));
    assert.equal(d.plugin.showsHidden(path + "/.visible"), true);
    assert.equal(d.plugin.showsHidden(path + "/.secret"), false);
    await d.restart();
    await d.on(d.plugin.undoLast());
    await d.settle();
    assert.ok(d.item("Work/App/n.md"));
    assert.deepEqual(JSON.parse(d.text(DATA_FILE)).hidden, at("Work/App"));
  }
});

test("a member's rename and drop leave shared hidden-item settings alone", async t => {
  const hidden = ["/Work/App/.visible"];
  const { d } = await team(t, {
    files: { "Work/App/n.md": "n" }, settings: { hidden },
    sync: syncWith({ policy: "keys", keys: ["hidden"] }),
  });
  await d.on(d.app.vault.rename(d.item("Work/App"), "Work/New"));
  await d.settle();
  assert.deepEqual(JSON.parse(d.text(DATA_FILE)).hidden, hidden);
  await d.on(d.plugin.moveToFolder(d.items("Work/New"), d.item("Other")));
  await d.settle();
  assert.ok(d.item("Other/New"));
  assert.deepEqual(JSON.parse(d.text(DATA_FILE)).hidden, hidden);
});

test("pane folders and the split switch import old device keys once, prefer current values and stay cleared", async t => {
  const legacy = { "split-explorer-scopes": { upper: "Work" }, "split-explorer-split-off": "1" };
  const scope = "split-explorer-scope";
  const off = "split-explorer-off";
  const { d } = await team(t, { storage: legacy });
  assert.equal(d.plugin.scopes.upper, "Work");
  assert.equal(d.plugin.splitOff, true);
  assert.deepEqual(d.app.loadLocalStorage(scope), { upper: "Work" });
  assert.equal(d.app.loadLocalStorage(off), "1");
  d.app.saveLocalStorage(scope, { upper: "Other" });
  d.app.saveLocalStorage(off, "0");
  await d.restart();
  assert.equal(d.plugin.scopes.upper, "Other");
  assert.equal(d.plugin.splitOff, false);
  d.plugin.scopes = {};
  d.plugin.saveScopes();
  await d.on(d.plugin.setSplitOff(false));
  await d.restart();
  assert.deepEqual(d.plugin.scopes, {});
  assert.equal(d.plugin.splitOff, false);
});

test("a refused rules draft stays editable, and an icon drop requiring the same rule never promises a move", async t => {
  const path = ".split-explorer";
  const rules = "/Work/Specs\n";
  const { d } = await team(t, {
    sync: syncWith(), files: { [path]: rules, "Work/Specs/guide.md": "g" },
  });
  const p = d.plugin;
  const tab = p.settingTab;
  const draft = tab.drafts.vault = { before: rules, value: rules + "/Other\n" };
  assert.equal(await d.on(tab.saveDraft("vault", draft)), false);
  assert.ok(tab.drafts.vault === draft);
  assert.equal(d.text(path), rules);
  assert.match(d.forgetNotices().join(" "), /maint/);
  p.dragSection = "agent";
  const items = d.items("Work/Specs");
  assert.equal(p.dropOnFolderIcon(items, "Work", true), null);
  assert.equal(d.notices().length, 0);
  assert.equal(p.dropOnFolderIcon(items, "Work", false), null);
  assert.match(d.notices().join(" "), /maint/);
  assert.equal(d.notices().length, 1);
  assert.equal(p.api.sectionOf("Work/Specs"), "agent");
  assert.equal((await d.history()).length, 0);
});

test("sharing only the member root does not lock unprotected rules, but sharing rules does", async t => {
  const sync = syncWith({ policy: "keys", keys: ["memberRoot"], editable: false });
  const { d } = await team(t, {
    sync, settings: { moves: "device" },
    files: { "Tools/obsidian/protection.json": JSON.stringify({ schema: 1, paths: [], allow: [] }) },
  });
  assert.equal(d.plugin.mayWriteRules(), true);
  assert.equal(await d.on(d.plugin.saveRulesEdit("device", "/Other", d.plugin.settings.rules)), true);
  sync.state.keys = ["memberRoot", "rules"];
  assert.equal(d.plugin.mayWriteRules(), false);
  assert.equal(await d.on(d.plugin.saveRulesEdit("device", "/Work", d.plugin.settings.rules)), false);
  assert.deepEqual(JSON.parse(d.text(DATA_FILE)).rules, ["/Other"]);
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

test("a member whose settings file was damaged can change a setting again without repairing the file by hand", async t => {
  const { d } = await team(t, { settings: { labels: true } });
  d.disk.outside.write(DATA_FILE, '{"labels":tr');
  await d.restart();
  assert.ok(d.disk.paths().some(path => path.includes("data.unreadable-")));
  assert.equal(await d.on(d.plugin.updateSettings({ labels: true })), true);
  assert.equal(JSON.parse(d.text(DATA_FILE)).labels, true);
});

test("a maintainer leaves a missing file for Sync rather than sending startup defaults to the team", async t => {
  const damaged = '{"switcher":';
  const { d } = await team(t, {
    identity: identityWith({ actor: "maint" }), sync: syncWith(), files: { [DATA_FILE]: damaged },
  });
  assert.equal(await d.on(d.plugin.updateSettings({ author: "Mine" })), false);
  assert.equal(d.text(DATA_FILE), null);
  assert.match(d.notices().join(" "), /team settings/i);
  const copy = d.disk.paths().find(path => path.includes("data.unreadable-"));
  assert.equal(d.text(copy), damaged);
  await d.on(d.plugin.onExternalSettingsChange());
  assert.equal(await d.on(d.plugin.updateSettings({ labels: true })), false);
  assert.equal(await d.on(d.plugin.persistSettings()), false);
  assert.equal(d.text(DATA_FILE), null);
  await d.restart();
  assert.equal(await d.on(d.plugin.updateSettings({ author: "Mine" })), false);
  assert.equal(d.text(DATA_FILE), null);
  d.disk.outside.write(DATA_FILE, JSON.stringify(settings));
  await d.on(d.plugin.onExternalSettingsChange());
  assert.equal(await d.on(d.plugin.updateSettings({ author: "Mine" })), true);
  const saved = JSON.parse(d.text(DATA_FILE));
  assert.deepEqual([saved.author, saved.switcher, saved.rules], ["Mine", settings.switcher, settings.rules]);
});

test("an unknown role never lets an explicit settings change send defaults to the team", async t => {
  const { d } = await team(t, {
    identity: identityWith(), sync: syncWith(), files: { [DATA_FILE]: '{"damaged":' },
  });
  assert.equal(await d.on(d.plugin.updateSettings({ labels: true })), false);
  assert.equal(d.text(DATA_FILE), '{"damaged":');
});

test("a settings file repaired before the first edit wins over the defaults still on screen", async t => {
  const { d } = await team(t, { files: { [DATA_FILE]: '{"broken":' } });
  d.disk.outside.write(DATA_FILE, JSON.stringify(settings));
  assert.equal(await d.on(d.plugin.updateSettings({ labels: true })), false);
  assert.equal(d.plugin.settings.memberRoot, "Team");
  assert.equal(d.text(DATA_FILE), JSON.stringify(settings));
});

test("an explicit edit that cannot be saved does not enable automatic saves of defaults", async t => {
  const { d } = await team(t, { files: { [DATA_FILE]: '{"broken":' } });
  d.faults.fail("writeFile", { path: DATA_FILE, code: "ENOSPC" });
  assert.equal(await d.on(d.plugin.updateSettings({ labels: true })), false);
  d.faults.assertUsed();
  assert.equal(await d.on(d.plugin.persistSettings()), false);
  assert.equal(d.text(DATA_FILE), '{"broken":');
});

test("an explicit change to the device rule list can also replace a damaged settings file", async t => {
  const { d } = await team(t, { identity: identityWith({ actor: "maint" }), files: { [DATA_FILE]: '{"broken":' } });
  assert.equal(await d.on(d.plugin.saveRulesEdit("device", "/Other", d.plugin.settings.rules)), true);
  assert.deepEqual(JSON.parse(d.text(DATA_FILE)).rules, ["/Other"]);
});

test("a repaired settings file that arrives as the damaged one is set aside is put back", async t => {
  const { d } = await team(t, {
    identity: identityWith({ actor: "maint" }), sync: syncWith(), files: { [DATA_FILE]: '{"damaged":' },
  });
  const hold = d.faults.hold("rename", { path: DATA_FILE });
  const saving = d.plugin.updateSettings({ labels: true });
  await d.on(hold.reached);
  d.disk.outside.write(DATA_FILE, JSON.stringify(settings));
  hold.release();
  assert.equal(await d.on(saving), false);
  assert.equal(d.text(DATA_FILE), JSON.stringify(settings));
  assert.equal(d.plugin.settings.switcher, settings.switcher);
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
