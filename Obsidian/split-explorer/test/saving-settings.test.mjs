import test from "node:test";
import assert from "node:assert/strict";
import { team, DATA_FILE } from "./vault-device.mjs";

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
