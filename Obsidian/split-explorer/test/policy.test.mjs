import test from "node:test";
import assert from "node:assert/strict";

import { createListenerRegistry, createStubDocument } from "../../orbit-collab-core/test/helpers/stub-dom.mjs";
import { collabPlugin, identityFake, syncFake, flush } from "./collab-host.mjs";
import { team } from "./vault-device.mjs";

const TEAM_FILES = { "Tools/obsidian/sync.json": JSON.stringify({ maintainers: ["maint"] }) };
const TEAM_TREE = ["Tools/", "Tools/obsidian/", "Tools/obsidian/sync.json"];

async function teamPlugin({ actor = "bob", tree = [], files = {}, can = () => ({ ok: true }), language, sync = null } = {}) {
  const identity = identityFake({ actor, can, language });
  const harness = collabPlugin({ files: { ...TEAM_FILES, ...files }, tree: [...TEAM_TREE, ...tree], identity, sync });
  harness.reports = [];
  harness.plugin.suite.report = (level, event, ms, data) => harness.reports.push({ level, event, data });
  await harness.plugin.suite.policy.loadTeamConfig();
  return { ...harness, identity, policy: harness.plugin.suite.policy };
}

function menuItem(section, icon, own = false) {
  return {
    section,
    disabled: false,
    splitExplorerOwn: own,
    iconEl: { querySelector: selector => (selector === "svg" ? { classList: ["svg-icon", icon] } : null) },
    setDisabled(value) { this.disabled = Boolean(value); },
  };
}

function obsidianFolderMenu() {
  const items = {
    newNote: menuItem("action-primary", "lucide-edit"),
    rename: menuItem("danger", "lucide-edit-3"),
    copy: menuItem("action", "lucide-files"),
    remove: menuItem("danger", "lucide-trash-2"),
    move: menuItem("action", "lucide-folder-tree"),
    newFolderWithItems: menuItem("action-primary", "lucide-folder-plus"),
    copyPath: menuItem("info.copy", "lucide-link"),
    reveal: menuItem("system", "lucide-arrow-up-right"),
    own: menuItem("action", "folder-input", true),
  };
  return { items, menu: { items: Object.values(items) } };
}

test("the actor is Identity's getActor(), read live: when Identity no longer knows the actor the device is a member again", async () => {
  const { identity, policy } = await teamPlugin({ actor: "maint" });
  await policy.refreshLogin();
  assert.equal(policy.isMaintainer(), true);
  identity.state.actor = null;
  assert.equal(policy.actorLogin(), null);
  assert.equal(policy.isMaintainer(), false);
  identity.state.actor = "@Maint";
  assert.equal(policy.actorLogin(), "maint");
});

test("a login read from .git/config serves only while Orbit Identity is absent", async () => {
  const harness = collabPlugin({ files: { ".git/config": "[user]\n  email = 123+Carol@users.noreply.github.com\n" } });
  const { policy } = harness.plugin.suite;
  assert.equal(await policy.refreshLogin(), "carol");
  assert.equal(policy.actorLogin(), "carol");
  assert.equal(harness.adapter.count("read"), 1);
});

test("access questions leave the actor to Orbit Identity, so a login Split View has not resolved yet is never asked as nobody", async () => {
  const asked = [];
  const can = (action, path, options) => { asked.push(options); return { ok: true }; };
  const { plugin, items, policy } = await teamPlugin({ tree: ["Projects/", "Projects/Alpha/"], can });
  plugin.login = null;
  policy.mayChange("move", items.get("Projects/Alpha"), "Projects/Beta");
  assert.equal(asked.length, 1);
  assert.equal(Object.hasOwn(asked[0], "actor"), false);
  assert.equal(asked[0].to, "Projects/Beta");
});

test("Identity's access verdicts map to Split View's refusals", async () => {
  const cases = [
    [{ ok: true, reason: "", owners: [], enforced: true }, null, false],
    [{ ok: false, reason: "protected", owners: ["maint"], enforced: true }, { kind: "protected" }, false],
    [{ ok: false, reason: "folder", owners: ["bob", "eve"], enforced: true }, { kind: "access", who: "bob, eve", enforced: true }, false],
    [{ ok: false, reason: "folder", owners: [], enforced: true }, { kind: "access", who: "maint", enforced: true }, false],
    [{ ok: false, reason: "folder", owners: ["eve"], enforced: false }, null, true],
    [{ ok: false, reason: "unknown", owners: ["maint"], enforced: true }, { kind: "unknown" }, false],
    [{ ok: false, reason: "loading", owners: ["maint"], enforced: true }, { kind: "loading" }, false],
    [undefined, { kind: "loading" }, false],
    [{}, { kind: "loading" }, false],
    [Promise.resolve({ ok: true }), { kind: "loading" }, false],
  ];
  for (const [verdict, expected, reminded] of cases) {
    const { items, policy } = await teamPlugin({ tree: ["Projects/", "Projects/Alpha/"], can: () => verdict });
    assert.deepEqual(policy.mayChange("move", items.get("Projects/Alpha"), "Projects/Beta"), expected, JSON.stringify(verdict));
    assert.equal(policy.accessNotices.size, reminded ? 1 : 0, JSON.stringify(verdict));
  }
});

