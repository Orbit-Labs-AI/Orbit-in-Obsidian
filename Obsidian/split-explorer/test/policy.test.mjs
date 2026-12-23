import test from "node:test";
import assert from "node:assert/strict";

import { ORDER } from "../../orbit-core/collab/properties.js";
import { loadModules } from "./modules.mjs";
import { createDevice, identityWith, PLUGIN_ID, syncWith, team } from "./vault-device.mjs";

const SYNC_FILE = "Tools/obsidian/sync.json";
const MARKER = "/orbit-member-folder.json";

async function member(t, { can, actor = "bob", api, ...options } = {}) {
  const identity = identityWith({ actor, enforce: true, ...api });
  if (can) identity.plugin.api.access.can = can;
  const made = await team(t, { identity, ...options });
  const { d } = made;
  const reports = [];
  d.plugin.suite.report = (level, event, ms, data) => reports.push([level, event, data?.action, data?.path]);
  const reads = pattern => d.disk.log.filter(({ op, path }) => op === "readFile" && pattern.test(path)).length;
  const stringsNow = () => d.source("orbit-core/split-explorer/strings-core.js");
  return { ...made, reports, reads, stringsNow, tell: (name, ...args) => d.app.workspace.trigger(name, ...args) };
}

async function alone(t, options) {
  const d = await createDevice(options);
  t.after(() => d.dispose());
  return { d, policy: d.plugin.suite };
}

test("the actor is Identity's getActor(), read live: when Identity no longer knows the actor the device is a member again", async t => {
  const { identity, policy } = await member(t, { actor: "maint" });
  assert.equal(policy.isMaintainer(), true);
  identity.state.actor = null;
  assert.equal(policy.actorLogin(), null);
  assert.equal(policy.isMaintainer(), false);
  identity.state.actor = "@Maint";
  assert.equal(policy.actorLogin(), "maint");
});

test("a login read from .git/config serves only while Orbit Identity is absent or turned off", async t => {
  const config = email => "[core]\n\tbare = false\n[remote \"origin\"]\n\temail = ignored@users.noreply.github.com\n[user]\n\temail = " + email + "\n";
  const { d, policy } = await alone(t, { files: { ".git/config": config("123+Carol@users.noreply.github.com") } });
  const login = async email => {
    if (email) d.disk.outside.write(".git/config", config(email));
    return [await d.on(policy.refreshLogin()), policy.actorLogin(), d.plugin.login];
  };
  const reads = () => d.disk.log.filter(({ op, path }) => op === "readFile" && path === ".git/config").length;
  const before = reads();
  assert.deepEqual(await login(), ["carol", "carol", "carol"]);
  assert.equal(reads(), before + 1);
  assert.deepEqual(await login('"bob@users.noreply.github.com" # work'), ["bob", "bob", "bob"]);
  assert.deepEqual(await login("bob@example.com"), [null, null, null], "another address names nobody");
  d.app.plugins.plugins["orbit-identity"] = { api: { getActor: () => "Dave" } };
  assert.deepEqual(await login("98765+Alice-Dev@users.noreply.github.com"), ["alice-dev", "alice-dev", "alice-dev"], "Identity is installed but off");
  d.app.plugins.enabledPlugins.add("orbit-identity");
  assert.deepEqual(await login(), ["dave", "dave", "dave"]);
  assert.equal(reads(), before + 4);
});

test("access questions leave the actor to Orbit Identity, so a login Split View has not resolved yet is never asked as nobody", async t => {
  const asked = [];
  const { d, policy } = await member(t, { can: (action, path, options) => { asked.push(options); return { ok: true }; } });
  d.plugin.login = null;
  asked.length = 0;
  policy.mayChange("move", d.item("Work/a.md"), "Other/a.md");
  assert.deepEqual(asked, [{ to: "Other/a.md" }]);
});

test("Identity's access verdicts map to Split View's refusals", async t => {
  let verdict = { ok: true };
  const { d, policy } = await member(t, { can: () => verdict });
  for (const [answer, expected, reminded] of [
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
  ]) {
    verdict = answer;
    d.forgetNotices();
    assert.deepEqual(policy.mayChange("move", d.item("Work/a.md"), "Other/a.md"), expected, JSON.stringify(answer));
    assert.deepEqual(d.notices().map(text => text.includes("eve")), reminded ? [true] : [], JSON.stringify(answer));
  }
});