test("a reminder is not shown for a question asked only to draw a menu or a highlight", async () => {
  const { items, policy } = await teamPlugin({ tree: ["Projects/", "Projects/Alpha/"], can: () => ({ ok: false, reason: "folder", owners: ["eve"], enforced: false }) });
  assert.equal(policy.mayChange("move", items.get("Projects/Alpha"), "Projects/Beta", { quiet: true }), null);
  assert.equal(policy.accessNotices.size, 0);
});

test("an access check that throws blocks the change and is reported as access.can", async () => {
  const can = () => { throw new Error("rules not parsed"); };
  const { items, policy, reports } = await teamPlugin({ tree: ["Projects/", "Projects/Alpha/"], can });
  assert.deepEqual(policy.mayChange("delete", items.get("Projects/Alpha")), { kind: "loading" });
  assert.deepEqual(reports.map(report => [report.level, report.event, report.data.action, report.data.path]), [["warn", "access.can", "delete", "Projects/Alpha"]]);
});

test("Split View's own checks still refuse while Identity answers unknown or loading", async () => {
  const { items, policy } = await teamPlugin({ tree: ["Guides/"], can: () => ({ ok: false, reason: "loading", owners: [], enforced: true }) });
  assert.deepEqual(policy.mayChange("delete", items.get("Guides")), { kind: "top" });
});

test("Split View's language follows Identity's preferences and switches live", async () => {
  const { plugin, identity, workspace } = await teamPlugin({ language: "en" });
  const strings = plugin.constructor.__exports;
  plugin.suite.attachEvents();
  let refreshed = 0;
  let redrawn = 0;
  plugin.refresh = () => { refreshed += 1; };
  plugin.redrawSettings = () => { redrawn += 1; };
  assert.equal(plugin.suite.suiteLanguage(), "en");
  plugin.applyLanguage();
  assert.equal(strings.getT(), strings.STRINGS.en);
  identity.state.language = "zh-CN";
  workspace.trigger("orbit-identity:preferences", { language: "zh-CN" });
  assert.equal(strings.getT(), strings.STRINGS.zh);
  assert.equal(refreshed, 1);
  assert.equal(redrawn, 1);
  workspace.trigger("orbit-language:changed", "zh");
  assert.equal(refreshed, 1);
});

test("addLocalizedCommand keeps core commands, show-review, and custom suite commands updated on language switch", async () => {
  const { plugin, identity, workspace } = await teamPlugin({ language: "en" });
  const strings = plugin.constructor.__exports;
  const commands = [];
  plugin.addCommand = (cmd) => {
    const added = { ...cmd, name: `Orbit Split View: ${cmd.name}` };
    commands.push(added);
    return added;
  };
  plugin.suite.attachEvents();
  plugin.refresh = () => {};
  plugin.redrawSettings = () => {};
  plugin.applyLanguage();
  plugin.registerCommands();
  const custom = plugin.addLocalizedCommand({
    id: "custom-localized",
    name: () => strings.getT().saveSplit,
    callback: () => {},
  });
  const review = commands.find((c) => c.id === "show-review");
  const showAgent = commands.find((c) => c.id === "show-agent-section");
  assert.ok(review);
  assert.ok(showAgent);
  assert.equal(review.name, `Orbit Split View: ${strings.STRINGS.en.reviewCommand}`);
  assert.equal(showAgent.name, `Orbit Split View: ${strings.STRINGS.en.showAgent}`);
  assert.equal(custom.name, `Orbit Split View: ${strings.STRINGS.en.saveSplit}`);

  identity.state.language = "zh-CN";
  workspace.trigger("orbit-identity:preferences", { language: "zh-CN" });
  assert.equal(review.name, `Orbit Split View: ${strings.STRINGS.zh.reviewCommand}`);
  assert.equal(showAgent.name, `Orbit Split View: ${strings.STRINGS.zh.showAgent}`);
  assert.equal(custom.name, `Orbit Split View: ${strings.STRINGS.zh.saveSplit}`);

  identity.state.language = "en";
  workspace.trigger("orbit-language:changed", "en");
  assert.equal(review.name, `Orbit Split View: ${strings.STRINGS.en.reviewCommand}`);
  assert.equal(custom.name, `Orbit Split View: ${strings.STRINGS.en.saveSplit}`);
});

test("with Identity, the language setting says it follows Identity and is disabled; without it, Split View draws its own", async () => {
  class FakeSetting {
    constructor() { this.disabled = false; FakeSetting.made.push(this); }
    setName(name) { this.name = name; return this; }
    setDesc(desc) { this.desc = desc; return this; }
    addDropdown(build) {
      const dropdown = { options: null, value: null, addOptions(options) { this.options = options; return this; }, setValue(value) { this.value = value; return this; } };
      build(dropdown);
      this.dropdown = dropdown;
      return this;
    }
    setDisabled(value) { this.disabled = value; return this; }
  }
  FakeSetting.made = [];
  const shared = [];
  const { plugin } = await teamPlugin({ language: "en" });
  plugin.applyLanguage();
  assert.equal(plugin.suite.renderLanguageSetting({}, FakeSetting, (setting, key) => shared.push(key)), true);
  const [row] = FakeSetting.made;
  assert.equal(row.disabled, true);
  assert.equal(row.dropdown.value, "en");
  assert.match(row.desc, /Orbit Identity: English/);
  assert.deepEqual(shared, ["language"]);
  const alone = collabPlugin();
  assert.equal(alone.plugin.suite.renderLanguageSetting({}, FakeSetting, () => {}), false);
});

test("Obsidian's own rename, delete, copy and move items are disabled for a member on a top-level folder; the others stay", async () => {
  const { items: vaultItems, policy } = await teamPlugin({ tree: ["Guides/"] });
  const { items, menu } = obsidianFolderMenu();
  policy.guardMenu(menu, [vaultItems.get("Guides")]);
  const disabled = Object.entries(items).filter(([, item]) => item.disabled).map(([name]) => name).sort();
  assert.deepEqual(disabled, ["copy", "move", "newFolderWithItems", "remove", "rename"]);
});

test("a maintainer keeps every item of Obsidian's menu on a top-level folder", async () => {
  const { items: vaultItems, policy } = await teamPlugin({ actor: "maint", tree: ["Guides/"] });
  const { items, menu } = obsidianFolderMenu();
  policy.guardMenu(menu, [vaultItems.get("Guides")]);
  assert.deepEqual(Object.values(items).filter(item => item.disabled), []);
});

test("a member keeps rename and copy but cannot open the unguarded native move picker", async () => {
  const { items: vaultItems, policy } = await teamPlugin({ tree: ["Guides/", "Guides/Notes/", "Guides/a.md"] });
  for (const path of ["Guides/Notes", "Guides/a.md"]) {
    const { items, menu } = obsidianFolderMenu();
    policy.guardMenu(menu, [vaultItems.get(path)]);
    assert.deepEqual(Object.keys(items).filter(key => items[key].disabled), ["move"]);
  }
});

test("a shared setting carries Obsidian's own label named Team, and a locked one is disabled", async () => {
  const doc = createStubDocument(createListenerRegistry());
  const nameEl = doc.createElement("div");
  doc.body.appendChild(nameEl);
  const setting = { nameEl, disabled: false, setDisabled(value) { this.disabled = value; } };
  const { plugin, policy } = await teamPlugin();
  const state = { team: { shared: ["rules"] }, shared: new Set(["rules"]), locked: true, maintainers: ["maint"] };
  policy.markSetting(setting, state, "rules");
  const badge = nameEl.querySelector(".flair");
  assert.ok(badge);
  assert.equal(badge.classList.contains("split-explorer-team-badge"), true);
  assert.equal(badge.textContent, plugin.constructor.__exports.getT().team);
  assert.equal(setting.disabled, true);
  policy.markSetting(setting, state, "author");
  assert.equal(nameEl.querySelectorAll(".flair").length, 1);
});