test("a reminder is not shown for a question asked only to draw a menu or a highlight", async t => {
  const { d, policy } = await member(t, { can: () => ({ ok: false, reason: "folder", owners: ["eve"], enforced: false }) });
  assert.equal(policy.mayChange("move", d.item("Work/a.md"), "Other/a.md", { quiet: true }), null);
  assert.deepEqual(d.notices(), []);
});

test("an access check that throws blocks the change and is reported as access.can", async t => {
  let broken = false;
  const { d, policy, reports } = await member(t, { can: () => { if (broken) throw new Error("rules not parsed"); return { ok: true }; } });
  broken = true;
  assert.deepEqual(policy.mayChange("delete", d.item("Work/a.md")), { kind: "loading" });
  assert.deepEqual(reports, [["warn", "access.can", "delete", "Work/a.md"]]);
});

test("Split View's own checks still refuse while Identity answers unknown or loading", async t => {
  const { d, policy } = await member(t, { can: () => ({ ok: false, reason: "loading", owners: [], enforced: true }) });
  assert.deepEqual(policy.mayChange("delete", d.item("Guides")), { kind: "top" });
});

test("Split View's language, its command names and an open settings page follow Identity's preferences live", async t => {
  const { d, identity, tell, stringsNow } = await member(t);
  const { STRINGS, getT } = stringsNow();
  const custom = d.plugin.addLocalizedCommand({ id: "custom", name: () => getT().saveSplit, callback() {} });
  const names = () => ["show-review", "show-agent-section", "custom"].map(id => d.app.commands.commands[PLUGIN_ID + ":" + id].name);
  const expected = language => ["reviewCommand", "showAgent", "saveSplit"].map(key => "Orbit Split View: " + STRINGS[language][key]);
  let refreshed = 0;
  const refresh = d.plugin.refresh.bind(d.plugin);
  d.plugin.refresh = () => { refreshed += 1; refresh(); };
  d.openSettings();
  assert.equal(d.plugin.suite.suiteLanguage(), "en");
  assert.deepEqual(names(), expected("en"));
  assert.ok(d.setting(STRINGS.en.property));
  identity.state.language = "zh-CN";
  tell("orbit-identity:preferences", { language: "zh-CN" });
  assert.ok(getT() === STRINGS.zh);
  assert.deepEqual(names(), expected("zh"));
  assert.ok(d.setting(STRINGS.zh.property), "the page is drawn again");
  assert.equal(refreshed, 1);
  tell("orbit-language:changed", "zh");
  assert.equal(refreshed, 1, "the same language redraws nothing");
  identity.state.language = "en";
  tell("orbit-language:changed", "en");
  assert.deepEqual(names(), expected("en"));
  assert.equal(custom.name, "Orbit Split View: " + STRINGS.en.saveSplit);
});

test("with Identity, the language setting says it follows Identity and is disabled; without it, Split View draws its own", async t => {
  const { d } = await member(t, { sync: syncWith({ editable: false }) });
  d.openSettings();
  const row = d.setting("Language");
  assert.deepEqual([row.querySelector("select").disabled, row.querySelector("select").value], [true, "en"]);
  assert.match(row.textContent, /Orbit Identity: English/);
  assert.ok(row.querySelector(".split-explorer-team-badge"), "the team shares it");
  const { d: own } = await alone(t, { settings: { language: "en" } });
  own.openSettings();
  assert.equal(own.setting("Language").querySelector("select").disabled, false);
  assert.equal(own.plugin.suite.renderLanguageSetting(null, null, () => assert.fail()), false);
});

test("a shared setting carries Obsidian's own label named Team, and a locked one is disabled", async t => {
  const { d } = await member(t, { sync: syncWith({ editable: false, policy: "keys", keys: ["rules"] }) });
  d.openSettings();
  const [rules, archive] = ["Agent rules on this device", "Archive folder"].map(name => d.setting(name));
  const badges = row => [...row.querySelectorAll(".flair")].map(badge => [badge.textContent, badge.hasClass("split-explorer-team-badge")]);
  assert.deepEqual(badges(rules), [["Team", true]]);
  assert.equal(rules.querySelector("textarea").disabled, true);
  assert.deepEqual(badges(archive), []);
  assert.equal(archive.querySelector("input").disabled, false);
});