test("Orbit Sync's team settings policies decide which settings are the team's", () => {
  const { plugin } = collabPlugin();
  const { teamSharing, DEFAULTS } = plugin.constructor.__exports;
  const all = Object.keys(DEFAULTS);
  assert.equal(teamSharing(null), null);
  assert.equal(teamSharing({ managed: false, policy: "local" }), null);
  assert.deepEqual(teamSharing({ managed: true, policy: "shared", editable: false, maintainers: ["maint"] }).shared, all.filter(key => !["author", "history"].includes(key)));
  assert.deepEqual(teamSharing({ managed: true, policy: "shared", local: ["author"] }).shared, all.filter(key => key !== "author"));
  const keys = teamSharing({ managed: true, policy: "keys", keys: ["rules", "switcher", "author", "unknown"], local: ["author"], editable: true });
  assert.deepEqual(keys.shared, ["rules", "switcher"]);
  assert.equal(keys.editable, true);
  assert.equal(teamSharing({ managed: true, policy: "keys", keys: [] }), null);
});

test("a member's own folder is found by its binding marker, and another login is not given it", async () => {
  const tree = ["团队/", "团队/Alice/", "团队/Alice/orbit-member-folder.json", "团队/Bob (@bob)/", "团队/Groups/", "团队/Groups/Carol/", "团队/Groups/Carol/orbit-member-folder.json"];
  const files = {
    "团队/Alice/orbit-member-folder.json": JSON.stringify({ login: "Alice" }),
    "团队/Groups/Carol/orbit-member-folder.json": JSON.stringify({ login: "@carol" }),
  };
  const { identity, policy } = await teamPlugin({ actor: "alice", tree, files });
  await policy.showMemberFolders();
  assert.equal(policy.fallbackFolder()?.path, "团队/Alice");
  identity.state.actor = "bob";
  assert.equal(policy.fallbackFolder()?.path, "团队/Bob (@bob)");
  identity.state.actor = "carol";
  assert.equal(policy.fallbackFolder()?.path, "团队/Groups/Carol");
  identity.state.actor = "dave";
  assert.equal(policy.fallbackFolder(), null);
});

test("member-folder markers are read through Obsidian's index: one read per marker that exists, no disk probe, none again while unchanged", async () => {
  const tree = ["团队/"];
  const files = {};
  for (let index = 0; index < 20; index++) tree.push(`团队/Folder ${index}/`);
  for (const index of [3, 7]) {
    tree.push(`团队/Folder ${index}/orbit-member-folder.json`);
    files[`团队/Folder ${index}/orbit-member-folder.json`] = JSON.stringify({ login: `m${index}` });
  }
  const { policy, adapter } = await teamPlugin({ actor: "m3", tree, files });
  const before = adapter.calls.length;
  await policy.showMemberFolders();
  assert.deepEqual(adapter.calls.slice(before).map(([name]) => name), ["read", "read"]);
  await policy.showMemberFolders();
  assert.equal(adapter.calls.length, before + 2);
});

test("a member root that is not one folder name is refused; a valid one opens the member's folders again", async t => {
  const { d, policy } = await team(t, { files: { "团队/n.md": "n", "Team/n.md": "n" }, settings: { memberRoot: "团队" } });
  const { plugin } = d;
  for (const bad of ["a/b", "..", "x\\y"]) assert.equal(policy.setMemberRoot(bad), false);
  assert.equal(plugin.settings.memberRoot, "团队");
  const shown = policy.memberShownLogin;
  assert.equal(await d.on(policy.setMemberRoot(" Team/ ")), true);
  assert.equal(plugin.settings.memberRoot, "Team");
  assert.ok(policy.memberShownLogin !== shown);
  assert.equal(await d.on(policy.setMemberRoot("")), true);
  assert.equal(plugin.settings.memberRoot, "");
});

test("the store is found in Obsidian's index without touching the disk", async () => {
  const { plugin, adapter } = collabPlugin({ tree: ["Collaboration/", "Collaboration/store.json"] });
  assert.equal(await plugin.suite.findStore(), "Collaboration");
  assert.equal(adapter.calls.length, 0);
});

test("without the store in the index the disk is asked, and a vault without a store has none", async () => {
  const { plugin, adapter } = collabPlugin({ files: { "Notes/a.md": "" }, tree: ["Notes/", "Notes/a.md"] });
  assert.equal(await plugin.suite.findStore(), null);
  assert.ok(adapter.calls.length > 0);
});