test("Orbit Sync's team settings policies decide which settings are the team's", () => {
  const { teamSharing, DEFAULTS } = loadModules().team("policy");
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

test("a member's own folder is found by its binding marker, and another login is not given it", async t => {
  const { d, identity, policy } = await member(t, {
    actor: "alice", settings: { memberRoot: "团队" },
    files: {
      ["团队/Alice" + MARKER]: JSON.stringify({ login: "Alice" }), "团队/Bob (@bob)/me.md": "me",
      ["团队/Groups/Carol" + MARKER]: JSON.stringify({ login: "@carol" }),
    },
  });
  await d.on(policy.showMemberFolders());
  const own = login => { identity.state.actor = login; return policy.fallbackFolder()?.path ?? null; };
  assert.deepEqual(["alice", "bob", "carol", "dave"].map(own), ["团队/Alice", "团队/Bob (@bob)", "团队/Groups/Carol", null]);
});

test("a member's folder opens in the pane once the login is known, and the others' close", async t => {
  const files = { "团队/Alice (@alice)/a.md": "a", "团队/Bob (@bob)/b.md": "b" };
  const { d, identity, tell } = await member(t, { actor: null, files, settings: { memberRoot: "团队", switcher: "团队" } });
  const { fileItems } = d.view("upper");
  const [alice, bob] = Object.keys(files).map(path => fileItems[path.slice(0, path.lastIndexOf("/"))]);
  assert.equal(alice.collapsed, true);
  await bob.setCollapsed(false);
  identity.state.actor = "alice";
  tell("orbit-identity:changed");
  await d.settle();
  assert.deepEqual([alice.collapsed, bob.collapsed], [false, true]);
});

test("member-folder markers are read through Obsidian's index: one read per marker that exists, no disk probe, none again while unchanged", async t => {
  const files = Object.fromEntries(Array.from({ length: 20 }, (_, index) => ["团队/Folder " + index + ([3, 7].includes(index) ? MARKER : "/n.md"), JSON.stringify({ login: "m" + index })]));
  const { d, policy } = await member(t, { actor: null, files, settings: { memberRoot: "团队" } });
  const touched = async () => {
    const before = d.disk.log.length;
    await d.on(policy.showMemberFolders());
    return d.disk.log.slice(before).map(({ op, path }) => op + " " + path);
  };
  policy.actorLogin = () => "m3";
  assert.deepEqual(await touched(), ["readFile 团队/Folder 3" + MARKER, "readFile 团队/Folder 7" + MARKER]);
  assert.deepEqual(await touched(), []);
  assert.equal(policy.fallbackFolder().path, "团队/Folder 3");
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

test("the store is found in Obsidian's index without touching the disk; without it the disk is asked, and a vault may have none", async t => {
  const probe = async (d, policy) => {
    const before = d.disk.log.length;
    return [await d.on(policy.findStore()), d.disk.log.length > before];
  };
  const { d, policy } = await member(t, { files: { "Collaboration/store.json": JSON.stringify({ layout: 2 }) } });
  assert.deepEqual(await probe(d, policy), ["Collaboration", false]);
  const { d: plain, policy: other } = await alone(t, { files: { "Notes/a.md": "" } });
  assert.deepEqual(await probe(plain, other), [null, true]);
});

test("the team's sync.json is read again once, 300 ms after its last raw event, and other raw events compute nothing", async t => {
  const { d, reads } = await member(t);
  const { vault } = d.app;
  const own = () => reads(/^Tools\/obsidian\/sync\.json$/);
  let rootReads = 0;
  const getRoot = vault.getRoot.bind(vault);
  vault.getRoot = () => { rootReads += 1; return getRoot(); };
  for (let index = 0; index < 100; index += 1) vault.trigger("raw", "Notes/" + index + ".md");
  assert.equal(rootReads, 0);
  const before = own();
  for (let index = 0; index < 5; index += 1) vault.trigger("raw", SYNC_FILE);
  await d.clock.advance(299);
  assert.equal(own(), before);
  await d.clock.advance(1);
  assert.equal(own(), before + 1);
});

test("enabling a plugin that changes neither Identity nor Orbit Sync reads nothing again", async t => {
  const { d, policy } = await member(t);
  const { plugins, enabledPlugins } = d.app.plugins;
  const read = async () => {
    const before = d.disk.log.length;
    policy.onPluginEnabled();
    await d.clock.advance(0);
    return d.disk.log.length > before;
  };
  assert.equal(await read(), false);
  plugins["orbit-sync"] = syncWith().plugin;
  enabledPlugins.add("orbit-sync");
  assert.equal(await read(), true);
});

test("a folder's row names who is in charge and where that comes from, and forgets it with the rules without redrawing the panes", async t => {
  const { d, identity, tell } = await member(t, {
    api: { language: "zh-CN", rules: { "产品与研发/": { owners: ["maint"], editors: ["*"], duty: "示例职责" }, "产品与研发/示例项目/设计/": { owners: ["bob"], editors: ["*"] } } },
    files: { "产品与研发/示例项目/设计/接口.md": "text" },
  });
  const tip = async path => {
    const row = await d.reveal(path);
    d.dom.hover(row);
    return [row.dataset.orbitOwnersTip, row.getAttribute("aria-label")];
  };
  const inherited = "负责人：@maint（继承自 产品与研发） · 示例职责";
  assert.deepEqual(await tip("产品与研发/示例项目"), [inherited, inherited]);
  assert.equal((await tip("产品与研发/示例项目/设计"))[0], "负责人：@bob；@maint（继承自 产品与研发） · 示例职责");
  let refreshed = 0;
  d.plugin.refresh = () => { refreshed += 1; };
  identity.state.rules = {};
  tell("orbit-access:changed");
  assert.equal(refreshed, 0);
  d.dom.hover(await d.reveal("产品与研发/示例项目/设计"));
  assert.deepEqual(await tip("产品与研发/示例项目"), ["", null]);
});

test("a refused new item says whether the top level, a protected place or its owners stand in the way", async t => {
  const { d } = await member(t, { api: { rules: { "Work/": { owners: ["alice", "carol"], editors: [] } } } });
  const refusal = (kind, path, section) => d.plugin.createRefusal(kind, d.item(path), section, { quiet: true });
  assert.equal(refusal("folder", "/", "human"), "top");
  assert.equal(refusal("file", "Guides", "human"), "protected");
  assert.equal(refusal("file", "Work", "human"), "access:alice,carol");
  assert.match(d.plugin.refusalText("access:alice,carol"), /alice, carol/);
});

test("a confirmed solo vault needs no maintainer for its top level; a team vault needs a listed login", async t => {
  const { d, policy } = await alone(t, { identity: identityWith({ actor: "yhyfhgs", admins: [], managed: false }), files: { "TopFolder/a.md": "a" } });
  const standing = () => [policy.maintainers, policy.isMaintainer(), policy.mayChange("delete", d.item("TopFolder"))?.kind ?? null];
  assert.deepEqual(standing(), [[], false, null]);
  assert.equal(policy.topText(), "Top-level folders are managed by the maintainers.");
  assert.equal(policy.protectedText(), "This place is managed by the maintainers.");
  await d.pull({ [SYNC_FILE]: JSON.stringify({ schema: 1, maintainers: [] }) });
  assert.deepEqual(standing(), [[], false, null]);
  const { d: shared, policy: theirs } = await alone(t, {
    identity: identityWith({ actor: "yhyfhgs", admins: [] }),
    files: { "TopFolder/a.md": "a", "tools/obsidian/sync.json": JSON.stringify({ schema: 1, maintainers: ["@Alice", "Bob"] }) },
  });
  assert.deepEqual(theirs.maintainers, ["alice", "bob"]);
  assert.equal(theirs.mayChange("delete", shared.item("TopFolder")).kind, "top");
});

test("a listed login is a maintainer whatever its letter case, and may change the top level", async t => {
  const { d, policy } = await member(t, { actor: "Alice", can: () => ({ ok: true }), api: { admins: [] }, files: { [SYNC_FILE]: JSON.stringify({ schema: 1, maintainers: ["@Alice", "Bob"] }) } });
  assert.equal(policy.isMaintainer(), true);
  assert.equal(policy.mayChange("delete", d.item("Work")), null);
});

test("the property order is the one that Orbit Identity gives, or else the shared one", async t => {
  const { d } = await member(t);
  assert.deepEqual(d.plugin.propertyOrder(), ORDER);
  const order = ["added", "updated", "Author"];
  d.source("orbit-core/runtime/capabilities.js").registerCapabilities(d.app, { mode: "collab", providerId: "orbit-identity", capabilities: { identity: { properties: { order } } } });
  assert.deepEqual(d.plugin.propertyOrder(), order);
});

test("while Orbit Sync runs, Split View's writes leave Obsidian Git alone; without Orbit Sync they still nudge it", async t => {
  for (const [sync, nudges] of [[syncWith(), 0], [null, 1]]) {
    let commits = 0;
    const git = { autoCommitDebouncer: () => { commits += 1; } };
    const { d } = await team(t, { identity: identityWith({ actor: "maint" }), sync, plugins: { "obsidian-git": git } });
    await d.on(d.plugin.moveItems(d.items("Work"), "agent"));
    await d.clock.advance(5000);
    assert.equal(commits, nudges, sync ? "with Orbit Sync" : "without Orbit Sync");
  }
});