test("the team's sync.json is read again once, 300 ms after its last raw event, and other raw events compute nothing", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { plugin, app, adapter } = await teamPlugin();
  let rootReads = 0;
  const getRoot = app.vault.getRoot;
  app.vault.getRoot = () => { rootReads += 1; return getRoot(); };
  for (let index = 0; index < 100; index++) plugin.suite.onRawPath(`Notes/${index}.md`);
  assert.equal(rootReads, 0);
  const reads = () => adapter.calls.filter(([name, path]) => name === "read" && path === "Tools/obsidian/sync.json").length;
  const before = reads();
  for (let index = 0; index < 5; index++) plugin.suite.onRawPath("Tools/obsidian/sync.json");
  t.mock.timers.tick(299);
  await flush();
  assert.equal(reads(), before);
  t.mock.timers.tick(1);
  await flush();
  await flush();
  assert.equal(reads(), before + 1);
});

test("enabling a plugin that changes neither Identity nor Orbit Sync reads nothing again", async () => {
  const { plugin, app, adapter } = await teamPlugin();
  plugin.suite.onStart();
  await flush();
  const before = adapter.calls.length;
  plugin.suite.onPluginEnabled();
  await flush();
  assert.equal(adapter.calls.length, before);
  app.plugins.plugins["orbit-sync"] = syncFake({ teamSettings: { managed: true, policy: "shared", maintainers: ["maint"] } });
  app.plugins.enabledPlugins.add("orbit-sync");
  plugin.suite.onPluginEnabled();
  await flush();
  assert.ok(adapter.calls.length > before);
});

test("a change of the access rules forgets the owner tooltips without redrawing the panes", async () => {
  const { plugin, workspace, policy } = await teamPlugin();
  plugin.suite.attachEvents();
  let refreshed = 0;
  plugin.refresh = () => { refreshed += 1; };
  policy.ownerTips.set("projects", "Owners: @bob");
  workspace.trigger("orbit-access:changed");
  assert.equal(refreshed, 0);
  assert.equal(policy.ownerTips.size, 0);
});

test("a path is protected when a paths entry matches it and no allow entry does; only schema 1 counts", () => {
  const { plugin } = collabPlugin();
  const { inProtection, parseProtection } = plugin.constructor.__exports;
  const protection = parseProtection({ schema: 1, paths: ["Guides/", "AGENTS.md", " ", 7], allow: ["Memory/Members/{login}.md", "Guides/Open/"] });
  assert.deepEqual(protection, { paths: ["Guides/", "AGENTS.md"], allow: ["Memory/Members/{login}.md", "Guides/Open/"] });
  assert.equal(parseProtection({ schema: 2, paths: ["Guides/"] }), null);
  assert.equal(parseProtection({ schema: 1 }), null);
  const table = [
    ["Guides", null, true],
    ["guides/intro.md", null, true],
    ["/Guides/", null, true],
    ["Guides/Open/a.md", null, false],
    ["GuidesExtra/a.md", null, false],
    ["AGENTS.md", null, true],
    ["agents.md", null, true],
    ["AGENTS.md/x", null, false],
    ["Memory/Members/bob.md", "bob", false],
    ["", null, false],
  ];
  const withMembers = parseProtection({ schema: 1, paths: ["Guides/", "AGENTS.md", "Memory/"], allow: ["Memory/Members/{login}.md", "Guides/Open/"] });
  for (const [path, login, expected] of table) assert.equal(inProtection(path, withMembers, login), expected, `${path} as ${login}`);
  assert.equal(inProtection("Memory/Members/bob.md", withMembers, null), true);
  assert.equal(inProtection("Memory/Members/eve.md", withMembers, "bob"), true);
});

test("a protection entry matches a path written in the other Unicode normal form, as Identity and Orbit Sync compare paths", () => {
  const { plugin } = collabPlugin();
  const { inProtection, parseProtection } = plugin.constructor.__exports;
  const protection = parseProtection({ schema: 1, paths: ["Caf\u00e9/"], allow: ["Caf\u00e9/{login}/"] });
  assert.equal(inProtection("Cafe\u0301/menu.md", protection, null), true);
  assert.equal(inProtection("Cafe\u0301/bob/menu.md", protection, "bob"), false);
  assert.equal(inProtection("Cafe\u0301/eve/menu.md", protection, "bob"), true);
});

test("while Orbit Sync runs, Split View's writes leave Obsidian Git alone; without Orbit Sync they still nudge it", () => {
  for (const [sync, nudges] of [[syncFake(), 0], [null, 1]]) {
    const { plugin, app } = collabPlugin({ sync });
    let commits = 0;
    const getPlugin = app.plugins.getPlugin;
    app.plugins.getPlugin = id => (id === "obsidian-git" ? { autoCommitDebouncer: () => { commits += 1; } } : getPlugin(id));
    plugin.nudgeGit();
    assert.equal(commits, nudges, sync ? "with Orbit Sync" : "without Orbit Sync");
  }
});
